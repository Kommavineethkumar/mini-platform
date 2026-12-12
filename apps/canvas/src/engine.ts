// The engine boundary: the calls that turn a board into pixels, hits and pictures, by the names and signatures they
// have today. Everything here is a pure function of what it is handed. A second engine (Rust/Wasm) would answer these
// same calls; test/engine.contract.test.ts is what it would have to pass.
//
// Outside the boundary, on the shell side: reading the theme (palette.ts), measuring text with a real canvas
// (exportImage.ts) and painting to one (boardPicture.ts). `Layout` crosses as a handle the engine owns, not as plain
// data, so that the spatial index is built once per board version and not once per call.
//
// Types only: importing this file runs nothing.
import type { Doc } from "./model";
import type { ExportScope } from "./exportScope";
import type { SvgOptions } from "./exportSvg";
import type { Palette, Scene } from "./render";
import type { Layout } from "./spatial";
import type { TextMeasure } from "./textLayout";
import type { Viewport } from "./tools";

/** Paints a scene: `(g, scene, vp, size, pal) => number`. */
export type EngineDraw = typeof import("./render").draw;
/** The topmost shape at a point: `(layout, px, py, slop?) => ShapeId | null`. */
export type EngineHitTest = typeof import("./spatial").hitTest;
export type EngineExportSvg = typeof import("./exportSvg").exportSvg;
export type EngineExportScene = typeof import("./exportScope").exportScene;
export type EngineDrawnBounds = typeof import("./exportScope").drawnBounds;
export type EngineBoundsOfAll = typeof import("./fit").boundsOfAll;

export type { Doc, ExportScope, Layout, Palette, Scene, SvgOptions, TextMeasure, Viewport };

/** The surface `draw` paints to: its size in CSS pixels and the device's pixel ratio. */
export interface EngineSize { w: number; h: number; dpr: number }
