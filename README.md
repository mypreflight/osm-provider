<div align="center">

[![osm-provider][banner]][homepage]

The airport infrastructure function of the [**MyPreflight**][homepage] platform. Read one airport's
boundary, runways, terminals, stands, gates and the ground detail between them from [OpenStreetMap][osm], on demand,
as an AWS Lambda function.

</div>

## About

**MyPreflight** is a briefing service and electronic flight board app for your virtual flights, providing you realistic
figures, checklists, procedures and data to perform your flight like a real pilots do. You can customize your
experience, integrate with SimBrief and other tools. Check out our homepage at [mypreflight.io][homepage].

**This module** is a serverless function that turns OpenStreetMap's `aeroway` tagging into the airport infrastructure
the platform flies out of:

- extracts the aerodrome boundary, runways, terminal footprints, parking positions and gates for one ICAO code,
- splits each runway way into a record per landing direction, with its own threshold and true heading,
- assigns every stand and gate to the terminal whose footprint it actually sits against,
- reads the ground detail an airport chart draws, when it is asked for: taxiways, holding points, aprons, buildings,
  jet bridges, approach lights, PAPIs, windsocks, stopways, ILS antennas and VORs,
- links each gate to the stand it boards onto, so a boarding door and an apron position stay distinguishable,
- answers in the platform's common airport format, ready for the backend to reconcile against what it already holds.

It exists as a separate service because it only reads. The function holds no Flight Tracker credentials and writes
nothing: the backend asks for an upgrade, keeps the answer in memory, an operator reviews it, and the backend writes
it into the airport model itself. A failure here degrades one admin screen rather than the whole backend, and the
extraction can change and redeploy on its own cadence — which matters, because how well an airport is mapped in
OpenStreetMap is not something this code controls.

The backend lives in [flight-tracker-api][repo-api], the web app in [flight-tracker-app][repo-app], the desktop
companion in [flight-tracker-transponder-app][repo-transponder], and the seat map functions in
[aerolopa-provider][repo-aerolopa].

[![integrity][ci-badge]][ci-url]
[![release][release-badge]][release-url]
[![license][license-badge]][license-url]

### Built with

[![TypeScript][ts-badge]][ts-url]
[![Node.js][node-shield]][node-url]
[![Biome][biome-badge]][biome-url]
[![Cucumber][cucumber-badge]][cucumber-url]
[![Docker][docker-badge]][docker-url]

No runtime dependencies at all — the function is the standard library plus TypeScript bundled into one file, which
keeps the deployed artifact small and the cold start immediate.

## Getting started

### Environment

This app uses docker-based virtualization to run. To set up the project, follow these steps:

1. Clone the project by running:

   ```shell
   git clone git@github.com:mypreflight/osm-provider.git
   ```

2. Prepare an environment variable file by copying `.env.dist` to `.env` and fill it with your data.

   ```shell
   cd osm-provider
   cp .env.dist .env
   ```

3. Use docker compose to set up the environment

   ```shell
   docker compose up -d --build
   ```

   Packages will be installed automatically and the service starts in watch mode.

4. Your project should be up and running. `docker compose` also starts an `overpass-mock` container, so the function
   answers without touching the real Overpass API. `$SECRET` is `OSM_FUNCTION_SECRET` from your `.env`:

   ```shell
   curl -H "Authorization: Bearer $SECRET" "http://localhost:3003/pull?icao=LIPZ"
   curl -H "Authorization: Bearer $SECRET" "http://localhost:3003/pull?icao=LIPZ&include=runways"
   ```

   The mock answers every query with one small synthetic airport (`docker/mock/overpass.json`), whatever ICAO code you
   ask for. Point `OVERPASS_URL` at the real thing in `.env` to pull a real airport — and be sparing when you do, it is
   a free public service with a [usage policy][overpass-policy].

### On-demand by design

This is an AWS Lambda function behind a Function URL, deployed from this repository by the OpenTofu stack in `infra/`.
It scales to zero, costs nothing while nobody is upgrading an airport, and starts on the first request, which fits an
operation a human triggers a few times a month.

```shell
curl -H "Authorization: Bearer $SECRET" \
  "$URL/pull?icao=EDDF"
```

`$URL` and `$SECRET` are the SSM parameters `/mypreflight/osm-provider/url` and `/mypreflight/osm-provider/secret`.
The Function URL is public — its auth type is `NONE` — so the function guards itself: the shared secret travels as a
bearer token and is compared in constant time before anything else runs. Nothing internal is exposed: the function
reads a public database and returns an airport.

The function is one package at the repository root. `src/lambda.ts` is the entry point Lambda calls, and
`scripts/dev-server.ts` wraps that entry point in a throwaway HTTP server so `docker compose up` gives you something to
curl; it is never deployed.

### API documentation

The contract is `openapi.json` in the repository root — `GET /pull`, requiring an `Authorization: Bearer` header. It
is the source of truth: `flight-tracker-api` generates its client types from it rather than restating them.

The function takes its arguments as query parameters. `POST` behaves identically.

| Arguments                             | Result                                                     |
| ------------------------------------- | ---------------------------------------------------------- |
| `icao=EDDF`                           | the airport's infrastructure, without ground detail        |
| `icao=EDDF&include=runways,terminals` | only those sections, plus the airport's identity           |
| `icao=EDDF&include=taxiways,aprons`   | ground detail, plus the airport's identity                 |

`include` accepts two kinds of section:

- the infrastructure, answered in full when `include` is absent: `location`, `shape`, `runways`, `terminals`,
  `parkingPositions`, `gates`,
- ground detail, answered only when named: `taxiways`, `holdingPoints`, `standLines`, `aprons`, `buildings`,
  `jetBridges`, `controlTowers`, `approachLights`, `papis`, `windsocks`, `stopways`, `navaids`, `construction`.

Ground detail costs a second Overpass query and is several times larger than the rest. The function refuses an answer
over 5 MB — Lambda will not return a Function URL response over 6 MB, and the body travels inside it as an escaped JSON
string. Frankfurt is around 200 kB without ground detail and 1.3 MB with all of it, so there is headroom, and naming
fewer sections is the way back under the cap.

```json
{
  "airport": {
    "icaoCode": "LIPZ",
    "name": "Venice Marco Polo",
    "source": "OpenStreetMap via Overpass",
    "readerVersion": "2.2.0",
    "location": { "longitude": 12.343, "latitude": 45.505 },
    "shape": [{ "longitude": 12.33, "latitude": 45.498 }],
    "runways": [{ "designator": "04R", "magneticHeading": 40, "trueHeading": 38, "length": 3300, "width": 45 }],
    "terminals": [{ "shortName": "T1", "fullName": "Passenger Terminal", "averageTaxiTime": 0 }],
    "parkingPositions": [{ "name": "1", "terminal": "T1", "location": "gate", "spotType": "other" }],
    "gates": [{ "name": "1", "terminal": "T1", "parkingPosition": "1", "category": "international" }]
  }
}
```

Errors answer `{ "error": { "code", "message", "status" } }` with a matching status: `400` bad arguments, `401` a
missing or wrong bearer token, `404` no aerodrome in OpenStreetMap under that ICAO code (or a path other than `/pull`),
`405` a method other than GET or POST, `413` an airport over the 5 MB cap, `502` Overpass unreachable, `500` anything
else.

### What OpenStreetMap can and cannot say

The airport itself is never created from this data, only enriched — OpenStreetMap has no city, country, timezone or
continent, so an airport has to exist in the platform before it can be upgraded.

A record is reported when OpenStreetMap holds both its identity and its geometry: a runway needs a `ref` and a
line, a stand or gate needs a `ref` and a position, a terminal needs a `name` or a `ref`. Fields the API requires and
OpenStreetMap cannot supply get neutral *"not specified"* baselines — `unknown`, `no`, `none`, `remote`, `other`, `0`,
`[]`, and `international` for a gate category. They are placeholders for the operator to review, never facts this
service is claiming. `source` on every payload says where the rest came from.

Some things worth knowing when reading a payload:

- **Names are shortened, never rewritten.** OpenStreetMap names things for a map, the platform shows them in a column
  a few characters wide, so a trailing *"Airport"* comes off the aerodrome name and *"International Airport"* becomes
  *"Intl"* — "Vienna International Airport" is reported as "Vienna Intl". A terminal named "Terminal 1" or
  "Terminal A" gets the short name `T1` or `A`; anything more elaborate falls back to the OSM `ref`, then to the
  initials of the name. The rules only drop and abbreviate what OpenStreetMap already wrote, and a terminal's
  `fullName` keeps it whole.
- **A stand is where the aircraft stops.** OpenStreetMap maps it as a point, or as the painted line leading there, often
  in several joined pieces. The position is the point, else the end of the line that joins neither a taxiway nor another
  piece of the same stand, else halfway along a line that is taxied through. A line two stands share, such as Vienna's
  `F04;H41`, is not reported as a stand when both of them are mapped.
- **A taxilane is a taxiway.** OpenStreetMap tags the routes between the stands `aeroway=taxilane` or
  `aeroway=taxiway`, depending on the mapper, so both are answered in `taxiways`.
- **Lengths are in metres, whatever the tag says.** A runway tagged `9400 ft` is answered as 2865. A bare number at least
  twice as long as the pavement can't be metres, so the pavement is measured instead and `isLengthMeasured` says so.
- **A displaced threshold is reported beside the runway.** `coordinates` stays the landing threshold, and
  `displacedThreshold` says how many metres of pavement come before it and where that pavement starts.
- **Ground detail carries the OpenStreetMap id**, such as `way/4887042`, so the backend can match an element it already
  holds instead of guessing by name or position. Most taxiway pieces have no name at all.
- **Stands and gates are different objects.** An OSM `aeroway=parking_position` is the stand as ATC and crews use it,
  carrying the operational fields and its apron coordinates. An `aeroway=gate` is what passengers see, carrying a
  category and the coordinates of the boarding door on the terminal wall. A gate links to the same-named stand when
  one sits within 100 m, otherwise to the nearest within 100 m — several gates may board onto one stand, and a linked
  stand stops being `remote`.
- **Terminal assignment goes by footprint, not centroid.** A stand at the far end of a long pier abuts the pier's wall
  while sitting closer to a small building's centre, so distance is measured to the polygon. An airport with
  stands but no mapped terminal gets a single invented `MAIN` one to hang them off.
- **A terminal needs a name, or an aircraft.** Vienna's aircraft all park at the piers, so nothing belongs to Terminal 1
  or 2, and both are still reported. A terminal building with neither a name nor a stand or gate is answered with the
  other buildings, as `terminal`, so a map has no hole where it stands.

## Build, test and deploy

This project uses [semantic versioning](https://semver.org/spec/v2.0.0.html).

The version lives in `package.json`, and pull requests set it. Title every PR as a
[Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/): `feat: …` raises the minor version, a `!` before
the colon (`feat!: …`) the major version, and every other type (`fix`, `chore`, `docs`, …) the patch version. The
`version` check commits the new version to the PR branch. The release workflow tags it when `main` moves.

This project has configured continuous integration and continuous deployment pipelines. It uses GitHub Actions to
automatically build, test and deploy the app to AWS. You can find the configuration in `.github/workflows` directory.

A pull request runs the checks and plans the OpenTofu stack in `infra/`, commenting the plan. Merging to `main` tags the
version, creates the GitHub release, builds `dist.zip` with `./zip.sh` and applies the stack. What the stack holds and
how to check a deployment is in the [deployment guide][docs-deployment].

Everything runs in Docker, in the `app` service:

```shell
docker compose exec app npm test              # unit specs, beside the code
docker compose exec app npm run test:functional   # cucumber, against the mock Overpass
docker compose exec app npm run typecheck
docker compose exec app npm run lint
./zip.sh                                      # the release bundle, built in Docker into dist.zip
```

The functional suite drives `src/lambda.ts` — the deployed entry point — against a mock Overpass, so it covers the
bearer check, the retry, the radius fallback for a node-only aerodrome, and every status code the contract promises.
It leaves the `docker compose` fixtures as it found them, so you can keep curling afterwards.

## Contact

My name is Oskar, an experienced programmer, cybersecurity enthusiast, and conference speaker from Poland. Feel free to
contact me via the platforms below:

<div align="center">

[![LinkedIn][linkedin-badge]][linkedin-url]
[![GitHub][github-badge]][github-url]
[![Website][web-badge]][web-url]

</div>

## License

The code is a public domain under the [Unlicense][license-url]. Do what you want with it. I am an experienced software
engineer, but I am not connected anyhow with the airline industry. This project is created for educational purposes
only and should not be used for real-world aviation operations.

**The data is not mine to relicense.** Everything this function returns is derived from OpenStreetMap, © OpenStreetMap
contributors, available under the [Open Database Licence][odbl]. Anything built on these payloads has to carry that
attribution.

[linkedin-badge]: https://img.shields.io/badge/Oskar%20Barcz-0A66C2?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2ZmZiI%2BPHBhdGggZD0iTTIwLjQ1IDIwLjQ1aC0zLjU1di01LjU3YzAtMS4zMy0uMDMtMy4wNC0xLjg1LTMuMDQtMS44NSAwLTIuMTQgMS40NS0yLjE0IDIuOTR2NS42N0g5LjM1VjloMy40MXYxLjU2aC4wNWMuNDgtLjkgMS42NC0xLjg1IDMuMzctMS44NSAzLjYgMCA0LjI3IDIuMzcgNC4yNyA1LjQ2djYuMjl6TTUuMzQgNy40M2MtMS4xNCAwLTIuMDYtLjkzLTIuMDYtMi4wNiAwLTEuMTQuOTItMi4wNiAyLjA2LTIuMDYgMS4xNCAwIDIuMDYuOTMgMi4wNiAyLjA2IDAgMS4xNC0uOTMgMi4wNi0yLjA2IDIuMDZ6bTEuNzggMTMuMDJIMy41NlY5aDMuNTZ2MTEuNDV6TTIyLjIzIDBIMS43N0MuNzkgMCAwIC43NyAwIDEuNzN2MjAuNTRDMCAyMy4yMy43OSAyNCAxLjc3IDI0aDIwLjQ1QzIzLjIgMjQgMjQgMjMuMjMgMjQgMjIuMjdWMS43M0MyNCAuNzcgMjMuMiAwIDIyLjIzIDB6Ii8%2BPC9zdmc%2B&logoColor=white
[linkedin-url]: https://www.linkedin.com/in/oskarbarcz
[github-badge]: https://img.shields.io/badge/@oskarbarcz-181717?style=for-the-badge&logo=github&logoColor=white
[github-url]: https://github.com/oskarbarcz
[web-badge]: https://img.shields.io/badge/barcz.me-4A5568?style=for-the-badge&logo=googlechrome&logoColor=white
[web-url]: https://barcz.me
[banner]: .github/image/banner.png
[homepage]: https://mypreflight.io
[osm]: https://www.openstreetmap.org
[odbl]: https://opendatacommons.org/licenses/odbl/
[overpass-policy]: https://operations.osmfoundation.org/policies/api/
[repo-api]: https://github.com/oskarbarcz/flight-tracker-api
[repo-app]: https://github.com/oskarbarcz/flight-tracker-app
[repo-transponder]: https://github.com/oskarbarcz/flight-tracker-transponder-app
[repo-aerolopa]: https://github.com/mypreflight/aerolopa-provider
[ci-badge]: https://img.shields.io/github/actions/workflow/status/mypreflight/osm-provider/integrity.yaml?branch=main&style=for-the-badge&label=integrity
[ci-url]: https://github.com/mypreflight/osm-provider/actions/workflows/integrity.yaml
[release-badge]: https://img.shields.io/github/v/release/mypreflight/osm-provider?style=for-the-badge
[release-url]: https://github.com/mypreflight/osm-provider/releases/latest
[license-badge]: https://img.shields.io/github/license/mypreflight/osm-provider?style=for-the-badge
[license-url]: https://unlicense.org
[node-shield]: https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white
[node-url]: https://nodejs.org
[ts-badge]: https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white
[ts-url]: https://www.typescriptlang.org
[docker-badge]: https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white
[docker-url]: https://www.docker.com
[docs-deployment]: docs/DEPLOYMENT.md
[biome-badge]: https://img.shields.io/badge/Biome-60A5FA?style=for-the-badge&logo=biome&logoColor=white
[biome-url]: https://biomejs.dev
[cucumber-badge]: https://img.shields.io/badge/Cucumber-23D96C?style=for-the-badge&logo=cucumber&logoColor=white
[cucumber-url]: https://cucumber.io
