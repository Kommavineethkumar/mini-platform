// @vitest-environment happy-dom
// The notes that mention a shared record of a made app, in "Linked items" beside it: read as the person, compared here, opened in Notes, and
// a note started from the record. Nothing of a note goes to the app the record is in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ITEMS_LINKED } from "@mini/types/linkedItem";
import { RECORD_MENTIONS } from "@mini/types/recordMentions";
import { HostError } from "../api/client";
import { linkableOf, linkedNotes, linkedSheet, openLinkedSheet, resetLinkedForTests, wireLinkedItems } from "../state/linkedItems";
import { resetRecordNotesForTests } from "../state/recordNotes";
import { sharedForgot, sharedSaid } from "../state/sharedItems";
import { emptyLayout, type ViewItem } from "../state/layout";
import { apps, contexts, eventTaps, focusedId, layout, toasts, winH, winW } from "../state/store";
import { LinkedButton } from "./LinkedButton";
import { LinkedItems } from "./LinkedItems";

const mock = vi.hoisted(() => ({
  calls: [] as { action: string; input: any; context?: any }[], answers: {} as Record<string, (input: any, context: any) => unknown>, opened: [] as unknown[][],
  rooms: [] as string[], room: (_path: string): unknown => ({ entries: {} }),
}));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m, req: async (_: string, path: string) => { mock.rooms.push(path); return mock.room(path); },
    api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "", invoke: async (r: { action: string; input: unknown; context?: unknown }) => { mock.calls.push(r as never); return { status: "ok", output: mock.answers[r.action]?.(r.input, r.context) }; } },
  };
});
vi.mock("../state/sharedItems", async (orig) => ({ ...(await orig<object>()), openShared: (...a: unknown[]) => { mock.opened.push(a); return "x"; } }));

const DESK = "local.desk", NOTES = "dev.mini.notes", KEY = "record:requests:r1", LINK = `mini://open?app=${DESK}&item=${encodeURIComponent(KEY)}&ws=ws1`, AT = { app: DESK, key: KEY, workspace: "ws1" };
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, entry: { ui: "ui/index.html" }, capabilities: [], actions: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
const PANE = { id: "p", appId: DESK, viewId: "main", slot: "pane" } as unknown as ViewItem;
const TREE = (project?: string) => ({
  active: { account: "a", org: "a/o", workspace: "a/ws1", ...(project ? { project } : {}) }, local: [],
  accounts: [{ id: "a", user: { id: "u", email: "asha@example.com", name: "Asha" }, status: "online", orgs: [{ id: "a/o", name: "Acme", role: "member", workspaces: [{ id: "a/ws1", name: "Team", role: "member", projects: [{ id: "a/p1", name: "Move", role: "member" }] }] }] }],
});
const WS = { account: "a", org: "a/o", workspace: "a/ws1" };

let root: HTMLElement;
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const show = async (title = "Broken chair", key = KEY) => { await act(async () => { sharedSaid("p", { key, title, discussion: "handOver", appId: DESK, viewId: "main", bound: contexts.value?.active } as never); }); await settle(); };
const draw = async (what: "sheet" | "button") => { await act(async () => { render(what === "sheet" ? h(LinkedItems, {}) : h(LinkedButton, { itemId: "p" }), root); }); await settle(); };
const sheet = async () => { await draw("sheet"); const v = linkableOf("p"); if (!v) throw new Error("not linkable"); await act(async () => { openLinkedSheet(v); }); await settle(); };
const names = () => [...document.querySelectorAll(".linked section .mini-lr")].map((r) => r.textContent);
const button = (name: string) => { const b = [...document.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === name); if (!b) throw new Error(`no “${name}”`); return b; };
const press = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
const mine = { key: "mine:n1", title: "Chairs", updatedAt: 2, records: [AT] }, ours = { key: "n2", title: "Office round", updatedAt: 3, team: true, records: [AT] };
const other = { key: "n3", title: "Another record", updatedAt: 4, team: true, records: [{ ...AT, key: "record:requests:r2" }, { ...AT, app: "local.other" }, { ...AT, workspace: "ws2" }] };

beforeEach(() => {
  mock.calls.length = 0; mock.opened.length = 0; mock.rooms.length = 0;
  mock.room = () => ({ entries: {} });
  mock.answers = { [ITEMS_LINKED]: () => ({ item: {}, linked: [] }), [RECORD_MENTIONS]: () => ({ notes: [other, ours, mine] }), "notes.create.v1": () => ({ id: "n9" }) };
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [app(DESK, "Desk"), app("dev.mini.platform", "Platform tools"), app(NOTES, "Notes")] as never;
  layout.value = { mode: 1, items: [PANE] } as never;
  contexts.value = TREE() as never;
  focusedId.value = "p"; toasts.value = []; winW.value = 1400; winH.value = 900;
  root = document.createElement("div"); document.body.append(root);
  wireLinkedItems();
});
afterEach(async () => {
  await act(async () => { render(null, root); sharedForgot("p"); }); root.remove(); document.body.replaceChildren();
  resetLinkedForTests(); resetRecordNotesForTests(); apps.value = []; layout.value = emptyLayout(); focusedId.value = null; contexts.value = null;
  vi.unstubAllGlobals();
});

describe("a record's notes", () => {
  it("are counted beside its name and listed, whose they are too, and open in Notes", async () => {
    await show();
    await draw("button");
    expect(button("2 notes about this").textContent).toBe("2");
    await sheet();
    expect(names()).toEqual([expect.stringMatching(/^Office roundTeam note/), expect.stringMatching(/^ChairsOnly yours/)]);
    await act(async () => { document.querySelectorAll<HTMLElement>(".linked section .mini-lr")[1]?.click(); });
    expect(mock.opened).toEqual([[NOTES, "mine:n1", undefined, WS]]);
    expect(linkedSheet.value).toBeNull();
  });
  it("come from the team's notes as they are now, handed to Notes with their name and links alone", async () => {
    mock.room = () => ({ entries: {
      n2: { value: { id: "n2", text: `Office round\nThe door code is on the wall.\nAlso secret.\nSee [it](${LINK}).`, pinned: true, createdAt: 1, updatedAt: 3 }, seq: 1 },
      n4: { value: { id: "n4", text: "No record here", pinned: false, createdAt: 1, updatedAt: 3 }, seq: 2 },
    } });
    await show();
    expect(mock.rooms.filter((p) => p.includes("/notes?"))).toHaveLength(1);
    const asked = mock.calls.filter((c) => c.action === RECORD_MENTIONS);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.input.team).toHaveLength(1);
    expect(JSON.stringify(asked[0]?.input)).not.toMatch(/door code|secret|No record/);
    // The app the record is in is asked for nothing and told nothing.
    expect(mock.calls.every((c) => c.action === RECORD_MENTIONS || c.action === ITEMS_LINKED)).toBe(true);
  });
  it("hold none of the team's when they are not this person's to read, and say so when they can't be read now", async () => {
    mock.room = () => { throw new HostError(403, { code: "forbidden", message: "no" } as never); };
    await show();
    expect(mock.calls.find((c) => c.action === RECORD_MENTIONS)?.input).toEqual({ team: [] });
    mock.room = () => { throw new HostError(502, { code: "portal_unavailable", message: "no" } as never); };
    await sheet();
    expect(mock.calls.filter((c) => c.action === RECORD_MENTIONS).at(-1)?.input).toEqual({});
    expect(document.querySelector(".linked-behind")?.textContent).toMatch(/^Your team’s notes can’t be read now/);
  });
  it("are also the project's, where the record is looked at from one", async () => {
    contexts.value = TREE("a/p1") as never;
    mock.answers[RECORD_MENTIONS] = (_i, c) => ({ notes: c.project ? [{ ...ours, key: "n7", title: "Move plan" }] : [mine] });
    await show();
    await sheet();
    expect(names()).toEqual([expect.stringMatching(/^Move planProject note/), expect.stringMatching(/^ChairsOnly yours/)]);
    await act(async () => { document.querySelectorAll<HTMLElement>(".linked section .mini-lr")[0]?.click(); });
    expect(mock.opened).toEqual([[NOTES, "n7", undefined, { ...WS, project: "a/p1" }]]);
  });
  it("are looked for again when a teammate writes a note, and not for what else happens", async () => {
    await show();
    const asks = () => mock.calls.filter((c) => c.action === RECORD_MENTIONS).length, tell = async (ev: object) => { for (const t of eventTaps) t(ev as never); await settle(900); };
    expect(asks()).toBe(1);
    const ops = { type: "portal.collab.ops", account: "a", orgId: "o", scope: { kind: "workspace", workspaceId: "ws1" }, target: { id: `${NOTES}/notes` }, data: {} };
    await tell({ ...ops, target: { id: "dev.mini.canvas/board" } });
    await tell({ ...ops, scope: { kind: "workspace", workspaceId: "ws2" } });
    await tell({ type: "activity.appended", activity: { kind: "action.invoke", action: RECORD_MENTIONS } });
    expect(asks()).toBe(1);
    await tell(ops);
    expect(asks()).toBe(2);
  });
  it("are of shared records alone: not of a task, and not with Notes off", async () => {
    await show("A task", "task:t1");
    expect(linkableOf("p")).toBeNull();
    apps.value = [app(DESK, "Desk"), app("dev.mini.platform", "Platform tools")] as never;
    await show();
    const v = linkableOf("p");
    expect(v && linkedNotes(v)).toBeNull();
    expect(mock.calls.some((c) => c.action === RECORD_MENTIONS)).toBe(false);
  });
});

describe("a note about a record", () => {
  it("is the person's own, has the record's link in it, and opens", async () => {
    mock.answers[RECORD_MENTIONS] = () => ({ notes: [] });
    await show("Broken [chair]");
    await sheet();
    await press("Write a note about it");
    expect(mock.calls.find((c) => c.action === "notes.create.v1")).toEqual({ action: "notes.create.v1", input: { text: `# Broken chair\n\n[Broken chair](${LINK})\n\n` }, context: WS });
    expect(mock.opened).toEqual([[NOTES, "mine:n9", undefined, WS]]);
  });
});
