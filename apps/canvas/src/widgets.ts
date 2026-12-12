// The Canvas widget: pure shaping of what the canvas keeps in `storage.kv` into `WidgetData` (CONTRACT § 3.7). No DOM, no ctx.
// A canvas is a collab room named "canvas" (collab.ts). In a personal workspace its entries live under `collab/v1/p/canvas/e/<id>`;
// a team canvas keeps a read cache under `collab/v1/t/<scope key>/canvas/e/<id>`. Each entry is `{value, seq, by, at}` or a tombstone.

export const APP_ID = "dev.mini.canvas";
/** Entries read per board: a board with more is shown as "N+" so one refresh stays cheap. */
export const READ_CAP = 120;
export const MAX_ROWS = 6;

export type BoardKind = "personal" | "workspace" | "project";
export interface Board { kind: BoardKind; shapes: number; frames: number; texts: number; capped: boolean; editedAt: number | null }

export interface CanvasWidget {
  kind: "list" | "empty";
  title: string; updatedAt: number; private: true;
  items?: { id: string; title: string; subtitle: string; time?: number; icon: string; private: true; open: { app: string; view: string } }[];
  footer?: { text: string; open: { app: string; view: string } };
  empty?: { text: string };
  glance: { text: string; icon: string };
}

/** The kv prefixes of the boards in a list of storage keys: `collab/v1/p` (personal) and `collab/v1/t/<scope>` (team caches). */
export function boardPrefixes(keys: string[]): { prefix: string; kind: BoardKind }[] {
  const seen = new Map<string, BoardKind>();
  for (const k of keys) {
    const m = /^(collab\/v1\/(?:p|t\/[^\n]+?))\/canvas\/(?:meta|e\/[^/]+|a\/[^/]+)$/.exec(k);
    const prefix = m?.[1];
    if (!prefix) continue;
    seen.set(prefix, prefix === "collab/v1/p" ? "personal" : prefix.startsWith("collab/v1/t/j:") ? "project" : "workspace");
  }
  return [...seen].map(([prefix, kind]) => ({ prefix, kind })).sort((a, b) => a.prefix.localeCompare(b.prefix));
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One board from the entries read: tombstones and malformed records are not shapes. */
export function summarizeBoard(kind: BoardKind, entries: unknown[], keyCount: number): Board {
  let shapes = 0, frames = 0, texts = 0, editedAt: number | null = null;
  for (const e of entries) {
    if (!e || typeof e !== "object") continue;
    const r = e as { value?: { kind?: unknown }; at?: unknown; tomb?: unknown };
    if (num(r.at) && (editedAt === null || r.at > editedAt)) editedAt = r.at; // a deletion is an edit too
    if (r.tomb === true || !r.value || typeof r.value !== "object") continue;
    shapes++;
    if (r.value.kind === "frame") frames++;
    else if (r.value.kind === "text") texts++;
  }
  const capped = keyCount > entries.length;
  return { kind, shapes, frames, texts, capped, editedAt };
}

const LABEL: Record<BoardKind, string> = { personal: "Personal canvas", workspace: "Team canvas", project: "Project canvas" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "12 shapes · 2 frames" (counts only: a shape's text is never shown). */
export function describeBoard(b: Board): string {
  if (b.capped && b.shapes === 0) return "Shape count unavailable";
  const n = b.capped ? `${b.shapes}+` : String(b.shapes);
  const base = b.shapes === 1 && !b.capped ? "1 shape" : `${n} shapes`;
  return b.frames ? `${base} · ${plural(b.frames, "frame")}` : base;
}

export function boardsWidget(boards: Board[], now = Date.now()): CanvasWidget {
  const used = boards.filter((b) => b.shapes > 0 || b.capped).sort((a, b) => (b.editedAt ?? 0) - (a.editedAt ?? 0));
  if (!used.length) return { kind: "empty", title: "Canvas", updatedAt: now, private: true, empty: { text: "Nothing on the canvas yet. Draw a shape and it shows up here." }, glance: { text: "Empty", icon: "lay1" } };
  const total = used.reduce((n, b) => n + b.shapes, 0);
  const anyCapped = used.some((b) => b.capped);
  const items = used.slice(0, MAX_ROWS).map((b, i) => ({
    id: `${b.kind}-${i}`, title: LABEL[b.kind], subtitle: describeBoard(b), ...(b.editedAt ? { time: b.editedAt } : {}),
    icon: "lay1", private: true as const, open: { app: APP_ID, view: "main" },
  }));
  return {
    kind: "list", title: used.length > 1 ? "Recent boards" : "Canvas", updatedAt: now, private: true, items,
    footer: { text: used.length > MAX_ROWS ? `${used.length - MAX_ROWS} more` : "Open Canvas", open: { app: APP_ID, view: "main" } },
    glance: { text: total === 0 ? "Count unavailable" : `${total}${anyCapped ? "+" : ""} ${total === 1 && !anyCapped ? "shape" : "shapes"}`.slice(0, 24), icon: "lay1" },
  };
}
