// Checks a whole surface against the catalog and the hard limits. The result is a list of short sentences
// a model can act on; an empty list is the only state the store commits and the renderer draws.
import { basicCatalog, type Catalog, type ComponentSpec, LIMITS, type PropSpec } from "./catalog";
import { getAt, isBinding, isObject, parsePointer } from "./pointer";
import type { ComponentDef, Json, JsonObject } from "./types";

/** More than this many sentences help nobody; the rest are counted in a last line. */
const MAX_ERRORS = 12;

const isText = (v: unknown) => typeof v === "string" || typeof v === "number";
const listOf = (v: Json, ok: (item: Json) => boolean) => Array.isArray(v) && v.every(ok);
/** An id or name as it is quoted in a sentence: a long one is cut, so one bad value cannot flood the reply. */
const quote = (s: string) => JSON.stringify(s.length > 40 ? `${s.slice(0, 40)}…` : s);

function actionFault(v: Json): string {
  const event = isObject(v) ? v.event : undefined;
  if (!isObject(event) || typeof event.name !== "string" || !event.name) return 'must be {"event":{"name":"…"}}';
  if (event.context === undefined) return "";
  if (!isObject(event.context)) return "needs an object as its context";
  const bad = Object.values(event.context).find((x) => isBinding(x) && !parsePointer(x["@path"]));
  return bad ? 'has a context {"@path"} that must start with "/"' : "";
}

/** Why `v` is not a value of this property, as the end of a sentence; "" when it is one. */
export function fault(spec: PropSpec, v: Json): string {
  switch (spec.kind) {
    case "text": return isText(v) ? "" : "must be text";
    case "number": return typeof v === "number" && Number.isFinite(v) ? "" : "must be a number";
    case "boolean": return typeof v === "boolean" ? "" : "must be true or false";
    case "enum": return spec.values?.includes(v as string) ? "" : `must be one of ${spec.values?.join(", ")}`;
    case "child": return typeof v === "string" ? "" : "must be one component id";
    case "children": return listOf(v, (c) => typeof c === "string") ? "" : "must be a list of component ids";
    case "action": return actionFault(v);
    case "columns": return Array.isArray(v) && v.length > 0 && v.every((c) => isObject(c) && typeof c.key === "string" && isText(c.title) && [undefined, "left", "right", "center"].includes(c.align as string))
      ? "" : "must be a list of {key,title,align?}";
    case "rows": return listOf(v, isObject) ? "" : "must be a list of objects";
    case "items": return listOf(v, (i) => isText(i) || (isObject(i) && isText(i.title))) ? "" : "must be a list of texts or {title,sub?,meta?}";
    case "options": return listOf(v, (o) => isObject(o) && typeof o.value === "string" && isText(o.label)) ? "" : "must be a list of {value,label}";
  }
}

function tooLong(v: Json): boolean {
  if (typeof v === "string") return v.length > LIMITS.text;
  if (Array.isArray(v)) return v.some(tooLong);
  return isObject(v) && Object.entries(v).some(([k, x]) => k.length > LIMITS.text || tooLong(x));
}

function childIds(c: ComponentDef, spec: ComponentSpec): string[] {
  const ids: Json[] = [];
  for (const [name, p] of Object.entries(spec.props)) {
    if (p.kind === "child") ids.push(c[name]);
    else if (p.kind === "children" && Array.isArray(c[name])) ids.push(...(c[name] as Json[]));
  }
  return ids.filter((id) => typeof id === "string");
}

function checkProps(c: ComponentDef, spec: ComponentSpec, data: JsonObject, errors: string[]) {
  const at = `Component ${quote(c.id)} (${c.component})`;
  for (const name of Object.keys(c)) {
    if (name !== "id" && name !== "component" && !Object.hasOwn(spec.props, name)) errors.push(`${at}: there is no property ${quote(name)}. It has: ${Object.keys(spec.props).join(", ") || "none"}.`);
  }
  for (const [name, p] of Object.entries(spec.props)) {
    const v = c[name];
    if (v === undefined || v === null) {
      if (p.required) errors.push(`${at}: "${name}" is required.`);
    } else if (!isBinding(v)) {
      const why = p.bind === "must" ? `must be a {"@path"} into the data model, such as {"@path":"/${name}"}` : fault(p, v);
      if (why) errors.push(`${at}: "${name}" ${why}.`);
    } else if (!p.bind) {
      errors.push(`${at}: "${name}" cannot be a {"@path"}; give it a value.`);
    } else if (!parsePointer(v["@path"])) {
      errors.push(`${at}: the path of "${name}" must start with "/".`);
    } else {
      // A path with nothing behind it yet is fine (the input or a later update fills it); a value of the wrong shape is not.
      const now = getAt(data, v["@path"]);
      const why = now === undefined || now === null ? "" : fault(p, now);
      if (why) errors.push(`${at}: "${name}" reads ${quote(v["@path"])}, and the value there ${why}.`);
    }
  }
}

/** Whether one component is right by itself: its name, its properties and their shapes. Its children and its data are not looked at. */
export function partIsRight(c: ComponentDef, catalog: Catalog = basicCatalog): boolean {
  const spec = Object.hasOwn(catalog.components, c.component) ? catalog.components[c.component] : undefined;
  const errors: string[] = [];
  if (spec) checkProps(c, spec, {}, errors);
  return !!spec && errors.length === 0 && !tooLong(c);
}

/** Put the entries of a wire `components` list into `into`, a later id replacing an earlier one. */
export function addComponents(into: Map<string, ComponentDef>, list: unknown): string[] {
  if (!Array.isArray(list) || list.length === 0) return ['"components" must be a non-empty list.'];
  for (const [i, c] of list.entries()) {
    if (!isObject(c) || typeof c.id !== "string" || !c.id || typeof c.component !== "string") return [`components[${i}] needs a text "id" and a "component" name.`];
    into.set(c.id, c as ComponentDef);
  }
  return [];
}

/** Every reason this surface cannot be shown; empty when it can. */
export function validateSurface(components: ReadonlyMap<string, ComponentDef>, data: JsonObject, catalog: Catalog = basicCatalog): string[] {
  if (components.size > LIMITS.components) return [`Too many components: ${components.size}. The limit is ${LIMITS.components}.`];
  if (JSON.stringify([...components.values()]).length > LIMITS.size) return [`The components are too large. The limit is ${LIMITS.size} characters of JSON.`];
  if (JSON.stringify(data).length > LIMITS.size) return [`The data model is too large. The limit is ${LIMITS.size} characters of JSON.`];

  const errors: string[] = [];
  if (tooLong(data)) errors.push(`The data model holds a text longer than ${LIMITS.text} characters.`);
  const kids = new Map<string, string[]>();
  for (const c of components.values()) {
    if (tooLong(c)) errors.push(`Component ${quote(c.id)} holds a text longer than ${LIMITS.text} characters.`);
    const spec = Object.hasOwn(catalog.components, c.component) ? catalog.components[c.component] : undefined;
    if (!spec) {
      errors.push(`Component ${quote(c.id)}: there is no component ${quote(c.component)}. Use one of: ${Object.keys(catalog.components).join(", ")}.`);
      continue;
    }
    checkProps(c, spec, data, errors);
    kids.set(c.id, childIds(c, spec));
  }
  if (components.size > 0 && !components.has("root")) errors.push('No component has the id "root". Give the outermost component that id.');
  for (const [id, ids] of kids) {
    for (const child of ids) if (!components.has(child)) errors.push(`Component ${quote(id)} names the child ${quote(child)}, which is not in the list.`);
  }

  // Height of each component's subtree; 0 while it is being walked, so meeting a 0 again is a loop.
  const height = new Map<string, number>();
  let loop = "";
  const walk = (id: string): number => {
    const known = height.get(id);
    if (known !== undefined) {
      if (known === 0) loop ||= id;
      return known;
    }
    height.set(id, 0);
    let h = 0;
    for (const child of kids.get(id) ?? []) if (components.has(child)) h = Math.max(h, walk(child));
    height.set(id, h + 1);
    return h + 1;
  };
  for (const id of components.keys()) walk(id);
  if (loop) errors.push(`Component ${quote(loop)} contains itself through its children. A component cannot be inside itself.`);
  else if ((height.get("root") ?? 0) > LIMITS.depth) errors.push(`The components are nested ${height.get("root")} levels deep. The limit is ${LIMITS.depth}.`);

  return errors.length > MAX_ERRORS ? [...errors.slice(0, MAX_ERRORS), `And ${errors.length - MAX_ERRORS} more problems.`] : errors;
}

interface BindingCheck {
  at: string;
  name: string;
  spec: PropSpec;
  path: string;
}

const bindingCache = new WeakMap<ReadonlyMap<string, ComponentDef>, BindingCheck[]>();

/** Fast incremental validation for `updateDataModel`: skips re-validating the already-verified component tree. */
export function validateDataModel(components: ReadonlyMap<string, ComponentDef>, data: JsonObject, catalog: Catalog = basicCatalog): string[] {
  if (JSON.stringify(data).length > LIMITS.size) return [`The data model is too large. The limit is ${LIMITS.size} characters of JSON.`];
  const errors: string[] = [];
  if (tooLong(data)) errors.push(`The data model holds a text longer than ${LIMITS.text} characters.`);
  let checks = bindingCache.get(components);
  if (!checks) {
    checks = [];
    for (const c of components.values()) {
      const spec = Object.hasOwn(catalog.components, c.component) ? catalog.components[c.component] : undefined;
      if (!spec) continue;
      const at = `Component ${quote(c.id)} (${c.component})`;
      for (const [name, p] of Object.entries(spec.props)) {
        const v = c[name];
        if (v !== undefined && v !== null && isBinding(v) && p.bind) {
          checks.push({ at, name, spec: p, path: v["@path"] });
        }
      }
    }
    bindingCache.set(components, checks);
  }
  for (const b of checks) {
    const now = getAt(data, b.path);
    const why = now === undefined || now === null ? "" : fault(b.spec, now);
    if (why) errors.push(`${b.at}: "${b.name}" reads ${quote(b.path)}, and the value there ${why}.`);
  }
  return errors.length > MAX_ERRORS ? [...errors.slice(0, MAX_ERRORS), `And ${errors.length - MAX_ERRORS} more problems.`] : errors;
}
