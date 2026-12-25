// A surface that is still being written. A model sends a surface as one long JSON text, and the store takes it only
// whole; this reads the same text as it arrives and says, at any moment, which parts can be drawn already. It is the
// same kind of thing to the renderer as a store, before and after, so a field that somebody is typing in stays the same field.
//
// Drawing early gives nothing away. Only components and properties of the catalog are drawn, nothing here runs or sends
// anything, and no button works until `finish` hands over the surface that passed the final check. The app that uses it
// decides when that is; nothing here knows about models, tools or chats.
import { basicCatalog, type Catalog, type ComponentSpec, LIMITS, type PropSpec } from "./catalog";
import { createJsonReader } from "./partial";
import { getAt, isBinding, isObject, parsePointer, setAt } from "./pointer";
import type { Drawing, SurfaceSource, SurfaceState } from "./store";
import type { ComponentDef, Json, JsonObject } from "./types";
import { fault, partIsRight, validateDataModel } from "./validate";

/** A surface as a whole: one that was shown before, or the checked one at the end. */
export interface WholeSurface { title?: string; components: readonly ComponentDef[]; dataModel: JsonObject }

export interface LiveOptions {
  catalog?: Catalog;
  /** The surface with this id, when the text says that it changes one. Its parts stay until their new ones are whole. */
  prior?: (surfaceId: string) => WholeSurface | undefined;
  /**
   * Runs `redraw` a little later, once for all that arrives until then (an animation frame, in a view). Without it the
   * listeners are called at once.
   */
  schedule?: (redraw: () => void) => void;
}

export interface LiveSurface extends SurfaceSource {
  /** The next piece of the JSON text `{title, wait, surfaceId, dataModel, components}`. */
  write(piece: string): void;
  /** The text broke off or was refused, and is written again from its start. What is drawn stays until its new parts come. */
  again(): void;
  /** All of it is there and has passed the final check. What the person has typed so far is kept. */
  finish(whole: WholeSurface): void;
  /** Nothing more comes, and what is there is not a whole surface. */
  stop(): void;
  readonly phase: "writing" | "again" | "checked" | "stopped";
  /** The title as far as it is written. */
  readonly title: string;
  readonly titleWhole: boolean;
  /** Whether the agent waits for an answer; undefined until the text says. */
  readonly waits: boolean | undefined;
  /** The id of the earlier surface that this one changes, once the text has named it. */
  readonly changes: string | undefined;
}

interface Part { def: ComponentDef; ready: boolean; whole: boolean }

const NO_DATA: JsonObject = {};
/** A text cut in the middle of a character that takes two places is shown up to that character. */
const shownText = (s: string) => (/[\ud800-\udbff]$/.test(s) ? s.slice(0, -1) : s).slice(0, LIMITS.text);
const same = (a: Json | undefined, b: Json | undefined): boolean => {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObject(a) || !isObject(b)) return (a ?? null) === (b ?? null);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
};
const specOf = (catalog: Catalog, name: string): ComponentSpec | undefined => (Object.hasOwn(catalog.components, name) ? catalog.components[name] : undefined);
const holds = (spec: ComponentSpec | undefined) => !!spec && Object.values(spec.props).some((p) => p.kind === "child" || p.kind === "children");

/** What can be shown of a value whose end has not come: words up to here, and the entries of a list that are far enough. */
function begun(spec: PropSpec, v: Json, isOpen: (node: unknown) => boolean): Json | undefined {
  if (typeof v === "string") return spec.kind === "text" && spec.bind !== "must" ? shownText(v) : undefined;
  if (!Array.isArray(v)) return undefined;
  const last = v[v.length - 1];
  const done = v.slice(0, -1);
  switch (spec.kind) {
    // An id that is half there names another part, or none.
    case "children": return done.filter((id) => typeof id === "string");
    case "options": return fault(spec, done) ? undefined : done;
    case "items": {
      const now = typeof last === "string" ? [shownText(last)] : isObject(last) && typeof last.title === "string" ? [{ ...last }] : last !== undefined && !isOpen(last) ? [last] : [];
      const items = [...done, ...now];
      return fault(spec, items) ? undefined : items;
    }
    case "rows": {
      const rows = isObject(last) ? [...done, { ...last }] : done;
      return fault(spec, rows) ? undefined : rows;
    }
    case "columns": {
      const columns = isObject(last) && typeof last.key === "string" && typeof last.title === "string" ? [...done, { key: last.key, title: last.title }] : done;
      return columns.length && !fault(spec, columns) ? columns : undefined;
    }
    default: return undefined;
  }
}

export function createLiveSurface(options: LiveOptions = {}): LiveSurface {
  const catalog = options.catalog ?? basicCatalog;
  const listeners = new Set<() => void>();
  let reader = createJsonReader();
  let phase: LiveSurface["phase"] = "writing";
  let read = 0;
  let title = "";
  let titleWhole = false;
  let waits: boolean | undefined;
  let changes: string | undefined;
  let askedPrior = false;

  /** Every part that may be drawn, in the order it came. */
  let parts = new Map<string, Part>();
  let revs = new Map<string, number>();
  /** How many entries of the component list were read to their end, and the id of the one that is being written. */
  let settled = 0;
  let writing: string | undefined;
  let writingProp = "";
  /** The data to draw with, without what the person typed. `settledData`: this text's own data has ended. */
  let data: JsonObject = NO_DATA;
  let settledData = false;
  /** The data drawn now is this text's own, as far as it goes. */
  let growing = false;
  /** What the person entered, by path, in the order they did. */
  const typed = new Map<string, Json>();
  let withTyped: { from: JsonObject; data: JsonObject } | undefined;

  let state: SurfaceState = { surfaceId: "", catalogId: catalog.id, components: new Map(), dataModel: NO_DATA, drawing: { checked: false, stopped: false, ready: new Set(), revs } };
  /** Something arrived that `state` does not show yet. */
  let stale = false;
  let asked = false;

  const tell = () => {
    asked = false;
    for (const l of [...listeners]) l();
  };
  const changed = () => {
    stale = true;
    if (!options.schedule) tell();
    else if (!asked) {
      asked = true;
      options.schedule(() => { if (asked) tell(); });
    }
  };

  /** One entry of the list as it can be drawn, or undefined when nothing of it can be yet. */
  function early(raw: Json): ComponentDef | undefined {
    if (!isObject(raw)) return undefined;
    const open = reader.openAt(raw);
    const { id, component } = raw;
    if (typeof id !== "string" || !id || typeof component !== "string" || open === "id" || open === "component") return undefined;
    const spec = specOf(catalog, component);
    if (!spec) return undefined;
    const def: ComponentDef = { id, component };
    for (const [name, p] of Object.entries(spec.props)) {
      const v = raw[name];
      if (v === undefined || v === null) continue;
      if (open === name) {
        const now = begun(p, v, reader.isOpen);
        if (now !== undefined) def[name] = now;
      } else if (isBinding(v) ? !!p.bind && !!parsePointer(v["@path"]) : p.bind !== "must" && !fault(p, v)) def[name] = v;
    }
    return def;
  }

  function readParts(list: Json[]) {
    for (let i = settled; i < list.length; i++) {
      const raw = list[i];
      const whole = !reader.isOpen(raw) && !(i === list.length - 1 && reader.openAt(list) === i);
      const def = early(raw);
      if (whole) settled = i + 1;
      if (def) {
        const now = parts.get(def.id);
        const own = writing === def.id;
        // A part that is drawn already keeps its place until the one that replaces it is whole.
        if (now && !own && !whole) continue;
        if (!now && parts.size >= LIMITS.components) continue;
        if (now && !own && !same(now.def, def)) revs = new Map(revs).set(def.id, (revs.get(def.id) ?? 0) + 1);
        parts.set(def.id, { def: now && same(now.def, def) ? now.def : def, whole, ready: whole && partIsRight(raw as ComponentDef, catalog) });
        writing = whole ? undefined : def.id;
        writingProp = whole ? "" : String(reader.openAt(raw) ?? "");
      }
    }
  }

  function readData(raw: Json | undefined) {
    if (settledData || !isObject(raw)) return;
    const whole = !reader.isOpen(raw);
    // Data that is drawn already is replaced in one go.
    if (!whole && data !== NO_DATA && !growing) return;
    growing = !whole;
    settledData = whole;
    data = structuredClone(raw);
  }

  /** Bring what is known up to what has arrived. */
  function catchUp() {
    const raw = reader.value;
    if (!isObject(raw)) return;
    const open = reader.openAt(raw);
    if (typeof raw.title === "string" && (open !== "title" || !titleWhole)) {
      title = shownText(raw.title);
      titleWhole = open !== "title";
    }
    if (typeof raw.wait === "boolean") waits = raw.wait;
    if (!askedPrior && typeof raw.surfaceId === "string" && open !== "surfaceId") {
      askedPrior = true;
      const prior = raw.surfaceId ? options.prior?.(raw.surfaceId) : undefined;
      if (prior) {
        changes = raw.surfaceId;
        parts = new Map([...prior.components.map((def): [string, Part] => [def.id, { def, whole: true, ready: true }]), ...parts]);
        if (data === NO_DATA) data = prior.dataModel;
        if (!title && prior.title) {
          title = prior.title;
          titleWhole = true;
        }
      }
    }
    readData(raw.dataModel);
    if (Array.isArray(raw.components)) readParts(raw.components);
  }

  /** The parts that hang together from the root, each once, with only the children that are there. */
  function visible(): Map<string, ComponentDef> {
    const out = new Map<string, ComponentDef>();
    const visit = (id: string, depth: number): boolean => {
      const part = parts.get(id);
      const spec = part && specOf(catalog, part.def.component);
      if (!part || !spec || out.has(id) || depth > LIMITS.depth) return false;
      out.set(id, part.def);
      if (!holds(spec)) return true;
      const def = { ...part.def };
      for (const [name, p] of Object.entries(spec.props)) {
        const v = def[name];
        if (p.kind === "child" && typeof v === "string" && !visit(v, depth + 1)) delete def[name];
        if (p.kind === "children" && Array.isArray(v)) {
          // Centred, end-aligned and spread-out rows move what is in them with every part that joins: they wait for all of it.
          const moves = def.justify !== undefined && def.justify !== "start" && !(part.whole && v.every((c) => typeof c === "string" && parts.get(c)?.whole));
          def[name] = moves ? [] : v.filter((c) => typeof c === "string" && visit(c, depth + 1));
        }
      }
      out.set(id, def);
      return true;
    };
    if (parts.has("root")) visit("root", 1);
    else if (parts.size) {
      // The outermost part comes late from some models. Until then the parts nobody names stand under each other.
      const named = new Set<Json>();
      for (const { def } of parts.values()) for (const v of Object.values(def)) for (const id of Array.isArray(v) ? v : [v]) if (id !== def.id && id !== def.component) named.add(id);
      const children = [...parts.keys()].filter((id) => !named.has(id) && visit(id, 2));
      out.set("root", { id: "root", component: "Column", children });
    }
    return out;
  }

  const overlaid = (): JsonObject => {
    if (!typed.size) return data;
    if (withTyped?.from === data) return withTyped.data;
    let now: Json = data;
    for (const [path, value] of typed) now = setAt(now, path, value) ?? now;
    withTyped = { from: data, data: isObject(now) ? now : data };
    return withTyped.data;
  };

  function refresh() {
    if (!stale) return;
    stale = false;
    if (phase === "checked") return;
    if (phase !== "stopped") catchUp();
    const ready = new Set<string>();
    for (const [id, p] of parts) if (p.ready) ready.add(id);
    const drawing: Drawing = { checked: false, stopped: phase === "stopped", ready, revs, ...(writing !== undefined ? { writing: { id: writing, prop: writingProp } } : {}) };
    state = { ...state, components: visible(), dataModel: overlaid(), drawing };
  }

  /** Where what was typed at `path` belongs in the checked surface: the same path, or wherever the same field reads now. */
  function moved(path: string, value: Json, whole: ReadonlyMap<string, ComponentDef>): string | undefined {
    const fits = (c: ComponentDef | undefined) => {
      const spec = c && specOf(catalog, c.component)?.props.value;
      if (!c || !spec || spec.bind !== "must" || !isBinding(c.value) || fault(spec, value)) return undefined;
      const options = isBinding(c.options) ? getAt(data, c.options["@path"]) : c.options;
      return c.component === "Select" && Array.isArray(options) && !options.some((o) => isObject(o) && o.value === value) ? undefined : c.value["@path"];
    };
    for (const c of whole.values()) if (fits(c) === path) return path;
    for (const { def } of parts.values()) {
      if (!isBinding(def.value) || def.value["@path"] !== path) continue;
      const now = whole.get(def.id);
      if (now?.component === def.component) return fits(now);
    }
    return undefined;
  }

  return {
    write(piece) {
      if (phase === "checked" || phase === "stopped" || !piece) return;
      read += piece.length;
      // More than a whole surface may hold, twice over: the final check refuses it, so it is not drawn on either.
      if (read > LIMITS.size * 4) return;
      reader.write(piece);
      changed();
    },
    again() {
      if (phase === "checked" || phase === "stopped") return;
      refresh();
      phase = "again";
      reader = createJsonReader();
      read = settled = 0;
      writing = undefined;
      settledData = growing = false;
      // What is there stands as far as it got, and its new words take its place once they are whole.
      titleWhole = !!title;
      askedPrior = !!changes;
      changed();
    },
    finish(whole) {
      if (phase === "checked" || phase === "stopped") return;
      stale = true;
      refresh();
      const components = new Map(whole.components.map((c) => [c.id, c]));
      for (const [id, def] of components) {
        const now = parts.get(id);
        if (now && !same(now.def, def)) revs = new Map(revs).set(id, (revs.get(id) ?? 0) + 1);
      }
      data = whole.dataModel;
      let now: Json = data;
      for (const [path, value] of typed) {
        const to = moved(path, value, components);
        const next: Json | undefined = to === undefined ? undefined : setAt(now, to, value);
        if (isObject(next) && !validateDataModel(components, next, catalog).length) now = next;
      }
      phase = "checked";
      if (whole.title) title = whole.title;
      titleWhole = true;
      state = { ...state, components, dataModel: isObject(now) ? now : data, drawing: { checked: true, stopped: false, ready: new Set(components.keys()), revs } };
      stale = false;
      tell();
    },
    stop() {
      if (phase === "checked" || phase === "stopped") return;
      refresh();
      phase = "stopped";
      titleWhole = true;
      changed();
    },
    get phase() { return phase; },
    get title() { refresh(); return title; },
    get titleWhole() { refresh(); return titleWhole; },
    get waits() { refresh(); return waits; },
    get changes() { refresh(); return changes; },
    // There is one surface in here, whatever it is called: its id is settled only at the end.
    get() {
      refresh();
      return state;
    },
    setData(_surfaceId, path, value) {
      refresh();
      if (phase === "stopped" || !parsePointer(path)?.length) return false;
      if (phase === "checked") {
        const dataModel = setAt(state.dataModel, path, value);
        if (!isObject(dataModel)) return false;
        state = { ...state, dataModel };
      } else {
        if (!isObject(setAt(overlaid(), path, value))) return false;
        typed.delete(path);
        typed.set(path, value);
        withTyped = undefined;
        state = { ...state, dataModel: overlaid() };
      }
      // The person's own typing is drawn at once.
      tell();
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
