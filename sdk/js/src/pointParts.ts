/**
 * "Change it by pointing" inside an app (CONTRACT § 5, "Pointing at an app's parts"): `mini.point.parts(map)` names the app's
 * parts so that, while the person points at parts of Mini, the shell can outline the one under the pointer, call it by its name
 * and open the app's own settings at the section it maps to.
 *
 * The map is keyed by the app's `data-mini-region` ids (the ones the layout editor already reads), so no new markup is needed:
 *
 *     mini.point.parts({ "note-list": { label: "Notes list", section: "settings", row: "sort" } });
 *
 * While pointing, the shell's layer covers the window, so the shell asks: `point.at {x, y, seq}` in this frame's viewport. The
 * SDK finds the element there, walks up to the nearest region the map names and answers `point.part {seq, part}` with its label,
 * section, row and rect, or `part: null`. For Tab and the arrow keys the shell asks `point.list {seq}` instead, and the SDK answers
 * `point.parts {seq, parts}`: every named part on screen now (at most 32, in document order), with the same fields. Nothing else
 * about the page leaves the frame. An app that never calls `parts` answers nothing and stays one part, as before. The shell only
 * reads the answers: it changes nothing in the app.
 */
import { isPointPartId, parsePointAt, parsePointList, parsePointPartDef, POINT_HOVER_FRESH_MS, POINT_PARTS_MAX, type PointPart, type PointPartDef, type ShellKeyPoint } from "@mini/types/pointParts";

export type { AppSettingsSection, PointPart, PointPartDef, ShellKeyPoint } from "@mini/types/pointParts";

export interface MiniPoint {
  /**
   * Name this app's parts for pointing: a map from a `data-mini-region` id to its label and settings section. A later call
   * replaces the map. Returns a function that stops answering (the frame is then one part again). Entries that are not valid
   * (an id that is not a region id, an empty or long label, an unknown section) are left out.
   */
  parts(map: Readonly<Record<string, PointPartDef>>): () => void;
}

const REGION_ATTR = "data-mini-region";

/** Keep the valid entries of a part map. */
export function cleanPartMap(map: Readonly<Record<string, unknown>>): Map<string, PointPartDef> {
  const out = new Map<string, PointPartDef>();
  for (const [id, raw] of Object.entries(map ?? {})) {
    const def = isPointPartId(id) ? parsePointPartDef(raw) : null;
    if (def) out.set(id, def);
    else console.warn(`[mini] point.parts: "${id}" left out (needs a region id, a label of 1 to 60 characters and a known section)`);
  }
  return out;
}

/** The named part at `el`: itself or its nearest ancestor whose region id the map names, with its rect. Null when none. */
export function partAt(map: ReadonlyMap<string, PointPartDef>, el: Element | null): PointPart | null {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const id = e.getAttribute(REGION_ATTR);
    const def = id ? map.get(id) : undefined;
    if (!id || !def) continue;
    const r = e.getBoundingClientRect();
    return { id, ...def, rect: { x: r.left, y: r.top, w: r.width, h: r.height } };
  }
  return null;
}

/**
 * Every named part on screen in `doc`, in document order (an outer part before its inner ones): elements whose region id the map
 * names and whose box is not empty. At most `POINT_PARTS_MAX`.
 */
export function partsIn(map: ReadonlyMap<string, PointPartDef>, doc: Document): PointPart[] {
  const out: PointPart[] = [];
  const seen = new Set<string>();
  for (const e of Array.from(doc.querySelectorAll(`[${REGION_ATTR}]`))) {
    const id = e.getAttribute(REGION_ATTR);
    const def = id ? map.get(id) : undefined;
    if (!id || !def || seen.has(id)) continue;
    const r = e.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    seen.add(id);
    out.push({ id, ...def, rect: { x: r.left, y: r.top, w: r.width, h: r.height } });
    if (out.length >= POINT_PARTS_MAX) break;
  }
  return out;
}

export interface PointDeps {
  /** Listen for a shell message, now or once the bridge exists. */
  onBridge(type: string, cb: (m: Record<string, unknown>) => void): void;
  post(type: string, payload: Record<string, unknown>): void;
  getDocument(): Document | undefined;
  /** The clock, for tests. */
  now?: () => number;
}

/** The runtime's side of `mini.point`: `here` is what `shell.key` carries with ⌘, (shellKeys.ts). Not part of the public API. */
export interface PointRuntime extends MiniPoint {
  /**
   * With ⌘, pressed in this frame: whether the pointer is pointing here (it moved over this document in the last few seconds and
   * its last act was not a press) and the named part under it. Undefined when the app named no parts, so nothing is added.
   */
  here(): ShellKeyPoint | undefined;
}

export function makePoint(deps: PointDeps): PointRuntime {
  let map: Map<string, PointPartDef> | null = null;
  let listening = false;
  const now = deps.now ?? (() => Date.now());
  /** Where the pointer last moved in this document (kept here: the position never leaves the frame). */
  let hover: { x: number; y: number; at: number } | null = null;
  /** After a press: where it was. A move further than a few pixels from it counts as pointing again (the shell's rule). */
  let pressedAt: { x: number; y: number } | null = null;
  let watched: Document | null = null;
  const watch = (doc: Document | undefined) => {
    if (!doc || watched || typeof doc.addEventListener !== "function") return;
    watched = doc;
    const o = { capture: true, passive: true } as const;
    doc.addEventListener("pointermove", (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (pressedAt) {
        if (Math.hypot(e.clientX - pressedAt.x, e.clientY - pressedAt.y) <= 4) return;
        pressedAt = null;
      }
      hover = { x: e.clientX, y: e.clientY, at: now() };
    }, o);
    doc.addEventListener("pointerdown", (e: PointerEvent) => { hover = null; pressedAt = { x: e.clientX, y: e.clientY }; }, o);
    // Left this document (into the shell or out of the window): nothing here is pointed at.
    doc.addEventListener("pointerout", (e: PointerEvent) => { if (!e.relatedTarget) hover = null; }, o);
  };
  const answer = (m: Record<string, unknown>) => {
    if (!map) return; // no parts named: stay silent, so the shell keeps the frame as one part
    const at = parsePointAt(m);
    const doc = deps.getDocument();
    if (!at || !doc) return;
    const el = typeof doc.elementFromPoint === "function" ? doc.elementFromPoint(at.x, at.y) : null;
    deps.post("point.part", { seq: at.seq, part: partAt(map, el) });
  };
  const list = (m: Record<string, unknown>) => {
    if (!map) return;
    const at = parsePointList(m);
    const doc = deps.getDocument();
    if (!at || !doc || typeof doc.querySelectorAll !== "function") return;
    deps.post("point.parts", { seq: at.seq, parts: partsIn(map, doc) });
  };
  return {
    parts(next) {
      const mine = cleanPartMap(next);
      map = mine;
      if (!listening) { listening = true; deps.onBridge("point.at", answer); deps.onBridge("point.list", list); }
      watch(deps.getDocument());
      return () => { if (map === mine) map = null; };
    },
    here() {
      if (!map) return undefined;
      const doc = deps.getDocument();
      if (!doc || !hover || now() - hover.at > POINT_HOVER_FRESH_MS) return { here: false, part: null };
      const el = typeof doc.elementFromPoint === "function" ? doc.elementFromPoint(hover.x, hover.y) : null;
      return { here: true, part: partAt(map, el) };
    },
  };
}
