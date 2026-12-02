/**
 * Nesting (auto-arrange) data model.
 *
 * The engines only see plain polygons in millimetres: they know nothing about
 * Fabric, Paper or the UI. That keeps them testable in Node and lets several
 * engines (the raster engine shipped today, a physics "gravity + shake" engine
 * later…) plug into the same dialog through {@link NestEngine}.
 *
 * Coordinates are scene coordinates: millimetres, Y pointing down.
 */

export interface Pt {
  x: number;
  y: number;
}

/** A closed polygon (the closing edge last → first is implicit). */
export type Ring = Pt[];

/**
 * Geometry of a part or an obstacle. All sub-shapes move together.
 *
 * - `rings` is the cut silhouette, filled with the even-odd rule, so inner
 *   rings are through holes other parts may be nested into.
 * - `solids` are closed shapes filled on their own (engravings, text boxes):
 *   they never create holes.
 * - `lines` are open polylines (scores, engraved strokes) that must stay clear
 *   of other parts but enclose nothing.
 */
export interface NestShape {
  rings: Ring[];
  solids: Ring[];
  lines: Pt[][];
}

/** One rigid piece to place. */
export interface NestPart extends NestShape {
  id: string;
  /** False when the part must never be mirrored (it holds readable text…). */
  canMirror: boolean;
  /** Copies to place. The placement ids are `${id}#${copyIndex}` beyond 1. */
  quantity: number;
}

/** The board the parts are nested into, in scene coordinates. */
export interface NestSheet {
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * Irregular sheet (an offcut): parts must stay inside these rings (even-odd)
   * as well as inside the rectangle above, which should be their bounds.
   */
  boundary?: Ring[];
  /** Fixed shapes on the sheet that parts must keep `spacing` away from. */
  obstacles?: NestShape[];
}

export type Corner = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
export type Side = 'top' | 'bottom' | 'left' | 'right';

/** Where the reusable offcut should end up. */
export type LeftoverMode =
  | { kind: 'center' }
  | { kind: 'corner'; corner: Corner }
  | { kind: 'side'; side: Side };

export interface NestOptions {
  /** Minimum distance between two parts, mm. */
  spacing: number;
  /** Minimum distance between a part and the sheet edge, mm. */
  margin: number;
  /** Rotation step in degrees. 0 = never rotate; free rotation uses a fine step. */
  rotationStep: number;
  allowMirror: boolean;
  leftover: LeftoverMode;
  /**
   * Common-line cutting (V2): parts may share a straight cut. Not exposed in
   * the UI yet; engines must ignore it until they support it.
   */
  commonLine: boolean;
  /** Search budget in seconds; the engine returns its best result after it. */
  timeLimit: number;
  /** Seed for the engine's pseudo-random generator (reproducible runs). */
  seed: number;
  /** Variant index so parallel workers explore different strategies. */
  variant: number;
}

/**
 * Final position of one part: mirror (x → -x) first, then rotate clockwise by
 * `angle` degrees around the scene origin, then translate by (x, y).
 */
export interface Placement {
  partId: string;
  angle: number;
  mirrored: boolean;
  x: number;
  y: number;
}

/** Two parts sharing a straight cut (V2, common-line cutting). */
export interface SharedEdge {
  a: string;
  b: string;
  from: Pt;
  to: Pt;
}

export interface LeftoverInfo {
  /** Largest empty axis-aligned rectangle on the sheet, mm. */
  width: number;
  height: number;
  x: number;
  y: number;
}

export interface NestResult {
  placements: Placement[];
  /** Part ids that did not fit on the sheet. */
  unplaced: string[];
  /** Part area / sheet area, 0..1. */
  utilization: number;
  /** Lower is better; only comparable between runs with the same inputs. */
  score: number;
  leftover: LeftoverInfo | null;
  sharedEdges: SharedEdge[];
  evaluations: number;
  elapsedMs: number;
}

export interface NestEngine {
  id: string;
  label: string;
  /**
   * Search placements. Must call `onProgress` with every improved result, stop
   * quickly when `signal` aborts and resolve with the best result found.
   */
  run(
    parts: NestPart[],
    sheet: NestSheet,
    options: NestOptions,
    onProgress: (best: NestResult) => void,
    signal: AbortSignal,
  ): Promise<NestResult>;
}
