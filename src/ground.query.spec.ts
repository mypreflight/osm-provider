import { groundQuery } from "./ground.query";
import { GROUND_SECTIONS } from "./types";

describe("groundQuery", () => {
  it("asks only for the sections named", () => {
    const query = groundQuery("EDDF", ["windsocks"], true);

    expect(query).toContain('node(area.f)["aeroway"="windsock"];');
    expect(query).not.toContain("building");
  });

  it("is not needed for stand lines, which the first query already holds", () => {
    expect(groundQuery("EDDF", ["standLines"], true)).toBeUndefined();
    expect(groundQuery("EDDF", [], true)).toBeUndefined();
  });

  it.each([
    ["approachLights", '["navigationaid"="als"]'],
    ["stopways", '["aeroway"="stopway"]'],
    ["navaids", '["beacon:type"~"ILS"]'],
  ] as const)("looks for %s around the runways, because they stand outside the boundary too", (section, tag) => {
    const line = groundQuery("EDDF", [section], true)
      ?.split("\n")
      .find((entry) => entry.includes(tag));

    expect(line).toContain("(around.r:");
  });

  it("asks for a selector two sections share once", () => {
    const query = groundQuery("EDDF", ["taxiways", "holdingPoints"], true) ?? "";

    expect(query.split('["disused:aeroway"~"^(taxiway|taxilane)$"]')).toHaveLength(2);
  });

  it("never asks for every light and sign, which are ten thousand nodes in Frankfurt", () => {
    expect(groundQuery("EDDF", [...GROUND_SECTIONS], true)).not.toContain('["aeroway"="navigationaid"]');
  });

  it("leaves the buildings of the whole town out when the aerodrome has no boundary", () => {
    const query = groundQuery("EDDF", ["aprons", "buildings", "construction"], false);

    expect(query).toContain('wr(around.a:8000)["aeroway"~"^(apron|deicing_pad)$"];');
    expect(query).not.toContain("building");
    expect(query).not.toContain("landuse");
    expect(query).not.toContain("map_to_area");
  });

  it("gives Overpass its own timeout and asks for geometry", () => {
    const query = groundQuery("EDDF", [...GROUND_SECTIONS], true);

    expect(query).toContain("[out:json][timeout:60];");
    expect(query).toContain("out geom;");
  });
});
