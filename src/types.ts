/**
 * The common format: what any airport-infrastructure provider in this platform
 * answers with, whatever it reads upstream. Field names deliberately match the
 * Flight Tracker API's airport model so the reconcile step in the backend maps
 * one-to-one and never has to rename anything.
 *
 * Every value here is either an OpenStreetMap fact or a documented neutral
 * baseline for a field the API requires and OSM cannot supply. Nothing is
 * invented to look plausible.
 */

export const SURFACE_TYPES = ["asphalt", "concrete", "grass", "gravel", "unknown"] as const;
export type SurfaceType = (typeof SURFACE_TYPES)[number];

export const LIGHTING_TYPES = ["HIRL", "MIRL", "LIRL", "ALS", "unknown"] as const;
export type LightingType = (typeof LIGHTING_TYPES)[number];

export const YES_NO = ["yes", "no"] as const;
export type YesNo = (typeof YES_NO)[number];

export const STAIRS = ["no", "with-bus-transport", "with-passenger-walking", "with-bus-or-passenger-walking"] as const;
export type Stairs = (typeof STAIRS)[number];

export const DEICING = ["no", "possible", "recommended", "mandatory"] as const;
export type Deicing = (typeof DEICING)[number];

export const GROUND_SUPPLY = ["no", "bridge", "standalone", "both"] as const;
export type GroundSupply = (typeof GROUND_SUPPLY)[number];

export const PARKING_POSITION_TYPES = [
  "angled",
  "straight-in",
  "angled-taxi-through",
  "straight-in-taxi-through",
] as const;
export type ParkingPositionType = (typeof PARKING_POSITION_TYPES)[number];

export const PARKING_SPOT_TYPES = ["passenger", "cargo", "other"] as const;
export type ParkingSpotType = (typeof PARKING_SPOT_TYPES)[number];

export const PARKING_ASSISTANCE = ["none", "vdgs", "marshaller", "vdgs-or-marshaller"] as const;
export type ParkingAssistance = (typeof PARKING_ASSISTANCE)[number];

export const PARKING_LOCATIONS = ["remote", "gate"] as const;
export type ParkingLocation = (typeof PARKING_LOCATIONS)[number];

export const GATE_CATEGORIES = ["schengen", "non-schengen", "domestic", "international"] as const;
export type GateCategory = (typeof GATE_CATEGORIES)[number];

export const FUELING_OPTIONS = ["none", "truck", "hydrant"] as const;
export type FuelingOption = (typeof FUELING_OPTIONS)[number];

export interface Coordinates {
  longitude: number;
  latitude: number;
}

/** Pavement before a threshold: usable for the takeoff roll and for taxiing, not for landing. */
export interface DisplacedThreshold {
  length: number;
  runwayStart: Coordinates;
}

export interface AirportRunway {
  designator: string;
  length: number;
  isLengthMeasured?: boolean;
  width?: number;
  magneticHeading: number;
  trueHeading: number;
  elevation?: number;
  surfaceType: SurfaceType;
  lightingType: LightingType;
  coordinates: Coordinates;
  displacedThreshold?: DisplacedThreshold;
}

export interface AirportTerminal {
  shortName: string;
  fullName: string;
  averageTaxiTime: number;
  operatorCodes: string[];
  text?: string;
  shape?: Coordinates[];
}

/** `terminal` references {@link AirportTerminal.shortName}. */
export interface AirportParkingPosition {
  name: string;
  terminal: string;
  bridge: YesNo;
  stairs: Stairs;
  deicing: Deicing;
  gpu: GroundSupply;
  pca: GroundSupply;
  type: ParkingPositionType;
  spotType: ParkingSpotType;
  assistance: ParkingAssistance;
  location: ParkingLocation;
  noiseSensitivity: YesNo;
  fuelingOptions: FuelingOption;
  coordinates: Coordinates;
}

/**
 * `terminal` references {@link AirportTerminal.shortName} and `parkingPosition`
 * references {@link AirportParkingPosition.name}, so reassigning either is a
 * one-field edit in the review UI rather than an id lookup.
 */
export interface AirportGate {
  name: string;
  category: GateCategory;
  terminal: string;
  parkingPosition: string | null;
  coordinates: Coordinates;
}

/** What a pull answers when `include` is absent: the records the API keeps today. */
export const INFRASTRUCTURE_SECTIONS = [
  "location",
  "shape",
  "runways",
  "terminals",
  "parkingPositions",
  "gates",
] as const;
export type InfrastructureSection = (typeof INFRASTRUCTURE_SECTIONS)[number];

/** Everything else drawn on an airport chart. Answered only when `include` names it. */
export const GROUND_SECTIONS = [
  "taxiways",
  "holdingPoints",
  "standLines",
  "aprons",
  "buildings",
  "jetBridges",
  "controlTowers",
  "approachLights",
  "papis",
  "windsocks",
  "stopways",
  "navaids",
  "construction",
] as const;
export type GroundSection = (typeof GROUND_SECTIONS)[number];

export const SECTIONS = [...INFRASTRUCTURE_SECTIONS, ...GROUND_SECTIONS] as const;
export type Section = (typeof SECTIONS)[number];

export const TAXIWAY_COLORS = ["blue", "orange", "green"] as const;
export type TaxiwayColor = (typeof TAXIWAY_COLORS)[number];

export const HOLDING_POINT_TYPES = ["runway", "ils", "intermediate"] as const;
export type HoldingPointType = (typeof HOLDING_POINT_TYPES)[number];

export const BUILDING_TYPES = ["hangar", "cargo", "fire-station", "terminal", "other"] as const;
export type BuildingType = (typeof BUILDING_TYPES)[number];

export const APPROACH_LIGHT_COLORS = ["white", "red"] as const;
export type ApproachLightColor = (typeof APPROACH_LIGHT_COLORS)[number];

export const NAVAID_TYPES = ["localizer", "glideslope", "vor", "vor-dme", "vortac"] as const;
export type NavaidType = (typeof NAVAID_TYPES)[number];

export const CONSTRUCTION_TYPES = ["area", "building", "taxiway"] as const;
export type ConstructionType = (typeof CONSTRUCTION_TYPES)[number];

/** `id` is the OpenStreetMap element, `way/4887042`, so a later pull can recognise the same thing. */
export interface MappedElement {
  id: string;
}

export interface MappedPoint extends MappedElement {
  coordinates: Coordinates;
}

/** The OSM tag a taxiway's wingspan limit was read from. */
export type WingspanTag = "maxspan" | "clearance";

export interface Taxiway extends MappedElement {
  name: string | null;
  inUse: boolean;
  oneWay: boolean;
  maxWingspan: number | null;
  maxWingspanTag: WingspanTag | null;
  color: TaxiwayColor | null;
  path: Coordinates[];
}

export interface HoldingPoint extends MappedPoint {
  type: HoldingPointType;
  name: string | null;
  taxiway: string | null;
  bearing: number;
}

export interface StandLine extends MappedElement {
  name: string | null;
  path: Coordinates[];
}

export interface Apron extends MappedElement {
  name: string | null;
  isDeicingPad: boolean;
  outlines: Coordinates[][];
}

export interface Building extends MappedElement {
  name: string | null;
  type: BuildingType;
  outlines: Coordinates[][];
}

export interface JetBridge extends MappedElement {
  isMovable: boolean;
  path: Coordinates[];
}

export interface ControlTower extends MappedPoint {
  name: string | null;
}

export interface ApproachLight extends MappedPoint {
  color: ApproachLightColor;
}

/** `runway` references {@link AirportRunway.designator}. */
export interface Papi extends MappedPoint {
  runway: string;
}

export type Windsock = MappedPoint;

/** `path` runs away from the runway. `runway` is the direction that rolls onto it, null when that direction isn't in use. */
export interface Stopway extends MappedElement {
  runway: string | null;
  width: number | null;
  path: Coordinates[];
}

/** `runway` is the direction an ILS antenna serves, and null for a VOR. */
export interface Navaid extends MappedPoint {
  type: NavaidType;
  name: string | null;
  code: string | null;
  frequency: string | null;
  runway: string | null;
}

export interface Construction extends MappedElement {
  type: ConstructionType;
  name: string | null;
  paths: Coordinates[][];
}

export interface AirportGround {
  taxiways: Taxiway[];
  holdingPoints: HoldingPoint[];
  standLines: StandLine[];
  aprons: Apron[];
  buildings: Building[];
  jetBridges: JetBridge[];
  controlTowers: ControlTower[];
  approachLights: ApproachLight[];
  papis: Papi[];
  windsocks: Windsock[];
  stopways: Stopway[];
  navaids: Navaid[];
  construction: Construction[];
}

export interface AirportData extends Partial<AirportGround> {
  icaoCode: string;
  name: string | null;
  source: string;
  readerVersion: string;
  location?: Coordinates;
  shape?: Coordinates[];
  runways: AirportRunway[];
  terminals: AirportTerminal[];
  parkingPositions: AirportParkingPosition[];
  gates: AirportGate[];
}
