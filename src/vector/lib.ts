// Typed doorway to the shared vector and rig libraries (plain ESM shared with the server and CLIs).
import * as model from '../../shared/vector/model.js';
import * as geom from '../../shared/vector/geom.js';
import * as svg from '../../shared/vector/svg.js';
import * as bool from '../../shared/vector/boolean.js';
import * as trace from '../../shared/vector/trace.js';
import * as evaluate from '../../shared/rig/evaluate.js';
import * as render from '../../shared/rig/render.js';
import * as analyze from '../../shared/rig/analyze.js';
import * as rigApi from '../../shared/rig/api.js';

export const VM: any = model;
export const G: any = geom;
export const SVG: any = svg;
export const B: any = bool;
export const TR: any = trace;
export const EV: any = evaluate;
export const RR: any = render;
export const AN: any = analyze;
export const RA: any = rigApi;

export type M6 = number[];
export interface Pt { x: number; y: number; ix: number; iy: number; ox: number; oy: number }
export interface Contour { closed: boolean; pts: Pt[] }
export interface Paint { type: 'solid' | 'linear' | 'radial'; color?: string; stops?: [number, string][]; x1?: number; y1?: number; x2?: number; y2?: number; cx?: number; cy?: number; r?: number }
export interface Stroke { paint: Paint; width: number; cap?: string; join?: string; dash?: number[] }
export interface VNode {
  id: string; type: string; name?: string; visible?: boolean; locked?: boolean; opacity?: number;
  transform?: { x?: number; y?: number; rotation?: number; scaleX?: number; scaleY?: number; skewX?: number; ox?: number; oy?: number };
  fill?: Paint | null; stroke?: Stroke | null; fillRule?: string; children?: VNode[]; [k: string]: any;
}
export interface VDoc { format: string; width: number; height: number; background: string | null; fps: number; nodes: VNode[]; rig?: any; clips?: any[]; meta: any }
