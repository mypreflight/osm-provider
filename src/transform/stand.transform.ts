import { type BoxedPath, boxedPath, nearestPath, pointHalfwayAlong } from "../geo";
import type { OsmElement } from "../osm.types";
import type { Coordinates } from "../types";
import { elementRing, nodeLocation } from "./element";

export interface StandPosition {
  name: string;
  coordinates: Coordinates;
}

/** An end of a stand line this close to a taxiway, or to another line of the same stand, is where it joins. */
const JOINED_WITHIN_METERS = 7;

export function standName(element: OsmElement): string {
  return (element.tags?.ref ?? element.tags?.name ?? "").trim();
}

function taxiwayPaths(elements: OsmElement[]): BoxedPath[] {
  return elements
    .filter((element) => element.tags?.aeroway === "taxiway")
    .map((element) => boxedPath(elementRing(element) ?? []));
}

/**
 * Where the aircraft stops: the end of the painted line that leads nowhere else.
 * The last end is tried first, because a line is usually drawn in the direction
 * it is taxied. Undefined for a line an aircraft drives through, with a taxiway
 * at both ends.
 */
function stopOf(line: Coordinates[], joins: BoxedPath[]): Coordinates | undefined {
  return [line[line.length - 1], line[0]].find((end) => nearestPath(end, joins, JOINED_WITHIN_METERS) === undefined);
}

function positionOf(lines: Coordinates[][], taxiways: BoxedPath[]): Coordinates | undefined {
  const boxed = lines.map(boxedPath);
  const stops = lines.map((line, index) => stopOf(line, [...taxiways, ...boxed.filter((_, other) => other !== index)]));
  const joints = lines.map((line) => stopOf(line, taxiways));

  return [...stops, ...joints].find((point) => point !== undefined) ?? (lines[0] && pointHalfwayAlong(lines[0]));
}

/**
 * One position per named stand. OpenStreetMap maps a stand as a node where the
 * aircraft stops, as the painted line leading onto it, or as several joined
 * lines (14, 14L and 14R in Warsaw), so the end of the first line found is often
 * a joint or a taxiway. A line taxied through stops halfway along, or where its
 * two halves meet.
 */
export function locateStands(elements: OsmElement[]): StandPosition[] {
  const taxiways = taxiwayPaths(elements);
  const stands = new Map<string, OsmElement[]>();

  for (const element of elements) {
    const name = standName(element);

    if (element.tags?.aeroway === "parking_position" && name) {
      stands.set(name, [...(stands.get(name) ?? []), element]);
    }
  }

  return [...stands].flatMap(([name, mapped]) => {
    const lines = mapped.map((element) => elementRing(element) ?? []).filter((line) => line.length >= 2);
    const node = mapped.map(nodeLocation).find((point) => point !== undefined);
    const coordinates = node ?? positionOf(lines, taxiways);

    return coordinates ? [{ name, coordinates }] : [];
  });
}
