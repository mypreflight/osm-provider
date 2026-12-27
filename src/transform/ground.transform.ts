import {
  type BoxedPath,
  boxedPath,
  coveredShare,
  haversineMeters,
  initialBearing,
  isClosed,
  nearestPath,
  offsetFrom,
  pointAtDistance,
  pointInRing,
  polygonCentroid,
  ringAreaSquareMeters,
} from "../geo";
import type { OsmElement, OsmTags } from "../osm.types";
import {
  type AirportGround,
  type ApproachLight,
  type Apron,
  type Building,
  type BuildingType,
  type Construction,
  type ConstructionType,
  type ControlTower,
  type Coordinates,
  type GroundSection,
  type HoldingPoint,
  type HoldingPointType,
  type JetBridge,
  type MappedPoint,
  type Navaid,
  type NavaidType,
  type Papi,
  type StandLine,
  type Stopway,
  TAXIWAY_COLORS,
  type Taxiway,
  type Windsock,
  type WingspanTag,
} from "../types";
import {
  elementRing,
  elementRings,
  englishName,
  IN_FEET,
  isTaxiway,
  METERS_PER_FOOT,
  nodeLocation,
  toMeters,
  toNumber,
} from "./element";
import { buildRunwayEnds, type RunwayEnd } from "./runway.transform";
import { standName } from "./stand.transform";

/** No aircraft is narrower or wider than this, so a tag beyond it was mistyped. */
const WINGSPAN_RANGE_METERS = [10, 100] as const;

const WINGSPAN_TAGS: WingspanTag[] = ["maxspan", "clearance"];

const HOLDING_POINT_ON_TAXIWAY_METERS = 5;
const HOLDING_POINT_NAMED_WITHIN_METERS = 30;
const HOLDING_POINT_LOOK_METERS = 15;
/** Less than this between looking one way and the other, and the taxiway runs along the runway. */
const HOLDING_POINT_CLOSER_METERS = 5;

const SMALLEST_BUILDING_SQUARE_METERS = 120;
export const LARGEST_TERMINAL_SHARE = 0.5;

/** A PAPI stands beside the touchdown zone, abeam the aiming point. */
const PAPI_AHEAD_METERS = [100, 800] as const;
const PAPI_ASIDE_METERS = 150;

/** A localizer stands on the centreline, a glide slope antenna beside it. */
const ILS_ASIDE_METERS = 300;
const LOCALIZER_PAST_END_METERS = 1500;

const STOPWAY_JOINED_WITHIN_METERS = 60;

const FAR_METERS = 20_000;

const DEICING_WORDS =
  /\bde[-\s]?ic(e|ing)\b|enteisung|odladzani|odlądzani|odmrażani|d[ée]givrage|deshielo|sghiacciamento|\bavisn?ing\b|jäänpoisto/i;

interface GroundContext {
  elements: OsmElement[];
  shape: Coordinates[] | undefined;
  runwayEnds: RunwayEnd[];
}

export function osmId(element: OsmElement): string {
  return `${element.type}/${element.id}`;
}

function tagsOf(element: OsmElement): OsmTags {
  return element.tags ?? {};
}

function refOf(element: OsmElement): string | null {
  return tagsOf(element).ref?.trim() || null;
}

function nameOf(element: OsmElement): string | null {
  return englishName(tagsOf(element)) || refOf(element);
}

function isWithin(value: number, [from, to]: readonly [number, number]): boolean {
  return value >= from && value <= to;
}

function pathOf(element: OsmElement): Coordinates[] {
  return element.type === "way" ? (elementRing(element) ?? []) : [];
}

function mappedPoints(elements: OsmElement[]): MappedPoint[] {
  return elements.flatMap((element) => {
    const coordinates = nodeLocation(element);

    return coordinates ? [{ id: osmId(element), coordinates }] : [];
  });
}

/** `36.0` and `36,0` both occur in Frankfurt, and so does `650` for 65 metres. */
function wingspanFrom(tag: WingspanTag, value: string | undefined): number | null {
  const tagged = toNumber(value?.replace(",", "."));

  if (tagged === undefined || value === undefined) {
    return null;
  }

  if (IN_FEET.test(value.replace(",", "."))) {
    return withinWingspanRange(Math.floor(tagged * METERS_PER_FOOT * 10) / 10);
  }

  // The missing decimal point is only known from `maxspan`. In `clearance` a large number may mean something else.
  return withinWingspanRange(tag === "maxspan" && tagged > WINGSPAN_RANGE_METERS[1] ? tagged / 10 : tagged);
}

function withinWingspanRange(meters: number): number | null {
  return isWithin(meters, WINGSPAN_RANGE_METERS) ? meters : null;
}

/** `clearance` is what the OSM wiki documents, `maxspan` what Frankfurt uses. The first one that can be read counts. */
function wingspanLimitOf(tags: OsmTags): Pick<Taxiway, "maxWingspan" | "maxWingspanTag"> {
  for (const tag of WINGSPAN_TAGS) {
    const maxWingspan = wingspanFrom(tag, tags[tag]);

    if (maxWingspan !== null) {
      return { maxWingspan, maxWingspanTag: tag };
    }
  }

  return { maxWingspan: null, maxWingspanTag: null };
}

function buildTaxiway(element: OsmElement): Taxiway | undefined {
  const tags = tagsOf(element);
  const isDisused = isTaxiway(tags["disused:aeroway"]);
  const path = pathOf(element);

  // A closed loop is the outline of the pavement, and a highway is a road over a closed taxiway.
  if ((!isTaxiway(tags.aeroway) && !isDisused) || tags.highway || path.length < 2 || isClosed(path)) {
    return undefined;
  }

  const name = refOf(element);
  const colorText = `${tags.colour ?? ""} ${name ?? ""}`.toLowerCase();

  return {
    id: osmId(element),
    name,
    inUse: !isDisused,
    oneWay: tags.oneway === "yes",
    ...wingspanLimitOf(tags),
    color: TAXIWAY_COLORS.find((color) => colorText.includes(color)) ?? null,
    path,
  };
}

function buildTaxiways({ elements }: GroundContext): Taxiway[] {
  return elements.flatMap((element) => buildTaxiway(element) ?? []);
}

function holdingPointType(tags: OsmTags): HoldingPointType {
  const type = tags["holding_position:type"]?.toLowerCase();

  return type === "runway" || type === "ils" ? type : "intermediate";
}

function isSamePoint(a: Coordinates, b: Coordinates): boolean {
  return a.longitude === b.longitude && a.latitude === b.latitude;
}

/** Which way a taxiway runs at a point, through the bend when the point stands on one. */
function bearingAt(path: Coordinates[], point: Coordinates): number | undefined {
  const index = path.findIndex((entry) => isSamePoint(entry, point));

  return index > 0 && index < path.length - 1 ? initialBearing(path[index - 1], path[index + 1]) : undefined;
}

/**
 * Which way an aircraft held here faces: toward the runway it is kept off. On a
 * taxiway parallel to the runway neither way leads there, and the mapper's
 * `direction` decides, relative to the taxiway's own. It doesn't decide more,
 * because in Frankfurt it points away from the runway on several holding points
 * 90 m from it.
 */
function facingBearing(element: OsmElement, along: number, ways: number, runways: BoxedPath[]): number {
  const point = nodeLocation(element);
  const opposite = (along + 180) % 360;
  const distanceToRunway = (bearing: number): number =>
    (point && nearestPath(pointAtDistance(point, bearing, HOLDING_POINT_LOOK_METERS), runways, FAR_METERS)?.distance) ??
    FAR_METERS;
  const closerAlong = distanceToRunway(opposite) - distanceToRunway(along);

  if (Math.abs(closerAlong) < HOLDING_POINT_CLOSER_METERS && ways === 1) {
    if (tagsOf(element).direction === "forward") return along;
    if (tagsOf(element).direction === "backward") return opposite;
  }

  return closerAlong < 0 ? opposite : along;
}

function buildHoldingPoints(context: GroundContext): HoldingPoint[] {
  const taxiways = buildTaxiways(context);
  const paths = taxiways.map(({ path }) => boxedPath(path));
  const named = taxiways.filter(({ name, inUse }) => name !== null && inUse);
  const namedPaths = named.map(({ path }) => boxedPath(path));
  const runways = context.runwayEnds.map(({ start, stop }) => boxedPath([start, stop]));

  return context.elements.flatMap((element) => {
    const tags = tagsOf(element);
    const coordinates = nodeLocation(element);

    if (tags.aeroway !== "holding_position" || !coordinates) return [];

    const on = nearestPath(coordinates, paths, HOLDING_POINT_ON_TAXIWAY_METERS);

    if (!on || !taxiways[on.index].inUse) return [];

    const path = taxiways[on.index].path;
    const along = bearingAt(path, coordinates) ?? on.bearing;
    const ways = taxiways.filter((taxiway) => taxiway.path.some((entry) => isSamePoint(entry, coordinates))).length;
    const nearestNamed = nearestPath(coordinates, namedPaths, HOLDING_POINT_NAMED_WITHIN_METERS);

    return [
      {
        id: osmId(element),
        type: holdingPointType(tags),
        name: refOf(element),
        taxiway: taxiways[on.index].name ?? (nearestNamed ? named[nearestNamed.index].name : null),
        bearing: Math.round(facingBearing(element, along, ways, runways) * 10) / 10,
        coordinates,
      },
    ];
  });
}

function buildStandLines({ elements }: GroundContext): StandLine[] {
  return elements
    .filter((element) => tagsOf(element).aeroway === "parking_position" && pathOf(element).length >= 2)
    .map((element) => ({ id: osmId(element), name: standName(element) || null, path: pathOf(element) }));
}

function areaRings(element: OsmElement): Coordinates[][] {
  return elementRings(element).filter((ring) => ring.length >= 4 && isClosed(ring));
}

function buildAprons({ elements }: GroundContext): Apron[] {
  return elements.flatMap((element) => {
    const tags = tagsOf(element);
    const outlines = areaRings(element);

    if (!["apron", "deicing_pad"].includes(tags.aeroway) || outlines.length === 0) return [];

    const texts = [tags.name, tags["name:en"], tags.ref, tags.note, tags.description];

    return [
      {
        id: osmId(element),
        name: nameOf(element),
        isDeicingPad: tags.aeroway === "deicing_pad" || texts.some((text) => DEICING_WORDS.test(text ?? "")),
        outlines,
      },
    ];
  });
}

function buildingType(tags: OsmTags): BuildingType {
  if (tags.aeroway === "terminal") return "terminal";
  if (tags.amenity === "fire_station" || tags.building === "fire_station") return "fire-station";
  if (tags.aeroway === "hangar" || tags.building === "hangar") return "hangar";
  if (tags.building === "warehouse") return "cargo";

  return "other";
}

function isTerminal(element: OsmElement): boolean {
  return tagsOf(element).aeroway === "terminal";
}

function isBuilding(tags: OsmTags): boolean {
  return ["hangar", "terminal"].includes(tags.aeroway) || (tags.building ?? "no") !== "no";
}

/**
 * A building that mostly stands on a terminal is a part of it. Every mapped terminal is reported here as well;
 * `assembleAirportData` leaves only those that did not become a record.
 */
function buildBuildings({ elements, shape }: GroundContext): Building[] {
  const terminals = elements.filter(isTerminal).flatMap(areaRings);

  return elements.flatMap((element) => {
    const tags = tagsOf(element);

    if (!isBuilding(tags) || tags.building === "construction") return [];

    const outlines = areaRings(element);
    const largest = outlines[0];

    if (!largest || ringAreaSquareMeters(largest) < SMALLEST_BUILDING_SQUARE_METERS) return [];
    if (shape && !pointInRing(polygonCentroid(largest), shape)) return [];
    if (!isTerminal(element) && coveredShare(largest, terminals) > LARGEST_TERMINAL_SHARE) return [];

    return [{ id: osmId(element), name: nameOf(element), type: buildingType(tags), outlines }];
  });
}

function buildJetBridges({ elements }: GroundContext): JetBridge[] {
  return elements
    .filter((element) => tagsOf(element).aeroway === "jet_bridge" && pathOf(element).length >= 2)
    .map((element) => ({
      id: osmId(element),
      isMovable: tagsOf(element)["bridge:movable"] === "yes",
      path: pathOf(element),
    }));
}

function isControlTower(tags: OsmTags): boolean {
  // An area control centre is an office block, wherever it happens to stand.
  if (tags.aircraft_control === "area_control") return false;

  return (
    ["tower", "control_tower", "aircraft_control"].includes(tags.aeroway) ||
    tags.service === "aircraft_control" ||
    tags["tower:type"] === "aircraft_control"
  );
}

/** A tower mapped as a point and as a building with the same name is one tower. */
function buildControlTowers({ elements }: GroundContext): ControlTower[] {
  const towers = elements.filter((element) => isControlTower(tagsOf(element)));
  const points = towers.filter((element) => element.type === "node");
  const buildings = towers.filter(
    (element) =>
      element.type !== "node" &&
      !points.some((point) => areaRings(element).some((ring) => pointInRing(nodeLocation(point) ?? ring[0], ring))),
  );

  return [...points, ...buildings].flatMap((element) => {
    const ring = elementRing(element);
    const coordinates = nodeLocation(element) ?? (ring && polygonCentroid(ring));

    return coordinates ? [{ id: osmId(element), name: nameOf(element), coordinates }] : [];
  });
}

function buildApproachLights({ elements }: GroundContext): ApproachLight[] {
  return elements.flatMap((element) => {
    const tags = tagsOf(element);

    if (tags.navigationaid !== "als") return [];

    return mappedPoints([element]).map((point) => ({
      ...point,
      color: tags["light:colour"] === "red" ? ("red" as const) : ("white" as const),
    }));
  });
}

function buildPapis({ elements, runwayEnds }: GroundContext): Papi[] {
  return mappedPoints(elements.filter((element) => tagsOf(element).navigationaid === "papi")).flatMap((point) => {
    const [nearest] = runwayEnds
      .map(({ runway, bearing }) => ({ runway, offset: offsetFrom(runway.coordinates, bearing, point.coordinates) }))
      .filter(({ offset }) => isWithin(offset.ahead, PAPI_AHEAD_METERS) && Math.abs(offset.right) <= PAPI_ASIDE_METERS)
      .sort((a, b) => Math.abs(a.offset.right) - Math.abs(b.offset.right));

    return nearest ? [{ ...point, runway: nearest.runway.designator }] : [];
  });
}

function buildWindsocks({ elements }: GroundContext): Windsock[] {
  return mappedPoints(elements.filter((element) => tagsOf(element).aeroway === "windsock"));
}

/** Frankfurt's runway 18 has a stopway behind its start too, where no other direction rolls out. */
function buildStopways({ elements, runwayEnds }: GroundContext): Stopway[] {
  const pavementEnds = [
    ...runwayEnds.map(({ runway, stop }) => ({ runway, end: stop, designator: runway.designator })),
    ...runwayEnds.map(({ runway, start }) => ({ runway, end: start, designator: null })),
  ];

  return elements.flatMap((element) => {
    const path = pathOf(element);

    if (tagsOf(element).aeroway !== "stopway" || path.length < 2 || isClosed(path)) return [];

    const [nearest] = pavementEnds
      .flatMap((pavementEnd) => [
        { ...pavementEnd, path, distance: haversineMeters(pavementEnd.end, path[0]) },
        {
          ...pavementEnd,
          path: [...path].reverse(),
          distance: haversineMeters(pavementEnd.end, path[path.length - 1]),
        },
      ])
      .sort((a, b) => a.distance - b.distance);

    if (!nearest || nearest.distance > STOPWAY_JOINED_WITHIN_METERS) return [];

    const widths = [toMeters(tagsOf(element).width), nearest.runway.width].filter((value) => value !== undefined);
    const width = widths.length > 0 ? Math.min(...widths) : null;

    return [{ id: osmId(element), runway: nearest.designator, width, path: nearest.path }];
  });
}

function navaidType(tags: OsmTags): NavaidType | undefined {
  const type = tags["beacon:type"]?.toUpperCase() ?? "";

  if (tags.localizer === "yes") return "localizer";
  if (tags.glideslope === "yes") return "glideslope";
  if (type.includes("VORTAC")) return "vortac";
  if (type.includes("VOR")) return type.includes("DME") ? "vor-dme" : "vor";

  return undefined;
}

/** A localizer stands past the far end of the runway it leads to, a glide slope antenna beside its touchdown zone. */
function servedRunway(type: NavaidType, coordinates: Coordinates, runwayEnds: RunwayEnd[]): string | undefined {
  const [nearest] = runwayEnds
    .map(({ runway, bearing, stop }) => ({
      runway,
      offset: offsetFrom(runway.coordinates, bearing, coordinates),
      length: haversineMeters(runway.coordinates, stop),
    }))
    .filter(({ offset, length }) =>
      type === "localizer"
        ? isWithin(offset.ahead, [length / 2, length + LOCALIZER_PAST_END_METERS])
        : isWithin(offset.ahead, [0, length / 2]),
    )
    .filter(({ offset }) => Math.abs(offset.right) <= ILS_ASIDE_METERS)
    .sort((a, b) => Math.abs(a.offset.right) - Math.abs(b.offset.right));

  return nearest?.runway.designator;
}

function buildNavaids({ elements, runwayEnds }: GroundContext): Navaid[] {
  return elements.flatMap((element) => {
    const tags = tagsOf(element);
    const type = navaidType(tags);
    const [point] = mappedPoints([element]);

    if (!type || !point) return [];

    const isIls = type === "localizer" || type === "glideslope";
    const runway = isIls ? servedRunway(type, point.coordinates, runwayEnds) : null;

    // An ILS antenna that serves none of these runways belongs to a neighbouring airport.
    if (runway === undefined) return [];

    return [
      {
        ...point,
        type,
        name: englishName(tags) || null,
        code: tags["beacon:code"]?.trim() || null,
        frequency: tags["beacon:frequency"]?.trim() || null,
        runway,
      },
    ];
  });
}

function constructionType(tags: OsmTags): ConstructionType | undefined {
  if (tags.building === "construction") return "building";
  if (isTaxiway(tags["construction:aeroway"] ?? tags.construction)) return "taxiway";
  if (tags.aeroway === "construction" || tags["construction:aeroway"] || tags.landuse === "construction") return "area";

  return undefined;
}

function buildConstruction({ elements, shape }: GroundContext): Construction[] {
  return elements.flatMap((element) => {
    const type = constructionType(tagsOf(element));

    if (!type) return [];

    const paths = type === "taxiway" ? [pathOf(element)].filter((path) => path.length >= 2) : areaRings(element);

    if (paths.length === 0 || (shape && type !== "taxiway" && !pointInRing(polygonCentroid(paths[0]), shape))) {
      return [];
    }

    return [{ id: osmId(element), type, name: nameOf(element), paths }];
  });
}

const BUILDERS: { [S in GroundSection]: (context: GroundContext) => AirportGround[S] } = {
  taxiways: buildTaxiways,
  holdingPoints: buildHoldingPoints,
  standLines: buildStandLines,
  aprons: buildAprons,
  buildings: buildBuildings,
  jetBridges: buildJetBridges,
  controlTowers: buildControlTowers,
  approachLights: buildApproachLights,
  papis: buildPapis,
  windsocks: buildWindsocks,
  stopways: buildStopways,
  navaids: buildNavaids,
  construction: buildConstruction,
};

/** The ground detail a chart draws, built only for the sections asked for. */
export function buildGround(
  elements: OsmElement[],
  shape: Coordinates[] | undefined,
  sections: GroundSection[],
): Partial<AirportGround> {
  if (sections.length === 0) {
    return {};
  }

  const context: GroundContext = { elements, shape, runwayEnds: buildRunwayEnds(elements) };

  return Object.fromEntries(sections.map((section) => [section, BUILDERS[section](context)]));
}
