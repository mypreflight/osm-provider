import type { OsmElement } from "../osm.types";
import type { Coordinates } from "../types";
import { at, node, type Point, way } from "./osm.fixture";
import { locateStands } from "./stand.transform";

const TAXIWAY = way({ aeroway: "taxiway", ref: "A" }, [
  [0, 0],
  [0.01, 0],
]);

const FAR_TAXIWAY = way({ aeroway: "taxiway", ref: "B" }, [
  [0, 0.002],
  [0.01, 0.002],
]);

function stand(ref: string, geometry: Point[]): OsmElement {
  return way({ aeroway: "parking_position", ref }, geometry);
}

function positionOf(name: string, elements: OsmElement[]): Coordinates | undefined {
  return locateStands(elements).find((position) => position.name === name)?.coordinates;
}

describe("locateStands", () => {
  const ON_TAXIWAY: Point = [0.005, 0];
  const STOP: Point = [0.005, 0.001];

  it("takes the end of the line away from the taxiway, whichever way it is drawn", () => {
    expect(positionOf("14", [TAXIWAY, stand("14", [ON_TAXIWAY, STOP])])).toEqual(at(STOP));
    expect(positionOf("14", [TAXIWAY, stand("14", [STOP, ON_TAXIWAY])])).toEqual(at(STOP));
  });

  it("finds a taxiway the line meets between two of its points", () => {
    expect(positionOf("14", [stand("14", [STOP, [0.0033, 0.00005]]), TAXIWAY])).toEqual(at(STOP));
  });

  it("stops at the terminal, not on the taxilane, whichever way the line is drawn", () => {
    const taxilane = way({ aeroway: "taxilane", ref: "AA" }, [
      [0, 0],
      [0.01, 0],
    ]);

    expect(positionOf("A11", [taxilane, stand("A11", [STOP, ON_TAXIWAY])])).toEqual(at(STOP));
  });

  it("takes a line two stands share for where they join, not for a stand", () => {
    const joint: Point = [0.005, 0.0004];
    const other: Point = [0.005, -0.001];
    const elements = [
      stand("F04;H41", [[0.005, -0.0004], joint]),
      stand("F04", [STOP, joint]),
      stand("H41", [other, [0.005, -0.0004]]),
    ];

    expect(locateStands(elements)).toEqual([
      { name: "F04", coordinates: at(STOP) },
      { name: "H41", coordinates: at(other) },
    ]);
  });

  it("keeps a stand with two names when neither is mapped on its own", () => {
    expect(positionOf("Y01;Y02", [TAXIWAY, stand("Y01;Y02", [ON_TAXIWAY, STOP])])).toEqual(at(STOP));
  });

  it("passes over the joint of two lines of one stand", () => {
    const joint: Point = [0.005, 0.0005];
    const lines = [stand("14", [ON_TAXIWAY, joint]), stand("14", [[0.004, 0], joint, STOP])];

    expect(positionOf("14", [TAXIWAY, ...lines])).toEqual(at(STOP));
  });

  it("stops halfway along a line taxied through", () => {
    expect(positionOf("41", [TAXIWAY, FAR_TAXIWAY, stand("41", [ON_TAXIWAY, [0.005, 0.002]])])).toEqual(at(STOP));
  });

  it("stops where the two halves of a line taxied through meet", () => {
    const halves = [stand("41", [ON_TAXIWAY, STOP]), stand("41", [STOP, [0.005, 0.002]])];

    expect(positionOf("41", [TAXIWAY, FAR_TAXIWAY, ...halves])).toEqual(at(STOP));
  });

  it("trusts a mapped stop over any line", () => {
    const mapped: Point = [0.005, 0.0008];
    const elements = [
      TAXIWAY,
      stand("41", [ON_TAXIWAY, STOP]),
      node({ aeroway: "parking_position", ref: "41" }, mapped),
    ];

    expect(positionOf("41", elements)).toEqual(at(mapped));
  });

  it("keeps one position per stand and none for a line without a name", () => {
    const elements = [stand("14", [ON_TAXIWAY, STOP]), stand("14", [STOP, ON_TAXIWAY]), stand(" ", [ON_TAXIWAY, STOP])];

    expect(locateStands([TAXIWAY, ...elements])).toHaveLength(1);
  });
});
