// CR SEC2 (b): an agent or external agent that passes an input key an action's schema does not declare gets `invalid_input`
// (`detail.reason: "undeclared_input"`, crates/mini-host/src/dispatch.rs `check_undeclared`). So every first-party action
// declares its input as an object with `properties` (or `additionalProperties`), and every key a Mini app's own code passes to
// an action in a literal call is one the action declares.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

const repo = (p: string) => new URL(`../../../${p}`, import.meta.url);
type Schema = { type?: string; properties?: Record<string, unknown>; additionalProperties?: unknown; required?: string[] };
type Action = { id: string; input?: Schema };

const actions = new Map<string, { app: string; input: Schema }>();
for (const d of readdirSync(repo("apps"))) {
  if (!existsSync(repo(`apps/${d}/manifest.json`))) continue;
  const m = JSON.parse(readFileSync(repo(`apps/${d}/manifest.json`), "utf8")) as { actions?: Action[] };
  for (const a of m.actions ?? []) actions.set(a.id, { app: d, input: a.input ?? { type: "object" } });
}
const open = (s: Schema) => s.additionalProperties === true || (typeof s.additionalProperties === "object" && s.additionalProperties !== null);

/**
 * Keys an app passes on purpose without declaring them, so that only that app can send them (the action's worker honours them
 * from that caller alone, and an agent that tries is refused). Each names the action and the reason.
 */
const PRIVATE_KEYS: Record<string, string[]> = {
  // Recipes' heartbeat routine: the Agent's worker reads it only when Recipes is the caller (apps/agent/src/worker.ts askGate).
  "agent.ask.v1": ["heartbeat"],
};

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
    const p = `${dir}/${name}`;
    if (statSync(p).isDirectory()) { if (name !== "test") sources(p, out); }
    else if (/\.(ts|tsx|mjs)$/.test(name) && !/\.test\.|\.bench\./.test(name)) out.push(p);
  }
  return out;
}

/** The top-level keys of the object literal that starts at `src[at]` ("{"), and whether it spreads another object in. */
function literalKeys(src: string, at: number): string[] {
  const keys: string[] = [];
  let depth = 0, token = "", quote = "", afterColon = false;
  const finish = () => { const t = token.trim(); if (!afterColon && /^[A-Za-z_$][\w$]*$/.test(t)) keys.push(t); token = ""; afterColon = false; };
  for (let i = at; i < src.length; i++) {
    const c = src[i] ?? "";
    const inKey = depth === 1 && !afterColon;
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; else if (inKey) token += c; continue; }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if ("{[(".includes(c)) { depth++; continue; }
    if ("}])".includes(c)) { depth--; if (depth === 0) { finish(); break; } continue; }
    if (depth !== 1) continue;
    if (c === ",") finish();
    else if (c === ":" && !afterColon) { const t = token.trim(); if (/^[A-Za-z_$][\w$]*$/.test(t)) keys.push(t); afterColon = true; }
    else if (!afterColon) token += c;
  }
  return keys;
}

describe("first-party action inputs (CR SEC2)", () => {
  it("found the apps' actions", () => {
    expect(actions.size).toBeGreaterThan(100);
    expect(actions.get("recipes.routine.run.v1")?.app).toBe("recipes");
  });

  it("every action takes an object whose properties are declared, and requires only keys it declares", () => {
    const problems: string[] = [];
    for (const [id, { app, input }] of actions) {
      if (input.type !== "object") problems.push(`${app}: ${id} input is not an object`);
      if (!input.properties && !open(input)) problems.push(`${app}: ${id} declares no properties`);
      for (const k of input.required ?? []) if (!open(input) && !(input.properties && k in input.properties)) problems.push(`${app}: ${id} requires undeclared ${k}`);
    }
    expect(problems).toEqual([]);
  });

  it("every key a Mini app passes to an action in a literal call is declared by that action", () => {
    const call = /\(\s*["'`]([a-z][\w-]*\.[\w.]+\.v\d+)["'`]\s*,\s*\{/g;
    const problems: string[] = [];
    let checked = 0;
    for (const file of [...sources(repo("apps").pathname), ...sources(repo("sdk/js/src").pathname)]) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(call)) {
        const id = m[1] ?? "";
        const a = actions.get(id);
        if (!a || open(a.input)) continue;
        checked++;
        const declared = a.input.properties ?? {};
        for (const k of literalKeys(src, (m.index ?? 0) + m[0].length - 1)) {
          if (!(k in declared) && !PRIVATE_KEYS[id]?.includes(k)) problems.push(`${file.split("/apps/").pop()}: ${id} is passed ${k}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(problems).toEqual([]);
  });
});
