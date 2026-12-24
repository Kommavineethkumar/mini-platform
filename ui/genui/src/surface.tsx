// Draws one surface with kit components. Every model-supplied value reaches the page as a text node or as a
// typed prop of a kit component: there is no HTML, no image and no link here, so nothing can load or lead away.
import { Badge, Button, Card, Checkbox, Field, ListRow, ProgressLine, Select, Stat, Table, Toggle } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { type BasicComponent, LIMITS } from "./catalog";
import { isBinding, isObject, resolve } from "./pointer";
import type { SurfaceStore } from "./store";
import type { ActionMessage, ComponentDef, Json, JsonObject } from "./types";

export interface SurfaceProps {
  store: SurfaceStore;
  surfaceId: string;
  /** A Button was pressed. The context's bound paths are already read from the data model as it is now. */
  onAction?: (message: ActionMessage) => void;
}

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
    return <p style={{ margin: 0, fontSize: p.variant === "caption" ? "var(--fs-sm)" : "var(--fs-body)", color: plain ? undefined : "var(--muted)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{text(p.text)}</p>;
  },
  Heading: ({ p }) => {
    const [Tag, fontSize] = HEADING[Number(p.level)] ?? HEADING[2];
    return <Tag style={{ margin: 0, fontSize, fontWeight: "var(--fw-semibold)", letterSpacing: Number(p.level) === 1 ? "var(--track-head)" : "var(--track-title)", lineHeight: "var(--lh-tight)", overflowWrap: "anywhere" }}>{text(p.text)}</Tag>;
  },
  Badge: ({ p }) => <div style={OWN_WIDTH}><Badge kind={(p.kind ?? "neutral") as Parameters<typeof Badge>[0]["kind"]}>{text(p.text)}</Badge></div>,
  Metric: ({ p }) => <Stat n={text(p.value)} unit={text(p.unit) || undefined} label={text(p.label) || undefined} />,
  Progress: ({ p }) => {
    const max = typeof p.max === "number" && p.max > 0 ? p.max : 100;
    const label = text(p.label);
    return (
      <div>
        {label && <div style={{ fontSize: "var(--fs-sm)", color: "var(--muted)", marginBottom: "var(--sp-1)" }}>{label}</div>}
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
      <span aria-hidden="true">{text(p.label)}</span>
    </div>
  ),
};

/**
 * One surface of `store`, redrawn on every change. Inputs write to the data model in the store at once, so a
 * Button pressed afterwards reports what the person entered. Draws nothing while the surface has no "root".
 */
export function Surface({ store, surfaceId, onAction }: SurfaceProps) {
  const [, redraw] = useState(0);
  useEffect(() => store.subscribe(() => redraw((n) => n + 1), surfaceId), [store, surfaceId]);
  const surface = store.get(surfaceId);
  if (!surface?.components.has("root")) return null;
  const { components, dataModel } = surface;

  const node = (id: string, depth: number): ComponentChildren => {
    const def = components.get(id);
    const part = def && Object.hasOwn(PARTS, def.component) ? PARTS[def.component as BasicComponent] : undefined;
    // The store only holds valid surfaces; the depth guard is for a store someone else wrote.
    if (!def || !part || depth > LIMITS.depth) return null;
    const p: Part["p"] = {};
    for (const [name, value] of Object.entries(def)) p[name] = resolve(value, dataModel);
    return part({
      def, p,
      draw: (ids) => (Array.isArray(ids) ? ids : [ids]).map((child) => (typeof child === "string" ? <div key={child} style={{ display: "contents" }}>{node(child, depth + 1)}</div> : null)),
      write: (value) => {
        if (isBinding(def.value)) store.setData(surfaceId, def.value["@path"], value);
      },
      fire: () => {
        const event = isObject(def.action) && isObject(def.action.event) ? def.action.event : undefined;
        const data = store.get(surfaceId)?.dataModel;
        if (!event || !data) return;
        const context: JsonObject = {};
        for (const [key, value] of Object.entries(isObject(event.context) ? event.context : {})) context[key] = resolve(value, data) ?? null;
        onAction?.({ version: "1.0", action: { name: text(event.name), surfaceId, sourceComponentId: id, timestamp: new Date().toISOString(), context } });
      },
    });
  };
  return <div class="mini-genui" data-surface={surfaceId}>{node("root", 1)}</div>;
}
