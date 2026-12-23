import type { AirportRunway } from "../types";
import { at, type Point, way } from "./osm.fixture";
import { buildRunwayEnds, buildRunways } from "./runway.transform";

const THRESHOLD_09: Point = [0.005, 0];
const THRESHOLD_27: Point = [0.035, 0];
const PAVEMENT_START: Point = [0, 0];

const MAIN = { aeroway: "runway", ref: "09/27", length: "3900", width: "45" };
const DISPLACED = { aeroway: "runway", ref: "09/27", runway: "displaced_threshold", width: "45" };

function runway(designator: string, runways: AirportRunway[]): AirportRunway | undefined {
  return runways.find((entry) => entry.designator === designator);
}

describe("displaced thresholds", () => {
  it("reports the pavement before the threshold on the direction that lands past it", () => {
    const runways = buildRunways([
      way(MAIN, [THRESHOLD_09, THRESHOLD_27]),
      way(DISPLACED, [PAVEMENT_START, THRESHOLD_09]),
    ]);

    expect(runway("09", runways)).toMatchObject({
      coordinates: at(THRESHOLD_09),
      displacedThreshold: { length: 556, runwayStart: at(PAVEMENT_START) },
    });
    expect(runway("27", runways)?.displacedThreshold).toBeUndefined();
  });

  it("finds the same threshold whichever way the piece is drawn and whichever comes first", () => {
    const runways = buildRunways([
      way(DISPLACED, [THRESHOLD_09, PAVEMENT_START]),
      way(MAIN, [THRESHOLD_09, THRESHOLD_27]),
    ]);

    expect(runway("09", runways)).toMatchObject({
      length: 3900,
      displacedThreshold: { length: 556, runwayStart: at(PAVEMENT_START) },
    });
  });

  it("takes the longest piece for the runway when all of them are tagged displaced", () => {
    const runways = buildRunways([
      way({ ...DISPLACED, length: "3900" }, [PAVEMENT_START, THRESHOLD_09]),
      way({ ...DISPLACED, length: "3900" }, [THRESHOLD_09, THRESHOLD_27]),
    ]);

    expect(runway("09", runways)).toMatchObject({
      coordinates: at(THRESHOLD_09),
      displacedThreshold: { runwayStart: at(PAVEMENT_START) },
    });
    expect(runway("27", runways)).toMatchObject({ coordinates: at(THRESHOLD_27) });
    expect(runway("27", runways)?.displacedThreshold).toBeUndefined();
  });

  it("ignores a displaced piece that does not start at the threshold, or belongs to another runway", () => {
    const runways = buildRunways([
      way(MAIN, [THRESHOLD_09, THRESHOLD_27]),
      way(DISPLACED, [PAVEMENT_START, [0.004, 0]]),
      way({ ...DISPLACED, ref: "18/36" }, [THRESHOLD_09, [0.005, 0.005]]),
    ]);

    expect(runway("09", runways)?.displacedThreshold).toBeUndefined();
  });
});

describe("buildRunwayEnds", () => {
  it("starts and stops at the edges of the pavement, past a displaced threshold", () => {
    const ends = buildRunwayEnds([
      way(MAIN, [THRESHOLD_09, THRESHOLD_27]),
      way(DISPLACED, [PAVEMENT_START, THRESHOLD_09]),
    ]);

    expect(ends.map(({ start, stop }) => [start, stop])).toEqual([
      [at(PAVEMENT_START), at(THRESHOLD_27)],
      [at(THRESHOLD_27), at(PAVEMENT_START)],
    ]);
  });
});
