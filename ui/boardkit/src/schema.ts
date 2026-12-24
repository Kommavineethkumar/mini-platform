// The same rules as a JSON Schema, for a tool or a model that can be held to one.
import { PICTURES } from "./art";
import { CATALOG, KINDS, type ValueSpec } from "./catalog";
import { MADE, MADE_COLORS, MADE_FACES, SHAPES } from "./made";
import { CHECK_WORDS, MAX, STEP_WORDS, THOUGHTS } from "./words";

type Json = Record<string, unknown>;
const text = (maxLength: number): Json => ({ type: "string", maxLength });
const list = (items: Json, maxItems: number): Json => ({ type: "array", maxItems, items });
const obj = (properties: Json, required: readonly string[] = []): Json => ({ type: "object", properties, required, additionalProperties: false });

function value(v: ValueSpec): Json {
  const about = v.about ? { description: v.about } : {}, range = /^(\d+)-(\d+)$/.exec(v.type), most = /up to (\d+)/.exec(v.about);
  if (range) return { type: "number", minimum: Number(range[1]), maximum: Number(range[2]), ...about };
  if (v.type === "number") return { type: "number", ...about };
  if (v.type === "picture") return { enum: PICTURES, ...about };
  if (v.type === "true | false") return { type: "boolean", ...about };
  if (v.type.includes(" | ")) return { enum: v.type.split(" | "), ...about };
  if (v.type.includes("numbers")) return { type: "array", items: { type: "number" }, ...about };
  return { type: "string", ...(most ? { maxLength: Number(most[1]) } : {}), ...about };
}

export function schema(): Json {
  const objects = Object.entries(CATALOG).map(([name, o]) => ({
    description: o.for,
    ...obj({ is: { const: name }, ...Object.fromEntries(Object.entries(o.values).map(([k, v]) => [k, value(v)])) }, ["is", ...Object.keys(o.values).filter((k) => o.values[k].required)]),
  }));
  const ready = Object.keys(CATALOG), one = { type: "integer", minimum: 1, maximum: MADE.shapes }, about = text(MADE.about);
  objects.push({ description: 'One made for this board, by its name in "objects".', ...obj({ is: { type: "string", not: { enum: ready } }, value: { type: "number", minimum: 0, maximum: 100 } }, ["is"]) });
  const made = obj({
    name: { type: "string", pattern: "^[a-z][a-z-]{1,19}$" }, for: text(MADE.for), face: { enum: MADE_FACES },
    shapes: { ...list({ type: "array", minItems: 3, description: `Each starts with its kind. ${Object.entries(SHAPES).map(([k, v]) => `${k}: ${v}`).join(". ")}. Colors: ${Object.keys(MADE_COLORS).join(", ")}.` }, MADE.shapes), minItems: 2 },
    moves: { anyOf: [obj({ as: { const: "fill" }, shape: one, about }, ["as", "shape", "about"]), obj({ as: { const: "count" }, shapes: { ...list(one, MADE.shapes), minItems: 2 }, about }, ["as", "shapes", "about"])] },
  }, ["name", "for", "face", "shapes"]);
  const id = { type: "string" }, object = { $ref: "#/$defs/object" }, facts = { type: "object", maxProperties: MAX.facts, additionalProperties: text(MAX.factValue) };
  const card = { title: text(MAX.title), note: text(MAX.note), why: text(MAX.why), when: text(MAX.when), source: text(MAX.source) };
  const steps = { enum: Object.keys(STEP_WORDS) };
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...obj({
      title: text(MAX.boardTitle), goal: text(MAX.goal),
      decision: obj({ id, ...card, tag: text(MAX.tag), object, facts }, ["title"]),
      picture: obj({
        title: text(MAX.boardTitle),
        parts: list(obj({ id, kind: { enum: Object.keys(KINDS) }, ...card, tag: text(MAX.tag), value: text(MAX.value), object, facts, by: text(MAX.by), state: steps, group: text(MAX.group) }, ["id", "kind", "title"]), MAX.parts),
        links: list({ type: "array", minItems: 2, maxItems: 4, items: { type: "string" } }, MAX.links),
      }, ["parts"]),
      checks: obj({ title: text(MAX.boardTitle), items: list(obj({ id, ...card, value: text(MAX.value), object, facts, state: { enum: Object.keys(CHECK_WORDS) }, blocks: { type: "string", description: "The id of the step that waits for this check." } }, ["id", "title", "state"]), MAX.checks) }, ["items"]),
      steps: list(obj({ id, ...card, state: steps, asks: { type: "boolean" } }, ["id", "title", "state"]), MAX.steps),
      thinking: list(obj({ id, kind: { enum: THOUGHTS }, ...card, answer: text(MAX.answer) }, ["id", "kind", "title"]), MAX.thinking),
      objects: list(made, MADE.board),
    }, ["title", "goal", "picture"]),
    $defs: { object: { anyOf: objects } },
  };
}
