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

describe("runways OpenStreetMap doesn't measure", () => {
  const UNTAGGED = { aeroway: "runway", ref: "09/27" };

  it("reports a runway without a width, and leaves the width out", () => {
    const runways = buildRunways([way({ ...UNTAGGED, length: "3100" }, [THRESHOLD_09, THRESHOLD_27])]);

    expect(runways.map(({ designator, length }) => [designator, length])).toEqual([
      ["09", 3100],
      ["27", 3100],
    ]);
    expect(runways[0]).not.toHaveProperty("width");
    expect(runways[0]).not.toHaveProperty("isLengthMeasured");
  });

  it("measures a missing length over the whole pavement, a displaced threshold included", () => {
    const runways = buildRunways([
      way({ ...UNTAGGED, width: "45" }, [THRESHOLD_09, THRESHOLD_27]),
      way(DISPLACED, [PAVEMENT_START, THRESHOLD_09]),
    ]);

    expect(runways).toHaveLength(2);
    for (const entry of runways) {
      expect(entry).toMatchObject({ length: 3892, isLengthMeasured: true, width: 45 });
    }
  });

  it("joins the pieces of a runway in one line, however they are drawn, and takes the width from any of them", () => {
    const runways = buildRunways([
      way(UNTAGGED, [[0.02, 0], THRESHOLD_27]),
      way({ ...UNTAGGED, width: "46" }, [[0.02, 0], THRESHOLD_09]),
    ]);

    expect(runway("09", runways)).toMatchObject({ coordinates: at(THRESHOLD_09), length: 3336, width: 46 });
    expect(runway("27", runways)).toMatchObject({ coordinates: at(THRESHOLD_27), length: 3336, width: 46 });
  });

  it("doesn't join a piece that turns off or lies over the runway", () => {
    const runways = buildRunways([
      way(UNTAGGED, [THRESHOLD_09, THRESHOLD_27]),
      way(UNTAGGED, [THRESHOLD_27, [0.035, 0.005]]),
      way(UNTAGGED, [THRESHOLD_27, [0.02, 0]]),
    ]);

    expect(runway("27", runways)).toMatchObject({ coordinates: at(THRESHOLD_27), length: 3336 });
  });
});

describe("lengths and widths in feet", () => {
  it("converts a length and a width that name their unit, as San Diego's do", () => {
    const tags = { aeroway: "runway", ref: "09/27", length: "9400 ft", width: "200 ft" };
    const [entry] = buildRunways([way(tags, [PAVEMENT_START, [0.0257, 0]])]);

    expect(entry).toMatchObject({ length: 2865, width: 61 });
    expect(entry).not.toHaveProperty("isLengthMeasured");
  });

  it.each([
    ["9400 ft", 2865],
    ["9400ft", 2865],
    ["9400 feet", 2865],
    ["9400'", 2865],
    ["2865 m", 2865],
    ["2865", 2865],
  ])("reads a length of %s", (length, meters) => {
    const [entry] = buildRunways([way({ aeroway: "runway", ref: "09/27", length }, [PAVEMENT_START, [0.0257, 0]])]);

    expect(entry.length).toBe(meters);
  });

  it("measures the pavement when a bare number can't be metres, as at Los Angeles", () => {
    const tags = { aeroway: "runway", ref: "07L/25R", length: "12091", width: "45" };
    const runways = buildRunways([way(tags, [PAVEMENT_START, THRESHOLD_27])]);

    for (const entry of runways) {
      expect(entry).toMatchObject({ length: 3892, isLengthMeasured: true, width: 45 });
    }
  });

  it("keeps a length somewhat longer than the pavement mapped", () => {
    const [entry] = buildRunways([way({ ...MAIN, length: "4500" }, [THRESHOLD_09, THRESHOLD_27])]);

    expect(entry.length).toBe(4500);
    expect(entry).not.toHaveProperty("isLengthMeasured");
  });
});
