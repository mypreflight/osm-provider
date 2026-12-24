import { haversineMeters, initialBearing, thresholdEndpointFor } from "../geo";
import type { OsmElement } from "../osm.types";
import type { AirportRunway, Coordinates, DisplacedThreshold, SurfaceType } from "../types";
import { elementRing, toMeters } from "./element";

/** Two pieces of one runway share a node, so anything further apart is another piece of pavement. */
const JOINED_WITHIN_METERS = 5;

/** Two pieces run on in one line when the ends are nearly as far apart as the pieces are long together. */
const STRAIGHT_SHARE = 0.99;

/** A runway is never tagged this many times longer than its pavement, so such a number isn't in metres. */
const CONTRADICTED_FROM = 2;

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

/** The two paths as one when the second carries straight on from an end of the first, whichever way either is drawn. */
function joinedPath(path: Coordinates[], next: Coordinates[]): Coordinates[] | undefined {
  const joined = [
    [path, next],
    [path, [...next].reverse()],
    [next, path],
    [[...next].reverse(), path],
  ].find(([before, after]) => haversineMeters(before[before.length - 1], after[0]) <= JOINED_WITHIN_METERS);

  if (!joined) return undefined;

  const [before, after] = joined;
  const whole = haversineMeters(before[0], after[after.length - 1]);
  const parts =
    haversineMeters(before[0], before[before.length - 1]) + haversineMeters(after[0], after[after.length - 1]);

  return whole >= parts * STRAIGHT_SHARE ? [...before, ...after.slice(1)] : undefined;
}

/** Mappers split a runway where something about it changes, a surface or a bridge, so its line is every such piece. */
function wholePath(main: RunwayPiece, pieces: RunwayPiece[]): Coordinates[] {
  let path = main.path;
  let left = main.isDisplaced ? [] : pieces.filter((piece) => piece !== main && !piece.isDisplaced);

  for (let found = true; found; ) {
    found = false;

    for (const piece of left) {
      const joined = joinedPath(path, piece.path);

      if (joined) {
        path = joined;
        left = left.filter((other) => other !== piece);
        found = true;
        break;
      }
    }
  }

  return path;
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
 * Many runways carry no `length` or `width`: the length is then measured along
 * the pavement and says so, and the width, which a line can't tell, is left out.
 * A length the pavement contradicts counts as missing: `12091` in Los Angeles is
 * in feet, without saying so, on a runway of 3.9 km.
 */
function buildDirections(main: RunwayPiece, pieces: RunwayPiece[]): RunwayEnd[] {
  const tags = main.element.tags ?? {};
  const taggedLength = toMeters(tags.length);
  const width = [main, ...pieces].map(({ element }) => toMeters(element.tags?.width)).find((value) => value);
  const path = wholePath(main, pieces);
  const surfaceType = mapSurface(tags.surface);
  const elevation = toMeters(tags.ele);

  return main.directions.map(({ designator, heading }) => {
    const threshold = thresholdEndpointFor(heading, path);
    const oppositeThreshold = threshold === path[0] ? path[path.length - 1] : path[0];
    const bearing = initialBearing(threshold, oppositeThreshold);
    const displaced = displacedThreshold(threshold, main, pieces);
    const start = displaced?.runwayStart ?? threshold;
    const stop = displacedThreshold(oppositeThreshold, main, pieces)?.runwayStart ?? oppositeThreshold;
    const measured = Math.round(haversineMeters(start, stop));
    const surveyed = taggedLength && taggedLength < measured * CONTRADICTED_FROM ? taggedLength : undefined;

    const runway: AirportRunway = {
      designator,
      length: surveyed ?? measured,
      magneticHeading: heading,
      trueHeading: Math.round(bearing),
      surfaceType,
      lightingType: "unknown",
      coordinates: threshold,
    };

    if (surveyed === undefined) {
      runway.isLengthMeasured = true;
    }

    if (width !== undefined) {
      runway.width = width;
    }

    if (elevation !== undefined) {
      runway.elevation = elevation;
    }

    if (displaced) {
      runway.displacedThreshold = displaced;
    }

    return { runway, bearing, start, stop };
  });
}

/** The way landings are measured on: the longest proper one, or the longest when every piece claims to be displaced. */
function mainFirst(a: RunwayPiece, b: RunwayPiece): number {
  return Number(a.isDisplaced) - Number(b.isDisplaced) || pieceLength(b) - pieceLength(a);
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
