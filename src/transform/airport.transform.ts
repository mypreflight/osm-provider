import { haversineMeters, nearestByPoint, polygonCentroid } from "../geo";
import type { OsmElement } from "../osm.types";
import type {
  AirportGate,
  AirportGround,
  AirportParkingPosition,
  AirportRunway,
  AirportTerminal,
  Coordinates,
  GroundSection,
} from "../types";
import { elementRing, englishName, humanText, nodeLocation } from "./element";
import { buildGround, osmId } from "./ground.transform";
import { deriveTerminalShortName, shortenAirportName, uniqueShortName } from "./names";
import { buildRunways } from "./runway.transform";
import { locateStands, type StandPosition } from "./stand.transform";

/** Carries the geometry the terminal assignment needs, alongside the record. */
export interface TransformedTerminal {
  id: string;
  /** False when OpenStreetMap gives only a `ref`, a building number rather than what anyone calls it. */
  isNamed: boolean;
  centroid: Coordinates;
  terminal: AirportTerminal;
}

/** Terminal assignment happens later, in `assembleAirportData`. */
export type TransformedParkingPosition = Omit<AirportParkingPosition, "terminal">;

export type TransformedGate = Omit<AirportGate, "terminal">;

export interface TransformedAirport {
  icaoCode: string;
  name: string | null;
  location?: Coordinates;
  shape?: Coordinates[];
  runways: AirportRunway[];
  terminals: TransformedTerminal[];
  parkingPositions: TransformedParkingPosition[];
  gates: TransformedGate[];
  ground: Partial<AirportGround>;
}

/**
 * A gate is the boarding door on the terminal wall and a parking position is the
 * stand on the apron, so the two are never at the same coordinates. Beyond this
 * they are not the same aircraft's worth of infrastructure.
 */
const MAX_GATE_STAND_DISTANCE_METERS = 100;

function buildTerminal(element: OsmElement): TransformedTerminal | undefined {
  const tags = element.tags ?? {};
  const name = englishName(tags);
  const ref = (tags.ref ?? "").trim();

  if (!name && !ref) {
    return undefined;
  }

  const ring = elementRing(element);
  const centroid = ring && ring.length > 0 ? polygonCentroid(ring) : nodeLocation(element);

  if (!centroid) {
    return undefined;
  }

  const terminal: AirportTerminal = {
    shortName: deriveTerminalShortName(ref, name),
    fullName: name || ref,
    averageTaxiTime: 0,
    operatorCodes: [],
  };

  const text = humanText(tags);

  if (text) {
    terminal.text = text;
  }

  if (ring && ring.length >= 3) {
    terminal.shape = ring;
  }

  return { id: osmId(element), isNamed: name !== "", centroid, terminal };
}

interface NamedPoint {
  name: string;
  coordinates: Coordinates;
}

function namedPoint(element: OsmElement): NamedPoint | undefined {
  const ref = (element.tags?.ref ?? element.tags?.name ?? "").trim();

  if (!ref) {
    return undefined;
  }

  const coordinates = nodeLocation(element) ?? elementRing(element)?.at(-1);

  if (!coordinates) {
    return undefined;
  }

  return { name: ref, coordinates };
}

function buildParkingPosition({ name, coordinates }: StandPosition): TransformedParkingPosition {
  // Neutral "not specified" baselines: the API requires these and OSM holds none
  // of them. They are placeholders to be reviewed, never asserted facts.
  return {
    name,
    bridge: "no",
    stairs: "no",
    deicing: "no",
    gpu: "no",
    pca: "no",
    type: "straight-in",
    spotType: "other",
    assistance: "none",
    location: "remote",
    noiseSensitivity: "no",
    fuelingOptions: "none",
    coordinates,
  };
}

function buildGate(element: OsmElement): TransformedGate | undefined {
  const point = namedPoint(element);

  if (!point) {
    return undefined;
  }

  return {
    name: point.name,
    category: "international",
    parkingPosition: null,
    coordinates: point.coordinates,
  };
}

function selectAerodrome(elements: OsmElement[]): OsmElement | undefined {
  const aerodromes = elements.filter((element) => element.tags?.aeroway === "aerodrome");

  const withRing = aerodromes.find((element) => {
    const ring = elementRing(element);

    return ring !== undefined && ring.length >= 3;
  });

  return withRing ?? aerodromes[0];
}

/** Frankfurt writes its gate `B45` and the stand in front of it `B 45`. */
function withoutSpaces(name: string): string {
  return name.replace(/\s+/g, "");
}

/**
 * Links each gate to the stand it boards onto: the same-named stand when one is
 * close enough, otherwise the nearest. Several gates may share one stand, and a
 * linked stand stops being remote.
 */
function linkGatesToStands(gates: TransformedGate[], positions: TransformedParkingPosition[]): void {
  const byName = new Map(positions.map((position) => [withoutSpaces(position.name), position]));

  const withinReach = (gate: TransformedGate, position: TransformedParkingPosition): boolean =>
    haversineMeters(gate.coordinates, position.coordinates) <= MAX_GATE_STAND_DISTANCE_METERS;

  for (const gate of gates) {
    const sameName = byName.get(withoutSpaces(gate.name));
    const nearest = nearestByPoint(gate.coordinates, positions, (position) => position.coordinates);

    const target =
      sameName && withinReach(gate, sameName) ? sameName : nearest && withinReach(gate, nearest) ? nearest : undefined;

    if (target) {
      gate.parkingPosition = target.name;
      target.location = "gate";
    }
  }
}

export function transformAirport(
  icaoCode: string,
  elements: OsmElement[],
  groundSections: GroundSection[] = [],
): TransformedAirport {
  const result: TransformedAirport = {
    icaoCode: icaoCode.toUpperCase(),
    name: null,
    runways: [],
    terminals: [],
    parkingPositions: [],
    gates: [],
    ground: {},
  };

  const aerodrome = selectAerodrome(elements);

  if (aerodrome) {
    result.name = shortenAirportName(englishName(aerodrome.tags ?? {})) || null;

    const ring = elementRing(aerodrome);

    if (ring && ring.length >= 3) {
      result.shape = ring;
      result.location = polygonCentroid(ring);
    } else {
      result.location = nodeLocation(aerodrome) ?? (ring ? polygonCentroid(ring) : undefined);
    }
  }

  const terminalsByShortName = new Map<string, TransformedTerminal>();
  const gatesByName = new Map<string, TransformedGate>();

  for (const element of elements) {
    const aeroway = element.tags?.aeroway;

    if (aeroway === "terminal") {
      const terminal = buildTerminal(element);

      if (terminal) {
        const shortName = uniqueShortName(terminal.terminal.shortName, new Set(terminalsByShortName.keys()));
        terminal.terminal.shortName = shortName;
        terminalsByShortName.set(shortName, terminal);
      }
    } else if (aeroway === "gate") {
      const gate = buildGate(element);

      if (gate && !gatesByName.has(gate.name)) {
        gatesByName.set(gate.name, gate);
      }
    }
  }

  result.runways = buildRunways(elements);
  result.terminals = [...terminalsByShortName.values()];
  result.parkingPositions = locateStands(elements).map(buildParkingPosition);
  result.gates = [...gatesByName.values()];

  linkGatesToStands(result.gates, result.parkingPositions);

  result.ground = buildGround(elements, result.shape, groundSections);

  return result;
}
