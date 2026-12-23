import { haversineMeters, initialBearing, thresholdEndpointFor } from "../geo";
import type { OsmElement } from "../osm.types";
import type { AirportRunway, Coordinates, DisplacedThreshold, SurfaceType } from "../types";
import { elementRing, toInteger } from "./element";

/** Two pieces of one runway share a node, so anything further apart is another piece of pavement. */
const JOINED_WITHIN_METERS = 5;

interface RunwayPiece {
  element: OsmElement;
  directions: RunwayDirection[];
  path: Coordinates[];
  isDisplaced: boolean;
}

/** A runway with what the API doesn't keep: the unrounded bearing and where its pavement starts and ends. */
export interface RunwayEnd {
  runway: AirportRunway;
  bearing: number;
  start: Coordinates;
  stop: Coordinates;
}

function mapSurface(surface: string | undefined): SurfaceType {
  if (!surface) {
    return "unknown";
  }

  const value = surface.toLowerCase();

  if (["asphalt", "paved", "bitumen", "tartan"].includes(value)) {
    return "asphalt";
  }

  if (["concrete", "concrete:plates", "paving_stones"].includes(value)) {
    return "concrete";
  }

  if (value === "grass") {
    return "grass";
  }

  if (["gravel", "fine_gravel", "unpaved", "compacted", "ground", "dirt", "earth", "sand"].includes(value)) {
    return "gravel";
  }

  return "unknown";
}

interface RunwayDirection {
  designator: string;
  heading: number;
}

function parseDesignator(part: string): RunwayDirection | undefined {
  const match = part
    .trim()
    .toUpperCase()
    .match(/^(\d{1,2})([LRC]?)$/);

  if (!match) {
    return undefined;
  }

  const number = parseInt(match[1], 10);

  if (number < 1 || number > 36) {
    return undefined;
  }

  return { designator: match[1].padStart(2, "0") + match[2], heading: number * 10 };
}

function runwayPieces(elements: OsmElement[]): RunwayPiece[] {
  return elements
    .filter((element) => element.tags?.aeroway === "runway")
    .map((element) => ({
      element,
      directions: (element.tags?.ref ?? "")
        .split("/")
        .map((part) => parseDesignator(part))
        .filter((value): value is RunwayDirection => value !== undefined),
      path: elementRing(element) ?? [],
      isDisplaced: element.tags?.runway === "displaced_threshold",
    }))
    .filter(({ directions, path }) => directions.length > 0 && path.length >= 2);
}

function pieceLength({ path }: RunwayPiece): number {
  return haversineMeters(path[0], path[path.length - 1]);
}

/**
 * The pavement before a displaced threshold is a runway way of its own, joined to
 * the main one at the threshold. Mappers tag the main way `displaced_threshold`
 * too now and then (07C/25C in Hong Kong), so only a piece shorter than the main
 * one that starts at this very threshold counts.
 */
function displacedThreshold(
  threshold: Coordinates,
  main: RunwayPiece,
  pieces: RunwayPiece[],
): DisplacedThreshold | undefined {
  for (const piece of pieces) {
    if (piece === main || !piece.isDisplaced || pieceLength(piece) >= pieceLength(main)) continue;

    const [first, last] = [piece.path[0], piece.path[piece.path.length - 1]];
    const runwayStart =
      haversineMeters(last, threshold) <= JOINED_WITHIN_METERS
        ? first
        : haversineMeters(first, threshold) <= JOINED_WITHIN_METERS
          ? last
          : undefined;

    if (runwayStart) {
      return { length: Math.round(haversineMeters(runwayStart, threshold)), runwayStart };
    }
  }

  return undefined;
}

/**
 * One OSM way carries both ends of a runway (`ref=07C/25C`), while the API keeps
 * a record per landing direction — each with its own threshold and heading.
 */
function buildDirections(main: RunwayPiece, pieces: RunwayPiece[]): RunwayEnd[] {
  const tags = main.element.tags ?? {};
  const length = toInteger(tags.length);
  const width = toInteger(tags.width);

  if (length === undefined || width === undefined) {
    return [];
  }

  const surfaceType = mapSurface(tags.surface);
  const elevation = toInteger(tags.ele);

  return main.directions.map(({ designator, heading }) => {
    const threshold = thresholdEndpointFor(heading, main.path);
    const oppositeThreshold = threshold === main.path[0] ? main.path[main.path.length - 1] : main.path[0];
    const bearing = initialBearing(threshold, oppositeThreshold);

    const runway: AirportRunway = {
      designator,
      length,
      width,
      magneticHeading: heading,
      trueHeading: Math.round(bearing),
      surfaceType,
      lightingType: "unknown",
      coordinates: threshold,
    };

    if (elevation !== undefined) {
      runway.elevation = elevation;
    }

    const displaced = displacedThreshold(threshold, main, pieces);

    if (displaced) {
      runway.displacedThreshold = displaced;
    }

    return {
      runway,
      bearing,
      start: displaced?.runwayStart ?? threshold,
      stop: displacedThreshold(oppositeThreshold, main, pieces)?.runwayStart ?? oppositeThreshold,
    };
  });
}

/** The way landings are measured on: the first proper one, or the longest when every piece claims to be displaced. */
function mainFirst(a: RunwayPiece, b: RunwayPiece): number {
  return Number(a.isDisplaced) - Number(b.isDisplaced) || (a.isDisplaced ? pieceLength(b) - pieceLength(a) : 0);
}

export function buildRunwayEnds(elements: OsmElement[]): RunwayEnd[] {
  const pieces = runwayPieces(elements);
  const runways = new Map<string, RunwayEnd>();

  for (const piece of [...pieces].sort(mainFirst)) {
    const sameRunway = pieces.filter(({ directions }) =>
      directions.some(({ designator }) => piece.directions.some((direction) => direction.designator === designator)),
    );

    for (const end of buildDirections(piece, sameRunway)) {
      if (!runways.has(end.runway.designator)) {
        runways.set(end.runway.designator, end);
      }
    }
  }

  return [...runways.values()];
}

export function buildRunways(elements: OsmElement[]): AirportRunway[] {
  return buildRunwayEnds(elements).map(({ runway }) => runway);
}
