// Draws one surface with kit components. Every model-supplied value reaches the page as a text node or as a
// typed prop of a kit component: there is no HTML, no image and no link here, so nothing can load or lead away.
import { Badge, Button, Card, Checkbox, Field, ListRow, ProgressLine, Select, Stat, Table, Toggle } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type BasicComponent, LIMITS } from "./catalog";
import { isBinding, isObject, resolve } from "./pointer";
import type { SurfaceSource, SurfaceState } from "./store";
import type { ActionMessage, ComponentDef, Json, JsonObject } from "./types";

export interface SurfaceProps {
  /** A store, or a surface that is still being written (live.ts). */
  store: SurfaceSource;
  surfaceId: string;
  /** A Button was pressed. The context's bound paths are already read from the data model as it is now. */
  onAction?: (message: ActionMessage) => void;
  /** No button works for now; fields do. A surface that is still being written says so by itself. */
  buttonsOff?: boolean;
  /** Called after each redraw, before it is painted. */
  onDrawn?: () => void;
}

/** A part drawn before, and what it was drawn from: while all of that is the same, so is the part. */
interface Kept { def: ComponentDef; data: JsonObject; off: boolean; drawn: ComponentChildren }

/** What one component's drawing function gets: its properties with bindings read, and the three things it can do. */
interface Part {
  def: ComponentDef;
  p: Record<string, Json | undefined>;
  draw: (ids: Json | undefined) => ComponentChildren;
  /** Store what the person entered at the path `value` is bound to. */
  write: (value: Json) => void;
  fire: () => void;
}

const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
const list = (v: unknown): Json[] => (Array.isArray(v) ? v : []);

const JUSTIFY: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" };
/** A Column stretches what is in it: inside this line a badge or a button keeps its own width there, and in a Row it changes nothing. */
const OWN_WIDTH = { display: "flex", minWidth: 0 } as const;
const HEADING: Record<number, ["h2" | "h3" | "h4", string]> = { 1: ["h2", "var(--fs-head)"], 2: ["h3", "var(--fs-lead)"], 3: ["h4", "var(--fs-title)"] };

const PARTS: Record<BasicComponent, (part: Part) => ComponentChildren> = {
  Column: ({ p, draw }) => <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", minWidth: 0 }}>{draw(p.children)}</div>,
  Row: ({ p, draw }) => <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-2)", justifyContent: JUSTIFY[text(p.justify)] }}>{draw(p.children)}</div>,
  Card: ({ p, draw }) => <Card>{draw(p.child)}</Card>,
  Divider: () => <hr style={{ width: "100%", margin: 0, border: 0, borderTop: "var(--bw) solid var(--hair)" }} />,
  Text: ({ p }) => {
    const plain = p.variant === undefined || p.variant === "body";
    return <p data-stroke="text" style={{ margin: 0, fontSize: p.variant === "caption" ? "var(--fs-sm)" : "var(--fs-body)", color: plain ? undefined : "var(--muted)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{text(p.text)}</p>;
  },
  Heading: ({ p }) => {
    const [Tag, fontSize] = HEADING[Number(p.level)] ?? HEADING[2];
    return <Tag data-stroke="text" style={{ margin: 0, fontSize, fontWeight: "var(--fw-semibold)", letterSpacing: Number(p.level) === 1 ? "var(--track-head)" : "var(--track-title)", lineHeight: "var(--lh-tight)", overflowWrap: "anywhere" }}>{text(p.text)}</Tag>;
  },
  Badge: ({ p }) => <div style={OWN_WIDTH}><Badge kind={(p.kind ?? "neutral") as Parameters<typeof Badge>[0]["kind"]}>{text(p.text)}</Badge></div>,
  Metric: ({ p }) => <Stat n={text(p.value)} unit={text(p.unit) || undefined} label={text(p.label) || undefined} />,
  Progress: ({ p }) => {
    const max = typeof p.max === "number" && p.max > 0 ? p.max : 100;
    const label = text(p.label);
    return (
      <div>
        {label && <div data-stroke="label" style={{ fontSize: "var(--fs-sm)", color: "var(--muted)", marginBottom: "var(--sp-1)" }}>{label}</div>}
        <ProgressLine value={(typeof p.value === "number" ? p.value : 0) / max} label={label || undefined} />
      </div>
    );
  },
  Table: ({ p }) => (
    <Table<JsonObject> compact rows={list(p.rows).filter(isObject)}
      columns={list(p.columns).filter(isObject).map((c) => ({ key: text(c.key), title: text(c.title), align: c.align as "left" | "right" | "center" | undefined, render: (row) => text(row[text(c.key)]) }))} />
  ),
  List: ({ p }) => (
    <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
      {list(p.items).map((item, idx) => <li key={idx}>{isObject(item) ? <ListRow wrap title={text(item.title)} sub={text(item.sub) || undefined} meta={text(item.meta) || undefined} /> : <ListRow wrap title={text(item)} />}</li>)}
    </ul>
  ),
  Button: ({ p, fire }) => <div style={OWN_WIDTH}><Button kind={(p.kind === "default" ? "" : p.kind ?? "") as Parameters<typeof Button>[0]["kind"]} disabled={p.disabled === true} onClick={fire} style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }}>{text(p.label)}</Button></div>,
  TextField: ({ p, write }) => <Field label={text(p.label)} value={text(p.value)} placeholder={text(p.placeholder) || undefined} onInput={(v) => write(v.slice(0, LIMITS.text))} />,
  Select: ({ p, write }) => (
    <Select label={text(p.label)} value={text(p.value)} onChange={write}
      options={list(p.options).filter(isObject).map((o) => ({ value: text(o.value), label: text(o.label) }))} />
  ),
  Checkbox: ({ p, write }) => <Checkbox label={text(p.label)} checked={p.value === true} onChange={write} />,
  Switch: ({ p, write }) => (
    <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-body)" }}>
      <Toggle label={text(p.label)} on={p.value === true} onChange={write} />
      {/* The switch already carries the label as its name; this copy is for the eye. */}
      <span data-stroke="label" aria-hidden="true">{text(p.label)}</span>
    </div>
  ),
};

/** The components that only hold others: they take no input of their own. */
const HOLDERS: ReadonlySet<string> = new Set(["Column", "Row", "Card"]);

/**
 * One surface of `store`, redrawn on every change. Inputs write to the data model in the store at once, so a
 * Button pressed afterwards reports what the person entered. Draws nothing while the surface has no "root".
 *
 * While the surface is being written each part stands in an element with `data-part`, for whoever animates it (pen.ts):
 * a field takes no input before its part is whole, and no button works before the whole surface is checked.
 */
export function Surface({ store, surfaceId, onAction, buttonsOff, onDrawn }: SurfaceProps) {
  const [, redraw] = useState(0);
  useEffect(() => store.subscribe(() => redraw((n) => n + 1), surfaceId), [store, surfaceId]);
  useLayoutEffect(() => onDrawn?.());
  const kept = useRef<{ parts: Map<string, Kept>; onAction?: SurfaceProps["onAction"]; store: SurfaceSource }>({ parts: new Map(), store });
  const surface: SurfaceState | undefined = store.get(surfaceId);
  if (!surface?.components.has("root")) return null;
  const { components, dataModel, drawing } = surface;
  const dry = !!drawing && !drawing.checked;
  const off = dry || buttonsOff === true;
  if (kept.current.onAction !== onAction || kept.current.store !== store) kept.current = { parts: new Map(), onAction, store };
  const before = kept.current.parts;

  /** What tells the parts of a surface being written apart. `inert`: its own controls take nothing yet. */
  const partMarks = (id: string) => {
    if (!drawing) return undefined;
    const holdsOthers = HOLDERS.has(components.get(id)?.component ?? "");
    const open = dry && !drawing.stopped && !drawing.ready.has(id);
    const words = open && drawing.writing?.id === id ? drawing.writing.prop : undefined;
    return { "data-part": id, "data-rev": drawing.revs.get(id), "data-open": open ? words ?? "" : undefined, inert: open && !holdsOthers };
  };

  const node = (id: string, depth: number): ComponentChildren => {
    const def = components.get(id);
    const part = def && Object.hasOwn(PARTS, def.component) ? PARTS[def.component as BasicComponent] : undefined;
    // The store only holds valid surfaces; the depth guard is for a store someone else wrote.
    if (!def || !part || depth > LIMITS.depth) return null;
    const p: Part["p"] = {};
    for (const [name, value] of Object.entries(def)) p[name] = resolve(value, dataModel);
    if (off && def.component === "Button") p.disabled = true;
    const last = HOLDERS.has(def.component) ? undefined : before.get(id);
    if (last && last.def === def && last.data === dataModel && last.off === off) return last.drawn;
    const drawn = part({
      def, p,
      draw: (ids) => (Array.isArray(ids) ? ids : [ids]).map((child) => (typeof child === "string" ? <div key={child} style={{ display: "contents" }} {...partMarks(child)}>{node(child, depth + 1)}</div> : null)),
      write: (value) => {
        if (isBinding(def.value)) store.setData(surfaceId, def.value["@path"], value);
      },
      fire: () => {
        // The button is off until then, and this holds even if a press finds a way to it.
        if (store.get(surfaceId)?.drawing?.checked === false) return;
        const event = isObject(def.action) && isObject(def.action.event) ? def.action.event : undefined;
        const data = store.get(surfaceId)?.dataModel;
        if (!event || !data) return;
        const context: JsonObject = {};
        for (const [key, value] of Object.entries(isObject(event.context) ? event.context : {})) context[key] = resolve(value, data) ?? null;
        onAction?.({ version: "1.0", action: { name: text(event.name), surfaceId, sourceComponentId: id, timestamp: new Date().toISOString(), context } });
      },
    });
    if (!HOLDERS.has(def.component)) before.set(id, { def, data: dataModel, off, drawn });
    return drawn;
  };
  return <div class="mini-genui" data-surface={surfaceId} {...(drawing ? { "data-live": "" } : {})}><div style={{ display: "contents" }} {...partMarks("root")}>{node("root", 1)}</div></div>;
}
