import { describe, expect, it, vi } from "vitest";
import { basicCatalog, CATALOG_ID, catalogPrompt, createSurfaceStore, getAt, isBinding, type Json, LIMITS, parsePointer, resolve, setAt, validateSurface } from "./core";
import type { ComponentDef } from "./types";

const msg = (kind: string, body: Json) => ({ version: "1.0", [kind]: body });
const text = (id: string, value: Json = "hello"): ComponentDef => ({ id, component: "Text", text: value });
const column = (children: string[]): ComponentDef => ({ id: "root", component: "Column", children });

/** The errors of a surface made of these components (and this data), through the store, as a model would get them. */
function errorsOf(components: Json, dataModel: Json = {}): string[] {
  const r = createSurfaceStore().apply(msg("createSurface", { surfaceId: "s", components, dataModel }));
  return r.ok ? [] : r.errors;
}

describe("JSON Pointer", () => {
  const doc: Json = { a: { b: [10, { c: "x" }] }, "a/b": 1, "m~n": 2, "": 3 };

  it("reads the root, nested keys, list items and escaped keys", () => {
    expect(getAt(doc, "")).toBe(doc);
    expect(getAt(doc, "/")).toBe(doc);
    expect(getAt(doc, "/a/b/0")).toBe(10);
    expect(getAt(doc, "/a/b/1/c")).toBe("x");
    expect(getAt(doc, "/a~1b")).toBe(1);
    expect(getAt(doc, "/m~0n")).toBe(2);
  });

  it("gives undefined for what is not there or not a pointer", () => {
    expect(getAt(doc, "/a/zz")).toBeUndefined();
    expect(getAt(doc, "/a/b/2")).toBeUndefined();
    expect(getAt(doc, "/a/b/01")).toBeUndefined();
    expect(getAt(doc, "/a/b/0/deeper")).toBeUndefined();
    expect(getAt(doc, "a/b")).toBeUndefined();
    expect(getAt(doc, "/toString")).toBeUndefined();
    expect(parsePointer("a")).toBeNull();
    expect(parsePointer("/a~1b/~0")).toEqual(["a/b", "~"]);
  });

  it("writes a copy and leaves the original alone", () => {
    const before = JSON.stringify(doc);
    expect(setAt(doc, "/a/b/1/c", "y")).toEqual({ ...doc, a: { b: [10, { c: "y" }] } });
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("creates missing objects, appends to and replaces in lists", () => {
    expect(setAt({}, "/form/name", "Ada")).toEqual({ form: { name: "Ada" } });
    expect(setAt({ l: [1] }, "/l/-", 2)).toEqual({ l: [1, 2] });
    expect(setAt({ l: [1] }, "/l/1", 2)).toEqual({ l: [1, 2] });
    expect(setAt({ l: [1] }, "/l/0", 9)).toEqual({ l: [9] });
    expect(setAt({ a: 1 }, "", { b: 2 })).toEqual({ b: 2 });
  });

  it("deletes an object key with null and keeps a list's indexes", () => {
    expect(setAt({ a: 1, b: 2 }, "/a", null)).toEqual({ b: 2 });
    expect(setAt({ l: [1, 2, 3] }, "/l/1", null)).toEqual({ l: [1, null, 3] });
  });

  it("refuses a path through a text or past the end of a list", () => {
    expect(setAt({ a: "text" }, "/a/b", 1)).toBeUndefined();
    expect(setAt({ l: [1] }, "/l/5", 1)).toBeUndefined();
    expect(setAt({ l: [1] }, "/l/x", 1)).toBeUndefined();
    expect(setAt({}, "nope", 1)).toBeUndefined();
  });

  it("stores __proto__ as data, never on a prototype", () => {
    const out = setAt({}, "/__proto__/polluted", true) as Record<string, Json>;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(out, "__proto__")).toBe(true);
    expect(getAt(out, "/__proto__/polluted")).toBe(true);
  });
});

describe("bindings", () => {
  it("reads a bound value from the data model and passes a literal through", () => {
    const data = { user: { name: "Ada" } };
    expect(resolve({ "@path": "/user/name" }, data)).toBe("Ada");
    expect(resolve({ "@path": "/user/age" }, data)).toBeUndefined();
    expect(resolve("literal", data)).toBe("literal");
    expect(isBinding({ "@path": "/x" })).toBe(true);
    expect(isBinding({ path: "/x" })).toBe(false);
  });
});

describe("surface store", () => {
  const create = msg("createSurface", { surfaceId: "s", catalogId: CATALOG_ID, components: [column(["t"]), text("t", { "@path": "/greeting" })], dataModel: { greeting: "hi" } });

  it("creates a surface with its components and data model", () => {
    const store = createSurfaceStore();
    expect(store.apply(create)).toEqual({ ok: true, surfaceId: "s" });
    const s = store.get("s");
    expect(s?.catalogId).toBe(CATALOG_ID);
    expect([...(s?.components.keys() ?? [])]).toEqual(["root", "t"]);
    expect(s?.dataModel).toEqual({ greeting: "hi" });
    expect(store.ids()).toEqual(["s"]);
  });

  it("creates an empty surface that components fill later", () => {
    const store = createSurfaceStore();
    expect(store.apply(msg("createSurface", { surfaceId: "s" })).ok).toBe(true);
    expect(store.get("s")?.components.size).toBe(0);
    expect(store.apply(msg("updateComponents", { surfaceId: "s", components: [column([])] })).ok).toBe(true);
  });

  it("replaces a component when its id is sent again, and keeps the others", () => {
    const store = createSurfaceStore();
    store.apply(create);
    expect(store.apply(msg("updateComponents", { surfaceId: "s", components: [text("t", "changed"), text("u")] })).ok).toBe(true);
    const s = store.get("s");
    expect(s?.components.get("t")?.text).toBe("changed");
    expect([...(s?.components.keys() ?? [])]).toEqual(["root", "t", "u"]);
  });

  it("writes, replaces and deletes in the data model", () => {
    const store = createSurfaceStore();
    store.apply(create);
    expect(store.apply(msg("updateDataModel", { surfaceId: "s", path: "/user/name", value: "Ada" })).ok).toBe(true);
    expect(store.get("s")?.dataModel).toEqual({ greeting: "hi", user: { name: "Ada" } });
    expect(store.apply(msg("updateDataModel", { surfaceId: "s", path: "/user", value: null })).ok).toBe(true);
    expect(store.get("s")?.dataModel).toEqual({ greeting: "hi" });
    expect(store.apply(msg("updateDataModel", { surfaceId: "s", value: { greeting: "new" } })).ok).toBe(true);
    expect(store.get("s")?.dataModel).toEqual({ greeting: "new" });
    expect(store.apply(msg("updateDataModel", { surfaceId: "s", path: "/", value: null })).ok).toBe(true);
    expect(store.get("s")?.dataModel).toEqual({});
  });

  it("deletes a surface", () => {
    const store = createSurfaceStore();
    store.apply(create);
    expect(store.apply(msg("deleteSurface", { surfaceId: "s" })).ok).toBe(true);
    expect(store.get("s")).toBeUndefined();
    expect(store.ids()).toEqual([]);
  });

  it("tells subscribers about every change and stops when they leave", () => {
    const store = createSurfaceStore();
    const heard = vi.fn();
    const leave = store.subscribe(heard);
    store.apply(create);
    expect(store.setData("s", "/greeting", "yo")).toBe(true);
    expect(heard).toHaveBeenCalledTimes(2);
    leave();
    store.apply(msg("deleteSurface", { surfaceId: "s" }));
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("changes nothing and tells nobody when a message is refused", () => {
    const store = createSurfaceStore();
    store.apply(create);
    const before = store.get("s");
    const heard = vi.fn();
    store.subscribe(heard);
    const r = store.apply(msg("updateComponents", { surfaceId: "s", components: [text("ok"), { id: "bad", component: "Marquee" }] }));
    expect(r.ok).toBe(false);
    expect(store.get("s")).toBe(before);
    expect(store.get("s")?.components.has("ok")).toBe(false);
    expect(heard).not.toHaveBeenCalled();
  });

  it("local writes fail for an unknown surface or an impossible path", () => {
    const store = createSurfaceStore();
    store.apply(create);
    expect(store.setData("nope", "/a", 1)).toBe(false);
    expect(store.setData("s", "/greeting/deeper", 1)).toBe(false);
    expect(store.setData("s", "", "not an object")).toBe(false);
  });

  it.each([
    ["no version", { createSurface: { surfaceId: "s" } }, '"version":"1.0"'],
    ["another version", { version: "v0.9", createSurface: { surfaceId: "s" } }, '"version":"1.0"'],
    ["not an object", "createSurface", '"version":"1.0"'],
    ["no message key", { version: "1.0" }, "exactly one of"],
    ["two message keys", { version: "1.0", createSurface: { surfaceId: "s" }, deleteSurface: { surfaceId: "s" } }, "exactly one of"],
    ["an unknown message key", msg("callRendererFunction", { surfaceId: "s" }), "exactly one of"],
    ["no surfaceId", msg("createSurface", {}), 'needs a "surfaceId"'],
    ["another catalog", msg("createSurface", { surfaceId: "s", catalogId: "other" }), CATALOG_ID],
    ["a data model that is a list", msg("createSurface", { surfaceId: "s", dataModel: [] }), '"dataModel" must be an object'],
    ["an update before create", msg("updateComponents", { surfaceId: "s", components: [column([])] }), "does not exist"],
    ["a delete before create", msg("deleteSurface", { surfaceId: "s" }), "does not exist"],
  ])("refuses a message with %s", (_name, message, part) => {
    const r = createSurfaceStore().apply(message);
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.errors.join(" ")).toContain(part);
  });

  it.each([
    ["a second createSurface for the same id", create, "already exists"],
    ["updateComponents without components", msg("updateComponents", { surfaceId: "s", components: [] }), "non-empty list"],
    ["updateDataModel without a value", msg("updateDataModel", { surfaceId: "s", path: "/a" }), 'needs a "value"'],
    ["updateDataModel with a path that is not a pointer", msg("updateDataModel", { surfaceId: "s", path: "greeting", value: 1 }), "Nothing can be written"],
    ["updateDataModel with a path that is not text", msg("updateDataModel", { surfaceId: "s", path: 3, value: 1 }), "JSON Pointer"],
    ["a whole data model that is not an object", msg("updateDataModel", { surfaceId: "s", value: "text" }), "must be an object"],
    ["data that no longer fits what reads it", msg("updateDataModel", { surfaceId: "s", path: "/greeting", value: { a: 1 } }), "must be text"],
  ])("refuses %s on an existing surface", (_name, message, part) => {
    const store = createSurfaceStore();
    store.apply(create);
    const r = store.apply(message);
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.errors.join(" ")).toContain(part);
    expect(store.get("s")?.dataModel).toEqual({ greeting: "hi" });
  });

  it("answers a value it cannot walk with an error instead of throwing", () => {
    const loop: Record<string, unknown> = { surfaceId: "s" };
    loop.dataModel = { self: loop };
    expect(createSurfaceStore().apply({ version: "1.0", createSurface: loop })).toEqual({ ok: false, errors: ["The message could not be read. Send plain JSON."] });
  });
});

describe("validation", () => {
  const action = { event: { name: "go" } };

  it("accepts a surface that uses every component", () => {
    const all: ComponentDef[] = [
      column(["row", "card", "div", "head", "badge", "metric", "progress", "table", "list", "field", "select", "check", "switch"]),
      { id: "row", component: "Row", children: ["btn"], justify: "between" },
      { id: "card", component: "Card", child: "t" },
      text("t"),
      { id: "div", component: "Divider" },
      { id: "head", component: "Heading", text: "Title", level: 1 },
      { id: "badge", component: "Badge", text: "New", kind: "ok" },
      { id: "metric", component: "Metric", value: 42, label: "Open", unit: "items" },
      { id: "progress", component: "Progress", value: { "@path": "/done" }, max: 10, label: "Done" },
      { id: "table", component: "Table", columns: [{ key: "n", title: "Name", align: "left" }], rows: { "@path": "/rows" } },
      { id: "list", component: "List", items: ["one", { title: "two", sub: "second", meta: "2" }] },
      { id: "btn", component: "Button", label: "Go", kind: "primary", action: { event: { name: "go", context: { n: { "@path": "/name" }, fixed: 1 } } } },
      { id: "field", component: "TextField", label: "Name", value: { "@path": "/name" }, placeholder: "Your name" },
      { id: "select", component: "Select", label: "Size", value: { "@path": "/size" }, options: [{ value: "s", label: "Small" }] },
      { id: "check", component: "Checkbox", label: "Agree", value: { "@path": "/agree" } },
      { id: "switch", component: "Switch", label: "Alerts", value: { "@path": "/alerts" } },
    ];
    expect(errorsOf(all, { done: 3, rows: [{ n: "a" }], name: "Ada", agree: true })).toEqual([]);
    expect(new Set(all.map((c) => c.component))).toEqual(new Set(Object.keys(basicCatalog.components)));
  });

  it.each<[string, Json, string]>([
    ["a missing root", [text("t")], 'No component has the id "root"'],
    ["a child id that is not defined", [column(["ghost"])], 'names the child "ghost", which is not in the list'],
    ["a component inside itself", [column(["a"]), { id: "a", component: "Card", child: "b" }, { id: "b", component: "Card", child: "a" }], "contains itself"],
    ["a component that is its own child", [{ id: "root", component: "Card", child: "root" }], "contains itself"],
    ["an unknown component", [{ id: "root", component: "Image" }], 'there is no component "Image". Use one of: Column, Row'],
    ["a component name from Object.prototype", [{ id: "root", component: "constructor" }], "there is no component"],
    ["an unknown property", [{ ...text("root"), html: "<b>x</b>" }], 'there is no property "html". It has: text, variant'],
    ["a missing required property", [{ id: "root", component: "Text" }], '"text" is required'],
    ["a property of the wrong type", [text("root", true)], '"text" must be text'],
    ["a number that is text", [{ id: "root", component: "Progress", value: "half" }], '"value" must be a number'],
    ["a value outside the list", [{ id: "root", component: "Text", text: "x", variant: "huge" }], '"variant" must be one of body, muted, caption'],
    ["a binding where none is allowed", [{ id: "root", component: "Text", text: "x", variant: { "@path": "/v" } }], '"variant" cannot be a {"@path"}'],
    ["an input whose value is not bound", [{ id: "root", component: "TextField", label: "Name", value: "Ada" }], '"value" must be a {"@path"}'],
    ["a binding path that is not a pointer", [text("root", { "@path": "name" })], 'the path of "text" must start with "/"'],
    ["children that are not ids", [{ id: "root", component: "Column", children: [{ id: "x" }] }], '"children" must be a list of component ids'],
    ["a child that is a list", [{ id: "root", component: "Card", child: ["a"] }], '"child" must be one component id'],
    ["a button without an action", [{ id: "root", component: "Button", label: "Go" }], '"action" is required'],
    ["an action without an event name", [{ id: "root", component: "Button", label: "Go", action: { name: "go" } }], '"action" must be {"event":{"name":"…"}}'],
    ["an action context that is a list", [{ id: "root", component: "Button", label: "Go", action: { event: { name: "go", context: [] } } }], "needs an object as its context"],
    ["an action context with a bad path", [{ id: "root", component: "Button", label: "Go", action: { event: { name: "go", context: { a: { "@path": "a" } } } } }], 'context {"@path"} that must start with "/"'],
    ["table columns without a key", [{ id: "root", component: "Table", columns: [{ title: "Name" }], rows: [] }], '"columns" must be a list of {key,title,align?}'],
    ["table rows that are not objects", [{ id: "root", component: "Table", columns: [{ key: "n", title: "Name" }], rows: ["a"] }], '"rows" must be a list of objects'],
    ["list items of the wrong shape", [{ id: "root", component: "List", items: [{ name: "x" }] }], '"items" must be a list of texts or {title,sub?,meta?}'],
    ["select options of the wrong shape", [{ id: "root", component: "Select", label: "Size", value: { "@path": "/s" }, options: ["s"] }], '"options" must be a list of {value,label}'],
    ["a boolean that is text", [{ id: "root", component: "Button", label: "Go", action, disabled: "yes" }], '"disabled" must be true or false'],
    ["an entry without an id", [{ component: "Text", text: "x" }], 'components[0] needs a text "id"'],
    ["components that are not a list", { root: text("root") }, '"components" must be a non-empty list'],
  ])("reports %s", (_name, components, part) => {
    expect(errorsOf(components).join(" ")).toContain(part);
  });

  it("reports bound data of the wrong shape, and accepts a path with nothing behind it yet", () => {
    const table: ComponentDef = { id: "root", component: "Table", columns: [{ key: "n", title: "Name" }], rows: { "@path": "/rows" } };
    expect(errorsOf([table], { rows: "many" }).join(" ")).toContain('"rows" reads "/rows", and the value there must be a list of objects');
    expect(errorsOf([table], {})).toEqual([]);
  });

  it("reports more components than the limit", () => {
    const ids = Array.from({ length: LIMITS.components }, (_, i) => `d${i}`);
    const many = [column(ids), ...ids.map((id) => ({ id, component: "Divider" }))];
    expect(errorsOf(many)).toEqual([`Too many components: ${LIMITS.components + 1}. The limit is ${LIMITS.components}.`]);
    expect(errorsOf(many.slice(0, -1).map((c) => (c.id === "root" ? column(ids.slice(0, -1)) : c)))).toEqual([]);
  });

  it("reports nesting deeper than the limit, and accepts nesting at the limit", () => {
    const chain = (levels: number): ComponentDef[] =>
      Array.from({ length: levels }, (_, i): ComponentDef => {
        const id = i === 0 ? "root" : `c${i}`;
        return i === levels - 1 ? text(id) : { id, component: "Card", child: `c${i + 1}` };
      });
    expect(errorsOf(chain(LIMITS.depth))).toEqual([]);
    expect(errorsOf(chain(LIMITS.depth + 1))).toEqual([`The components are nested ${LIMITS.depth + 1} levels deep. The limit is ${LIMITS.depth}.`]);
  });

  it("reports a text longer than the limit, in a component and in the data model", () => {
    const long = "x".repeat(LIMITS.text + 1);
    expect(errorsOf([text("root", long)])).toEqual([`Component "root" holds a text longer than ${LIMITS.text} characters.`]);
    expect(errorsOf([text("root", long.slice(1))])).toEqual([]);
    expect(errorsOf([text("root")], { note: long })).toEqual([`The data model holds a text longer than ${LIMITS.text} characters.`]);
    expect(errorsOf([text("root")], { [long]: 1 })).toEqual([`The data model holds a text longer than ${LIMITS.text} characters.`]);
  });

  it("reports components or a data model larger than the limit", () => {
    const bulk = Array.from({ length: 30 }, () => "x".repeat(3000));
    expect(errorsOf([{ id: "root", component: "List", items: bulk }]).join(" ")).toContain("The components are too large");
    expect(errorsOf([text("root")], { bulk }).join(" ")).toContain("The data model is too large");
    const store = createSurfaceStore();
    store.apply(msg("createSurface", { surfaceId: "s", components: [text("root")] }));
    const r = store.apply(msg("updateDataModel", { surfaceId: "s", path: "/bulk", value: bulk }));
    expect(r.ok ? "" : r.errors.join(" ")).toContain("The data model is too large");
    expect(store.get("s")?.dataModel).toEqual({});
  });

  it("cuts a long list of problems short and says how many are left", () => {
    const bad = Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, component: "Nope" }));
    const errors = errorsOf([column(bad.map((b) => b.id)), ...bad]);
    expect(errors).toHaveLength(13);
    expect(errors[12]).toBe("And 8 more problems.");
  });

  it("cuts a long id in a sentence", () => {
    const id = "i".repeat(300);
    const [error] = validateSurface(new Map([[id, { id, component: "Nope" }]]), {});
    expect(error.length).toBeLessThan(400);
  });
});

describe("catalogPrompt", () => {
  const prompt = catalogPrompt();

  it("lists every component with every property, from the catalog", () => {
    const lines = prompt.split("\n");
    for (const [name, spec] of Object.entries(basicCatalog.components)) {
      const line = lines.find((l) => l === name || l.startsWith(`${name} `));
      expect(line, name).toBeDefined();
      for (const prop of Object.keys(spec.props)) expect(line, `${name}.${prop}`).toMatch(new RegExp(` ${prop}[*!]?\\??:`));
    }
  });

  it("marks what may and what must be bound, what is optional, and the allowed values", () => {
    expect(prompt).toContain("Text text*:text variant?:body|muted|caption");
    expect(prompt).toContain("Checkbox label*:text value!:bool");
    expect(prompt).toContain("Card child:id");
    expect(prompt).toContain("Divider\n");
  });

  it("names the catalog, the limits and the action shape", () => {
    expect(prompt).toContain(CATALOG_ID);
    expect(prompt).toContain(`${LIMITS.components} components`);
    expect(prompt).toContain('{"event":{"name":"save","context":{"key":value}}}');
    expect(prompt).toContain("sourceComponentId");
  });

  it("follows the catalog it is given", () => {
    const tiny = catalogPrompt({ id: "x:y", components: { Note: { props: { body: { kind: "text", required: true } } } } });
    expect(tiny).toContain("UI catalog x:y.");
    expect(tiny.split("\n").at(-1)).toBe("Note body:text");
    expect(tiny).not.toContain("Column");
  });

  it("stays small: it is paid for on every run", () => {
    expect(prompt.length).toBeLessThan(2200);
  });
});
