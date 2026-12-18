import { readFileSync } from "node:fs";
import { join } from "node:path";
import { areaQuery, aroundQuery, DEFAULT_OVERPASS_URLS, OverpassClient, TIMING } from "./client";
import type { OsmElement } from "./osm.types";

const LAMBDA_TF = join(__dirname, "..", "infra", "lambda.tf");

describe("areaQuery", () => {
  const query = areaQuery("EDDF");

  it("keys the aerodrome on its ICAO tag", () => {
    expect(query).toContain('nwr["aeroway"="aerodrome"]["icao"="EDDF"]->.a');
  });

  it("asks for the boundary and its features in one round trip", () => {
    expect(query).toContain(".a map_to_area->.f");
    expect(query).toContain("(.a; .feat;);");
  });

  it.each(["runway", "terminal", "parking_position", "gate"])("collects aeroway=%s", (feature) => {
    expect(query).toContain(`nwr(area.f)["aeroway"="${feature}"];`);
  });

  it("asks for geometry, not bare references", () => {
    expect(query).toContain("out geom;");
  });
});

describe("aroundQuery", () => {
  const query = aroundQuery("EDDF");

  it("searches a radius instead of an enclosed area, for a node-only aerodrome", () => {
    expect(query).toContain("nwr(around.a:8000)");
    expect(query).not.toContain("map_to_area");
  });
});

describe("both queries", () => {
  it("give Overpass its own timeout so it fails the query rather than the connection", () => {
    expect(areaQuery("EDDF")).toContain("[out:json][timeout:60];");
    expect(aroundQuery("EDDF")).toContain("[out:json][timeout:60];");
  });
});

describe("mirrors", () => {
  it("lists more than one, so a single outage is survivable", () => {
    expect(DEFAULT_OVERPASS_URLS.length).toBeGreaterThan(1);
  });

  it.each(DEFAULT_OVERPASS_URLS)("%s is an absolute interpreter endpoint", (url) => {
    expect(() => new URL(url)).not.toThrow();
    expect(url).toMatch(/\/interpreter$/);
  });
});

describe("moving between mirrors", () => {
  const FIRST = "https://first.example/api/interpreter";
  const SECOND = "https://second.example/api/interpreter";
  const RUNWAY: OsmElement = { type: "way", id: 1, tags: { aeroway: "runway" } };

  const client = new OverpassClient({ urls: [FIRST, SECOND], userAgent: "osm-provider-spec" });

  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => fetchSpy.mockRestore());

  function answer(status: number): Response {
    return new Response(JSON.stringify({ elements: [RUNWAY] }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  /** What Node's fetch rejects with when it never reaches the host. */
  function unreachable(code: string): TypeError {
    return new TypeError("fetch failed", { cause: Object.assign(new Error("connect failed"), { code }) });
  }

  function callsTo(url: string): number {
    return fetchSpy.mock.calls.filter(([target]) => target === url).length;
  }

  it.each(["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "ENOTFOUND"])(
    "leaves a mirror it can't reach (%s) after one try",
    async (code) => {
      fetchSpy = jest.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
        if (url === FIRST) {
          throw unreachable(code);
        }

        return answer(200);
      });

      await expect(client.queryAerodrome("EFHK")).resolves.toEqual([RUNWAY]);
      expect(callsTo(FIRST)).toBe(1);
      expect(callsTo(SECOND)).toBe(1);
    },
  );

  it("asks a mirror that answered with an error once more before moving on", async () => {
    fetchSpy = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer(504)).mockResolvedValueOnce(answer(200));

    await expect(client.queryAerodrome("EFHK")).resolves.toEqual([RUNWAY]);
    expect(callsTo(FIRST)).toBe(2);
    expect(callsTo(SECOND)).toBe(0);
  });
});

describe("the retry budget", () => {
  /**
   * The whole point of the deadline: Lambda kills the invocation at the
   * `timeout` in infra/lambda.tf, and a retry loop that outlives it hands the caller
   * an opaque error instead of the 502 this function would have sent.
   * Lowering that timeout without lowering the deadline breaks the guarantee, so
   * read it from the deployment descriptor rather than restating it here.
   */
  const timeouts = [...readFileSync(LAMBDA_TF, "utf-8").matchAll(/^\s*timeout\s*=\s*(\d+)\s*$/gm)].map(
    (match) => Number(match[1]) * 1000,
  );

  it("finds an explicit timeout in infra/lambda.tf to measure against", () => {
    // The Lambda default is 3s, so an absent timeout is a deployment bug.
    expect(timeouts.length).toBeGreaterThan(0);
  });

  it("leaves room for one more full request inside the function timeout", () => {
    expect(TIMING.deadlineMs + TIMING.requestTimeoutMs).toBeLessThanOrEqual(Math.min(...timeouts));
  });
});
