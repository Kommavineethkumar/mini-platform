// @vitest-environment happy-dom
// The Vibe check button beside Publish: it says what the last check of this version found, and Fix it has Builder put that right and
// check once more.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { applyStyle, readStyle } from "../src/core/app/look";
import type { HostModel } from "../src/core/app/model";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { OWN_STYLES, restyled, STANDARD } from "../src/core/vibe/styles";
import { App, type Host } from "../src/ui/App";

const html = (word: string, style = STANDARD) => applyStyle(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>Tally</h1><button type="button">${word}</button></main><script>document.querySelector("button").addEventListener("click", () => {});</script></body></html>`, restyled(null, style));
const draft = async (page: string): Promise<Draft> => ({ ...withApp(draftOf("focus"), await commit(undefined, { html: page, header: { name: "Tally", description: "", icon: "list", permissions: [] }, ask: "A tally", status: "done" })), name: "Tally", id: "com.acme.tally-a1b2c3", surfaces: ["main"] });
/** A model that finds "Submit" and, asked for the change, writes "Add one". */
const model = (seen: string[]): HostModel => ({
  complete: async function* (messages) {
    const all = messages.map((m) => String(m.content)).join("\n"), checks = all.includes("You check whether a small app keeps");
    seen.push(checks ? "check" : "change");
    const bad = all.includes(">Submit<");
    yield { type: "text" as const, text: checks
      ? JSON.stringify({ answers: STANDARD.rules.map((_, i) => (i === 1 && bad ? { n: 2, says: "off", where: "Submit", why: "Say what it adds." } : { n: i + 1, says: "ok" })) })
      : "@@SAY The button says what it does.\n<<<<<<< SEARCH\n<button type=\"button\">Submit</button>\n=======\n<button type=\"button\">Add one</button>\n>>>>>>> REPLACE" };
    yield { type: "done" as const };
  },
  catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
});

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); document.body.innerHTML = ""; });
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const until = (label: string) => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); expect(button(label)).toBeTruthy(); }, { timeout: 4000 });
const press = async (label: string) => { await until(label); await act(async () => { button(label)?.click(); }); };
const open = async (page: string, seen: string[], over: Partial<Host> = {}) => {
  const initial = await draft(page), store = new Store(null);
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model: model(seen), smoke: async () => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} }), ...over };
  await act(async () => { render(h(App, { initial, host }), root); });
  return store;
};

it("shows what it found, puts it right, checks again by itself, and says so on the button", async () => {
  const seen: string[] = [];
  await open(html("Submit"), seen);
  await press("Vibe check");
  await until("Fix it");
  expect(document.body.textContent).toContain("Say what it adds.");
  await press("Fix it");
  await until("Vibe check, clear");
  expect(seen).toEqual(["check", "change", "check"]);
  expect(document.body.textContent).toContain("Fixed. The vibe check is clear");
  expect(root.querySelector(".bd-work-version")?.textContent).toBe("Version 2");
  // The version before it was worth a look, and has no answer of its own any more.
  await press("Undo");
  await until("Vibe check");
});

it("a look that is off is put right without the model", async () => {
  const seen: string[] = [];
  await open(html("Add one", { ...(OWN_STYLES[0] as typeof STANDARD), look: { accent: "red" } }), seen);
  await press("Vibe check");
  await press("Fix it");
  await until("Vibe check, clear");
  expect(seen).toEqual(["check", "check"]);
  await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); expect(readStyle(root.querySelector('iframe[title="Your app"]')?.getAttribute("srcdoc") ?? "")?.accent).toBe("blue"); });
});

it("Fix it in Mini's Share window opens the app here and does the same, one time: a view that is opened again brings the same words", async () => {
  const seen: string[] = [];
  let params: (p: unknown) => void = () => {}, kept: string[] = [];
  const over: Partial<Host> = { onViewParams: (f) => { params = (p) => { void f(p as never); }; return () => {}; }, handoffsSeen: { get: async () => kept, set: async (ids) => { kept = ids; } } };
  await open(html("Submit"), seen, over);
  const sent = { fixVibe: "com.acme.tally-a1b2c3", once: "abcdef0123456789" };
  await act(async () => { params(sent); });
  await until("Vibe check, clear");
  expect(seen).toEqual(["check", "change", "check"]);
  act(() => render(null, root));
  await open(html("Submit"), seen, over);
  await act(async () => { params(sent); });
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  expect(seen).toHaveLength(3); expect(root.querySelector(".bd-work-version")?.textContent).toBe("Version 1");
});

const HOUSE = { styles: { items: [{ id: "house", name: "House", look: { accent: "teal" }, rules: ["Say what it adds"] }] }, defaultStyle: "house" };
const place = (answer: () => Promise<unknown>): NonNullable<Host["styles"]> => ({ where: () => ({ account: "a", org: "o", workspace: "w" }), request: async (_m, path) => { if (path.includes("org-config")) throw new Error("offline"); return answer(); }, kv: { get: async () => null, set: async () => {} } });

it("waits for the styles of the place, so nothing is held against Mini's own by mistake", async () => {
  const seen: string[] = [];
  let answer: (v: unknown) => void = () => {};
  await open(html("Add one"), seen, { styles: place(() => new Promise((r) => { answer = r; })) });
  await press("Vibe check");
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  expect(seen).toEqual([]);
  await act(async () => { answer({ values: HOUSE, layers: {}, can: {} }); });
  await until("Fix it");
  expect(document.body.textContent).toContain("checked against House");
});

it("says so when those styles can't be read, and offers no fix", async () => {
  const seen: string[] = [];
  await open(html("Submit"), seen, { styles: place(async () => { throw new Error("offline"); }) });
  await press("Vibe check");
  await vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); expect(document.body.textContent).toContain("can't be read now"); });
  expect(button("Fix it")).toBeUndefined(); expect(seen).toEqual([]);
});
