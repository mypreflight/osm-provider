import type { OsmElement, OsmTags } from "../osm.types";
import type { Coordinates } from "../types";

export type Point = [longitude: number, latitude: number];

let nextId = 1;

export function way(tags: OsmTags, geometry: Point[]): OsmElement {
  return { type: "way", id: nextId++, tags, geometry: geometry.map(([lon, lat]) => ({ lon, lat })) };
}

export function node(tags: OsmTags, [lon, lat]: Point): OsmElement {
  return { type: "node", id: nextId++, tags, lat, lon };
}

export function at([longitude, latitude]: Point): Coordinates {
  return { longitude, latitude };
}

/** A rectangle, closed. At the equator 0.001 degrees is 111 metres either way. */
export function box(west: number, south: number, east: number, north: number): Point[] {
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}
