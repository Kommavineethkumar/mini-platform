// @vitest-environment happy-dom
// Make an app from this, in Builder (docs/design/cross-app-flow.md): what another app handed over is shown on Start with words that suit
// it, nothing is made until Make it, the model is then shown it once, and the app keeps a way back to it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeAppRequest, type AppSeedInput } from "@mini/sdk";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { moreRows } from "../src/ui/Header";

const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Launch</title></head><body><main class="page"><h1>Launch</h1><button>Add</button></main></body></html>';
const APP = `@@SAY Launch is ready.\n@@APP\n${JSON.stringify({ name: "Launch", description: "A list.", icon: "list", permissions: [] })}\n@@END\n${html}\n`;
const PLAN = "APP: Launch - a list.\nFOR: Me.\nDATA: items: name.\nVIEWS: One view: the list.\nSCREEN: The list.\nFEATURES:\n- Add → puts it in the list.\nDONE WHEN: Adding shows it.\n";
let asked: string[] = [];
const complete = vi.fn(async function* (messages: { content: string }[]) {
  const all = messages.map((m) => m.content).join("\n");
  asked.push(all);
  yield { type: "text" as const, text: all.startsWith("You are a senior product planner") ? PLAN : all.startsWith("You are a senior product designer") ? APP : "@@OK" };
  yield { type: "done" as const };
});
const model = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) } as unknown as HostModel;
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
const note: AppSeedInput = { kind: "note", title: "Launch checklist", list: [{ text: "Book", done: true }, { text: "Invite", done: false }], text: "- [x] Book\n- [ ] Invite", back: { view: "main", params: { noteId: "n1" } } };

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); asked = []; complete.mockClear(); });
afterEach(() => { render(null, root); root.remove(); for (const m of document.querySelectorAll('[role="menu"],[role="dialog"]')) m.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (name: string) => { await act(async () => { button(name)?.click(); }); await settle(); };
const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]');

function fake(over: Partial<Host> = {}) {
  let hand: ((i: { intent: string; data: unknown; from?: string }) => void) | undefined;
  const opened: unknown[] = [], kept: { v?: unknown } = {}, seen: string[][] = [];
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model, smoke,
    onHanded: (f) => { hand = f; return () => { hand = undefined; }; },
    origins: { get: async () => kept.v, set: async (v) => { kept.v = JSON.parse(JSON.stringify(v)); } },
    handoffsSeen: { get: async () => seen.at(-1) ?? [], set: async (ids) => { seen.push(ids); } },
    openView: (o) => { opened.push(o); }, ...over,
  };
  const start = async () => { await act(async () => { render(h(App, { initial: draftOf("focus"), host }), root); }); await settle(); };
  const send = async (data: unknown, from = "dev.mini.notes") => { await act(async () => { hand?.({ intent: "make.app", data, from }); }); await settle(); };
  return { host, start, send, opened, kept };
}

it("shows what came, with words that suit it in the box, and makes nothing", async () => {
  const f = fake();
  await f.start();
  expect(root.querySelector(".bd-start-ideas")).toBeTruthy();
  const { data } = makeAppRequest(note);
  await f.send(data);
  const card = root.querySelector(".bd-seed");
  expect(card?.textContent).toContain("From Notes · 2 items, 1 done");
  expect(card?.textContent).toContain("Your AI model is shown this when you press Make it.");
  expect(box()?.value).toContain("Make a checklist app from the list in “Launch checklist”.");
  expect(root.querySelector(".bd-start-ideas")).toBeNull();
  expect(complete).not.toHaveBeenCalled();
  // Another offer takes its place, and the marked chip follows; what the person wrote can be put back.
  await press("A plan with dates");
  expect(box()?.value).toContain("Make a planning app");
  expect(button("A plan with dates")?.getAttribute("aria-pressed")).toBe("true");
  await press("Open in Notes");
  expect(f.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }]);
  // The same press again, as when a layout comes back with its params, changes nothing.
  await press("Don't use Launch checklist");
  await f.send(data);
  expect(root.querySelector(".bd-seed")).toBeNull();
});

it("every word that goes to the model can be read on the card first", async () => {
  const f = fake();
  await f.start();
  await f.send(makeAppRequest({ ...note, text: "Before the 14th\n- [x] Book\n- [ ] Invite" }).data);
  expect(root.querySelector(".bd-seed")?.textContent).not.toContain("Before the 14th");
  await press("Show the whole note");
  expect(root.querySelector(".bd-seed")?.textContent).toContain("Before the 14th");
});

it("goes with the first build only, and the app keeps the way back", async () => {
  const f = fake();
  await f.start();
  await f.send(makeAppRequest(note).data);
  await press("Make it");
  for (let i = 0; i < 40 && !/Version 1/.test(root.querySelector("header")?.textContent ?? ""); i++) await settle();
  expect(root.querySelector("header")?.textContent).toContain("Version 1");
  // The plan and the writing both had it; the icon and the pictures had no need of it.
  const had = asked.filter((a) => a.includes("WHAT THE PERSON STARTED FROM (their note “Launch checklist” in Notes."));
  expect([...new Set(had.map((a) => a.slice(0, 32)))]).toEqual(["You are a senior product planner", "You are a senior product designe"]);
  expect(f.kept.v).toEqual({ v: 1, origins: [{ project: expect.any(String), at: expect.any(Number), app: "dev.mini.notes", appName: "Notes", kind: "note", title: "Launch checklist", back: { view: "main", params: { noteId: "n1" } } }] });
  f.opened.length = 0;
  await press("More");
  await press("Open the note it came from");
  expect(f.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }]);
  await press("More");
  await press("About this app");
  expect(document.body.textContent).toContain("Made from your note “Launch checklist” in Notes");
});

it("left out, the words stay and nothing of it goes along", async () => {
  const f = fake();
  await f.start();
  await f.send(makeAppRequest(note).data);
  await press("Don't use Launch checklist");
  expect(root.querySelector(".bd-seed")).toBeNull();
  expect(box()?.value).toContain("Launch checklist");
  await press("Make it");
  for (let i = 0; i < 20 && !asked.length; i++) await settle();
  expect(asked[0]).not.toContain("WHAT THE PERSON STARTED FROM");
  expect(f.kept.v).toBeUndefined();
});

it("says so when what came cannot be read, says nothing about an old one, and takes no other intent", async () => {
  const f = fake();
  await f.start();
  await f.send({ ...makeAppRequest(note, Date.now() - 3_600_000).data });
  expect(root.textContent).not.toContain("Builder could not read");
  await f.send({ v: 1 });
  expect(root.textContent).toContain("Builder could not read what was sent. Try again from Notes.");
  expect(root.querySelector(".bd-seed")).toBeNull();
});

it("More has the way back only for an app that has one, and stays within ten rows", () => {
  const scope = { visual: false, bot: true, org: true, send: true, app: true, team: "show" as const };
  expect(moreRows(scope).some((r) => r.to === "origin")).toBe(false);
  expect(moreRows({ ...scope, from: "table" }).find((r) => r.to === "origin")?.label).toBe("Open the table it came from");
  expect(moreRows({ ...scope, from: "table" }).length).toBeLessThanOrEqual(10);
});
