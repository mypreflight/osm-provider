import type { GroundSection } from "./types";

/** An aerodrome mapped as a bare node encloses nothing, so its surroundings are searched instead. */
const NO_BOUNDARY_RADIUS_METERS = 8000;

/** Approach lights reach about 900 m before a threshold and ILS antennas stand past the runway's end. */
const APPROACH_RADIUS_METERS = 1500;

const STOPWAY_RADIUS_METERS = 100;

/** An airport's own VOR is often built a few kilometres outside the fence. */
const VOR_RADIUS_METERS = 5000;

const INSIDE = "INSIDE";

/**
 * What each section adds to the query. `INSIDE` stands for the aerodrome's
 * boundary, `.r` for its runways and `.a` for the aerodrome itself. Lights,
 * stopways and antennas are looked for around the runways, because they often
 * stand outside the boundary.
 */
const SELECTORS: Record<GroundSection, string[]> = {
  taxiways: [`way(${INSIDE})["disused:aeroway"~"^(taxiway|taxilane)$"];`],
  holdingPoints: [
    `node(${INSIDE})["aeroway"="holding_position"];`,
    `way(${INSIDE})["disused:aeroway"~"^(taxiway|taxilane)$"];`,
  ],
  standLines: [],
  aprons: [`wr(${INSIDE})["aeroway"~"^(apron|deicing_pad)$"];`],
  buildings: [`wr(${INSIDE})["building"]["building"!~"^(no|construction)$"];`, `wr(${INSIDE})["aeroway"="hangar"];`],
  jetBridges: [`way(${INSIDE})["aeroway"="jet_bridge"];`],
  controlTowers: [
    `nwr(${INSIDE})["aeroway"~"^(tower|control_tower|aircraft_control)$"];`,
    `nwr(${INSIDE})["service"="aircraft_control"];`,
    `nwr(${INSIDE})["tower:type"="aircraft_control"];`,
  ],
  approachLights: [`node(around.r:${APPROACH_RADIUS_METERS})["navigationaid"="als"];`],
  papis: [`node(${INSIDE})["navigationaid"="papi"];`],
  windsocks: [`node(${INSIDE})["aeroway"="windsock"];`],
  stopways: [`way(around.r:${STOPWAY_RADIUS_METERS})["aeroway"="stopway"];`],
  navaids: [
    `node(around.r:${APPROACH_RADIUS_METERS})["beacon:type"~"ILS"];`,
    `node(around.a:${VOR_RADIUS_METERS})["beacon:type"~"VOR"];`,
  ],
  construction: [
    `wr(${INSIDE})["aeroway"="construction"];`,
    `wr(${INSIDE})["construction:aeroway"];`,
    `wr(${INSIDE})["building"="construction"];`,
    `wr(${INSIDE})["landuse"="construction"];`,
  ],
};

/** Without a boundary, 8 km around a small airfield is its whole town. */
const NEEDS_BOUNDARY: GroundSection[] = ["buildings", "construction"];

/** Undefined when nothing asked for is missing from the pull's first query. */
export function groundQuery(icao: string, sections: GroundSection[], hasBoundary: boolean): string | undefined {
  const inside = hasBoundary ? "area.f" : `around.a:${NO_BOUNDARY_RADIUS_METERS}`;
  const selectors = new Set(
    sections
      .filter((section) => hasBoundary || !NEEDS_BOUNDARY.includes(section))
      .flatMap((section) => SELECTORS[section])
      .map((selector) => selector.replace(INSIDE, inside)),
  );

  if (selectors.size === 0) {
    return undefined;
  }

  return [
    "[out:json][timeout:60];",
    `nwr["aeroway"="aerodrome"]["icao"="${icao}"]->.a;`,
    ...(hasBoundary ? [".a map_to_area->.f;"] : []),
    `way(${inside})["aeroway"="runway"]->.r;`,
    "(",
    ...[...selectors].map((selector) => `  ${selector}`),
    ");",
    "out geom;",
  ].join("\n");
}
