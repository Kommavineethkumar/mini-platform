// Accessibility that previews (docs/design/mini-vision/settings.html#access, labs.a11ypreview). In Settings › Appearance ›
// Accessibility each choice first redraws the real shell as a preview: nothing is kept until Apply, the preview puts itself
// back after a minute, and after Apply one step puts the old settings back. This module is the pure part: the settings it
// covers, what differs between two of them, the sentences that say so, and the numbers measured on the real UI before and
// after (text size, contrast ratios, target size, animation length). The store (a11yPreviewStore.ts) applies and keeps.
import type { MotionPref, TextSize } from "@mini/kit";
import { contrastRatio, parseColor, type Rgb, type Rgba } from "@mini/kit";
import type { ColorFilter, Contrast, Targets, Transparency } from "./appearance";

/** A colour-vision check: the shell drawn as someone with that colour blindness sees it. Never kept, only previewed. */
export type Vision = "none" | "protanopia" | "deuteranopia" | "tritanopia";

/** Everything the preview can change. All but `vision` are real settings that Apply keeps. */
export interface A11ySettings {
  textSize: TextSize;
  motion: MotionPref;
  transparency: Transparency;
  contrast: Contrast;
  targets: Targets;
  filter: ColorFilter;
  vision: Vision;
}
export type A11yField = keyof A11ySettings;
/** The order rows and sentences use. */
export const A11Y_FIELDS: readonly A11yField[] = ["textSize", "motion", "transparency", "contrast", "targets", "filter", "vision"];
/** Fields Apply keeps (the vision check is a look, never a setting). */
export const KEPT_FIELDS: readonly A11yField[] = A11Y_FIELDS.filter((f) => f !== "vision");

/** How long a preview stands before it puts itself back, if nobody presses Apply. */
export const PREVIEW_MS = 60_000;
/** How long "Put back how it was" stays offered after Apply. */
export const PUT_BACK_MS = 10 * 60_000;

export const VISIONS: readonly { readonly id: Vision; readonly label: string; readonly long: string }[] = [
  { id: "none", label: "Off", long: "no colour-vision check" },
  { id: "protanopia", label: "Red-blind", long: "seen as red-blind (protanopia)" },
  { id: "deuteranopia", label: "Green-blind", long: "seen as green-blind (deuteranopia)" },
  { id: "tritanopia", label: "Blue-blind", long: "seen as blue-blind (tritanopia)" },
];

/**
 * Colour-vision simulation matrices for linear RGB, full severity (Machado, Oliveira and Fernandes 2009, "A physiologically
 * based model for simulation of color vision deficiency"). SVG filters work in linear RGB by default, so they fit as is.
 */
export const CVD_MATRICES: Readonly<Record<Exclude<Vision, "none">, readonly number[]>> = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};
/** The 3×3 matrix as an `feColorMatrix` `values` string (4×5, alpha kept). */
export function feMatrix(m: readonly number[]): string {
  const r = (i: number) => `${m[i * 3]} ${m[i * 3 + 1]} ${m[i * 3 + 2]} 0 0`;
  return `${r(0)} ${r(1)} ${r(2)} 0 0 0 1 0`;
}

const TEXT_LABEL: Record<TextSize, string> = { small: "Small", default: "Default", large: "Large", larger: "Larger" };

/** What the motion setting does now: "system" follows the OS. */
export const effectiveMotion = (m: MotionPref, osReduced: boolean): "full" | "reduced" | "off" => (m === "system" ? (osReduced ? "reduced" : "full") : m);

/**
 * The motion to preview when the person picks Full, Reduced or Off: picking what "system" already gives keeps "system", so a
 * choice that changes nothing on screen is not a change to keep.
 */
export function motionDraft(committed: MotionPref, picked: "full" | "reduced" | "off", osReduced: boolean): MotionPref {
  return committed === "system" && effectiveMotion("system", osReduced) === picked ? "system" : picked;
}

/** The fields that differ between two settings, in row order. */
export function changedFields(from: A11ySettings, to: A11ySettings): A11yField[] {
  return A11Y_FIELDS.filter((f) => from[f] !== to[f]);
}
/** True when Apply would keep something (a vision check alone keeps nothing). */
export function hasKeepable(from: A11ySettings, to: A11ySettings): boolean {
  return KEPT_FIELDS.some((f) => from[f] !== to[f]);
}
/** `to` with the check-only fields put back to `from`'s: what Apply keeps. */
export function keepable(from: A11ySettings, to: A11ySettings): A11ySettings {
  return { ...to, vision: from.vision };
}

/** A short name for a field's new value, as the preview bar lists it: "Larger text", "Reduce motion". */
export function changeLabel(field: A11yField, s: A11ySettings, osReduced = false): string {
  switch (field) {
    case "textSize": return s.textSize === "default" ? "Default text size" : `${TEXT_LABEL[s.textSize]} text`;
    case "motion": return s.motion === "system" ? `Motion as your system (${effectiveMotion("system", osReduced)})` : s.motion === "reduced" ? "Reduce motion" : s.motion === "off" ? "Motion off" : "Full motion";
    case "transparency": return s.transparency === "reduced" ? "Reduce transparency" : s.transparency === "full" ? "Keep transparency" : "Transparency as your system";
    case "contrast": return s.contrast === "more" ? "Increase contrast" : "Contrast as your system";
    case "targets": return s.targets === "large" ? "Bigger targets" : "Standard targets";
    case "filter": return s.filter === "greyscale" ? "Greyscale" : "No colour filter";
    case "vision": return s.vision === "none" ? "No colour-vision check" : `Check: ${VISIONS.find((v) => v.id === s.vision)?.long ?? s.vision}`;
  }
}
/** "Larger text, Increase contrast and Bigger targets"; "" when nothing changed. */
export function describeChanges(from: A11ySettings, to: A11ySettings, osReduced = false, fields: readonly A11yField[] = changedFields(from, to)): string {
  const names = fields.map((f) => changeLabel(f, to, osReduced));
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// ---------------------------------------------------------------- numbers measured on the real UI
/** What the preview measures on the sample of the real UI. A missing number could not be read. */
export interface A11yMeasures {
  /** Body text, in px. */
  textPx?: number;
  /** Secondary text against its background, WCAG ratio. */
  mutedRatio?: number;
  /** A hairline border against its background. */
  hairRatio?: number;
  /** A standard button's height, in px. */
  targetPx?: number;
  /** The kit's base animation length (--dur-base), in ms. */
  durMs?: number;
  /** The blur behind a glass surface (the menu material's backdrop filter), in px; 0 when it is solid. */
  blurPx?: number;
  /** The opacity of a glass surface's fill (the menu material), in percent: 100 when it is solid. */
  glassPct?: number;
  /** How much colour the page draws with: 100 when unfiltered, 0 in greyscale. Not readable under a colour-vision check. */
  colourPct?: number;
}
export interface MeasureRow { id: keyof A11yMeasures; label: string; from: string; to: string }

const trim = (n: number, digits: number) => String(Number(n.toFixed(digits)));
const FORMAT: Record<keyof A11yMeasures, { label: string; fmt: (n: number) => string; eps: number }> = {
  textPx: { label: "Body text", fmt: (n) => `${trim(n, 1)} px`, eps: 0.05 },
  mutedRatio: { label: "Secondary text contrast", fmt: (n) => `${trim(n, 1)}:1`, eps: 0.05 },
  hairRatio: { label: "Border contrast", fmt: (n) => `${trim(n, 1)}:1`, eps: 0.05 },
  targetPx: { label: "Button height", fmt: (n) => `${trim(n, 0)} px`, eps: 0.5 },
  durMs: { label: "Animation length", fmt: (n) => `${trim(n, 0)} ms`, eps: 0.5 },
  blurPx: { label: "Glass blur", fmt: (n) => `${trim(n, 0)} px`, eps: 0.5 },
  glassPct: { label: "Glass opacity", fmt: (n) => `${trim(n, 0)} %`, eps: 0.5 },
  colourPct: { label: "Colour", fmt: (n) => `${trim(n, 0)} %`, eps: 0.5 },
};
/** The numbers that changed, as rows "Body text: 13 px → 16.9 px". A number missing on either side is left out. */
export function diffMeasures(before: A11yMeasures, after: A11yMeasures): MeasureRow[] {
  const out: MeasureRow[] = [];
  for (const id of Object.keys(FORMAT) as (keyof A11yMeasures)[]) {
    const a = before[id], b = after[id];
    if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b)) continue;
    const f = FORMAT[id];
    if (Math.abs(a - b) < f.eps) continue;
    out.push({ id, label: f.label, from: f.fmt(a), to: f.fmt(b) });
  }
  return out;
}

/** A CSS time ("90ms", " 0.2s") in ms; undefined when it is not one. */
export function parseDuration(css: string | null | undefined): number | undefined {
  const m = /^\s*(-?[\d.]+)\s*(ms|s)\s*$/.exec(css ?? "");
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? (m[2] === "s" ? n * 1000 : n) : undefined;
}
/** A px length ("13px") as a number; undefined otherwise. */
export function parsePx(css: string | null | undefined): number | undefined {
  const m = /^\s*([\d.]+)px\s*$/.exec(css ?? "");
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) ? n : undefined;
}
/** The blur in a computed backdrop filter ("blur(16px) saturate(1.4)") in px; 0 for "none"; undefined when it says nothing. */
export function parseBlur(css: string | null | undefined): number | undefined {
  const v = (css ?? "").trim();
  if (v === "none") return 0;
  const m = /blur\(\s*([\d.]+)px\s*\)/.exec(v);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) ? n : undefined;
}
/** The colour left by a computed filter, in percent: "none" is 100, "grayscale(1)" is 0; undefined for anything else (a url()). */
export function parseColourPct(css: string | null | undefined): number | undefined {
  const v = (css ?? "").trim();
  if (v === "none") return 100;
  const m = /^grayscale\(\s*([\d.]+)(%?)\s*\)$/.exec(v);
  if (!m) return undefined;
  const n = Number(m[1]) / (m[2] ? 100 : 1);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, 1 - n)) * 100 : undefined;
}
/** The kit's parser, plus `color(srgb r g b / a)`, which newer engines return for mixed colours. */
export function readColor(css: string | null | undefined): Rgba | null {
  if (!css) return null;
  const p = parseColor(css);
  if (p) return p;
  const m = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\)$/i.exec(css.trim());
  if (!m) return null;
  const n = (s: string) => Math.min(1, Math.max(0, Number(s)));
  const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  const rgb: Rgb = [n(m[1]!), n(m[2]!), n(m[3]!)];
  return rgb.every(Number.isFinite) && Number.isFinite(alpha) ? { rgb, alpha: Math.min(1, Math.max(0, alpha)) } : null;
}
/** Layers from the element outwards, flattened onto `base` (the page behind everything): the colour the eye sees. */
export function flattenLayers(layers: readonly Rgba[], base: Rgb): Rgb {
  let out: Rgb = base;
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i]!;
    out = [0, 1, 2].map((k) => l.rgb[k]! * l.alpha + out[k]! * (1 - l.alpha)) as unknown as Rgb;
  }
  return out;
}
/** A foreground (which may be see-through) against a flattened background; undefined when it cannot be read. */
export function ratioOver(fg: Rgba | null, bg: Rgb): number | undefined {
  if (!fg) return undefined;
  const c = flattenLayers([fg], bg);
  const r = contrastRatio(c, bg);
  return Number.isFinite(r) ? r : undefined;
}

/** "0:45" for the countdown. */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
