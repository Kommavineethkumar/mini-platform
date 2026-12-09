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
 * section, row and rect, or `part: null`. Nothing else about the page leaves the frame. An app that never calls `parts` answers
 * nothing and stays one part, as before. The shell only reads the answer: it changes nothing in the app.
 */
import { isPointPartId, parsePointAt, parsePointPartDef, type PointPart, type PointPartDef } from "@mini/types/pointParts";

export type { AppSettingsSection, PointPart, PointPartDef } from "@mini/types/pointParts";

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

export interface PointDeps {
  /** Listen for a shell message, now or once the bridge exists. */
  onBridge(type: string, cb: (m: Record<string, unknown>) => void): void;
  post(type: string, payload: Record<string, unknown>): void;
  getDocument(): Document | undefined;
}

export function makePoint(deps: PointDeps): MiniPoint {
  let map: Map<string, PointPartDef> | null = null;
  let listening = false;
  const answer = (m: Record<string, unknown>) => {
    if (!map) return; // no parts named: stay silent, so the shell keeps the frame as one part
    const at = parsePointAt(m);
    const doc = deps.getDocument();
    if (!at || !doc) return;
    const el = typeof doc.elementFromPoint === "function" ? doc.elementFromPoint(at.x, at.y) : null;
    deps.post("point.part", { seq: at.seq, part: partAt(map, el) });
  };
  return {
    parts(next) {
      const mine = cleanPartMap(next);
      map = mine;
      if (!listening) { listening = true; deps.onBridge("point.at", answer); }
      return () => { if (map === mine) map = null; };
    },
  };
}
