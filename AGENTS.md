# Notes for coding agents

See `README.md` for what this is and how to run it, and `docs/DEPLOYMENT.md` for how it is
deployed to AWS. This file holds the rationale — the things that are easy to break without noticing.

## MyPreflight knowledge base

This repo is part of MyPreflight. The knowledge base lives in the product repo, [mypreflight/product](https://github.com/mypreflight/product). It is the primary source of truth for product decisions, standards and architecture. Read it by URL before working here:

- Start: https://raw.githubusercontent.com/mypreflight/product/main/CLAUDE.md
- Standards: https://raw.githubusercontent.com/mypreflight/product/main/technology/backend/standards.md
- Architecture: https://raw.githubusercontent.com/mypreflight/product/main/technology/backend/architecture.md
- Data sources: https://raw.githubusercontent.com/mypreflight/product/main/product/data-sources.md

If this file or the code contradicts the knowledge base, the knowledge base takes precedence. Flag the conflict; don't silently change either side.

Anything shared between repos belongs in the knowledge base; this file keeps what is specific to this repo. When your change alters product behaviour, also open a PR to the knowledge base updating the matching file.

## Where the boundary is

**This repository only reads.** It queries Overpass, transforms the result into the common format,
and answers. It holds no Flight Tracker credentials, has no API client, and writes nothing.

The reconcile — diffing a pulled airport against what the platform already holds, and applying it —
lives in `flight-tracker-api`, behind a new admin endpoint and review UI. The backend asks for an
upgrade, keeps the answer in memory, a human reviews it, and the backend writes it. If you find
yourself wanting an HTTP client for the Flight Tracker API here, or a `plan`/`apply` concept, the
code belongs in the backend instead.

That reconcile logic used to live here (`src/core/airport/airport.sync.ts`, with the CLI in
`src/cli/`) and was removed when the flow moved to the backend. It is in the history at `eb3c13a` if
the backend implementation needs it as a reference.

## Layout

The function is one package at the repository root: `package.json`, `tsconfig.json`, `biome.json`,
`src/`, `features/` and `scripts/`. `src/lambda.ts` is the entry point Lambda calls
(`lambda.handler`). `npm run bundle` folds it and everything it imports into a single
`dist/lambda.js` with esbuild, `./zip.sh` builds that in Docker and zips it into `dist.zip`, and the
OpenTofu stack in `infra/` deploys the zip.

The sibling function repositories — `aerolopa-provider`, `oceanic-tracks-provider` and
`postcard-generator` — are laid out the same way; keep them recognisably identical, because knowing
one should mean knowing the others.

## Deliberate decisions — don't quietly undo these

- **Nothing is cached.** `aerolopa-provider` caches aggressively; this does not, on purpose. The
  backend already holds the pulled airport in memory for its review flow, so a second cache here
  would only serve an operator stale data right after they fixed something in OpenStreetMap.
- **The retry budget must fit the function timeout.** `DEADLINE_MS` plus one `REQUEST_TIMEOUT_MS` has
  to stay under the `timeout` in `infra/lambda.tf`, or Lambda kills the invocation mid-retry and
  the caller gets an opaque error instead of the `502` this function would have sent.
  `client.spec.ts` reads `infra/lambda.tf` and asserts it — do not restate the number, and do not
  lower the timeout without lowering the deadline.
- **The mirror order comes from the function's logs.** `DEFAULT_OVERPASS_URLS` starts with the
  mirror the function actually reaches from Lambda, not the canonical overpass-api.de: in December
  2026 connecting to overpass-api.de from Lambda timed out on nearly every pull, which cost about
  23 seconds before the next mirror and pushed pulls past the backend's wait. A mirror the
  function can't reach at all (DNS, refused, connect timeout) is left after one try, because a
  second try only costs another connect timeout; any answer, even an error, still gets its retry.
  Reorder the list from the Lambda's log group (`/aws/lambda/osm-provider`), not by reputation.
- **Airports are enriched, never created.** OpenStreetMap has no city, country, timezone or
  continent, so an airport must already exist in the platform to be upgraded.
- **Baselines are placeholders, not facts.** Fields the API requires and OSM cannot supply get
  neutral `unknown`/`no`/`none`/`remote`/`other`/`0`/`[]` values, and `international` for a gate
  category. Never replace one with a plausible-looking guess; `source` on every payload is a promise
  about where the rest came from.
- **Names are shortened by rule, not by lookup.** `src/transform/names.ts` drops a trailing
  "Airport" from the aerodrome name, turns "International Airport" into "Intl", and shortens a
  "Terminal 1"/"Terminal A" to `T1`/`A`. A name the rules do not recognise falls through untouched,
  to `ref` and then to initials — deliberately, because a table of nicer names for particular
  airports would make `source` a lie about where the name came from. The designator in the name wins
  over `ref`, because a mapper who tags both usually writes `ref=1` beside `name=Terminal 1`.
- **Ground detail is asked for by name.** The backend pulls without `include` and waits 90 seconds at most, so a pull
  without it must stay one light query. The ground sections (`GROUND_SECTIONS`) cost a second query (`src/ground.query.ts`)
  holding only the selectors of the sections named. Never add a section to the default answer, and never ask for
  `aeroway=navigationaid` as a whole: Frankfurt maps over 10,000 lights and signs under it.
- **Lights, stopways and antennas are searched around the runways**, not inside the boundary, because they often stand
  outside the fence. What the wider search picks up from a neighbour is dropped in `ground.transform.ts` when it serves
  none of this airport's runways. Buildings and building sites are the opposite: without a boundary the 8 km circle
  holds the whole town, so they are left out there.
- **Taxiways are read on every pull, though they are answered only on request.** `locateStands` needs them to tell which
  end of a stand's line the aircraft stops at. Without them, more than half of Hong Kong's stands land on the taxiway,
  over 100 m from the aircraft, and their gates link to nothing.
- **A taxilane is read as a taxiway everywhere** (`isTaxiway` in `src/transform/element.ts`). JFK tags the routes around
  its piers `aeroway=taxilane`. Reading only `taxiway` left them off the map and put 27 of its stands at the wrong end
  of their line. `aeroway=concourse` is not read: Hong Kong's five all lie inside its Terminal 1, so they would only cut
  that terminal into pieces.
- **A taxiway's wingspan limit has two tags.** Frankfurt uses `maxspan`; the OSM wiki documents `clearance`. `maxspan` wins
  when both can be read, and `maxWingspanTag` says which one it was. A missing decimal point (`650`) is mended in
  `maxspan` only, and feet are rounded down, so a limit never allows a larger aircraft than was tagged. `width` is the
  pavement, not a limit. A taxiway without a limit is unknown, not unlimited.
- **A stand line named after several stands is shared, not a stand.** `F04;H41` in Vienna is the stretch both lines run
  over. It is left out of the stands when every stand it names is mapped on its own, and kept otherwise, so no stand is
  lost. `standLines` still answers it, because the line is painted.
- **A displaced threshold is added, not folded in.** `coordinates` is the landing threshold and always was. The backend's
  runway starts at the pavement instead, and `displacedThreshold.runwayStart` and `length` are what it needs to say so.
  Mappers tag the main piece `displaced_threshold` as well now and then (07C/25C in Hong Kong), which is why the longest
  piece is the runway when every piece claims to be displaced.
- **A runway without a `length` or `width` is still reported.** Nobody tagged one or both on any runway of Philadelphia,
  Oslo or Cincinnati, and skipping them left those airports without runways and nothing saying so. A missing length is
  measured along the pavement and marked `isLengthMeasured`, so the backend never puts it over a surveyed one. A missing
  width is left out, never guessed: what to draw instead belongs to the web app. Pieces of one runway in one line (17/35
  in Philadelphia) are joined first, or the length and the thresholds would be those of one piece.
- **A tag may be in feet.** San Diego is tagged `9400 ft`, and reading only the number stored a runway of 9.4 km; Miami and
  Stockholm Skavsta were the same. `toMeters` converts a tag that names its unit, for lengths, widths and elevations. Los
  Angeles is tagged a bare `12091`, which is feet too but leaves the displaced pavement out, so converting it would
  give a wrong length. A length at least twice the pavement's is therefore treated as untagged: it is measured and
  marked `isLengthMeasured`, which keeps the backend from putting it over a corrected one. Tagged lengths do run up to
  a third longer than what is mapped, so don't lower that factor to catch more.
- **Elements keep their OpenStreetMap id and nothing is drawn here.** The backend matches a later pull by `id`, so an
  element someone moved by hand is recognised. Line widths, smoothing and label places belong to the web app.
- **No terminal building is dropped.** `assembleAirportData` reports a terminal when a stand or gate belongs to it, or
  when it has a name and is not a part of a reported one. Every other `aeroway=terminal` stays in `buildings` as
  `terminal`; `buildBuildings` runs before the stands are assigned, so it reports them all and `assembleAirportData`
  takes the reported ones out. Dropping them left Vienna with a hole between its piers, where Terminals 1 and 2 stand.
  A `ref` alone is a building number ("113"), not a name. The new records take no stand or gate from another terminal.
  Without a boundary, the 8 km search reaches neighbouring airports, so there a terminal still needs a stand or gate.
- **Stands and gates stay separate.** An OSM `parking_position` is the apron stand; a `gate` is the
  boarding door on the terminal wall. They have different coordinates and different fields, and
  collapsing them loses real information.
- **`413` rather than a failed invocation.** Lambda will not return a Function URL response over
  6 MB, and the body travels inside it as an escaped JSON string, so the handler refuses anything
  over 5 MB (`MAX_RESULT_BYTES`) with a `413` the caller can act on — `include` is the way back
  under the cap — instead of letting the invocation fail with an opaque error.
- **Auth is a bearer token, checked first in `src/lambda.ts`.** The Function URL's auth type is
  `NONE`, so the function compares `Authorization: Bearer <secret>` against `OSM_FUNCTION_SECRET`
  in constant time before it routes or spends an Overpass query, and an unset secret refuses
  everything. The handler itself has no auth code, and should not.
- **Be sparing with Overpass.** It is a free public service with a usage policy. This is also why
  the handler validates `icao` before spending a query, and why the local mock exists.

## Versions and pull requests

Title every PR as a [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/) (`feat: …`,
`fix(scope): …`, `feat!: …`) and never edit `version` in `package.json`. The `version` check sets it on
the PR from `main` and the title: `feat` raises the minor version, a `!` before the colon the major
version, and every other type (`build`, `chore`, `ci`, `docs`, `fix`, `perf`, `refactor`, `revert`,
`style`, `test`) the patch version. Any other title fails the check. It commits to the PR branch, and
after each merge to `main` the `update-pull-requests` workflow merges `main` into every open PR, so pull
before you push. PRs are squashed under their title.

## Verifying a change

Everything runs in Docker, in the `app` service. All four are CI gates:

```shell
docker compose exec app npm run lint
docker compose exec app npm run typecheck
docker compose exec app npm test
docker compose exec app npm run test:functional
```

Unit specs sit beside the code as `*.spec.ts` under `src/`. Functional specs are Cucumber features
under `features/`, driving `src/lambda.ts` — the deployed entry point — with Function URL events
against a mockserver standing in for Overpass. They cover the retry, the radius fallback for a
node-only aerodrome, and every status code `openapi.json` promises.

`integrity` also builds the release bundle with `./zip.sh` and plans `infra/` against it. Run the
bundle locally when you touch `package.json`, `tsconfig.json` or the `Dockerfile`; `dist.zip` should
hold `lambda.js` and nothing else:

```shell
./zip.sh && unzip -l dist.zip
```

**Add a spec whenever you rely on a new invariant**, and confirm it actually fails when broken; a
gate that cannot fail is worthless.

Two things the mock cannot tell you, so check them by hand against the real Overpass when the
transform changes — set `OVERPASS_URL` to a real mirror in `.env`, pull one airport, and read the
result:

```shell
curl -s -H "Authorization: Bearer $SECRET" "http://localhost:3003/pull?icao=LIPZ" | jq .
```

`$SECRET` is `OSM_FUNCTION_SECRET` from your `.env`.

## Cucumber fixtures

Two things will waste your time otherwise:

- The Overpass query reaches the mock **form-urlencoded**, so a mockserver body matcher has to use a
  substring that survives it — `around.a:8000` arrives as `around.a%3A8000`.
- Fixture coordinates are written out as literals rather than computed, because the features assert
  them back verbatim and arithmetic on decimals does not round-trip through JSON.
