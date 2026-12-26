// @vitest-environment happy-dom
// Tidy your tags (labs) in the Notes view: off and on, the page over the whole library, a rename with its review, leaving a note
// out, joining a pair, Undo, and what it says when a note changed or the notes belong to a team.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Note } from "../src/core";

type Row = Note & { title: string };
const mocks = vi.hoisted(() => ({
  db: [] as { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number }[],
  kv: new Map<string, unknown>(), kvReads: [] as string[],
  settings: {} as Record<string, unknown>,
  cbs: new Map<string, Set<(v: unknown) => void>>(),
  collab: undefined as unknown,
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), search: vi.fn(async () => []), create: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => {
  const stored = (key: string) => { mocks.kvReads.push(key); return key.startsWith("note:") ? mocks.db.find((n) => `note:${n.id}` === key) : mocks.kv.get(key); };
  return { ...(await actual<typeof import("@mini/sdk")>()), mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { params: {}, slot: "pane" },
    get collab() { return mocks.collab; },
    kv: {
      get: async (k: string) => stored(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, v); },
      list: async (p: string) => { mocks.kvReads.push(p); return mocks.db.map((n) => `note:${n.id}`).filter((k) => k.startsWith(p)); },
      getMany: async (keys: string[]) => Object.fromEntries(keys.flatMap((k) => { const v = stored(k); return v ? [[k, v]] : []; })),
    },
    on: (name: string, cb: (v: unknown) => void) => { const s = mocks.cbs.get(name) ?? new Set(); s.add(cb); mocks.cbs.set(name, s); return () => s.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, updateSettings: vi.fn(),
  } };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions } from "@mini/sdk";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabScope } from "@mini/types";
import { App } from "../src/App";
import { outcomeWords } from "../src/tags/TagsPage";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const note = (id: string, text: string, updatedAt: number): Row => ({ id, text, title: text.split("\n")[0] ?? "", pinned: false, createdAt: 1, updatedAt });
const say = async (name: string, v: unknown) => { await act(async () => { for (const cb of [...(mocks.cbs.get(name) ?? [])]) cb(v); }); await tick(); };
const start = async (on = true) => { mocks.settings = on ? { labsTags: true } : {}; await act(async () => { render(<App />, host); }); await tick(); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const type = async (el: HTMLInputElement | null | undefined, v: string) => { expect(el).toBeTruthy(); await act(async () => { if (el) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); } }); await tick(); };
const way = () => host.querySelector<HTMLButtonElement>(".tags-way button");
const tags = () => [...host.querySelectorAll<HTMLElement>("button.tag-open")].map((b) => `${b.querySelector(".tag-name")?.textContent} ${b.querySelector(".tag-count")?.firstChild?.textContent}`);
const button = (words: string | RegExp, root: ParentNode = document) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => { const t = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof words === "string" ? t === words : words.test(t); });
const dialog = () => document.querySelector<HTMLElement>(".tags-dialog");
const text = (id: string) => mocks.db.find((n) => n.id === id)?.text;
const menuFor = async (tag: string, item: RegExp) => { await press(button(`More for #${tag}`)); await press([...document.querySelectorAll('[role="menuitem"]')].find((m) => item.test(m.textContent ?? ""))); };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.collab = undefined; mocks.kv.clear(); mocks.kvReads.length = 0;
  mocks.db = [
    note("n_1", "Kickoff with Asha\nAgenda #meeting #proj", 40), note("n_2", "Budget\nnumbers #meetings", 30),
    note("n_3", "Venue\n`#proj` stays, #proj goes", 20), note("n_4", "Standup #meeting", 10),
  ];
  mocks.api.list.mockImplementation(async () => [...mocks.db].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 200));
  mocks.api.get.mockImplementation(async (id: string) => { const n = mocks.db.find((x) => x.id === id); if (!n) throw new Error(`No note with id ${id}`); return n; });
  mocks.api.update.mockImplementation(async (id: string, patch: { text?: string }, _ws: unknown, expected?: number) => {
    const n = mocks.db.find((x) => x.id === id);
    if (!n) throw new Error(`No note with id ${id}`);
    if (expected !== undefined && expected !== n.updatedAt) throw new Error("That note changed since, so it was left as it is.");
    const next = { ...n, ...patch, updatedAt: n.updatedAt + 100 };
    mocks.db = mocks.db.map((x) => (x.id === id ? next : x));
    return next;
  });
});
afterEach(() => { render(null, host); });

describe("the switch", () => {
  it("off: no way in, nothing read", async () => {
    await start(false);
    expect(way()).toBeNull();
    expect(mocks.kvReads.some((k) => k === "note:" || k === "tags:apart")).toBe(false);
  });
  it("on: the library is read only once the page is open; flipped off, the editor is back", async () => {
    await start();
    expect(way()?.textContent).toBe("Tags, in use: 3");
    expect(mocks.kvReads).not.toContain("note:");
    await press(way());
    expect(tags()).toEqual(["#meeting 2", "#proj 2", "#meetings 1"]);
    mocks.settings = {};
    await say("settings", {});
    expect(host.querySelector(".tags-page")).toBeNull();
    expect(host.textContent).toContain("Capture a thought");
  });
});

describe("the page", () => {
  it("goes past the 200 listed notes, sorts and filters", async () => {
    mocks.db = [...mocks.db, ...Array.from({ length: 400 }, (_, i) => note(`n_old${i}`, `Old ${i} #archive #t${i % 9}`, 1))];
    await start();
    await press(way());
    expect(tags()[0]).toBe("#archive 400");
    await press(button("Sort by name"));
    expect(tags().slice(0, 2)).toEqual(["#archive 400", "#meeting 2"]);
    await type(host.querySelector<HTMLInputElement>(".tags-filter input"), "#meet");
    expect(tags()).toEqual(["#meeting 2", "#meetings 1"]);
    await type(host.querySelector<HTMLInputElement>(".tags-filter input"), "zzz");
    expect(host.textContent).toContain("No tag has “zzz” in it.");
  });
  it("a tag shows its notes with their lines; one opens, and Back is on it again", async () => {
    await start(); await press(way());
    await press(host.querySelector('[data-tag="proj"]'));
    expect([...host.querySelectorAll(".tag-note-title")].map((t) => t.textContent)).toEqual(["Kickoff with Asha", "Venue"]);
    expect([...host.querySelectorAll(".tag-note-line")].map((t) => t.textContent)).toEqual(["Agenda #meeting #proj", "`#proj` stays, #proj goes"]);
    await press(host.querySelector('[data-note="n_3"]'));
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toContain("Venue");
    await press(way());
    expect(host.querySelector(".tags-page")).not.toBeNull();
  });
  it("the button for more notes goes with the last of them, and the keyboard goes on to the first it brought", async () => {
    mocks.db = [...mocks.db, ...Array.from({ length: 130 }, (_, i) => note(`n_old${i}`, `Old ${i} #archive`, 1))];
    await start(); await press(way()); await press(host.querySelector('[data-tag="archive"]'));
    const notes = () => [...host.querySelectorAll<HTMLElement>(".tag-note")];
    for (let more = button(/^Show \d+ more$/, host); more; more = button(/^Show \d+ more$/, host)) {
      const had = notes().length;
      more.focus(); await press(more);
      expect(document.activeElement).toBe(more.isConnected ? more : notes()[had]);
    }
    expect(notes()).toHaveLength(130);
  });
  it("follows a note that changes elsewhere, and one that goes", async () => {
    await start(); await press(way());
    mocks.db = [...mocks.db.filter((n) => n.id !== "n_2"), note("n_9", "Trip #lisbon", 90)];
    await say("storage.changed", { workspace: "local:ws_1", key: "note:n_9" });
    await say("storage.changed", { workspace: "local:ws_1", key: "note:n_2" });
    await act(async () => { await new Promise((r) => setTimeout(r, 750)); });
    await tick();
    expect(tags()).toEqual(["#meeting 2", "#proj 2", "#lisbon 1"]);
  });
});

describe("a change", () => {
  it("renames after the review, only what is ticked, and one Undo puts it all back", async () => {
    await start(); await press(way());
    const before = mocks.db.map((n) => n.text);
    await menuFor("proj", /^Rename/);
    expect(button(/^Rename/, dialog() ?? document)?.disabled).toBe(true);
    await type(dialog()?.querySelector("input"), "client work");
    expect(dialog()?.textContent).toContain("Written as #client-work");
    expect([...(dialog()?.querySelectorAll(".review-was") ?? [])].map((l) => l.textContent)).toEqual(["Now: Agenda #meeting #proj", "Now: `#proj` stays, #proj goes"]);
    expect([...(dialog()?.querySelectorAll(".review-now ins") ?? [])].map((l) => l.textContent)).toEqual(["#client-work", "#client-work"]);
    expect(mocks.api.update).not.toHaveBeenCalled();
    await press(button("Rename in 2 notes"));
    expect([text("n_1"), text("n_3")]).toEqual(["Kickoff with Asha\nAgenda #meeting #client-work", "Venue\n`#proj` stays, #client-work goes"]);
    // Oldest first, so the list keeps its order; each write guarded by the time it was read.
    expect(mocks.api.update.mock.calls.map((c) => [c[0], c[3]])).toEqual([["n_3", 20], ["n_1", 40]]);
    expect(host.textContent).toContain("#proj is now #client-work in 2 notes.");
    expect(tags()).toContain("#client-work 2");
    await press(button("Undo"));
    expect(mocks.db.map((n) => n.text)).toEqual(before);
    expect(host.textContent).toContain("Put back in 2 notes.");
    expect(button("Undo")).toBeUndefined();
  });
  it("into a tag that is there: says so, and leaves out what is unticked", async () => {
    await start(); await press(way());
    await menuFor("proj", /^Rename/);
    await type(dialog()?.querySelector("input"), "Meeting");
    expect(dialog()?.textContent).toContain("#meeting is already on 2 notes. The two become one tag.");
    await press([...(dialog()?.querySelectorAll<HTMLInputElement>(".review-note input") ?? [])][1]);
    await press(button("Join in 1 note"));
    expect([text("n_1"), text("n_3")]).toEqual(["Kickoff with Asha\nAgenda #meeting", "Venue\n`#proj` stays, #proj goes"]);
  });
  it("leaves a note alone that changed after the review, by name", async () => {
    await start(); await press(way());
    await menuFor("proj", /^Take it off/);
    mocks.db = mocks.db.map((n) => (n.id === "n_3" ? { ...n, text: "Venue\nnew words #proj", updatedAt: 60 } : n));
    await press(button("Take the tag off 2 notes"));
    expect(text("n_3")).toBe("Venue\nnew words #proj");
    expect(text("n_1")).toBe("Kickoff with Asha\nAgenda #meeting");
    expect(host.textContent).toContain("Left alone: “Venue” (changed since).");
  });
  it("a note that is opened and typed in while Undo writes it is named, not counted as put back", async () => {
    await start(); await press(way());
    await menuFor("proj", /^Rename/);
    await type(dialog()?.querySelector("input"), "client");
    await press(button("Rename in 2 notes"));
    const write = mocks.api.update.getMockImplementation() as (...a: unknown[]) => Promise<unknown>;
    let go = () => {};
    const gate = new Promise<void>((r) => { go = r; });
    mocks.api.update.mockImplementation(async (id: string, ...rest: unknown[]) => { if (id === "n_1" && rest[2] !== undefined) await gate; return write(id, ...rest); });
    await press(button("Undo"));
    await press(host.querySelector('button.item[data-row="n_1"]'));
    const box = host.querySelector<HTMLTextAreaElement>("textarea.body");
    await act(async () => { if (box) { box.value = `${box.value}\nRing Asha`; box.dispatchEvent(new Event("input", { bubbles: true })); } });
    go(); await tick();
    expect(box?.value).toBe("Kickoff with Asha\nAgenda #meeting #client\nRing Asha");
    await act(async () => { await new Promise((r) => setTimeout(r, 750)); }); await tick();
    expect(text("n_1")).toBe("Kickoff with Asha\nAgenda #meeting #client\nRing Asha");
    await press(way());
    expect(host.textContent).toContain("Put back in 1 note.");
    expect(host.textContent).toContain("“Kickoff with Asha” (being written in)");
  });
  it("Undo leaves alone what was written since", async () => {
    await start(); await press(way());
    await menuFor("proj", /^Take it off/);
    await press(button("Take the tag off 2 notes"));
    mocks.db = mocks.db.map((n) => (n.id === "n_1" ? { ...n, text: `${n.text}\nmore`, updatedAt: 900 } : n));
    await press(button("Undo"));
    expect(text("n_1")).toBe("Kickoff with Asha\nAgenda #meeting\nmore");
    expect(text("n_3")).toBe("Venue\n`#proj` stays, #proj goes");
    expect(host.textContent).toContain("Put back in 1 note.");
  });
  it("joins with a tag that is looked up", async () => {
    await start(); await press(way());
    await menuFor("proj", /^Join/);
    await type(dialog()?.querySelector("input"), "meetings");
    await press(dialog()?.querySelector(".pick-tag"));
    expect(dialog()?.textContent).toContain("It becomes part of #meetings");
    await press(button("Join in 2 notes"));
    expect(text("n_1")).toBe("Kickoff with Asha\nAgenda #meeting #meetings");
  });
});

describe("nearly the same", () => {
  it("offers the pair with why; joined the other way round when that name should stay", async () => {
    await start(); await press(way());
    expect(host.querySelector(".tags-near")?.textContent).toContain("One is the plural of the other");
    await press(button("Join #meetings into #meeting"));
    expect(button("Join in 1 note")).toBeTruthy();
    await press([...(dialog()?.querySelectorAll('input[type="radio"]') ?? [])][1]);
    await press(button("Join in 2 notes"));
    expect([text("n_1"), text("n_2"), text("n_4")]).toEqual(["Kickoff with Asha\nAgenda #meetings #proj", "Budget\nnumbers #meetings", "Standup #meetings"]);
    expect(host.querySelector(".tags-near")).toBeNull();
  });
  it("Keep both does not write over earlier choices that cannot be read, and says so", async () => {
    const newer = { v: 2, apart: { budget: ["budgets"] } };
    mocks.kv.set("tags:apart", newer);
    await start(); await press(way());
    await press(button("Keep both #meetings and #meeting"));
    expect(mocks.kv.get("tags:apart")).toEqual(newer);
    expect(host.textContent).toContain("could not be read. Nothing was changed");
  });
  it("Keep both is remembered, and can be asked again", async () => {
    await start(); await press(way());
    await press(button("Keep both #meetings and #meeting"));
    expect(host.querySelector(".tags-near")).toBeNull();
    expect(mocks.kv.get("tags:apart")).toEqual({ pairs: ["meeting|meetings"] });
    await press(way()); await press(way());
    expect(host.querySelector(".tags-near")).toBeNull();
    await press(button("Offer it again"));
    expect(host.querySelector(".tags-near")).not.toBeNull();
  });
});

it("a team’s notes: says plainly that they are left out, and reads or offers nothing", async () => {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
  const team: CollabScope = { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role: "member", capabilities: capabilitiesFor("member", "workspace"), self: { id: "usr_me", name: "Me" } };
  const kept = new Map<string, unknown>(), own = personalCollabScope("ws_1", { workspace: "Design" });
  const at = { kv: { get: async (k: string) => kept.get(k), set: async (k: string, v: unknown) => { kept.set(k, v); }, delete: async (k: string) => { kept.delete(k); }, list: async () => [...kept.keys()] }, scope: () => own, onScope: () => () => {}, workspace: () => "ws_1", appId: () => "dev.mini.notes" } as unknown as CollabHost;
  mocks.collab = { scope: () => team, teamScope: () => team, onScope: () => () => {}, setMode: vi.fn(), room: async (name: string, opts: CollabRoomOptions<unknown>) => {
    const room = await createCollabRoom(at, name, opts);
    return new Proxy(room, { get: (r, k) => { if (k === "scope") return team; const v = Reflect.get(r, k); return typeof v === "function" ? v.bind(r) : v; } });
  } };
  await start();
  await press(way());
  expect(way()?.textContent).toBe("Tags");
  expect(host.querySelector(".tags-page")?.textContent).toContain("These notes are shared with a team.");
  expect(tags()).toEqual([]);
  expect(mocks.kvReads).not.toContain("note:");
});

it("with To-dos on as well, one page at a time", async () => {
  mocks.settings = { labsTags: true, labsTodos: true };
  await act(async () => { render(<App />, host); }); await tick();
  const todos = () => host.querySelector(".todo-way button");
  await press(todos()); await press(way());
  expect([!!host.querySelector(".todo-page"), !!host.querySelector(".tags-page")]).toEqual([false, true]);
  await press(todos());
  expect([!!host.querySelector(".todo-page"), !!host.querySelector(".tags-page")]).toEqual([true, false]);
  await press(todos());
  expect([!!host.querySelector(".todo-page"), !!host.querySelector(".tags-page")]).toEqual([false, false]);
});

it("an open note with words not saved yet is saved first, and its new words are what the review shows", async () => {
  await start();
  await press([...host.querySelectorAll(".item")].find((i) => i.textContent?.includes("Standup")));
  const ta = host.querySelector<HTMLTextAreaElement>("textarea.body");
  await act(async () => { if (ta) { ta.value = "Standup #meeting #daily"; ta.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press(way());
  expect(text("n_4")).toBe("Standup #meeting #daily");
  expect(tags()).toContain("#daily 1");
});

it("says what was not reached and why", () => {
  expect(outcomeWords({ words: "#a is now #b in", undo: false, written: [], left: [], skipped: 0, ended: "done" }).title).toBe("Nothing was changed.");
  const o = outcomeWords({ words: "#a is now #b in", undo: false, written: [{ id: "1", title: "", before: "", after: "" }], left: [1, 2, 3, 4].map((n) => ({ title: `N${n}`, why: "changed" as const })), skipped: 1, ended: "stopped" });
  expect(o.title).toBe("#a is now #b in 1 note.");
  expect(o.more).toBe("Left alone: “N1” (changed since), “N2” (changed since), “N3” (changed since), and 1 more. You stopped it, so 1 note was not reached.");
});
