// @vitest-environment happy-dom
// "@" finds a note by its title (ui/noteMentions.ts), and picking it attaches the note's words with the way back to it. Also the
// address "This page" keeps, which a private tab never gives.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Controller } from "../src/ui/controller";
import { notePicksFrom, notesAction, suggestNotes } from "../src/ui/noteMentions";
import { Composer } from "../src/ui/parts";

const NOTES = ["search", "list", "get"].map((n) => ({ id: `notes.${n}.v1`, sideEffect: "none", appId: "dev.mini.notes" }));
const BROWSER = ["read", "tabs.list"].map((n) => ({ id: `browser.${n}.v1`, sideEffect: "none", appId: "dev.mini.browser" }));
const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });
const rows = [{ id: "n1", title: "Quarterly plan", text: "Goals" }, { id: "n2", title: "Trip", text: "the plan" }, { id: "n3", title: "" }, { id: "n4", title: "Plan B" }];

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const controllers: Controller[] = [];
const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { render(null, root); vi.useRealTimers(); vi.restoreAllMocks(); for (const c of controllers.splice(0)) await c.dispose(); });

function start(invoke: (a: string, i: unknown) => Promise<unknown>, actions: unknown[] = [...NOTES, ...BROWSER]) {
  const kv = new Map<string, unknown>();
  const inv = vi.fn(invoke);
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {}, actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView: vi.fn() }, invoke: inv,
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "main" } } as never);
  c.set({ actions: actions as never });
  controllers.push(c);
  return { c, inv };
}

describe("finding a note", () => {
  it("asks Notes only, by its read-only actions, and keeps ids and titles", async () => {
    const { c, inv } = start(async () => ok({ notes: rows }));
    expect(await c.findNotes("plan")).toEqual([{ id: "n1", title: "Quarterly plan" }, { id: "n2", title: "Trip" }, { id: "n4", title: "Plan B" }]);
    await c.findNotes(" ");
    expect(inv.mock.calls).toEqual([["notes.search.v1", { query: "plan", limit: 20 }], ["notes.list.v1", { limit: 20 }]]);
    expect(notesAction([{ id: "notes.search.v1", appId: "com.example.other", sideEffect: "none" }] as never, "search")).toBeUndefined();
    expect(notesAction([{ ...NOTES[0], sideEffect: "local" }] as never, "search")).toBeUndefined();
    expect(notePicksFrom({ notes: "x" })).toEqual([]);
  });

  it("answers nothing, with no error, when Notes is not there, refuses, waits or fails", async () => {
    const none = start(async () => ok({ notes: rows }), BROWSER);
    expect(await none.c.findNotes("plan")).toBeUndefined();
    expect(none.inv).not.toHaveBeenCalled();
    for (const reply of [async () => ({ status: "denied", error: { code: "x", message: "no" } }), async () => ({ status: "pending", request: "r" }), async () => { throw new Error("boom"); }]) {
      const { c } = start(reply);
      expect(await c.findNotes("plan")).toBeUndefined();
      expect(c.state.error).toBeUndefined();
    }
  });

  it("offers titles that match, the ones that start with it first; notes that match by their words only when notes were asked for", () => {
    const picks = notePicksFrom({ notes: rows });
    expect(suggestNotes(picks, "plan", new Set(), false).map((n) => n.id)).toEqual(["n4", "n1"]);
    expect(suggestNotes(picks, "plan", new Set(["beside:note:n4"]), true).map((n) => n.id)).toEqual(["n1", "n2"]);
  });

  it("attaches the note's words with the way back to it, once", async () => {
    const { c, inv } = start(async () => ok({ note: { id: "n1", title: "Quarterly plan", text: "Goals", updatedAt: 5 } }));
    await c.attachNote("n1", "Quarterly plan");
    await c.attachNote("n1", "Quarterly plan");
    expect(inv).toHaveBeenCalledWith("notes.get.v1", { id: "n1" });
    expect(c.state.attachments).toEqual([{ kind: "doc", label: "Quarterly plan", refId: "beside:note:n1", text: "Goals", untrusted: true, updatedAt: 5, from: { kind: "note", id: "n1", title: "Quarterly plan" } }]);
  });

  it("says in plain words why a note could not be read", async () => {
    const { c } = start(async () => ({ status: "denied", error: { code: "x", message: "That note is in Trash, so it can't be read. Restore it first." } }));
    await c.attachNote("n1", "Quarterly plan");
    expect(c.state.attachments).toEqual([]);
    expect(c.state.error).toBe("Could not read “Quarterly plan”: That note is in Trash, so it can't be read. Restore it first.");
  });
});

describe("the message box", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  const base = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", runs: {}, ...o });
  const stub = (findNotes: (q: string) => Promise<{ id: string; title: string }[] | undefined>) => ({
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: vi.fn(), consumePrefill: () => {}, send: vi.fn(async () => {}), set: vi.fn(),
    mini: { ui: { toast: () => {} } }, findNotes: vi.fn(findNotes), attachNote: vi.fn(async () => {}),
  });
  const type = async (v: string) => {
    const ta = must(root.querySelector("textarea"));
    await act(async () => { ta.value = v; ta.setSelectionRange(v.length, v.length); ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    return ta;
  };
  const list = () => [...root.querySelectorAll(".ag-mention-menu [role=option]")].map((r) => r.textContent ?? "");
  const show = async (c: unknown) => { await act(async () => { render(<Composer c={c as never} s={base() as never} />, root); }); };

  it("offers a note from two letters, and a pick attaches it and takes the words out of the message", async () => {
    const c = stub(async () => [{ id: "n1", title: "Quarterly plan" }]);
    await show(c);
    await type("Check @q");
    expect(c.findNotes).not.toHaveBeenCalled();
    const ta = await type("Check @qu");
    expect(c.findNotes).toHaveBeenCalledExactlyOnceWith("qu");
    expect(list()).toEqual(["@Quarterly planNote"]);
    await act(async () => { must(root.querySelector(".ag-mention-menu [role=option]")).dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(c.attachNote).toHaveBeenCalledExactlyOnceWith("n1", "Quarterly plan");
    expect(ta.value.trim()).toBe("Check");
  });

  it("starts @note: with the recent notes, and says when none match", async () => {
    const c = stub(async (q) => (q ? [] : [{ id: "n1", title: "Quarterly plan" }]));
    await show(c);
    await type("@note:");
    expect(list()).toEqual(["@Quarterly planNote"]);
    await type("@note:zz");
    expect(root.querySelector('.ag-mention-menu[role="status"]')?.textContent).toBe("No notes match “zz”.");
    // Notes that did not answer are not said to be missing.
    c.findNotes.mockImplementation(async () => undefined);
    await type("@note:q");
    expect(root.querySelector('.ag-mention-menu[role="status"]')?.textContent).toBe("Notes could not be searched right now.");
  });

  it("does not ask for notes while another kind is being picked", async () => {
    const c = stub(async () => []);
    await show(c);
    await type("@file:plan");
    expect(c.findNotes).not.toHaveBeenCalled();
  });

  it("asks once more only when the list is opened again, after Notes did not answer", async () => {
    const c = stub(async () => undefined);
    await show(c);
    await type("@pl");
    await type("@pla");
    await type("@plan");
    expect(c.findNotes).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".ag-mention-menu")).toBeNull();
    await type("x");
    await type("@plan");
    expect(c.findNotes).toHaveBeenCalledTimes(2);
  });
});

describe("where \"This page\" is", () => {
  const page = { tabId: "t1", url: "https://a.example/x?token=secret#y", title: "A page", text: "Words" };
  const attach = async (tabs: () => Promise<unknown>, output: unknown = page) => {
    const m = start(async (a) => (a === "browser.tabs.list.v1" ? tabs() : ok(output)));
    await m.c.attach(must(m.c.attachSources().find((x) => x.kind === "page")));
    return m.c.state.attachments;
  };

  it("goes along when the Browser lists the tab", async () => {
    expect(await attach(async () => ok({ tabs: [{ id: "t1" }] }))).toEqual([{ kind: "page", label: "A page", text: "Words", from: { kind: "page", url: "https://a.example/x", title: "A page" } }]);
  });

  it("is left out for a private tab, which no list names, and whenever that cannot be told", async () => {
    for (const tabs of [async () => ok({ tabs: [{ id: "t2" }] }), async () => ok({ tabs: [{ id: "t1", private: true }] }), async () => ({ status: "denied", error: {} }), async () => { throw new Error("x"); }]) {
      expect(await attach(tabs)).toEqual([{ kind: "page", label: "A page", text: "Words" }]);
    }
    expect((await attach(async () => ok({ tabs: [{ id: "t1" }] }), { ...page, private: true }))[0]).not.toHaveProperty("from");
  });
});
