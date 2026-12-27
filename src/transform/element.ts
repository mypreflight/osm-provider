import { assembleRings, planarRingArea, ringToCoordinates } from "../geo";
import type { OsmElement, OsmTags } from "../osm.types";
import type { Coordinates } from "../types";

export const METERS_PER_FOOT = 0.3048;
export const IN_FEET = /^\s*-?[\d.]+\s*(?:ft|feet|foot|['′])/i;

export function toNumber(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  const parsed = parseFloat(value);

  return Number.isFinite(parsed) ? parsed : undefined;
}

/** OpenStreetMap measures in metres unless the tag names another unit, and American runways often say `9400 ft`. */
export function toMeters(value: string | undefined): number | undefined {
  const parsed = toNumber(value);

  if (parsed === undefined || value === undefined) {
    return undefined;
  }

  return Math.round(IN_FEET.test(value) ? parsed * METERS_PER_FOOT : parsed);
}

export function nodeLocation(element: OsmElement): Coordinates | undefined {
  if (element.lat !== undefined && element.lon !== undefined) {
    return { longitude: element.lon, latitude: element.lat };
  }

  return undefined;
}

/** Every outer ring of an element, largest first: a multipolygon apron or building can have several. */
export function elementRings(element: OsmElement): Coordinates[][] {
  if (element.geometry && element.geometry.length > 0) {
    return [ringToCoordinates(element.geometry)];
  }

  const segments = (element.members ?? [])
    .filter((member) => (member.role === "outer" || member.role === "") && member.geometry)
    .map((member) => ringToCoordinates(member.geometry ?? []));

  return assembleRings(segments).sort((a, b) => planarRingArea(b) - planarRingArea(a));
}

export function elementRing(element: OsmElement): Coordinates[] | undefined {
  return elementRings(element)[0];
}

/** A taxilane is the taxiway between the stands. Mappers use either value for it, so both are read as one. */
export function isTaxiway(aeroway: string | undefined): boolean {
  return aeroway === "taxiway" || aeroway === "taxilane";
}

export function humanText(tags: OsmTags): string | undefined {
  const text = (tags.description ?? tags.note ?? "").trim();

  return text || undefined;
}

function isLatinToken(token: string): boolean {
  const letters = token.match(/\p{L}/gu);

  if (!letters) {
    return /[0-9]/.test(token);
  }

  return letters.every((letter) => /\p{Script=Latin}/u.test(letter));
}

/**
 * OSM names are frequently bilingual — "Terminal 国际". The API stores one Latin
 * string, so keep the tokens a Latin-alphabet reader can use and drop the rest
 * rather than transliterating something nobody wrote.
 */
function latinize(text: string): string {
  return text
    .split(/\s+/)
    .filter((token) => token.length > 0 && isLatinToken(token))
    .join(" ")
    .trim();
}

export function englishName(tags: OsmTags): string {
  const candidates = [tags["name:en"], tags.int_name, tags.name];

  for (const candidate of candidates) {
    const cleaned = latinize((candidate ?? "").trim());

    if (cleaned) {
      return cleaned;
    }
  }

  return "";
}
