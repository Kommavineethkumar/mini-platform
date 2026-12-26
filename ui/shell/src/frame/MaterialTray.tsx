// Materials, not themes: Quick Style's Material section (lab `labs.materials`, docs/design/mini-vision/settings.html#materials).
// A tray of physical swatches: press one, or drag it onto the window, and the shell's chrome takes that material at once, with
// Undo. While a swatch is dragged over the window it previews; letting go there keeps it, anywhere else (or Escape) does not.
// Theme from a photo opens below: drop or choose a photo, read on this device only (frame/readPhoto.ts), and see every
// text pair the derived palette was checked on, with what was nudged. Apply stays off, saying why, until every pair passes.
// The model is state/materials.ts, the live state state/materialsStore.ts. One tray, drawn in two places: inside the Look panel
// (frame/QuickStyle.tsx, `MaterialSection`) and in Settings › Appearance, next to Look (pages/settings/Appearance.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { Segmented } from "@mini/kit";
import "./materialTray.css";
import {
  MATERIALS, checkPalette, derivePhotoMaterial, formatRatio, materialName, type ChromePalette, type Derivation, type MaterialChoice, type Mode,
} from "../state/materials";
import {
  applyPhotoMaterial, chooseMaterial, glassCoversMaterial, materialState, materialUndo, previewMaterial, undoMaterial,
} from "../state/materialsStore";
import { resolvedTheme } from "../state/store";
import { readPhoto } from "./readPhoto";

/** The drag's own type, so a swatch is never mistaken for a file or a link. */
export const MATERIAL_MIME = "application/x-mini-material";
const DROP_ATTR = "data-material-drop";
/** The swatch being dragged now (module-wide: a drag outlives the render that started it). */
let dragging: MaterialChoice | null = null;

/** A swatch's face: the material's own plane and texture, with "Aa" in its ink. A photo's face draws its derived colours. */
function Face({ id, photo }: { id: MaterialChoice; photo: ChromePalette | null }) {
  const style = id === "photo" && photo ? { "--mt-plane": photo.plane, "--mt-ink": photo.ink, "--mt-hair": photo.hair, "--mt-grain": photo.grain, "--mt-accent": photo.accent } : undefined;
  return <span class="mt-face" data-m={id} style={style} aria-hidden="true"><span class="mt-aa">Aa</span></span>;
}

/** Where a tray is drawn. Each place has its own element ids, so both can be on screen at once; they share one live state. */
export type TrayPlace = "quickstyle" | "settings";
/** The element that holds a tray: over it a dragged swatch does not preview (the Look panel, or the tray's own box in Settings). */
const HOLDER = '.qs, [data-material-tray="settings"]';

/** Quick Style's Material section: a heading over the shared tray. */
export function MaterialSection() {
  return (
    <section class="qs-sec mt" aria-labelledby="qs-h-material">
      <h3 class="qs-h" id="qs-h-material">Material</h3>
      <MaterialTray place="quickstyle" />
    </section>
  );
}

/**
 * The Material tray, the same in Quick Style and in Settings › Appearance: one radio group with one tab stop, a press or the
 * arrow keys put a material on the window at once, a swatch dragged onto the window previews and a drop keeps it, and every
 * change has the same Undo for ten seconds (state/materialsStore.ts). Glass's note shows while Glass draws the window.
 */
export function MaterialTray({ place }: { place: TrayPlace }) {
  const ref = useRef<HTMLDivElement>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const s = materialState.value;
  const undo = materialUndo.value;
  const items: MaterialChoice[] = ["none", ...MATERIALS.map((m) => m.id), ...(s.photo ? ["photo" as const] : [])];
  const mode: Mode = resolvedTheme.value;
  const ids = trayIds(place);

  // A swatch dragged over the window previews it; over a tray's own panel it does not; a drop on the window keeps it.
  useEffect(() => {
    const root = document.documentElement;
    const inPanel = (t: EventTarget | null) => t instanceof Element ? !!t.closest(HOLDER) : t instanceof Node && !!t.parentElement?.closest(HOLDER);
    const mark = (on: boolean) => { if (on) root.setAttribute(DROP_ATTR, ""); else root.removeAttribute(DROP_ATTR); };
    const over = (e: DragEvent) => {
      if (!dragging) return;
      if (inPanel(e.target)) { previewMaterial(null); mark(false); return; }
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      previewMaterial(dragging); mark(true);
    };
    const leave = (e: DragEvent) => { if (dragging && !e.relatedTarget) { previewMaterial(null); mark(false); } };
    const drop = (e: DragEvent) => {
      if (!dragging || inPanel(e.target)) return;
      e.preventDefault();
      const c = dragging;
      dragging = null; mark(false);
      chooseMaterial(c);
    };
    const end = () => { dragging = null; previewMaterial(null); mark(false); };
    // The drag starts on a swatch (a native listener: the event's name is plain "dragstart" everywhere).
    const start = (e: DragEvent) => {
      const id = (e.target instanceof Element ? e.target.closest<HTMLElement>("[data-material]") : null)?.dataset.material as MaterialChoice | undefined;
      if (!id || id === "none") return;
      dragging = id;
      e.dataTransfer?.setData(MATERIAL_MIME, id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
    };
    const tray = ref.current;
    tray?.addEventListener("dragstart", start);
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("drop", drop);
    document.addEventListener("dragend", end);
    return () => {
      tray?.removeEventListener("dragstart", start);
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("drop", drop);
      document.removeEventListener("dragend", end);
      end();
    };
  }, []);

  // One tab stop; arrows, Home and End move and choose, like the panel's other rows.
  const move = (e: KeyboardEvent) => {
    const i = Math.max(0, items.indexOf(s.choice));
    const k = e.key;
    const n = k === "Home" ? 0 : k === "End" ? items.length - 1 : k === "ArrowRight" || k === "ArrowDown" ? (i + 1) % items.length : k === "ArrowLeft" || k === "ArrowUp" ? (i - 1 + items.length) % items.length : -1;
    const next = items[n];
    if (n < 0 || !next) return;
    e.preventDefault();
    chooseMaterial(next);
    requestAnimationFrame(() => ref.current?.querySelectorAll<HTMLElement>('[role="radio"]')[n]?.focus());
  };

  // Undo removes this button. Keep its focus on the restored swatch, not the one just undone.
  const putBack = (from: HTMLButtonElement) => {
    const doc = from.ownerDocument;
    // WebKit gives a pressed button no focus, so nothing may have it: the keyboard then still belongs in the tray.
    const at = doc.activeElement;
    if (!undoMaterial() || !doc.hasFocus() || (at !== from && at !== null && at !== doc.body)) return;
    const choice = materialState.peek().choice;
    ref.current?.querySelector<HTMLButtonElement>(`[data-material="${choice}"]`)?.focus({ preventScroll: true });
  };

  const settings = place === "settings";
  return (
    <div ref={ref} class="mt-host" data-material-tray={place}>
      <div class="mt-tray" role="radiogroup" aria-label="Material" aria-describedby={ids.how} onKeyDown={move}>
        {items.map((id) => {
          const on = s.choice === id;
          const name = materialName(id);
          const sentence = id === "none" ? "Plain: Mini's own chrome." : id === "photo" ? "Your photo: the colours taken from it, checked for contrast." : (MATERIALS.find((m) => m.id === id)?.sentence ?? name);
          return (
            // biome-ignore lint/a11y/useSemanticElements: a roving-tabindex radiogroup of draggable swatch buttons, per the ARIA radio group pattern
            <button key={id} type="button" role="radio" class="mt-sw" aria-checked={on} tabIndex={on ? 0 : -1} title={sentence} aria-label={name}
              draggable={id !== "none" ? true : undefined} data-material={id}
              onClick={() => chooseMaterial(id)}>
              <Face id={id} photo={id === "photo" && s.photo ? s.photo[mode] : null} />
              <span class="mt-cap">{name}</span>
            </button>
          );
        })}
      </div>
      <div class="qs-note mt-note" id={ids.how}>
        {glassCoversMaterial.value
          ? (settings ? "Glass is drawing the window now. A material shows once Look is Classic again." : "Glass is drawing the window now. A material shows once Glass is off, in Settings › Appearance › Look.")
          : settings
            ? <>Drag onto the window, or press a swatch. Glass is a look, not a material: it is the <b>Look</b> above.</>
            : <>Drag onto the window, or press a swatch. Glass is a look, not a material: it lives under <b>Look</b> in Settings › Appearance.</>}
      </div>
      {undo && (
        <div class="mt-undo" role="status">
          <span class="mt-undo-t">{undo.label}</span>
          <button type="button" class="qs-btn mt-btn" onClick={(e) => putBack(e.currentTarget)}>Undo</button>
        </div>
      )}
      <button type="button" class="qs-btn mt-btn mt-photo-b" aria-expanded={photoOpen} aria-controls={ids.photo} onClick={() => setPhotoOpen(!photoOpen)}>Theme from a photo…</button>
      {photoOpen && <PhotoPanel mode={mode} place={place} />}
    </div>
  );
}

/** The ids one tray uses: Quick Style keeps the first ones; Settings gets its own, so both can be open at once. */
export function trayIds(place: TrayPlace): { how: string; photo: string; why: string } {
  return place === "settings" ? { how: "mt-set-how", photo: "mt-set-photo", why: "mt-set-why" } : { how: "mt-how", photo: "mt-photo", why: "mt-why" };
}

type Reading = { state: "idle" } | { state: "reading" } | { state: "failed"; reason: string } | { state: "done"; d: Derivation };

/** Theme from a photo: drop or choose, see each pair, apply only when all pass. */
export function PhotoPanel({ mode, place = "quickstyle" }: { mode: Mode; place?: TrayPlace }) {
  const [reading, setReading] = useState<Reading>({ state: "idle" });
  const [shown, setShown] = useState<Mode>(mode);
  const [hot, setHot] = useState(false);
  const seq = useRef(0);

  const take = async (file: File | null | undefined) => {
    if (!file) return;
    const n = ++seq.current;
    setReading({ state: "reading" });
    const r = await readPhoto(file);
    if (n !== seq.current) return; // a newer photo was picked meanwhile
    if (!r.ok) { setReading({ state: "failed", reason: r.reason }); return; }
    setReading({ state: "done", d: derivePhotoMaterial(r.pixels) });
  };

  const d = reading.state === "done" ? reading.d : null;
  const fixed = d ? (shown === "light" ? d.light : d.dark) : undefined;
  const palette = d?.material?.[shown];
  const nudges = d ? (d.light?.nudges.length ?? 0) + (d.dark?.nudges.length ?? 0) : 0;
  const why = reading.state === "idle" ? "Pick a photo." : reading.state === "reading" ? "Reading the photo…" : reading.state === "failed" ? reading.reason : d && !d.ok ? d.reason : "";
  const canApply = !!d?.ok;
  const ids = trayIds(place);

  return (
    <div class="mt-photo" id={ids.photo}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a drop target for a photo file; the keyboard path is the Choose a photo button inside it */}
      <div class={`mt-drop${hot ? " hot" : ""}`}
        onDragOver={(e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setHot(true); } }}
        onDragLeave={() => setHot(false)}
        onDrop={(e) => { if (!e.dataTransfer?.files.length) return; e.preventDefault(); e.stopPropagation(); setHot(false); void take(e.dataTransfer.files[0]); }}>
        <p class="mt-drop-t">Drop your own photo, or choose one. It is read on this device and never uploaded; only the colours taken from it are kept.</p>
        <label class="qs-btn mt-btn mt-pick">
          <input type="file" accept="image/*" class="sr-only" aria-label="Choose a photo" onChange={(e) => { const f = (e.currentTarget as HTMLInputElement).files?.[0]; void take(f); (e.currentTarget as HTMLInputElement).value = ""; }} />
          Choose a photo…
        </label>
      </div>

      {palette && fixed && (
        <>
          <div class="mt-preview" aria-hidden="true" style={{ "--mt-plane": palette.plane, "--mt-head": palette.head, "--mt-ink": palette.ink, "--mt-muted": palette.muted, "--mt-accent": palette.accent, "--mt-hair": palette.hair }}>
            <span class="mt-pv-side"><span class="mt-pv-dot" /><span class="mt-pv-t">Weekly plan</span><span class="mt-pv-m">Notes</span></span>
            <span class="mt-pv-head"><span class="mt-pv-t">Browser</span></span>
          </div>
          <div class="mt-mode">
            <Segmented<Mode> label="Checks shown for" value={shown} onChange={setShown} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          </div>
          <table class="mt-checks">
            <caption class="sr-only">Contrast checks in {shown === "light" ? "Light" : "Dark"}</caption>
            <thead><tr><th scope="col">Pair</th><th scope="col">Ratio</th><th scope="col">Needs</th><th scope="col">Result</th></tr></thead>
            <tbody>
              {fixed.results.map((r) => {
                const n = fixed.nudges.find((x) => x.pair.id === r.pair.id);
                const result = !r.pass ? "Fails" : n ? `Nudged from ${formatRatio(n.from)}` : "Passes";
                return (
                  <tr key={r.pair.id} data-result={!r.pass ? "fail" : n ? "nudged" : "pass"}>
                    <th scope="row">{r.pair.label}</th>
                    <td class="num">{formatRatio(r.ratio)}</td>
                    <td class="num">{formatRatio(r.pair.needs)}</td>
                    <td>{result}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p class="qs-note mt-note">{nudges ? `Checked in Light and Dark. Mini nudged ${nudges} ${nudges === 1 ? "pair" : "pairs"} so text stays readable, which can mute the photo's colour.` : "Checked in Light and Dark. Every pair passed as it was."}</p>
        </>
      )}

      <div class="mt-apply">
        <button type="button" class="qs-btn mt-btn primary" disabled={!canApply} aria-describedby={why ? ids.why : undefined}
          onClick={() => { if (d?.ok && checkPalette(d.material.light).every((r) => r.pass) && checkPalette(d.material.dark).every((r) => r.pass)) applyPhotoMaterial(d.material); }}>
          Apply theme
        </button>
        {why && <span class="mt-why" id={ids.why} role={reading.state === "failed" || (d && !d.ok) ? "alert" : undefined}>{why}</span>}
      </div>
    </div>
  );
}
