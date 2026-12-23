import { version } from "../../package.json";
import { coveredShare, nearestByPolygon, polygonCentroid, ringAreaSquareMeters } from "../geo";
import type {
  AirportData,
  AirportGate,
  AirportParkingPosition,
  AirportTerminal,
  Building,
  Coordinates,
} from "../types";
import type { TransformedAirport, TransformedTerminal } from "./airport.transform";
import { LARGEST_TERMINAL_SHARE } from "./ground.transform";

export const SOURCE = "OpenStreetMap via Overpass";

const FALLBACK_TERMINAL_SHORT_NAME = "MAIN";

function isPartOf(ring: Coordinates[], terminals: TransformedTerminal[]): boolean {
  const outlines = terminals.flatMap(({ terminal }) => (terminal.shape ? [terminal.shape] : []));

  return coveredShare(ring, outlines) > LARGEST_TERMINAL_SHARE;
}

/**
 * The terminals to report: every one a stand or gate belongs to, and every named
 * building beside them, because the check-in hall between two piers is a terminal
 * no aircraft parks at. Larger ones go first, so that a part mapped inside its
 * terminal is not reported next to it. Without a boundary the search reaches the
 * neighbouring airports, so there only a stand or gate says a terminal is ours.
 */
function selectTerminals(
  { terminals, shape }: TransformedAirport,
  hostingTerminals: Set<string>,
): TransformedTerminal[] {
  const selected = terminals.filter(({ terminal }) => hostingTerminals.has(terminal.shortName));

  if (!shape) {
    return selected;
  }

  const areaOf = ({ terminal }: TransformedTerminal) => ringAreaSquareMeters(terminal.shape ?? []);
  const candidates = terminals
    .filter((entry) => entry.isNamed && entry.terminal.shape && !selected.includes(entry))
    .sort((a, b) => areaOf(b) - areaOf(a));

  for (const candidate of candidates) {
    if (!isPartOf(candidate.terminal.shape ?? [], selected)) {
      selected.push(candidate);
    }
  }

  return terminals.filter((entry) => selected.includes(entry));
}

/** Terminal buildings that are neither a reported terminal nor a part of one. */
function withoutTerminals(buildings: Building[], terminals: TransformedTerminal[]): Building[] {
  const reported = new Set(terminals.map(({ id }) => id));

  return buildings.filter(
    ({ id, type, outlines }) => type !== "terminal" || (!reported.has(id) && !isPartOf(outlines[0], terminals)),
  );
}

/**
 * Assigns every stand and gate to a terminal, and decides which terminal
 * buildings become a record and which stay buildings.
 *
 * Assignment goes by distance to the terminal *footprint*, not to its centroid:
 * a stand at the far end of a long pier is much closer to the pier's wall than
 * to its middle, and would otherwise be stolen by a small building whose
 * centroid happens to sit nearer.
 */
export function assembleAirportData(transformed: TransformedAirport): AirportData {
  const invented: AirportTerminal[] = [];

  const located = transformed.terminals.map((entry) => ({
    shortName: entry.terminal.shortName,
    outline: entry.terminal.shape ?? [entry.centroid],
  }));

  const standPoints = [
    ...transformed.parkingPositions.map((position) => position.coordinates),
    ...transformed.gates.map((gate) => gate.coordinates),
  ];

  // Plenty of airports have mapped stands but no mapped terminal building. The
  // API hangs stands off a terminal, so invent one rather than dropping them.
  if (standPoints.length > 0 && located.length === 0) {
    invented.push({
      shortName: FALLBACK_TERMINAL_SHORT_NAME,
      fullName: "Main Terminal",
      averageTaxiTime: 0,
      operatorCodes: [],
      text: "Auto-generated fallback terminal hosting OSM features with no mapped terminal.",
    });

    located.push({
      shortName: FALLBACK_TERMINAL_SHORT_NAME,
      outline: [polygonCentroid(standPoints)],
    });
  }

  const nearestTerminal = (point: Coordinates): string =>
    nearestByPolygon(point, located, (entry) => entry.outline)?.shortName ?? FALLBACK_TERMINAL_SHORT_NAME;

  const parkingPositions: AirportParkingPosition[] = transformed.parkingPositions.map((position) => ({
    ...position,
    terminal: nearestTerminal(position.coordinates),
  }));

  const gates: AirportGate[] = transformed.gates.map((gate) => ({
    ...gate,
    terminal: nearestTerminal(gate.coordinates),
  }));

  const hostingTerminals = new Set([
    ...parkingPositions.map((position) => position.terminal),
    ...gates.map((gate) => gate.terminal),
  ]);

  const selected = selectTerminals(transformed, hostingTerminals);

  const data: AirportData = {
    icaoCode: transformed.icaoCode,
    name: transformed.name,
    source: SOURCE,
    readerVersion: version,
    runways: transformed.runways,
    terminals: [...selected.map(({ terminal }) => terminal), ...invented],
    parkingPositions,
    gates,
  };

  Object.assign(data, transformed.ground);

  if (data.buildings) {
    data.buildings = withoutTerminals(data.buildings, selected);
  }

  if (transformed.location) {
    data.location = transformed.location;
  }

  if (transformed.shape) {
    data.shape = transformed.shape;
  }

  return data;
}

/** Nothing usable came back — OSM knows no aerodrome under that ICAO code. */
export function isEmpty(data: AirportData): boolean {
  return (
    !data.location &&
    !data.shape &&
    data.runways.length === 0 &&
    data.terminals.length === 0 &&
    data.parkingPositions.length === 0 &&
    data.gates.length === 0
  );
}
