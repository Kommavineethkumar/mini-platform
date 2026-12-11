// @vitest-environment happy-dom
// Kin in the Browser's Highlights rail (sidebar.html#kin, "Kin crosses apps"): the shell tells each Browser frame which Agent
// chat found the page in front of its pane (`labs.kin.page {tabId, rows}`), only when that changed and only with the lab on,
// and opens the chat on the Browser's `kin.open {tabId, ref}` only when that frame was given that token for that tab and the
// row is still a relative. The real shell bridge; only the sidebar's row command is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewItem } from "../state/layout";
import { labKin, resetLabsForTest } from "../state/labs";
import { __resetRoomsForTests } from "../state/roomsStore";
import { sidebarEntries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, focusedId, layout, winW } from "../state/store";
import { markReady, registerFrame } from "./bridge";
import { KIN_PAGE_COMMAND, wireKinBrowser } from "./kinBrowser";
import { sidebarCommand } from "./sidebar/commands";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(async () => null) }));

const HOST = "http://127.0.0.1:7410";
const B = "dev.mini.browser";
const A = "dev.mini.agent";
const N = "dev.mini.notes";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const URL1 = "https://elastic.co/guide/bulk";
const tab = (id: string, url: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: id, url, ownerInstance: "b", lastActiveAt: 5, ...extra });
const chat = (id: string, title: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: A, id, kind: "chat", title, ...extra });
const found = (run: string, url: string, chatId: string): SbEntry => ({ appId: A, id: `found:${run}:p0`, kind: "item", title: "Bulk API", url, parentId: chatId, from: [{ rel: "found", id: chatId }], lastActiveAt: 4 });
const rows = (front: SbEntry, more: SbEntry[] = []): SbEntry[] => [front, chat("c1", "Ring buffers"), found("r1", URL1, "c1"), ...more];

const regs: { unregister(): void }[] = [];
function frame(appId: string, itemId: string) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  const told = () => got.filter((m) => m.type === "command" && m.name === KIN_PAGE_COMMAND).map((m) => m.args as { tabId?: string; rows: { ref: string; rel: string; title: string }[] });
  return { ctx: r.ctx, say, told, last: () => told().at(-1) };
}
const opened = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c]) => `${e.appId}:${e.id}:${c}`);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  resetLabsForTest();
  __resetRoomsForTests("");
  apps.value = [app(B, "Browser"), app(A, "Agent"), app(N, "Notes")];
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor")] };
  focusedId.value = "b";
  sidebarEntries.value = rows(tab("t1", URL1, { state: { active: true } }));
  vi.mocked(sidebarCommand).mockClear();
  wireKinBrowser();
});
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); resetLabsForTest(); __resetRoomsForTests(""); sidebarEntries.value = []; });

describe("telling the Browser what Kin knows about the page in front", () => {
  it("says nothing with the lab off", () => {
    const b = frame(B, "b");
    sidebarEntries.value = rows(tab("t1", `${URL1}/`, { state: { active: true } }));
    expect(b.told()).toEqual([]);
  });

  it("tells the Browser frame showing the tab, and again only when the lines change; no other app hears", () => {
    const b = frame(B, "b");
    const other = frame(N, "notes-1");
    labKin.value = true;
    expect(b.told()).toEqual([{ tabId: "t1", rows: [{ ref: expect.stringMatching(/^k\d+$/), rel: "found", title: "Ring buffers" }] }]);
    // Something unrelated changes: nothing new is said.
    sidebarEntries.value = [...sidebarEntries.value, tab("t9", "https://news.example/a")];
    expect(b.told()).toHaveLength(1);
    // The chat is renamed: said again.
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "c1" ? { ...e, title: "Ring buffers, take two" } : e));
    expect(b.told()).toHaveLength(2);
    expect(b.last()?.rows.map((r) => r.title)).toEqual(["Ring buffers, take two"]);
    // The tab goes private: nothing to show.
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "t1" ? { ...e, private: true } : e));
    expect(b.last()).toEqual({ rows: [] });
    expect(other.told()).toEqual([]);
    // The lab goes off once the frame has nothing: no word needed.
    labKin.value = false;
    expect(b.told()).toHaveLength(3);
  });

  it("with the lab going off, a frame that was shown lines hears {rows: []} once", () => {
    const b = frame(B, "b");
    labKin.value = true;
    expect(b.told()).toHaveLength(1);
    labKin.value = false;
    expect(b.last()).toEqual({ rows: [] });
    sidebarEntries.value = rows(tab("t1", URL1, { state: { active: true }, title: "again" }));
    expect(b.told()).toHaveLength(2);
  });

  it("a new Browser document hears again while the lab is on; an agent tab in front gets nothing", () => {
    const b = frame(B, "b");
    labKin.value = true;
    markReady(b.ctx); // a reload
    expect(b.told()).toHaveLength(2);
    sidebarEntries.value = rows(tab("t1", URL1, { state: { active: true, agent: true } }));
    expect(b.last()).toEqual({ rows: [] });
  });
});

describe("a press on a line in the rail", () => {
  const ready = () => {
    const b = frame(B, "b");
    labKin.value = true;
    const ref = b.last()?.rows[0]?.ref ?? "";
    return { b, ref };
  };

  it("opens the chat as pressing its row would", () => {
    const { b, ref } = ready();
    b.say({ type: "kin.open", tabId: "t1", ref });
    expect(opened()).toEqual([`${A}:c1:activate`]);
  });

  it("does nothing from another app, for a token never given, for another tab or with the lab off", () => {
    const { b, ref } = ready();
    frame(N, "notes-1").say({ type: "kin.open", tabId: "t1", ref });
    b.say({ type: "kin.open", tabId: "t1", ref: "k999999" });
    b.say({ type: "kin.open", tabId: "t2", ref });
    b.say({ type: "kin.open", tabId: "t1", ref: "" });
    b.say({ type: "kin.open", tabId: "t1", ref: `${ref}\u0000` });
    labKin.value = false;
    b.say({ type: "kin.open", tabId: "t1", ref });
    expect(opened()).toEqual([]);
  });

  it("does nothing once the tab in front moved on, or the chat went private", () => {
    const { b, ref } = ready();
    // Another tab comes in front of the pane: the old token is for a tab no longer shown.
    sidebarEntries.value = rows(tab("t1", URL1), [tab("t2", "https://news.example/a", { state: { active: true }, lastActiveAt: 9 })]);
    b.say({ type: "kin.open", tabId: "t1", ref });
    expect(opened()).toEqual([]);
    // Back on the page, a fresh token; then the chat goes private before the press.
    sidebarEntries.value = rows(tab("t1", URL1, { state: { active: true } }));
    const again = b.last()?.rows[0]?.ref ?? "";
    expect(again).not.toBe(ref);
    b.say({ type: "kin.open", tabId: "t1", ref });
    expect(opened()).toEqual([]); // the old token stopped working when new lines were sent
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "c1" ? { ...e, private: true } : e));
    b.say({ type: "kin.open", tabId: "t1", ref: again });
    expect(opened()).toEqual([]);
  });
});

describe("Cited in: a note saved from the page in front", () => {
  const note = (page: string): SbEntry => ({ appId: N, id: "n1", kind: "item", title: "Queue notes", lastActiveAt: 3, from: [{ rel: "cites", id: "t1", appId: B, page }] });

  it("is told while the tab shows the page the note was saved from, not after it moved, and a press opens the note", () => {
    const b = frame(B, "b");
    sidebarEntries.value = rows(tab("t1", URL1, { state: { active: true } }), [note(URL1)]);
    labKin.value = true;
    expect(b.last()?.rows.map((r) => [r.rel, r.title])).toEqual([["found", "Ring buffers"], ["cites", "Queue notes"]]);
    const ref = b.last()?.rows[1]?.ref ?? "";
    b.say({ type: "kin.open", tabId: "t1", ref });
    expect(opened()).toEqual([`${N}:n1:activate`]);
    // The same tab follows a link to another page: the note no longer cites what is in front.
    sidebarEntries.value = rows(tab("t1", "https://elastic.co/guide/other", { state: { active: true } }), [note(URL1)]);
    expect(b.last()).toEqual({ rows: [] });
    vi.mocked(sidebarCommand).mockClear();
    b.say({ type: "kin.open", tabId: "t1", ref });
    expect(opened()).toEqual([]);
  });

  it("is never told for a private note", () => {
    const b = frame(B, "b");
    sidebarEntries.value = rows(tab("t1", URL1, { state: { active: true } }), [{ ...note(URL1), private: true }]);
    labKin.value = true;
    expect(b.last()?.rows.map((r) => r.rel)).toEqual(["found"]);
  });
});
