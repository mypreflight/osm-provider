import type { OsmElement, OsmTags } from "../osm.types";
import { type AirportGround, GROUND_SECTIONS, type GroundSection } from "../types";
import { buildGround } from "./ground.transform";
import { at, box, node, type Point, way } from "./osm.fixture";

const SHAPE = box(-0.01, -0.02, 0.05, 0.02).map(at);

/** 09/27 runs along the equator, 3.3 km from west to east. */
const RUNWAY = way({ aeroway: "runway", ref: "09/27", length: "3300", width: "45" }, [
  [0, 0],
  [0.03, 0],
]);

/** Runs north from the runway, so its holding points face south. */
const TAXIWAY_PATH: Point[] = [
  [0.01, 0],
  [0.01, 0.005],
];

function build<S extends GroundSection>(section: S, ...elements: OsmElement[]): AirportGround[S] {
  return buildGround([RUNWAY, ...elements], SHAPE, [section])[section] as AirportGround[S];
}

function taxiway(tags: OsmTags = {}, path = TAXIWAY_PATH): OsmElement {
  return way({ aeroway: "taxiway", ref: "A", ...tags }, path);
}

describe("sections", () => {
  it("builds only what is asked for, and an empty list where OpenStreetMap holds nothing", () => {
    expect(buildGround([RUNWAY], SHAPE, [])).toEqual({});
    expect(buildGround([RUNWAY], SHAPE, ["aprons"])).toEqual({ aprons: [] });
    expect(Object.keys(buildGround([RUNWAY], SHAPE, [...GROUND_SECTIONS]))).toEqual([...GROUND_SECTIONS]);
  });

  it("names every element after its OpenStreetMap one, so a later pull recognises it", () => {
    const element = taxiway();

    expect(build("taxiways", element)[0].id).toBe(`way/${element.id}`);
  });
});

describe("taxiways", () => {
  it("claims nothing OpenStreetMap does not say", () => {
    expect(build("taxiways", way({ aeroway: "taxiway" }, TAXIWAY_PATH))).toMatchObject([
      {
        name: null,
        inUse: true,
        oneWay: false,
        maxWingspan: null,
        maxWingspanTag: null,
        color: null,
        path: TAXIWAY_PATH.map(at),
      },
    ]);
  });

  it("reads a taxilane as a taxiway", () => {
    expect(build("taxiways", taxiway({ aeroway: "taxilane", ref: "TL 40" }))).toMatchObject([
      { name: "TL 40", inUse: true },
    ]);
  });

  it("reads a one-way taxiway", () => {
    expect(build("taxiways", taxiway({ oneway: "yes" }))[0].oneWay).toBe(true);
  });

  it.each([
    ["disused alone", { "disused:aeroway": "taxiway" }],
    ["disused, once a taxilane", { "disused:aeroway": "taxilane" }],
    ["disused and still tagged a taxiway", { aeroway: "taxiway", "disused:aeroway": "taxiway" }],
  ])("reports a taxiway %s as not in use", (_label, tags) => {
    expect(build("taxiways", way(tags, TAXIWAY_PATH))[0].inUse).toBe(false);
  });

  it.each([
    ["36.0", 36],
    ["36,0", 36],
    ["650", 65],
    ["7", null],
    ["wide", null],
  ])("reads the wingspan limit %s as %s", (maxspan, expected) => {
    expect(build("taxiways", taxiway({ maxspan }))[0].maxWingspan).toBe(expected);
  });

  it.each<[OsmTags, number | null, string | null]>([
    [{ maxspan: "36" }, 36, "maxspan"],
    [{ clearance: "65" }, 65, "clearance"],
    [{ clearance: "24,5 m" }, 24.5, "clearance"],
    [{ maxspan: "36", clearance: "65" }, 36, "maxspan"],
    [{ maxspan: "wide", clearance: "65" }, 65, "clearance"],
    [{ clearance: "650" }, null, null],
    [{ clearance: "4.5" }, null, null],
    [{ clearance: "yes" }, null, null],
    [{ width: "23" }, null, null],
  ])("reads the wingspan limit of %j as %s from %s", (tags, maxWingspan, maxWingspanTag) => {
    expect(build("taxiways", taxiway(tags))[0]).toMatchObject({ maxWingspan, maxWingspanTag });
  });

  it.each([
    ["maxspan", "118 ft", 35.9],
    ["clearance", "213 ft", 64.9],
    ["clearance", "118'", 35.9],
  ])("converts a %s of %s to metres, rounded down so it never allows more", (tag, value, expected) => {
    expect(build("taxiways", taxiway({ [tag]: value }))[0].maxWingspan).toBe(expected);
  });

  it.each([
    [{ colour: "orange", ref: "N" }, "orange"],
    [{ ref: "N7 BLUE" }, "blue"],
    [{ colour: "purple" }, null],
  ])("reads the centreline colour of %j as %s", (tags, expected) => {
    expect(build("taxiways", taxiway(tags))[0].color).toBe(expected);
  });

  it("leaves out pavement drawn as an outline and a road over a closed taxiway", () => {
    expect(
      build("taxiways", taxiway({}, box(0.01, 0, 0.02, 0.01)), taxiway({ aeroway: "", highway: "service" })),
    ).toEqual([]);
  });
});

describe("holding points", () => {
  const ON_TAXIWAY: Point = [0.01, 0.001];
  const hold = (tags: OsmTags = {}, point = ON_TAXIWAY) => node({ aeroway: "holding_position", ...tags }, point);

  it.each([
    ["runway", "runway"],
    ["ILS", "ils"],
    ["intermediate", "intermediate"],
    ["", "intermediate"],
  ])("maps the OpenStreetMap type %j to %s", (tagged, expected) => {
    expect(build("holdingPoints", taxiway(), hold({ "holding_position:type": tagged }))[0].type).toBe(expected);
  });

  it("faces the runway whichever way the taxiway is drawn", () => {
    const reversed = taxiway({}, [...TAXIWAY_PATH].reverse());

    expect(build("holdingPoints", taxiway(), hold())[0]).toMatchObject({ taxiway: "A", bearing: 180 });
    expect(build("holdingPoints", reversed, hold())[0].bearing).toBe(180);
  });

  it("believes the mapper's direction on a taxiway parallel to the runway, unless two taxiways meet there", () => {
    const PARALLEL: Point = [0.01, 0.002];
    const parallel = taxiway({}, [[0.005, 0.002], PARALLEL, [0.015, 0.002]]);
    const crossing = taxiway({ ref: "B" }, [PARALLEL, [0.01, 0.005]]);
    const backward = hold({ direction: "backward" }, PARALLEL);

    expect(build("holdingPoints", parallel, hold({ direction: "forward" }, PARALLEL))[0].bearing).toBe(90);
    expect(build("holdingPoints", parallel, backward)[0].bearing).toBe(270);

    const forwardHere = build("holdingPoints", parallel, crossing, hold({ direction: "forward" }, PARALLEL))[0];
    expect(build("holdingPoints", parallel, crossing, backward)[0].bearing).toBe(forwardHere.bearing);
  });

  it("does not believe a direction pointing away from the runway it guards", () => {
    expect(build("holdingPoints", taxiway(), hold({ direction: "forward" }))[0].bearing).toBe(180);
  });

  it("faces through a bend rather than along either side of it", () => {
    const bend = taxiway({}, [[0.009, 0.002], ON_TAXIWAY, [0.01, 0]]);

    expect(build("holdingPoints", bend, hold())[0].bearing).toBeCloseTo(153.4, 1);
  });

  it("borrows the name of a named taxiway beside an unnamed one", () => {
    const unnamed = way({ aeroway: "taxiway" }, TAXIWAY_PATH);
    const beside = taxiway({ ref: "B" }, [
      [0.0102, 0],
      [0.0102, 0.005],
    ]);

    expect(build("holdingPoints", unnamed, beside, hold())[0].taxiway).toBe("B");
  });

  it("leaves out a point off any taxiway, or on one no longer in use", () => {
    expect(build("holdingPoints", taxiway(), hold({}, [0.0102, 0.001]))).toEqual([]);
    expect(build("holdingPoints", taxiway({ "disused:aeroway": "taxiway" }), hold())).toEqual([]);
  });
});

describe("aprons", () => {
  const OUTLINE = box(0.01, 0.005, 0.02, 0.01);

  it.each([
    [{ aeroway: "deicing_pad" }, true],
    [{ aeroway: "apron", name: "De-Icing Pad East" }, true],
    [{ aeroway: "apron", ref: "DP1", note: "Enteisungsfläche" }, true],
    [{ aeroway: "apron", ref: "DP1", note: "Office block" }, false],
    [{ aeroway: "apron", name: "Apron 5" }, false],
  ])("tells whether %j is a de-icing pad: %s", (tags, expected) => {
    expect(build("aprons", way(tags as OsmTags, OUTLINE))[0].isDeicingPad).toBe(expected);
  });

  it("keeps every part of an apron mapped as a multipolygon", () => {
    const member = (ring: Point[]) => ({
      type: "way" as const,
      ref: 1,
      role: "outer",
      geometry: ring.map(([lon, lat]) => ({ lon, lat })),
    });
    const relation: OsmElement = {
      type: "relation",
      id: 9,
      tags: { aeroway: "apron" },
      members: [member(OUTLINE), member(box(0.03, 0.005, 0.031, 0.006))],
    };

    expect(build("aprons", relation)).toMatchObject([{ id: "relation/9", outlines: [{}, {}] }]);
  });
});

describe("buildings", () => {
  const FOOTPRINT = box(0.01, 0.005, 0.011, 0.006);

  it.each([
    [{ building: "hangar" }, "hangar"],
    [{ aeroway: "hangar" }, "hangar"],
    [{ building: "warehouse" }, "cargo"],
    [{ building: "yes", amenity: "fire_station" }, "fire-station"],
    [{ aeroway: "terminal", building: "transportation" }, "terminal"],
    [{ aeroway: "terminal" }, "terminal"],
    [{ building: "office" }, "other"],
  ])("sorts %j as %s", (tags, expected) => {
    expect(build("buildings", way(tags as OsmTags, FOOTPRINT))[0].type).toBe(expected);
  });

  it.each([
    ["a shed", way({ building: "yes" }, box(0.01, 0.005, 0.01005, 0.00505))],
    ["one outside the boundary", way({ building: "yes" }, box(0.06, 0.005, 0.061, 0.006))],
    ["a building site", way({ building: "construction" }, FOOTPRINT)],
    ["a terminal being built", way({ aeroway: "terminal", building: "construction" }, FOOTPRINT)],
  ])("leaves out %s", (_label, element) => {
    expect(build("buildings", element)).toEqual([]);
  });

  it("leaves out the part of a terminal mapped as a building, and keeps one beside it", () => {
    const terminal = way({ aeroway: "terminal", ref: "T1" }, box(0.01, 0.005, 0.02, 0.01));
    const beside = way({ building: "office" }, box(0.0199, 0.005, 0.021, 0.006));

    expect(build("buildings", terminal, way({ building: "yes" }, FOOTPRINT), beside)).toMatchObject([
      { id: `way/${terminal.id}` },
      { id: `way/${beside.id}` },
    ]);
  });
});

describe("control towers", () => {
  it("counts a tower mapped as a point and as its building once", () => {
    const tower = node({ aeroway: "tower" }, [0.0105, 0.0055]);
    const building = way({ building: "yes", service: "aircraft_control" }, box(0.01, 0.005, 0.011, 0.006));

    expect(build("controlTowers", tower, building)).toMatchObject([{ id: `node/${tower.id}` }]);
    expect(build("controlTowers", building)).toHaveLength(1);
  });

  it("leaves out an area control centre", () => {
    const centre = node({ aeroway: "aircraft_control", aircraft_control: "area_control" }, [0.01, 0.005]);

    expect(build("controlTowers", centre)).toEqual([]);
  });
});

describe("lights and signs", () => {
  it("tells red approach lights from white ones", () => {
    const light = (tags: OsmTags) => node({ aeroway: "navigationaid", navigationaid: "als", ...tags }, [-0.002, 0]);

    expect(build("approachLights", light({ "light:colour": "red" }), light({})).map(({ color }) => color)).toEqual([
      "red",
      "white",
    ]);
  });

  it("gives a PAPI to the runway end it stands beside", () => {
    const papi = (point: Point) => node({ aeroway: "navigationaid", navigationaid: "papi" }, point);

    expect(build("papis", papi([0.003, 0.0005]), papi([0.027, -0.0005])).map(({ runway }) => runway)).toEqual([
      "09",
      "27",
    ]);
    expect(build("papis", papi([0.015, 0.0005]), papi([0.003, 0.002]))).toEqual([]);
  });

  it("reports windsocks and stand lines where they are", () => {
    const line = way({ aeroway: "parking_position", ref: "12" }, TAXIWAY_PATH);

    expect(build("windsocks", node({ aeroway: "windsock" }, [0.004, 0.001]))).toMatchObject([
      { coordinates: at([0.004, 0.001]) },
    ]);
    expect(build("standLines", line)).toMatchObject([{ name: "12", path: TAXIWAY_PATH.map(at) }]);
  });

  it("tells the arm of a jet bridge from its fixed part", () => {
    const bridge = (tags: OsmTags) => way({ aeroway: "jet_bridge", ...tags }, TAXIWAY_PATH);

    expect(
      build("jetBridges", bridge({ "bridge:movable": "yes" }), bridge({ "bridge:movable": "no" }), bridge({})).map(
        ({ isMovable }) => isMovable,
      ),
    ).toEqual([true, false, false]);
  });
});

describe("stopways", () => {
  it("runs away from the runway, under the direction that rolls onto it", () => {
    const stopway = way({ aeroway: "stopway", width: "60" }, [
      [0.031, 0],
      [0.03, 0],
    ]);

    expect(build("stopways", stopway)).toMatchObject([
      { runway: "09", width: 45, path: [at([0.03, 0]), at([0.031, 0])] },
    ]);
  });

  it("names no direction behind the start of a one-way runway", () => {
    const oneWay = way({ aeroway: "runway", ref: "18", length: "3300", width: "45" }, [
      [0, 0.03],
      [0, 0],
    ]);
    const stopway = way({ aeroway: "stopway" }, [
      [0, 0.03],
      [0, 0.031],
    ]);

    expect(buildGround([oneWay, stopway], undefined, ["stopways"]).stopways).toMatchObject([{ runway: null }]);
  });

  it("says nothing about the width when neither it nor the runway has one", () => {
    const runway = way({ aeroway: "runway", ref: "09/27" }, [
      [0, 0],
      [0.03, 0],
    ]);
    const stopway = way({ aeroway: "stopway" }, [
      [0.03, 0],
      [0.031, 0],
    ]);

    expect(buildGround([runway, stopway], undefined, ["stopways"]).stopways).toMatchObject([
      { runway: "09", width: null },
    ]);
  });

  it("leaves out one that continues no runway here", () => {
    expect(
      build(
        "stopways",
        way({ aeroway: "stopway" }, [
          [0.04, 0.01],
          [0.041, 0.01],
        ]),
      ),
    ).toEqual([]);
  });
});

describe("navaids", () => {
  const beacon = (tags: OsmTags, point: Point) => node({ airmark: "beacon", ...tags }, point);

  it("gives a localizer to the runway it leads to, from past its far end", () => {
    const localizer = beacon(
      { "beacon:type": "ILS;DME", localizer: "yes", "beacon:code": "IABC", "beacon:frequency": "110.9" },
      [0.032, 0],
    );

    expect(build("navaids", localizer)).toMatchObject([
      { type: "localizer", runway: "09", code: "IABC", frequency: "110.9", name: null },
    ]);
  });

  it("gives a glide slope antenna to the runway it stands beside", () => {
    expect(build("navaids", beacon({ "beacon:type": "ILS", glideslope: "yes" }, [0.003, 0.001]))).toMatchObject([
      { type: "glideslope", runway: "09" },
    ]);
  });

  it("leaves out an ILS antenna of a neighbouring airport", () => {
    expect(build("navaids", beacon({ "beacon:type": "ILS", localizer: "yes" }, [0.032, 0.01]))).toEqual([]);
  });

  it.each([
    ["VORTAC", "vortac"],
    ["DVOR/DME", "vor-dme"],
    ["VOR", "vor"],
  ])("maps the beacon %s to %s, serving no runway", (tagged, expected) => {
    expect(build("navaids", beacon({ "beacon:type": tagged }, [0.04, 0.01]))).toMatchObject([
      { type: expected, runway: null },
    ]);
  });

  it("leaves out an NDB", () => {
    expect(build("navaids", beacon({ "beacon:type": "NDB" }, [0.04, 0.01]))).toEqual([]);
  });
});

describe("construction", () => {
  const SITE = box(0.01, 0.005, 0.02, 0.01);

  it.each([
    ["area", { aeroway: "construction", construction: "apron" }, SITE],
    ["area", { landuse: "construction" }, SITE],
    ["building", { building: "construction", "construction:aeroway": "terminal" }, SITE],
    ["taxiway", { aeroway: "construction", construction: "taxiway" }, TAXIWAY_PATH],
  ])("reports a %s from %j", (type, tags, path) => {
    expect(build("construction", way(tags as OsmTags, path))).toMatchObject([{ type, paths: [path.map(at)] }]);
  });

  it("leaves out a site outside the boundary", () => {
    expect(build("construction", way({ landuse: "construction" }, box(0.06, 0, 0.07, 0.01)))).toEqual([]);
  });
});
