// Materials, not themes: the live state (lab `labs.materials`; the model is state/materials.ts, the tray frame/MaterialTray.tsx).
// The chosen material is kept on this device only (`localStorage["mini.material.v1"]`): the choice and, for Theme from a photo,
// the derived colours. The photo itself is read into a small canvas in the tray, measured, and dropped; nothing is sent or kept.
//
// A choice applies at once (the whole shell is the preview), and Undo for ten seconds puts back exactly what was on before, in
// the tray and on the toast. While a swatch is dragged over the window it previews without being kept; letting go anywhere but
// the window (or pressing Escape) leaves things as they were. With the lab off the root carries no material, whatever is kept.
import { computed, effect, signal } from "@preact/signals";
import { labMaterials } from "./labSignals";
import { followCoreLab } from "./labs";
import { effectiveLook } from "./glass";
import { dismissToast, toast } from "./store";
import { announce } from "./announce";
import {
  EMPTY_STATE, MATERIAL_LS, applyMaterial, materialName, readMaterialState, writeMaterialState, type MaterialChoice, type MaterialState, type PhotoMaterial,
} from "./materials";

const readLs = (): MaterialState => {
  try { return readMaterialState(globalThis.localStorage?.getItem(MATERIAL_LS) ?? null); } catch { return EMPTY_STATE; }
};

/** What is kept: the choice and the photo's colours. */
export const materialState = signal<MaterialState>(readLs());
/** A swatch being dragged over the window, shown but not kept. */
export const materialPreview = signal<MaterialChoice | null>(null);
/** What the chrome wears now. */
export const wornMaterial = computed<MaterialChoice>(() => {
  if (!labMaterials.value) return "none";
  const c = materialPreview.value ?? materialState.value.choice;
  return c === "photo" && !materialState.value.photo ? "none" : c;
});
/** Liquid Glass draws the window: a material waits underneath until Glass is off (Glass is a look, not a material). */
export const glassCoversMaterial = computed(() => effectiveLook.value === "liquid");

export const UNDO_MS = 10_000;
export interface MaterialUndo { before: MaterialState; label: string; until: number }
/** The last change, while it can still be undone (the tray's Undo; the toast carries the same one). */
export const materialUndo = signal<MaterialUndo | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | null = null;
let toastId: number | null = null;

function keep(s: MaterialState): void {
  materialState.value = s;
  try { globalThis.localStorage?.setItem(MATERIAL_LS, writeMaterialState(s)); } catch { /* private mode or full: it still applies for now */ }
}

function commit(next: MaterialState, label: string, now: number): boolean {
  const before = materialState.peek();
  if (before.choice === next.choice && before.photo === next.photo) return false;
  keep(next);
  materialPreview.value = null;
  if (undoTimer) clearTimeout(undoTimer);
  materialUndo.value = { before, label, until: now + UNDO_MS };
  undoTimer = setTimeout(() => { materialUndo.value = null; undoTimer = null; }, UNDO_MS);
  if (toastId !== null) dismissToast(toastId);
  toastId = toast(label, { icon: "wand", ttl: UNDO_MS, action: "Undo", undo: true, onAction: () => { undoMaterial(); } });
  announce(label);
  return true;
}

const sentence = (c: MaterialChoice) => (c === "none" ? "The plain shell is back." : c === "photo" ? "Your photo's colours are on the window." : `${materialName(c)} is on the window.`);

/** Put a material on the window (a press, or a drop). False when it was already on. */
export function chooseMaterial(c: MaterialChoice, now = Date.now()): boolean {
  const s = materialState.peek();
  if (c === "photo" && !s.photo) return false;
  return commit({ choice: c, photo: s.photo }, sentence(c), now);
}

/** Apply a photo's checked colours (the tray only calls this when every pair passed). */
export function applyPhotoMaterial(photo: PhotoMaterial, now = Date.now()): boolean {
  return commit({ choice: "photo", photo }, sentence("photo"), now);
}

/** Put back what was on before the last change. False when there is nothing to undo. */
export function undoMaterial(now = Date.now()): boolean {
  const u = materialUndo.peek();
  if (!u || now > u.until) return false;
  keep(u.before);
  materialPreview.value = null;
  materialUndo.value = null;
  if (undoTimer) { clearTimeout(undoTimer); undoTimer = null; }
  if (toastId !== null) { dismissToast(toastId); toastId = null; }
  announce(`Undone. ${materialName(u.before.choice)} is back.`);
  return true;
}

/** Show a material while a swatch is dragged over the window; null puts back what is kept. */
export function previewMaterial(c: MaterialChoice | null): void {
  if (c === "photo" && !materialState.peek().photo) c = null;
  if (materialPreview.peek() !== c) materialPreview.value = c;
}

function dropUndoAndPreview(): void {
  if (materialPreview.peek() !== null) materialPreview.value = null;
  if (materialUndo.peek() !== null) materialUndo.value = null;
  if (undoTimer) { clearTimeout(undoTimer); undoTimer = null; }
  if (toastId !== null) { dismissToast(toastId); toastId = null; }
}

/** Tests: start clean. */
export function resetMaterialsForTests(s: MaterialState = EMPTY_STATE): void {
  materialState.value = s;
  materialPreview.value = null;
  materialUndo.value = null;
  if (undoTimer) { clearTimeout(undoTimer); undoTimer = null; }
}

let wired = false;
/** Follow the lab, the kept choice and a drag's preview onto the root. Idempotent. */
export function wireMaterials(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    // Off after use: nothing is left to undo, and no toast or preview lingers for a feature that is no longer there.
    if (!labMaterials.value) dropUndoAndPreview();
    const c = wornMaterial.value;
    applyMaterial(c, c === "photo" ? materialState.value.photo : null);
  });
  // Another window of Mini changed it: follow, so every window wears the same material.
  globalThis.addEventListener?.("storage", (e: StorageEvent) => { if (e.key === MATERIAL_LS) materialState.value = readLs(); });
}

/**
 * A runtime or pop-out window: it follows the Materials lab alone (not every lab, which only the main window follows) and wears
 * what the main window wears, the same choice from this device's storage, so its bar, gutter and pane heads match. With the lab
 * off it carries no material, exactly as before. Idempotent.
 */
export function wireMaterialsInWindow(): void {
  followCoreLab("materials");
  wireMaterials();
}
