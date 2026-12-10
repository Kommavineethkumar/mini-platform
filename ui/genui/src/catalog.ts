// The one catalog, as data. Validation, the renderer and the model's instructions all read this table, so a
// component or property exists in all three or in none.

/** The shape of a property's literal value. `catalogPrompt` spells each one out for the model (SHAPE). */
export type PropKind = "text" | "number" | "boolean" | "enum" | "child" | "children" | "action" | "columns" | "rows" | "items" | "options";

export interface PropSpec {
  kind: PropKind;
  required?: boolean;
  /** "may": a literal or a `{"@path"}` binding. "must": only a binding, because the component writes there. Absent: only a literal. */
  bind?: "may" | "must";
  /** The allowed values of an `enum`. */
  values?: readonly (string | number)[];
}
export interface ComponentSpec { props: Record<string, PropSpec> }
export interface Catalog { id: string; components: Record<string, ComponentSpec> }

/** Hard limits on one surface. `size` counts the characters of the components as JSON, and of the data model as JSON. */
export const LIMITS = { components: 200, depth: 16, text: 4000, size: 65536 } as const;

export const CATALOG_ID = "mini:catalog/basic/v1";

const label: PropSpec = { kind: "text", required: true, bind: "may" };
const components = {
  Column: { props: { children: { kind: "children", required: true } } },
  Row: { props: { children: { kind: "children", required: true }, justify: { kind: "enum", values: ["start", "center", "end", "between"] } } },
  Card: { props: { child: { kind: "child", required: true } } },
  Divider: { props: {} },
  Text: { props: { text: label, variant: { kind: "enum", values: ["body", "muted", "caption"] } } },
  Heading: { props: { text: label, level: { kind: "enum", values: [1, 2, 3] } } },
  Badge: { props: { text: label, kind: { kind: "enum", values: ["neutral", "ok", "warn", "danger", "agent"] } } },
  Metric: { props: { value: label, label: { kind: "text", bind: "may" }, unit: { kind: "text" } } },
  Progress: { props: { value: { kind: "number", required: true, bind: "may" }, max: { kind: "number" }, label: { kind: "text", bind: "may" } } },
  Table: { props: { columns: { kind: "columns", required: true }, rows: { kind: "rows", required: true, bind: "may" } } },
  List: { props: { items: { kind: "items", required: true, bind: "may" } } },
  Button: { props: { label, action: { kind: "action", required: true }, kind: { kind: "enum", values: ["default", "primary", "ghost", "danger"] }, disabled: { kind: "boolean", bind: "may" } } },
  TextField: { props: { label, value: { kind: "text", required: true, bind: "must" }, placeholder: { kind: "text" } } },
  Select: { props: { label, value: { kind: "text", required: true, bind: "must" }, options: { kind: "options", required: true, bind: "may" } } },
  Checkbox: { props: { label, value: { kind: "boolean", required: true, bind: "must" } } },
  Switch: { props: { label, value: { kind: "boolean", required: true, bind: "must" } } },
} satisfies Record<string, ComponentSpec>;

export type BasicComponent = keyof typeof components;
export const basicCatalog: Catalog = { id: CATALOG_ID, components };

const SHAPE: Record<PropKind, string> = {
  text: "text", number: "number", boolean: "bool", enum: "", child: "id", children: "[id]", action: "action",
  columns: "[{key,title,align?:left|right|center}]", rows: "[{key:text}]", items: "[text|{title,sub?,meta?}]", options: "[{value,label}]",
};

/**
 * The instructions a model needs to write components for `catalog`: the rules, then one line per component.
 * It says nothing about the message envelope or the tool that carries the components; the caller owns that.
 */
export function catalogPrompt(catalog: Catalog = basicCatalog): string {
  const lines = Object.entries(catalog.components).map(([name, spec]) =>
    [name, ...Object.entries(spec.props).map(([prop, p]) =>
      `${prop}${p.bind === "must" ? "!" : p.bind ? "*" : ""}${p.required ? "" : "?"}:${p.kind === "enum" ? p.values?.join("|") : SHAPE[p.kind]}`)].join(" "));
  return [
    `UI catalog ${catalog.id}. components is a flat list of {"id","component",...props}. One id is "root". A parent names its children by id. Sending an id again replaces that component.`,
    `In the list below, prop? is optional. prop* may be {"@path":"/json/pointer"}, read from the data model. prop! must be one: the input writes what the person enters there.`,
    `action is {"event":{"name":"save","context":{"key":value}}}; a context value may be a {"@path"}. When pressed you receive {name,surfaceId,sourceComponentId,timestamp,context} with the paths resolved.`,
    `Plain text only: no HTML, Markdown, images or links. Limits: ${LIMITS.components} components, ${LIMITS.depth} levels deep, ${LIMITS.text} characters per text, ${LIMITS.size} characters of components and of data.`,
    ...lines,
  ].join("\n");
}
