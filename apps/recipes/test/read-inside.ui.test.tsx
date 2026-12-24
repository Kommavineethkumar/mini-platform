// @vitest-environment happy-dom
// Reading documents on screen: the two steps in the editor by plain names, only with the switch on or where a recipe has one, and
// the ready-made ones in the list of starts.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Recipe } from "../src/core";
import { DOCUMENT_STARTS } from "../src/ready/documents";
import type { ActionInfo } from "../src/ui/api";

const data = vi.hoisted(() => ({ recipes: [] as unknown[], routines: [] as unknown[], installed: new Set<string>(), actions: [] as unknown[] }));
vi.mock("../src/ui/parts", async (load) => ({ ...(await load<typeof import("../src/ui/parts")>()), useData: () => ({ ...data, catalogue: "checked", error: null, routineError: null, refresh: async () => {} }) }));
import { App } from "../src/ui/App";
import { Editor } from "../src/ui/Editor";

const APPS = join(__dirname, "../..");
const ACTIONS: ActionInfo[] = readdirSync(APPS).flatMap((dir) => {
  try { const m = JSON.parse(readFileSync(join(APPS, dir, "manifest.json"), "utf8")) as { id: string; name: string; actions?: ActionInfo[] }; return (m.actions ?? []).map((a) => ({ ...a, appId: m.id, appName: m.name })); } catch { return []; }
});
let root: HTMLElement, settings: Record<string, unknown>, kv: Map<string, unknown>;
beforeEach(() => {
  settings = {}; kv = new Map();
  data.actions = ACTIONS; data.installed = new Set(ACTIONS.map((a) => a.appId));
  vi.spyOn(mini, "settings", "get").mockImplementation(() => settings);
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  vi.spyOn(mini, "view", "get").mockReturnValue({ id: "main", instance: "test", slot: "full-page", params: { tab: "routines" } });
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k) ?? null) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: unknown) => { kv.set(k, v); }) as never);
  vi.spyOn(mini, "cap").mockImplementation((async () => ({ actions: [] })) as never);
  vi.spyOn(mini, "call").mockImplementation((async () => ({ entries: [] })) as never);
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {} } as never);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const show = async (r?: Recipe) => { await act(() => render(r ? <Editor recipe={r} actions={ACTIONS} onClose={() => {}} onSaved={() => {}} /> : <App />, root)); await settle(); };

const plain: Recipe = { id: "x", title: "X", description: "", icon: "wand", category: "other", mode: "ask", prompt: "", apps: [], inputs: [], actions: ["notes.create.v1"], steps: [{ action: "notes.create.v1", input: { text: "hello" } }] };
const filing = DOCUMENT_STARTS[0]?.recipe as Recipe;
const NAMES = ["Read what a file says", "Find the date, amount and sender"];

it("the editor offers both steps by plain names with the switch on, and not before", async () => {
  await show(plain);
  for (const n of NAMES) expect(document.body.textContent).not.toContain(n);
  await act(() => render(null, root));
  settings = { labsReadInside: true };
  await show(plain);
  for (const n of NAMES) expect(document.body.textContent).toContain(n);
});
it("a recipe that has them keeps them in its editor when the switch goes off again", async () => {
  await show(filing);
  for (const n of NAMES) expect(document.body.textContent).toContain(n);
  expect(document.body.textContent).not.toContain("is not installed here");
});
it("the ready-made ones are there with the switch on, and how this device writes days is kept for the worker", async () => {
  settings = { labsWhen: true };
  await show();
  const all = [...document.querySelectorAll("button")].find((b) => /^Show \d+ more$/.test(b.textContent ?? ""));
  if (all) await act(async () => { all.click(); });
  for (const s of DOCUMENT_STARTS) expect(document.body.textContent).not.toContain(s.title);
  expect(kv.get(KEY.device)).not.toHaveProperty("dayOrder");
  await act(() => render(null, root));
  settings = { labsWhen: true, labsReadInside: true };
  await show();
  // The rest of the ready-made ones are one press away.
  const more = [...document.querySelectorAll("button")].find((b) => /^Show \d+ more$/.test(b.textContent ?? ""));
  if (more) await act(async () => { more.click(); });
  for (const s of DOCUMENT_STARTS) expect(document.body.textContent).toContain(s.title);
  expect(["dmy", "mdy"]).toContain((kv.get(KEY.device) as { dayOrder?: string }).dayOrder);
});
