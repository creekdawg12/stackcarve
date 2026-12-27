import type * as THREE from 'three';
import type { PaintSettings } from './paint/types';

export type Axis = 'X' | 'Y' | 'Z';
export type InputMode = 'mesh' | 'relief' | 'ai';
/**
 * statue   - free-standing stack, slices along the chosen axis (original behaviour)
 * terraced - wall art, slices parallel to the wall (topo-map look), pins between neighbours
 * slabs    - wall art, horizontal slabs stacked bottom to top, rods through a hidden back zone
 */
export type BuildMode = 'statue' | 'terraced' | 'slabs';
/** The four steps of a project, in order. */
export type AppStep = 'plan' | 'source' | 'slices' | 'sheets';
export type Point2 = { x: number; y: number };
export type Polyline = Point2[];

export interface SourceAsset {
  kind: 'mesh' | 'image';
  name: string;
  mimeType: string;
  dataUrl?: string;
  sizeBytes?: number;
}

/** Where the photo's depth comes from: pixel brightness, or the in-browser depth model. */
export type ReliefSource = 'luminance' | 'depth';
/** The pattern of a wave field. */
export type WavePattern = 'swell' | 'ripple' | 'dunes' | 'sand' | 'rings' | 'ridges' | 'terraces' | 'stones' | 'folds' | 'flow';
/** What surrounds the subject: nothing (the subject is cut out), or a whole panel of fins, flat or in waves. */
export type ReliefField = 'none' | 'flat' | 'waves';
export type SlabDirection = 'horizontal' | 'vertical';

export interface ReliefSettings {
  source: ReliefSource;
  /**
   * What a stack of layers from a photo follows. 'depth' steps out with the subject's shape. 'light'
   * steps up with the picture's brightness: thin layers, painted dark to light, that add up to the photo.
   */
  layering: 'depth' | 'light';
  invert: boolean;
  blackPoint: number;
  whitePoint: number;
  gamma: number;
  blurPx: number;
  /** Values below this are background when no cutout mask exists. */
  backgroundThreshold: number;
  minIslandArea: number;
  finishedWidth: number;
  /** Depth (0 to 1, after the curve) at which the wall plane sits. Anything deeper is cut away. */
  depthFloor: number;
  /** Slabs from a photo: minimum depth in inches inside the silhouette, so every slab has a back to glue and drill. */
  baseDepth: number;
  /** How far the closest point of the photo stands off the wall, in inches. */
  depth: number;
  /**
   * True while the depth is the one the style opened with and nobody has typed another. Such a depth
   * follows the style (slabs standing apart open deep, a plaque shallow) and, for those slabs, the
   * width. Typing a depth, or picking one, turns this off and the depth then stays put.
   */
  depthAuto: boolean;
  /**
   * What finishedWidth measures: the cut-out subject (what ends up on the wall) or the whole
   * photo frame (how projects were sized before the planner existed).
   */
  sizeTo: 'subject' | 'frame';
  /** 'none' cuts the subject out. 'flat' and 'waves' keep a whole panel of fins that the subject rises out of. */
  field: ReliefField;
  /** Height of a whole panel of fins, in inches. Its width is finishedWidth. */
  panelHeight: number;
  /**
   * A subject on a panel: how big it is, as a share of the largest it could be and still fit
   * (1 touches the panel's edges on its tighter side), and where its middle sits, as shares of the
   * panel's width (from the left) and height (from the top).
   */
  subjectSize: number;
  subjectX: number;
  subjectY: number;
  wavePattern: WavePattern;
  /** How high the waves rise, as a share of the relief depth: 0 to 1. */
  waveHeight: number;
  /** Roughly how many crests cross the panel's width. */
  waveCount: number;
  /** Direction the waves travel, in degrees: 0 across the panel, 90 up it. */
  waveAngle: number;
  /** Which of the endless variations of the pattern this is. */
  waveSeed: number;
  /** How far the back of a subject stands off the field, as a share of the relief depth. */
  subjectStep: number;
}

/** Raw normalised photo depth before the curve, 1 = closest to the viewer. */
export interface ReliefBase {
  source: ReliefSource;
  width: number;
  height: number;
  values: Float32Array;
  /** An empty panel made for a wave field with no picture: nothing in it is a subject. */
  blank?: boolean;
}

export interface AiSettings {
  provider: 'meshy';
  proxyUrl: string;
  apiKeyPresent: boolean;
  modelType: 'standard' | 'lowpoly';
  targetPolycount: number;
}

export type MaterialId = 'mdf' | 'birch' | 'plywood' | 'hardboard';

/** Planning inputs that do not change the cut geometry: what the stock is and how much is on hand. */
export interface PlanSettings {
  material: MaterialId;
  /** 4 × 8 ft sheets on hand. Null means no limit. */
  stockOnHand: number | null;
  /** Price of one 4 × 8 ft sheet. Null leaves cost out of the plan. */
  sheetPrice: number | null;
}

export interface WallArtSettings {
  /** Depth of model kept from the front-most point, in inches. 0 keeps the whole model. */
  reliefDepth: number;
  /** Scale applied to depth before cutting, 1 = none, 0.5 = half as deep. */
  depthScale: number;
  /** Terraced: replace the back layer with the full silhouette so the piece reads as a plaque. */
  basePlate: boolean;
  /** Slabs: height of the hidden strip along the flat back edge that holds rods and numbers. */
  backZoneDepth: number;
  /** Slabs: drilled/routed hole size for the alignment rod. */
  rodHoleDiameter: number;
  /** Slabs with gaps between them: no part of a slab may be further than this from a rod, in inches. */
  rodReach: number;
  /** Slabs: add a silhouette backer plate for hanging hardware. */
  backerPlate: boolean;
  /** Slabs: stacked bottom to top (horizontal) or left to right (vertical). */
  slabDirection: SlabDirection;
  /** Slabs: open gap between neighbouring slabs, in inches. 0 = touching. */
  slabGap: number;
  /** Slabs: held on two rods through a back strip, or by tabs plugged into a slotted backer board. */
  mount: 'rods' | 'slots';
  /** Slots: length of each tab along the slab, in inches. */
  tabLength: number;
  /** Slots: the most distance between rows of tabs, in inches. */
  tabRowSpacing: number;
  /** Slots: the router bit that cuts them, in inches. Slots are lengthened so its rounded corners clear the tabs. */
  bitDiameter: number;
  /** Slots: extra width so a tab goes in by hand or with a tap, in inches. */
  slotClearance: number;
}

export interface ProjectSettings {
  units: 'in';
  inputMode: InputMode;
  buildMode: BuildMode;
  /** Statue: stack height along the slice axis. Wall art: finished height on the wall. */
  targetHeight: number;
  materialThickness: number;
  sliceAxis: Axis;
  rotationDeg: { x: number; y: number; z: number };
  wallArt: WallArtSettings;
  wallThickness: number;
  overlapMargin: number;
  topSolidCaps: number;
  bottomSolidCaps: number;
  hollowEnabled: boolean;
  reliefBaseSolid: boolean;
  dowelDiameter: number;
  dowelEdgeClearance: number;
  dowelBossDiameter: number;
  sheetWidth: number;
  sheetHeight: number;
  sheetEdgeMargin: number;
  partGap: number;
  minFeature: number;
  textHeight: number;
  minTextHeight: number;
  chordTolerance: number;
  allowRotate90: boolean;
  nestInCutouts: boolean;
  relief: ReliefSettings;
  /** The painted portrait: layers cut from light and shade. Used only while relief.layering is 'light'. */
  paint: PaintSettings;
  ai: AiSettings;
  plan: PlanSettings;
}

export interface MeshDiagnostics {
  vertexCount: number;
  triangleCount: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  degenerateTriangles: number;
  repaired: boolean;
  messages: string[];
}

export interface MeshModel {
  object: THREE.Object3D;
  geometry: THREE.BufferGeometry;
  diagnostics: MeshDiagnostics;
  sourceName: string;
}

export interface DowelHole {
  x: number;
  y: number;
  diameter: number;
  columnId: string;
  bossAdded?: boolean;
}

export interface StrokeMark {
  polylines: Polyline[];
  text: string;
  height: number;
  omitted?: boolean;
}

export interface Part2D {
  id: string;
  layerIndex: number;
  islandIndex: number;
  label: string;
  outer: Polyline;
  structuralHoles: Polyline[];
  hollowCuts: Polyline[];
  dowels: DowelHole[];
  etch?: StrokeMark;
  sourceArea: number;
  warnings: string[];
  /** Region kept solid regardless of hollowing (slab back zone). */
  keepSolid?: Polyline[];
  /** Special parts that are not slices of the model (backer plate). */
  role?: 'slice' | 'backer';
}

export type RodEnd = 'nut' | 'thin' | 'glued';

export interface RodInfo {
  columnId: string;
  x: number;
  y: number;
  /** Distance from the flat back edge to the rod centre. */
  offBack: number;
  holeDiameter: number;
  /** Zero-based layer indices of the lowest and highest slab carrying this rod. */
  fromLayer: number;
  toLayer: number;
  /** Length to cut the rod, in inches: the slabs it spans, plus thread for a nut at each end when it holds spaced slabs. */
  length: number;
  /** Outer face of the first slab to outer face of the last, in inches. Equal to length when the rod carries no nuts. */
  span?: number;
  /** Spaced slabs: one of the two rods along the back edge, or one through the body of the slabs. */
  role?: 'back' | 'body';
  /**
   * Spaced slabs: how each end of the rod is finished, first slab's end then last slab's.
   *   nut   - in the open: a washer and a full nut
   *   thin  - inside the stack, in the gap before the next slab: a thin (jam) nut
   *   glued - inside the stack where the gap is too small for any nut: cut flush and glued into its last slab
   */
  ends?: [RodEnd, RodEnd];
  /** Spacer sleeves needed on this rod when slabs are gapped (one per gap spanned). */
  spacerCount: number;
  spacerLength: number;
}

export interface SliceLayer {
  index: number;
  z: number;
  thickness: number;
  parts: Part2D[];
}

export type Rotation = 0 | 90 | 180 | 270;

export interface Placement {
  partId: string;
  sheetIndex: number;
  x: number;
  y: number;
  rotation: Rotation;
  nestedInPartId?: string;
}

export interface SheetLayout {
  index: number;
  width: number;
  height: number;
  placements: Placement[];
  utilization: number;
}

export interface WarningItem {
  id: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  partId?: string;
  layerIndex?: number;
}

export interface PipelineResult {
  layers: SliceLayer[];
  sheets: SheetLayout[];
  warnings: WarningItem[];
  achievedHeight: number;
  utilization: number;
  generatedAt: string;
  buildMode: BuildMode;
  /** Slabs mode only: shared alignment rods. */
  rods: RodInfo[];
  /**
   * Slabs held in a slotted backer: how many boards, rows of slots and tabs, the slot size in inches,
   * how far a tab reaches behind its slab, how far the board reaches past the outer slabs, and
   * whether the slots fall in two stepped lines.
   */
  slots?: { boards: number; rows: number; tabs: number; slotLength: number; slotWidth: number; tabDepth: number; border: number; staggered: boolean };
  /** Number of 4 × 8 ft stock sheets the nested sheets add up to. */
  stockSheets: number;
  /** Depth of the finished piece off the wall (wall art) or footprint depth (statue). */
  achievedDepth: number;
  /** Distance between the start of one slice and the next: thickness plus any gap. */
  pitch: number;
  slabDirection: SlabDirection;
  /** Slabs: total extent along the stacking direction, gaps included. */
  stackExtent: number;
  /** Painted portraits: a paint colour for each layer from the board up, the board's own, and how many pieces the layers come to. */
  painted?: { colours: string[]; backer: string; pieces: number };
}

export interface StoredRelief {
  /** Base64 of uint8 depth (0 to 255) at width × height. */
  base?: { source: ReliefSource; width: number; height: number; data: string };
  /** Base64 of uint8 mask (0 or 255) at the same size. */
  mask?: { width: number; height: number; data: string };
  /** Base64 of a painted portrait's marks at the same size: what is held low, and where fine detail stays. */
  marks?: { width: number; height: number; data: string };
}

export interface StackCarveProject {
  schemaVersion: 1;
  name: string;
  settings: ProjectSettings;
  sourceAsset: SourceAsset | null;
  placements: Placement[];
  relief?: StoredRelief;
  createdAt: string;
  updatedAt: string;
}
