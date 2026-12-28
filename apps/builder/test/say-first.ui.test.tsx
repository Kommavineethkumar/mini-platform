// @vitest-environment happy-dom
// Said first, in the chat: what a change means for the people who use the app shows while Builder works, and waits for a yes only when
// some of what they put in would go. It stays under the change.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { PromptMessage } from "../src/core/app/prompt";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft, SentTo, Turn } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { Thread } from "../src/ui/Thread";

const page = (fields: string, label = "Add lead") => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Leads</title>
<script type="application/json" data-mini-tables>{"leads":{"one":"lead","title":"name","fields":{"name":"text!",${fields}}}}</script>
</head>
<body>
<main class="page"><h1>Leads</h1><button id="add">${label}</button></main>
<script>document.getElementById("add").addEventListener("click", () => mini.table("leads").add({ name: "x" }));</script>
</body>
</html>`;
const FIELDS = '"phone":"text"';
const PEOPLE = "PEOPLE: The button to add a lead is called New lead.\nRECORDS: Stays: Every lead is still there.";
const LOSES = "PEOPLE: A lead no longer has a phone.\nRECORDS: Goes: Phone numbers people put in no longer show.";
const EDIT = '@@SAY Done.\n<<<<<<< SEARCH\n<button id="add">Add lead</button>\n=======\n<button id="add">New lead</button>\n>>>>>>> REPLACE';

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const log = () => root.querySelector('[role="log"]')?.textContent ?? "";
const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');

/** Answers the first request with what it says of people, and holds the edit back until `write` is called. */
function model(says: string | null) {
  let write = () => {};
  const held = new Promise<void>((r) => { write = r; });
  const calls: string[] = [];
  const complete: HostModel["complete"] = async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
    const first = messages[0]?.content.includes("you say what the change means");
    calls.push(first ? "says" : "writes");
    if (!first) await held;
    yield { type: "text", text: first ? says ?? "" : EDIT };
    yield { type: "done" };
  };
  return { model: { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) } as HostModel, calls, write: async () => { await act(async () => { write(); await new Promise((r) => setTimeout(r, 0)); }); } };
}
async function open(out: SentTo[] | undefined, m: HostModel) {
  const app = await commit(undefined, { html: page(FIELDS), header: { name: "Leads", description: "Who to call.", icon: "users", permissions: [] }, ask: "Leads", status: "done" });
  const d: Draft = { ...withApp(draftOf("focus"), app), name: "Leads", version: "1.0.1", ...(out ? { sent: [{ version: "1.0.1", turn: app.turns[0]?.id ?? "", sha: app.turns[0]?.sha, out }] } : {}) };
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model: m,
    smoke: async () => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} }),
  };
  await act(async () => { render(h(App, { initial: d, host }), root); });
}
async function ask(text: string) {
  const b = box();
  if (!b) throw new Error("No box");
  await act(async () => { b.value = text; b.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Send")?.click(); });
}
const shows = (text: string) => vi.waitFor(() => expect(log()).toContain(text));

describe("said first in the chat", () => {
  it("shows while the change goes on by itself, and stays under it, closed", async () => {
    const m = model(PEOPLE);
    await open(["shared"], m.model);
    await ask("Call the button New lead");
    await shows("The button to add a lead is called New lead.");
    expect(log()).toContain("Every lead is still there.");
    expect(log()).toContain("Everyone keeps the version they have until you share this one.");
    expect(root.querySelector(".bd-said [role=status]")).toBeTruthy();
    expect(button("Make the change")).toBeUndefined();
    await vi.waitFor(() => expect(m.calls).toEqual(["says", "writes"]));
    await m.write();
    await shows("Done.");
    expect(root.querySelector(".bd-said")).toBeNull();
    const kept = [...root.querySelectorAll<HTMLDetailsElement>("details.bd-turn-plan")].find((d) => d.textContent?.includes("What changes for people"));
    expect(kept?.open).toBe(false);
    expect(kept?.textContent).toContain("The button to add a lead is called New lead.");
    expect(root.querySelector(".bd-said-goes")).toBeNull();
  });
  it("waits when some of what people put in would go; Not now changes nothing and gives the words back", async () => {
    const m = model(LOSES);
    await open(["shared"], m.model);
    await ask("We don't need the phone");
    await vi.waitFor(() => expect(button("Make the change")).toBeDefined());
    expect(m.calls).toEqual(["says"]);
    await act(async () => { button("Not now")?.click(); });
    await vi.waitFor(() => expect(box()?.value).toBe("We don't need the phone"));
    expect(m.calls).toEqual(["says"]);
    expect(log()).not.toContain("Done.");
  });
  it("goes on once the person says so, and says openly what no longer shows", async () => {
    const m = model(LOSES);
    await open(["shared"], m.model);
    await ask("We don't need the phone");
    await vi.waitFor(() => expect(button("Make the change")).toBeDefined());
    await act(async () => { button("Make the change")?.click(); });
    await vi.waitFor(() => expect(m.calls).toEqual(["says", "writes"]));
    expect(button("Make the change")).toBeUndefined();
    await m.write();
    await shows("Done.");
    expect(root.querySelector(".bd-said-goes")?.textContent).toContain("Phone numbers people put in no longer show.");
    // The page still has the field, so there is nothing to ask to keep.
    expect(button("Keep it for them")).toBeUndefined();
  });
  it("says nothing for an app only its maker uses", async () => {
    const m = model(null);
    await open(["mini"], m.model);
    await ask("Call the button New lead");
    await vi.waitFor(() => expect(m.calls).toEqual(["writes"]));
    expect(root.querySelector(".bd-said")).toBeNull();
    await m.write();
    await shows("Done.");
    expect(log()).not.toContain("What changes for people");
  });
  it("offers to keep what the new version no longer shows, as words in the box", async () => {
    const m = model(null);
    const app0 = await commit(undefined, { html: page(FIELDS), header: { name: "Leads", description: "", icon: "users", permissions: [] }, ask: "Leads", status: "done" });
    const app = await commit(app0, { html: page('"due":"date"'), ask: "Due dates", status: "done", said: { people: [], records: "With this change people would stop seeing the phone of each lead.", goes: true } });
    const d: Draft = { ...withApp(draftOf("focus"), app), name: "Leads", version: "1.0.1", sent: [{ version: "1.0.1", turn: app0.turns[0]?.id ?? "", sha: app0.turns[0]?.sha, out: ["shared"] }] };
    await act(async () => { render(h(App, { initial: d, host: { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model: m.model } as Host }), root); });
    await act(async () => { button("Keep it for them")?.click(); });
    await vi.waitFor(() => expect(box()?.value).toContain('Keep the field "phone"'));
    expect(m.calls).toEqual([]);
  });
  it("says it in the box over the app too, where only the newest version is told", async () => {
    const turn = (said?: Turn["said"]): Turn => ({ id: "a", at: 1, ask: "Due dates", say: "Done.", sha: "a", status: "done", fixes: 0, added: [], ...(said ? { said } : {}) });
    const show = (said?: Turn["said"]) => act(() => { render(h(Thread, { turns: [turn(said)], head: 0, onSend: vi.fn(), onStop: vi.fn(), docked: true, keepTheirs: "Keep the phone" }), root); });
    show({ people: ["A lead has a due date."], records: "People would stop seeing the phone of each lead.", goes: true });
    expect(log()).toContain("People would stop seeing the phone of each lead.");
    await act(async () => { button("Keep it for them")?.click(); });
    expect(box()?.value).toBe("Keep the phone");
    show({ people: ["A lead has a due date."], records: "Every lead is still there." });
    expect(root.querySelector(".bd-said-goes")).toBeNull();
    expect(button("Keep it for them")).toBeUndefined();
  });
});
