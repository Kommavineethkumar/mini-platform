// The person's own pages of buttons: what is kept, what a change does to it, and what a step comes to with the apps installed now.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import {
  MAX_BUTTONS, MAX_PAGES, PAGES_KEY, actionStep, addButton, addPage, buttonOf, buttonProblem, copyPage, editPage, joinInput, moveButton, openStep, pageOf, pageOnShow, pagesToStore, readPages, removeButton, sendButton,
  stepAsks, stepConfirm, stepInput, stepNow, type ActionStep, type PagesDoc,
} from "../src/pages/model";
import { pagesStore } from "../src/pages/store";
import { appPage, starters } from "../src/pages/starters";
import { NOTES, TERMINAL, snapshot } from "./fixtures";

const act = (id: string) => NOTES.actions.find((a) => a.id === id)!;
const create = actionStep(NOTES, act("notes.create.v1"), { text: "Milk" });
const two = () => { const a = buttonOf([create]), b = buttonOf([openStep(TERMINAL)]), p = pageOf("One", { buttons: [a, b] }); return { a, b, p, doc: { pages: [p] } as PagesDoc }; };

describe("what is kept", () => {
  it("comes back as it was, and keeps what this version cannot read", () => {
    const { p } = two(), odd = { id: "p_new", name: "Later", buttons: [{ id: "x", steps: [{ kind: "wait", seconds: 3 }] }] };
    const doc = readPages({ v: 1, pages: [p, odd] });
    expect(doc.pages).toEqual([p]);
    expect(pagesToStore({ pages: [p, odd] }, removeButton(p.id, p.buttons[0].id)(doc)).pages).toEqual([{ ...p, buttons: [p.buttons[1]] }, odd]);
  });
  it("is never written over when it cannot be read at all", async () => {
    let kept: unknown = "broken";
    const store = pagesStore({ kv: { get: async () => kept as never, set: async (_k, v) => { kept = v; } } });
    await expect(store.change(addPage(pageOf("A")))).rejects.toThrow(/could not be read/);
    expect(kept).toBe("broken");
  });
  it("two changes at once both stay", async () => {
    let kept: unknown;
    const store = pagesStore({ kv: { get: async () => structuredClone(kept) as never, set: async (_k, v) => { kept = v; } } });
    await Promise.all([store.change(addPage(pageOf("A"))), store.change(addPage(pageOf("B")))]);
    expect(readPages(kept).pages.map((p) => p.name)).toEqual(["A", "B"]);
  });
});

describe("changes", () => {
  it("moves a button, sends it to another page, and stops at a full page without losing it", () => {
    const { a, b, p, doc } = two();
    expect(moveButton(p.id, a.id, 1)(doc).pages[0].buttons.map((x) => x.id)).toEqual([b.id, a.id]);
    const other = pageOf("Two"), both = addPage(other)(doc), sent = sendButton(p.id, a.id, other.id)(both);
    expect(sent.pages.map((x) => x.buttons.length)).toEqual([1, 1]);
    const full = { pages: [p, { ...other, buttons: Array.from({ length: MAX_BUTTONS }, () => buttonOf([create])) }] };
    expect(() => sendButton(p.id, a.id, other.id)(full)).toThrow(/holds/);
  });
  it("one app brings up one page", () => {
    const first = pageOf("A", { appId: NOTES.id, appName: "Notes" }), second = pageOf("B"), doc = { pages: [first, second] };
    const next = editPage(second.id, { ...second, appId: NOTES.id, appName: "Notes" })(doc);
    expect(next.pages.map((p) => p.appId)).toEqual([undefined, NOTES.id]);
    expect(copyPage(next.pages[1], ["A", "B"])).toMatchObject({ name: "B 2" });
    expect(copyPage(next.pages[1], []).appId).toBeUndefined();
  });
  it("says so at the most pages", () => {
    const doc = { pages: Array.from({ length: MAX_PAGES }, (_, i) => pageOf(`P${i}`)) };
    expect(() => addPage(pageOf("One more"))(doc)).toThrow(/Delete one first/);
    const p = doc.pages[0];
    expect(addButton(p.id, p.buttons[0] ?? buttonOf([create]))(doc).pages[0].buttons).toHaveLength(1);
  });
  it("shows the page of the app in front, until another is picked for it", () => {
    const home = pageOf("Home"), notes = pageOf("Notes", { appId: NOTES.id }), doc = { pages: [home, notes] };
    expect(pageOnShow(doc, null, {})?.name).toBe("Home");
    expect(pageOnShow(doc, NOTES.id, { home: home.id })?.name).toBe("Notes");
    const picked = { home: home.id, now: { id: home.id, appId: NOTES.id } };
    expect(pageOnShow(doc, NOTES.id, picked)?.name).toBe("Home");
    expect(pageOnShow(doc, TERMINAL.id, picked)?.name).toBe("Home");
  });
});

describe("a step, with the apps there now", () => {
  it("asks for what is missing, what was chosen and what no longer fits, and for nothing else", () => {
    const a = act("notes.create.v1");
    expect(stepAsks(create, a)).toEqual([]);
    expect(stepAsks({ ...create, input: undefined }, a)).toEqual(["text"]);
    expect(stepAsks({ ...create, ask: ["pinned"] }, a)).toEqual(["pinned"]);
    const search = act("notes.search.v1"), s: ActionStep = { ...actionStep(NOTES, search), input: { query: "x", limit: 900 } };
    expect(stepAsks(s, search)).toEqual(["limit"]);
  });
  it("drops what the action no longer takes, and joins nested fields", () => {
    expect(stepInput({ ...create, input: { text: "a", gone: 1 } }, act("notes.create.v1"))).toEqual({ text: "a" });
    expect(joinInput({ to: { a: 1, b: 2 } }, { to: { b: 3 } })).toEqual({ to: { a: 1, b: 3 } });
  });
  it("still asks before what cannot be undone or leaves Mini, and before what the app asks about itself", () => {
    expect(stepConfirm(NOTES, act("notes.purge.v1"))).toMatch(/can't be undone/);
    expect(stepConfirm(NOTES, act("notes.sync.v1"))).toBeNull();
    const app = { ...NOTES, topbarActions: [{ id: "s", title: "Sync", icon: "sync", action: "notes.sync.v1", confirm: "Sync now?" }] };
    expect(stepConfirm(app, act("notes.sync.v1"))).toBe("Sync now?");
  });
  it("says what is gone, and names the newer action when there is one", () => {
    expect(buttonProblem(buttonOf([create]), [])).toBeNull();
    expect(stepNow(create, [TERMINAL])).toMatchObject({ ok: false, why: expect.stringContaining("Notes is not in Mini") });
    const newer = { ...NOTES, actions: [{ ...act("notes.create.v1"), id: "notes.create.v2" }] };
    expect(stepNow(create, [newer])).toMatchObject({ ok: false, next: { id: "notes.create.v2" } });
  });
});

describe("ready pages", () => {
  it("are made only of what is installed", () => {
    const notes = { ...NOTES, actions: [...NOTES.actions, { id: "notes.new.v1", title: "Start a new note", sideEffect: "local" as const, handler: "ui" as const }] };
    const s = snapshot({ apps: [notes, TERMINAL] }), all = starters(s, notes, { pages: [] }, 9);
    expect(all.length).toBeGreaterThan(0);
    for (const x of all) { expect(x.page.buttons.length).toBeGreaterThanOrEqual(2); for (const b of x.page.buttons) expect(buttonProblem(b, s.apps)).toBeNull(); }
    expect(all[0].page.appId).toBe(NOTES.id);
    expect(starters(snapshot({ apps: [] }), null, { pages: [] })).toEqual([]);
    expect(appPage(notes)!.buttons.some((b) => b.steps[0].kind === "action" && b.steps[0].actionId === "notes.purge.v1")).toBe(false);
  });
});

describe("remote.pages.list.v1", () => {
  const { p } = two();
  const ctx = (kind: string) => ({ actor: { kind }, cap: async (_c: string, _o: string, a: { key: string }) => ({ value: a.key === PAGES_KEY ? { v: 1, pages: [p] } : undefined }) }) as never;
  it("gives a person's phone the pages, and an agent only what the buttons are", async () => {
    expect(await worker["remote.pages.list.v1"]({}, ctx("user"))).toEqual({ pages: [p] });
    for (const kind of ["agent", "app"]) {
      const said = await worker["remote.pages.list.v1"]({}, ctx(kind));
      expect(JSON.stringify(said)).not.toContain("Milk");
      expect(JSON.stringify(said)).toContain("notes.create.v1");
    }
  });
});
