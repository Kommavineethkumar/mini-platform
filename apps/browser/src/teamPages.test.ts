// The team's reading list, from the menu to the shared room and back: what is sent and what never is, the line a teammate's page
// carries, reading, removing, and the page being named to the team only while the person discusses it.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, type CollabEntry, type CollabRole, type CollabScope } from "@mini/types";
import { NO_SHARED_INFO, type SharedInfo } from "@mini/types/sharedItem";

const posted: Record<string, unknown>[] = [];
vi.mock("./shell", async (orig) => ({ ...(await orig<typeof import("./shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));
/** Where a press took the page: the words are looked for by passageOpen.ts, which has tests of its own. */
const went = vi.fn(async (_tab: string, _quote: string) => "found");
vi.mock("./passageOpen", () => ({ showPassage: went }));
/** What was said over the page (pageNotice.ts), newest last. */
const said = vi.hoisted(() => [] as { text: string; action?: { label: string; run(): void } }[]);
vi.mock("./pageNotice", async (orig) => ({ ...(await orig<typeof import("./pageNotice")>()), sayOverPage: (text: string, action?: { label: string; run(): void }) => { said.push({ text, action }); } }));
vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));

import "./ui/TeamPageDialog";
import "./ui/TeamPassageDialog";
import "./ui/TeamReplyDialog";
import "./ui/TeamTakeDialog";
import "./ui/TeamWantDialog";
import "./ui/TeamLinkDialog";
import "./ui/TeamSiteDialog";
import "./ui/TeamSiteNote";
import "./ui/TeamOldDialog";
import "./ui/TeamOldNote";
import { Main } from "./ui/Main";
import { ready as init, mini } from "./mini";
import { activeTab, boot, dispatch, tabs } from "./state";
import { owners } from "./pages";
import { teamPagesProblem, type TeamEntry } from "./core/teamPages";
import { teamPassageProblem, type TeamPassage } from "./core/teamPassages";
import { PASSAGE_REPLIES_MAX, teamReplyProblem, type TeamReply } from "./core/teamReplies";
import { teamTakeProblem, type TeamTake } from "./core/teamTakes";
import { teamWantProblem, type TeamFind, type TeamWant } from "./core/teamWants";
import { teamSiteProblem, type TeamSiteNote } from "./core/teamSites";
import { teamLinkProblem, type TeamLink } from "./core/teamLinks";
import { teamOldProblem, type TeamOld } from "./core/teamOld";
import { REFUSED, laterSide, openTeamPages, teamPages, teamPagesStatus, teamPassages } from "./teamPages";
import { askTeamPassage } from "./teamPassages";
import { askTake } from "./teamTakes";
import { PageActions } from "./ui/PageActions";

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const need = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
type Handler = Parameters<typeof mini.handle>[1];
const handlers = new Map<string, Handler>();
const originalUi = mini.ui;
let root: HTMLElement;
let spies: { mockRestore(): void }[] = [];
let toast: ReturnType<typeof vi.fn>;

/** The team's room on the Portal: it says who wrote each entry, whatever the entry itself says. */
type Held = TeamEntry | TeamPassage | TeamReply | TeamTake | TeamWant | TeamFind | TeamSiteNote | TeamLink | TeamOld;
let entries: Map<string, CollabEntry<Held>>;
let listeners: Set<() => void>;
let seq = 0, offline = false;
/** What a teammate's change that reached the Portal just before this person's next one was. */
let first: (() => void) | null = null;
/** What happens at the team while a change of the person is on its way. */
let meanwhile: (() => void) | undefined;
let scope: CollabScope, scopeListeners: Set<(s: CollabScope) => void>;
const people = { asha: { id: "u_asha", name: "Asha" }, ben: { id: "u_ben", name: "Ben" } };
const scopeOf = (role: CollabRole = "member", over: Partial<CollabScope> = {}): CollabScope => ({ kind: "workspace", key: "w:acc/org/ws", workspaceId: "ws", label: { workspace: "Harbour" }, role, capabilities: capabilitiesFor(role, "workspace"), self: people.asha, ...over });
const personal: CollabScope = { kind: "personal", key: "p:local", workspaceId: "local", label: { workspace: "Personal" }, role: "owner", capabilities: capabilitiesFor("owner", "personal") };
const write = (by: string, id: string, value: Held) => { entries.set(id, { id, value: structuredClone(value), by, seq: ++seq, at: seq }); for (const l of [...listeners]) l(); };
const collab = {
  scope: () => scope,
  onScope: (cb: (s: CollabScope) => void) => { scopeListeners.add(cb); return () => { scopeListeners.delete(cb); }; },
  room: vi.fn(async () => {
    const at = scope;
    const guard = (id: string, value?: Held) => {
      if (offline) throw Object.assign(new Error("offline"), { collabCode: "collab_offline" });
      const passage = value && (id.startsWith("h:") ? teamTakeProblem(id, value) : id.startsWith("y:") ? teamReplyProblem(id, value) : /^[ab]:/.test(id) ? teamWantProblem(id, value) : teamPassageProblem(id, value)), known = passage === undefined ? value && (id.startsWith("o:") ? teamOldProblem(id, value) : id.startsWith("l:") ? teamLinkProblem(id, value) : teamSiteProblem(id, value)) : passage, problem = known === undefined ? value && teamPagesProblem(id, value) : known;
      if (problem) throw new Error(problem);
    };
    return {
      scope: at, readOnly: !at.capabilities.canWrite, status: "live",
      get: (id: string) => entries.get(id), entries: () => [...entries.values()],
      update: async (id: string, value: Held) => { guard(id, value); await null; meanwhile?.(); first?.(); first = null; write(need(at.self).id, id, value); },
      remove: async (id: string) => { guard(id); entries.delete(id); for (const l of [...listeners]) l(); },
      batch: async (ops: ({ op: "del"; id: string } | { op: "set"; id: string; value: Held })[]) => { for (const o of ops) { guard(o.id, "value" in o ? o.value : undefined); if ("value" in o) write(need(at.self).id, o.id, o.value); else entries.delete(o.id); } for (const l of [...listeners]) l(); },
      subscribe: (ev: string, cb: () => void) => { if (ev === "change") listeners.add(cb); return () => { listeners.delete(cb); }; },
      close: () => {},
    };
  }),
};
let info: SharedInfo, infoListeners: Set<(i: SharedInfo) => void>, link: ((key: string) => unknown) | undefined;
let shown: { key: string; title: string } | null;
const names: string[] = [];
const shared = {
  show: (item: typeof shown) => { if (JSON.stringify(item) !== JSON.stringify(shown)) { shown = item; if (item) names.push(item.title); info = item ? { ...NO_SHARED_INFO, available: true } : NO_SHARED_INFO; queueMicrotask(() => { for (const l of [...infoListeners]) l(info); }); } },
  onOpen: (fn: (key: string) => unknown) => { link = fn; return () => { link = undefined; }; },
  discuss: vi.fn(), handOver: vi.fn(), gone: vi.fn(), info: () => info,
  onInfo: (cb: (i: SharedInfo) => void) => { infoListeners.add(cb); cb(info); return () => { infoListeners.delete(cb); }; },
};
const install = (key: string, value: unknown) => Object.defineProperty(mini, key, { value, configurable: true });

const bens = (over: object = {}): TeamEntry => ({ v: 1, url: "https://tides.example/tables", title: "Tide tables", why: "For the Friday sailing", at: Date.now() - 1_000, by: people.ben, ...over });
const open = (id: string, extra: Record<string, unknown> = {}) => act(async () => { await dispatch({ type: "open", id, url: `https://${id}.example/story`, title: `Story ${id}`, now: Date.now(), ...extra } as Parameters<typeof dispatch>[0]); await wait(); });
const item = async (id: string) => { await act(async () => { await need(handlers.get("toolbar.item"), "the band's handler")({ id } as never, {} as never); await wait(); }); };
const menuRow = () => (need([...posted].reverse().find((x) => x.type === "toolbar.state" && x.state), "a toolbar state").state as { menu: { id: string }[] }).menu.find((e) => e.id === "menu:teamPage");
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const button = (label: string, within: ParentNode = document) => need([...within.querySelectorAll<HTMLButtonElement>('button, [role="menuitem"]')].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), label);
const press = async (label: string, within?: ParentNode) => { await act(async () => { const b = button(label, within); b.focus(); b.click(); await wait(); }); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement | null, text: string) => { await act(async () => { const e = need(el); e.value = text; e.dispatchEvent(new Event("input", { bubbles: true })); await wait(10); }); };
/** A day so many days from today, as the box for a day holds it. */
const dayFrom = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const note = () => root.querySelector<HTMLElement>(".tp-note");
const inRoom = () => [...entries.values()].map((e) => e.value);
const toScope = async (s: CollabScope) => { await act(async () => { scope = s; for (const l of [...scopeListeners]) l(s); await wait(); }); };

beforeEach(async () => {
  posted.length = 0; names.length = 0; handlers.clear(); entries = new Map(); listeners = new Set(); scopeListeners = new Set(); infoListeners = new Set();
  scope = scopeOf(); info = NO_SHARED_INFO; shown = null; link = undefined; offline = false; laterSide.value = "mine"; collab.room.mockClear(); shared.discuss.mockClear(); shared.handOver.mockClear(); shared.gone.mockClear();
  install("collab", collab); install("shared", shared);
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const));
  owners.value = {};
  toast = vi.fn();
  const handle = mini.handle.bind(mini);
  spies = [vi.spyOn(mini, "handle").mockImplementation((name: string, fn: Handler) => { handlers.set(name, fn); return handle(name, fn); })];
  Object.defineProperty(mini, "ui", { value: new Proxy(originalUi, { get: (t, f) => (f === "toast" || f === "toastError" ? toast : Reflect.get(t, f)) }) });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Main, {}), root); await wait(); });
  await open("a");
});
afterEach(() => { render(null, root); root.remove(); for (const s of spies) s.mockRestore(); Object.defineProperty(mini, "ui", { value: originalUi }); document.body.innerHTML = ""; });

describe("adding a page", () => {
  it("shows what the team gets, sends nothing until Add, and then sends that", async () => {
    await open("s", { url: "https://me:pw@s.example/plan?id=7&access_token=abc", title: "The plan" });
    await item("menu:teamPage");
    const d = need(dialog());
    expect(d.textContent).toContain("Everyone in Harbour sees this.");
    expect(d.textContent).toContain("https://s.example/plan?id=7");
    expect(d.textContent).not.toContain("abc");
    expect(d.textContent).toContain("Sign-in details were taken out of this address");
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    expect(entries.size).toBe(0);
    await type(d.querySelector("textarea"), " Read this \n before Friday ");
    await press("Add", d);
    expect(inRoom()).toEqual([{ v: 1, url: "https://s.example/plan?id=7", title: "The plan", why: "Read this before Friday", at: expect.any(Number), by: people.asha }]);
    expect(dialog()).toBeNull();
    expect(toast).toHaveBeenLastCalledWith("Added to the team reading list.");
    expect(note()).toBeNull();
    expect(names).toEqual([]);
  });

  it("can say the day it is needed by, and refuses one that is over", async () => {
    await item("menu:teamPage");
    const d = need(dialog()), day = () => d.querySelector<HTMLInputElement>("[name=needed]");
    await type(day(), "2020-01-01");
    await press("Add", d);
    expect(d.textContent).toContain("Pick today or a later day.");
    expect(document.activeElement).toBe(day());
    expect(entries.size).toBe(0);
    await type(day(), dayFrom(1));
    expect(d.textContent).toContain("Needed by tomorrow.");
    await press("Clear the day", d);
    expect(day()?.value).toBe("");
    await type(day(), dayFrom(0));
    await press("Add", d);
    expect(inRoom()).toEqual([expect.objectContaining({ needed: dayFrom(0) })]);
  });

  it("sends nothing when the person cancels", async () => {
    await item("menu:teamPage");
    await press("Cancel", need(dialog()));
    expect(entries.size).toBe(0);
  });

  it("keeps what was typed when it did not go, and says so", async () => {
    await item("menu:teamPage");
    offline = true;
    await type(need(dialog()).querySelector("textarea"), "Worth it");
    await press("Add", need(dialog()));
    expect(need(dialog()).textContent).toContain("That page was not added. Check your connection, then try again.");
    expect(need(dialog()).querySelector("textarea")?.value).toBe("Worth it");
  });

  it("is not offered for a private tab, an agent's tab or a page that is not on the web, and refuses them in words", async () => {
    expect(menuRow()).toBeDefined();
    for (const [id, extra] of [["p", { private: true }], ["g", { agent: true }], ["h", { url: "mini://history" }], ["l", { url: "http://localhost:5173/" }]] as const) {
      await open(id, extra);
      expect(menuRow(), id).toBeUndefined();
    }
    await act(async () => { await dispatch({ type: "activate", id: "p", now: Date.now() }); await wait(); });
    await item("menu:teamPage");
    expect(dialog()).toBeNull();
    expect(toast).toHaveBeenLastCalledWith(REFUSED.private);
    expect(entries.size).toBe(0);
  });

  it("is not there in a personal workspace, or for somebody who may only look", async () => {
    await toScope(personal);
    expect(teamPagesStatus.value).toBe("none");
    expect(menuRow()).toBeUndefined();
    await toScope(scopeOf("viewer"));
    expect(teamPagesStatus.value).toBe("ready");
    expect(menuRow()).toBeUndefined();
  });

  it("says who added a page that is there already, in place of adding it twice", async () => {
    write("u_ben", "p:tide", bens());
    await open("t", { url: "https://www.tides.example/tables/" });
    await item("menu:teamPage");
    const d = need(dialog());
    expect(d.textContent).toContain("Already on the team reading list");
    expect(d.textContent).toContain("For the Friday sailing");
    expect(d.textContent).toContain("Added by Ben, today");
    await press("Close", d);
    expect(entries.size).toBe(1);
  });
});

describe("a page a teammate added", () => {
  beforeEach(async () => { await act(async () => { write("u_ben", "p:tide", bens()); await wait(); }); });

  it("carries their words until it is marked as read, and tells nobody it is open", async () => {
    await open("t", { url: "https://tides.example/tables?utm=1" });
    expect(note()).toBeNull();
    await open("u", { url: "https://tides.example/tables" });
    expect(note()?.textContent).toContain("Ben: For the Friday sailing");
    expect(entries.size).toBe(1);
    expect(names).toEqual([]);
    await press("Mark as read", need(note()));
    expect(note()).toBeNull();
    expect(entries.get("r:u_asha")?.value).toEqual({ v: 1, read: ["p:tide"], by: people.asha });
  });

  it("shows no line in a private tab, and none again once it was put away", async () => {
    await open("p", { url: "https://tides.example/tables", private: true });
    expect(note()).toBeNull();
    await open("u", { url: "https://tides.example/tables" });
    await press("Hide this note");
    expect(note()).toBeNull();
    expect(entries.size).toBe(1);
  });

  it("is named to the team from pressing Discuss until the person leaves the page", async () => {
    await open("u", { url: "https://tides.example/tables" });
    await press("Discuss", need(note()));
    expect(shown).toEqual({ key: "p:tide", title: "Tide tables" });
    expect(shared.discuss).toHaveBeenCalledTimes(1);
    await act(async () => { await dispatch({ type: "update", id: "u", patch: { url: "https://secret.example/" } }); await wait(); });
    expect(shown).toBeNull();
    // Coming back is not discussing it again.
    await act(async () => { await dispatch({ type: "update", id: "u", patch: { url: "https://tides.example/tables" } }); await wait(); });
    expect(shown).toBeNull();
    expect(names).toEqual(["Tide tables"]);
  });

  it("is sent to a teammate from the menu: straight from the list, and through the dialog when it is not on it", async () => {
    await open("u", { url: "https://tides.example/tables" });
    await item("menu:sendPage");
    expect(dialog()).toBeNull();
    expect(shown).toEqual({ key: "p:tide", title: "Tide tables" });
    expect(shared.handOver).toHaveBeenCalledTimes(1);
    expect(shared.discuss).not.toHaveBeenCalled();

    await open("n", { url: "https://names.example/list?token=abc", title: "Names we like" });
    expect(shown).toBeNull();
    await item("menu:sendPage");
    // Nothing has gone yet, and the dialog says that everyone will see it.
    expect(entries.size).toBe(1);
    expect(dialog()?.textContent).toContain("which everyone in");
    await press("Add and pick who", need(dialog()));
    expect(dialog()).toBeNull();
    expect(entries.size).toBe(2);
    expect(shown).toMatchObject({ title: "Names we like" });
    expect(JSON.stringify(inRoom())).not.toContain("abc");
    expect(shared.handOver).toHaveBeenCalledTimes(2);
  });

  it("does not ask who to send to when the page did not go on the list", async () => {
    await open("n", { url: "https://names.example/list", title: "Names we like" });
    await item("menu:sendPage");
    offline = true;
    await press("Add and pick who", need(dialog()));
    expect(dialog()?.textContent).toContain("That page was not added.");
    expect(shared.handOver).not.toHaveBeenCalled();
    expect(shown).toBeNull();
  });

  it("opens from a teammate's link in a tab of its own, and says when it is gone", async () => {
    await act(async () => { link?.("p:tide"); await wait(); });
    expect(activeTab.value?.url).toBe("https://tides.example/tables");
    expect(shown).toEqual({ key: "p:tide", title: "Tide tables" });
    const before = tabs.value.tabs.length;
    await act(async () => { link?.("p:none"); await wait(); });
    expect(tabs.value.tabs).toHaveLength(before);
    expect(toast).toHaveBeenLastCalledWith("That page is no longer on the team reading list.");
  });

  it("keeps a link that comes before the list is open", async () => {
    await toScope(personal);
    await act(async () => { link?.("p:tide"); await wait(); });
    expect(shown).toBeNull();
    await toScope(scopeOf());
    expect(activeTab.value?.url).toBe("https://tides.example/tables");
  });
});

describe("the list", () => {
  const show = async () => { await open("l", { url: "mini://readlater" }); await press("Team"); };
  const rows = () => [...root.querySelectorAll(".tp-row")].map((el) => el.querySelector(".lnk")?.textContent);

  it("sits beside the person's own list only where there is a team", async () => {
    await open("l", { url: "mini://readlater" });
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(["Mine", "Team"]);
    await press("Team");
    expect(root.textContent).toContain("Nothing for the team to read yet");
    await toScope(personal);
    expect(root.querySelector('[role="tablist"]')).toBeNull();
    expect(root.textContent).toContain("Nothing to read later yet");
  });

  it("says who added each page, when, why and who has read it", async () => {
    write("u_ben", "p:tide", bens());
    write("u_ben", "p:mast", bens({ url: "https://masts.example/", title: "Masts", why: undefined, at: Date.now() }));
    write("u_cleo", "r:u_cleo", { v: 1, read: ["p:tide"], by: { id: "u_cleo", name: "Cleo" } });
    await show();
    expect(rows()).toEqual(["New: MastsBen, today · masts.example", "New: Tide tablesFor the Friday sailingBen, today · tides.example · Read by Cleo"]);
    await press("Mark as read: Tide tables");
    expect(teamPages.value.map((r) => r.read)).toEqual([false, true]);
    await press("Undo");
    expect(teamPages.value.map((r) => r.read)).toEqual([false, false]);
  });

  it("takes the person's own page back with an Undo, and asks before removing somebody else's", async () => {
    write("u_asha", "p:mine", bens({ url: "https://mine.example/", title: "Mine", by: people.asha }));
    write("u_ben", "p:tide", bens({ at: 5 }));
    await show();
    await press("More for Mine"); await press("Remove for everyone");
    expect([...entries.keys()]).toEqual(["p:tide"]);
    await press("Undo");
    expect(entries.get("p:mine")?.value).toMatchObject({ title: "Mine", by: people.asha });
    await press("More for Tide tables"); await press("Remove for everyone…");
    expect(need(dialog()).textContent).toContain("Ben added “Tide tables”.");
    await press("Keep it", need(dialog()));
    expect(entries.has("p:tide")).toBe(true);
    await press("More for Tide tables"); await press("Remove for everyone…"); await press("Remove", need(dialog()));
    expect(entries.has("p:tide")).toBe(false);
  });

  it("goes for good when two people had added it at the same moment", async () => {
    write("u_asha", "p:mine", bens({ at: 4, by: people.asha }));
    write("u_ben", "p:tide", bens({ at: 5 }));
    write("u_ben", "p:rest", bens({ at: 6, url: "https://rest.example/", title: "Rest" }));
    await show();
    await press("More for Tide tables"); await press("Remove for everyone");
    expect([...entries.keys()]).toEqual(["p:rest"]);
    // Neither copy leaves its title in what Mini keeps for the team.
    expect(shared.gone.mock.calls.flat().sort()).toEqual(["p:mine", "p:tide"]);
  });
  it("lets the person change their own title and reason", async () => {
    write("u_asha", "p:mine", bens({ url: "https://mine.example/", title: "Mine", by: people.asha }));
    await show();
    await press("More for Mine"); await press("Edit title and note…");
    await type(need(dialog()).querySelector("textarea"), "Newer reason");
    await press("Save", need(dialog()));
    expect(entries.get("p:mine")?.value).toMatchObject({ title: "Mine", why: "Newer reason" });
  });

  it("puts a page needed by a day first until it is read, there, over the page and on the new tab page", async () => {
    write("u_ben", "p:tide", bens());
    write("u_ben", "p:soon", bens({ url: "https://soon.example/", title: "Soon", at: Date.now() - 9_000, needed: dayFrom(1) }));
    await open("n", { url: "mini://newtab" });
    expect(need(root.querySelector(".start-new-item")).textContent).toContain("“Soon” from Ben, needed by tomorrow, and 1 more from the team");
    await open("u", { url: "https://soon.example/", title: "Soon" });
    expect(need(note()).textContent).toContain("Needed by tomorrow.");
    await show();
    const titles = () => [...root.querySelectorAll('[aria-label="Team reading list"] .ti')].map((x) => x.textContent?.replace(/^New: /, ""));
    expect(titles()).toEqual(["Soon", "Tide tables"]);
    expect(need(root.querySelector(".tp-row .ho")).textContent).toMatch(/^Needed by tomorrow · Ben/);
    await press("Mark as read: Soon");
    expect(titles()).toEqual(["Tide tables", "Soon"]);
    expect(root.textContent).not.toContain("Needed by");
  });

  it("gives a viewer the list and no way to change it", async () => {
    write("u_ben", "p:tide", bens());
    await toScope(personal); await toScope(scopeOf("viewer"));
    await show();
    expect(rows()).toEqual(["Tide tablesFor the Friday sailingBen, today · tides.example"]);
    expect(root.textContent).not.toContain("Mark as read");
    await press("More for Tide tables");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent?.trim())).not.toContain("Remove for everyone…");
  });

  it("says so when it cannot open, and opens on Try again", async () => {
    collab.room.mockRejectedValueOnce(new Error("no"));
    await act(async () => { await openTeamPages(); });
    await show();
    expect(root.textContent).toContain("Couldn’t open the team’s reading list.");
    await press("Try again");
    expect(teamPagesStatus.value).toBe("ready");
  });

  it("is told of on the new tab page while something on it is new", async () => {
    write("u_ben", "p:tide", bens());
    await open("n", { url: "mini://newtab" });
    await press("1 new page on the team reading list");
    expect(activeTab.value?.url).toBe("mini://readlater");
    expect(laterSide.value).toBe("team");
  });
});

describe("a passage on a page", () => {
  const words = "High water is at noon on Friday";
  const bensWords = (over: object = {}): TeamPassage => ({ v: 1, quote: words, say: "Leave by ten", at: Date.now(), by: people.ben, ...over });
  const mark = async (id: string, text = words) => { await act(async () => { await askTeamPassage(id, text); await wait(); }); };
  // What was seen stays known from one test to the next, so each test has passages of its own.
  beforeEach(() => { went.mockClear(); });

  it("comes back with an Undo with what teammates pointed out on it, also where two people had added it at the same moment", async () => {
    write("u_asha", "p:mine", bens({ at: 4, by: people.asha }));
    write("u_ben", "p:tide", bens({ at: 5 }));
    write("u_ben", "q:mine:one1", bensWords({ at: 10 })); write("u_ben", "q:tide:two2", bensWords({ quote: "Low water at six", say: undefined, at: 20 }));
    await open("l", { url: "mini://readlater" }); await press("Team");
    const quotes = () => (teamPassages.value["p:mine"] ?? []).map((p) => p.quote);
    const were = quotes();
    expect(were).toHaveLength(2);
    await press("More for Tide tables"); await press("Remove for everyone");
    expect(teamPages.value).toEqual([]);
    await press("Undo");
    expect(teamPages.value.map((r) => r.id)).toEqual(["p:mine"]);
    expect(quotes()).toEqual(were);
  });
  it("shows the words and the address, sends nothing until Point out, and puts the page on the list with them", async () => {
    await open("s", { url: "https://s.example/plan?access_token=abc", title: "The plan" });
    await mark("s", ` High water\n is at noon on Friday `);
    const d = need(dialog());
    expect(d.querySelector("blockquote")?.textContent).toBe(words);
    for (const x of ["Everyone in Harbour sees this.", "https://s.example/plan", "This page goes on the team reading list with it.", "Sign-in details were taken out of this address"]) expect(d.textContent).toContain(x);
    expect(d.textContent).not.toContain("abc");
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    expect(entries.size).toBe(0);
    await type(d.querySelector("textarea"), "Leave by ten");
    await press("Point out", d);
    expect(inRoom()).toEqual([
      { v: 1, url: "https://s.example/plan", title: "The plan", at: expect.any(Number), by: people.asha },
      { v: 1, quote: words, say: "Leave by ten", at: expect.any(Number), by: people.asha },
    ]);
    expect(dialog()).toBeNull();
    expect(toast).toHaveBeenLastCalledWith("Pointed out to the team.");
    expect(note()).toBeNull();
    expect(names).toEqual([]);
  });

  it("goes on a page that is listed already, and keeps what was typed when it did not go", async () => {
    write("u_ben", "p:tide", bens());
    await open("t", { url: "https://tides.example/tables" });
    await mark("t");
    expect(need(dialog()).textContent).not.toContain("goes on the team reading list with it");
    offline = true;
    await type(need(dialog()).querySelector("textarea"), "Leave by ten");
    await press("Point out", need(dialog()));
    expect(need(dialog()).textContent).toContain("That passage was not shared. Check your connection, then try again.");
    expect(need(dialog()).querySelector("textarea")?.value).toBe("Leave by ten");
    offline = false;
    await press("Point out", need(dialog()));
    expect([...entries.keys()].filter((id) => id.startsWith("p:"))).toEqual(["p:tide"]);
    expect([...entries.keys()].at(-1)).toMatch(/^q:tide:/);
  });

  it("is never offered or taken from a private tab, an agent's tab or a page that is not on the web", async () => {
    const box = document.body.appendChild(document.createElement("div"));
    const offered = async (tabId: string) => { await act(async () => { render(h(PageActions, { tabId, selection: words, onDone: () => {} }), box); await wait(); }); return !!box.textContent?.includes("Point this out to the team…"); };
    expect(await offered("a")).toBe(true);
    for (const [id, extra] of [["p", { private: true }], ["g", { agent: true }], ["l", { url: "http://localhost:5173/" }]] as const) {
      await open(id, extra);
      expect(await offered(id), id).toBe(false);
      await mark(id);
      expect(dialog(), id).toBeNull();
    }
    await toScope(personal); await toScope(scopeOf("viewer"));
    expect(await offered("a")).toBe(false);
    render(null, box); box.remove();
    await mark("a", " ");
    expect(dialog()).toBeNull();
    expect(entries.size).toBe(0);
  });

  it("stands in the line over the page after why the page is there, one at a time, with the way to each", async () => {
    write("u_ben", "p:tide", bens());
    write("u_ben", "q:tide:one1", bensWords({ at: 10 })); write("u_ben", "q:tide:two2", bensWords({ quote: "Low water at six", say: undefined, at: 20 }));
    await open("u", { url: "https://tides.example/tables" });
    expect(note()?.textContent).toContain("Ben: For the Friday sailing");
    expect(note()?.textContent).toContain("1 of 3");
    await press("Next", need(note()));
    expect(note()?.textContent).toContain(`Ben: Leave by ten ${words}`);
    expect(went).toHaveBeenLastCalledWith("u", words);
    expect(note()?.textContent).toContain("2 of 3");
    await press("Next", need(note()));
    expect(note()?.textContent).toContain("Ben points out Low water at six");
    await press("Show the passage on the page");
    expect(went).toHaveBeenLastCalledWith("u", "Low water at six");
    expect(note()?.textContent).toContain("3 of 3");
    await press("Next", need(note()));
    expect(note()?.textContent).toContain("For the Friday sailing");
    // Reading is said of the page; that a passage was looked at stays here.
    await press("Mark as read", need(note()));
    expect(note()).toBeNull();
    expect(entries.get("r:u_asha")?.value).toEqual({ v: 1, read: ["p:tide"], by: people.asha });
    expect(entries.size).toBe(4);
    expect(names).toEqual([]);
  });

  it("brings the line back over a page that was read, and to its own page, until it is dealt with", async () => {
    write("u_asha", "p:mine", bens({ url: "https://mine.example/", title: "Mine", by: people.asha }));
    await open("m", { url: "https://mine.example/" });
    expect(note()).toBeNull();
    await act(async () => { write("u_ben", "q:mine:one1", bensWords()); await wait(); });
    expect(note()?.textContent).toContain(`Ben: Leave by ten ${words}`);
    const before = entries.size;
    await press("Hide this note");
    expect(note()).toBeNull();
    expect(entries.size).toBe(before);
    expect(await mini.kv.get("browser.teamPassagesSeen")).toContain("q:mine:one1");
    await act(async () => { write("u_ben", "q:mine:two2", bensWords({ say: undefined })); await wait(); });
    expect(note()?.textContent).toContain(`Ben points out ${words}`);
  });

  it("is listed under its page, opens the page at the words, and is new until it is read", async () => {
    write("u_ben", "p:tide", bens({ at: 5 })); write("u_asha", "r:u_asha", { v: 1, read: ["p:tide"], by: people.asha });
    for (const [id, at] of [["one1", 10], ["two2", 20], ["three", 30]] as const) write("u_ben", `q:tide:l${id}`, bensWords({ quote: `Words ${id}`, at }));
    write("u_asha", "q:tide:mine", bensWords({ quote: "My words", say: undefined, at: 40, by: people.asha }));
    await open("n", { url: "mini://newtab" });
    await press("3 new passages on the team reading list");
    expect(root.querySelector(".tp-row .lnk")?.textContent).toMatch(/^New: Tide tables/);
    const list = () => [...root.querySelectorAll(".tq-lnk")].map((x) => x.textContent);
    expect(list()).toEqual(["Words one1Ben: Leave by ten", "Words two2Ben: Leave by ten"]);
    await press("Show 2 more");
    expect(list().at(-1)).toBe("My wordsYou");
    expect(document.activeElement?.className).toBe("tq-lnk");
    await press("Remove “My words” for everyone");
    expect(entries.has("q:tide:mine")).toBe(false);
    await press("Mark as read: Tide tables");
    expect(root.querySelector(".tp-row .lnk")?.textContent).toMatch(/^Tide tables/);
    await press("Undo");
    expect(root.querySelector(".tp-row .lnk")?.textContent).toMatch(/^New: Tide tables/);
    await press("Words two2Ben: Leave by ten");
    expect(activeTab.value?.url).toBe("https://tides.example/tables");
    expect(went).toHaveBeenLastCalledWith(activeTab.value?.id, "Words two2");
    expect(note()?.textContent).toContain("Ben: Leave by ten Words two2");
    // Going to it does not name the page to the team.
    expect(names).toEqual([]);
  });

  it("is told of by name on the new tab page when it is the only news", async () => {
    write("u_asha", "p:mine", bens({ url: "https://mine.example/", title: "Mine", by: people.asha }));
    write("u_ben", "q:mine:named", bensWords());
    await open("n", { url: "mini://newtab" });
    expect(root.textContent).toContain("Ben points out a passage in “Mine”");
  });
});

it("no agent action reads or writes the list", () => {
  const { actions, ...rest } = JSON.parse(readFileSync("manifest.json", "utf8")) as { actions: { id: string }[] };
  const about = (x: unknown) => /team reading list|teamPages/i.test(JSON.stringify(x));
  expect(about(rest)).toBe(false);
  // The person's own command shows the dialog, adds nothing itself and refuses an agent (Main.paletteActions.test.ts).
  expect(actions.filter(about).map((a) => a.id)).toEqual(["browser.page.teamAdd.v1"]);
});

describe("a reply to a passage", () => {
  const words = "High water is at noon on Friday";
  const passage = (by = people.ben, over: object = {}): TeamPassage => ({ v: 1, quote: words, say: "Is this still right?", at: 10, by, ...over });
  const reply = (text: string, at: number, by = people.ben): TeamReply => ({ v: 1, reply: text, at, by });
  const mine = () => write("u_asha", "p:mine", bens({ url: "https://mine.example/", title: "Mine", by: people.asha }));
  const says = () => [...root.querySelectorAll(".tp-replies .tk-say")].map((x) => x.textContent);
  const list = async () => { await open("l", { url: "mini://readlater" }); await press("Team"); };

  it("is written from the line over the page, beside the words and what was said, and goes only on Send", async () => {
    write("u_ben", "p:tide", bens()); write("u_ben", "q:tide:ask1", passage()); write("u_ben", "y:tide:ask1:first", reply("I asked the harbour too", 20));
    await open("r", { url: "https://tides.example/tables" });
    expect(note()?.textContent).not.toContain("Reply");
    await press("Next", need(note()));
    await press("Reply (1)", need(note()));
    const d = need(dialog());
    expect(d.textContent).toContain("Reply to Ben");
    expect(d.textContent).toContain("Everyone in Harbour sees it with the passage.");
    expect(d.querySelector("blockquote")?.textContent).toBe(words);
    expect([...d.querySelectorAll("li")].map((x) => x.textContent)).toEqual(["Ben: Is this still right?", "Ben: I asked the harbour too"]);
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    expect(button("Send", d).disabled).toBe(true);
    const before = entries.size;
    offline = true;
    await type(d.querySelector("textarea"), " Yes,\n checked today ");
    await press("Send", d);
    expect(d.textContent).toContain("Your reply was not sent. Check your connection, then try again.");
    expect(d.querySelector("textarea")?.value).toContain("checked today");
    expect(entries.size).toBe(before);
    offline = false;
    await press("Send", d);
    expect(dialog()).toBeNull();
    const [id, sent] = need([...entries].at(-1));
    expect(id).toMatch(/^y:tide:ask1:/);
    expect(sent.value).toEqual({ v: 1, reply: "Yes, checked today", at: expect.any(Number), by: people.asha });
    expect(toast).toHaveBeenLastCalledWith("Reply sent to the team.");
    expect(names).toEqual([]);
  });

  it("is news to whoever pointed the words out, with the page and on the list, until it is dealt with", async () => {
    mine(); write("u_asha", "q:mine:ask2", passage(people.asha));
    await open("m2", { url: "https://mine.example/" });
    expect(note()).toBeNull();
    await act(async () => { write("u_ben", "y:mine:ask2:one1", reply("Yes, I rang them", 20)); await wait(); });
    expect(note()?.textContent).toContain(`Ben replies: Yes, I rang them ${words}`);
    await open("n2", { url: "mini://newtab" });
    expect(root.textContent).toContain("Ben replied about a passage in “Mine”");
    await list();
    expect(root.querySelector(".tp-row .lnk")?.textContent).toMatch(/^New: Mine/);
    expect(says()).toEqual(["Ben: Yes, I rang them"]);
    // However many passages are on the page, the one that was replied to stands on the list.
    await act(async () => { for (const n of [1, 2, 3, 4]) write("u_asha", `q:mine:more${n}`, passage(people.asha, { quote: `Words ${n}`, say: undefined, at: n })); await wait(); });
    expect([...root.querySelectorAll(".tq-words")].map((x) => x.textContent)).toEqual(["Words 1", "Words 2", words]);
    expect(button("Show 2 more")).toBeTruthy();
    const before = entries.size;
    await open("m3", { url: "https://mine.example/" });
    await press("Hide this note");
    expect(note()).toBeNull();
    expect(entries.size).toBe(before);
    expect(await mini.kv.get("browser.teamPassagesSeen")).toContain("y:mine:ask2:one1");
  });

  it("is no news to somebody it does not concern", async () => {
    write("u_ben", "p:tide", bens({ at: 5 })); write("u_asha", "r:u_asha", { v: 1, read: ["p:tide"], by: people.asha });
    write("u_ben", "q:tide:ask3", passage());
    await open("s1", { url: "https://tides.example/tables" });
    await press("Hide this note");
    await act(async () => { write("u_ben", "y:tide:ask3:one1", reply("Never mind, found it", 20)); await wait(); });
    expect(note()).toBeNull();
    // Once the person has replied, what is said after that is for them.
    await act(async () => { write("u_asha", "y:tide:ask3:mine", reply("Glad to hear it", 30, people.asha)); await wait(); });
    expect(note()).toBeNull();
    await act(async () => { write("u_ben", "y:tide:ask3:two2", reply("And Saturday?", 40)); await wait(); });
    expect(note()?.textContent).toContain("Ben replies: And Saturday?");
  });

  it("is not called sent where teammates took the last place at the same moment, and the words stay", async () => {
    write("u_ben", "p:tide", bens()); write("u_ben", "q:tide:ask4", passage());
    for (let n = 1; n < PASSAGE_REPLIES_MAX; n++) write("u_ben", `y:tide:ask4:no${n}x`, reply(`Reply ${n}`, 10 + n));
    await list();
    await press(`Reply to “${words}”`);
    await type(need(dialog()).querySelector("textarea"), "Thanks");
    first = () => write("u_ben", "y:tide:ask4:last", reply("One more", 90));
    await press("Send", need(dialog()));
    expect(need(dialog()).textContent).toContain(`This passage has ${PASSAGE_REPLIES_MAX} replies already.`);
    expect(need(dialog()).querySelector("textarea")?.value).toBe("Thanks");
    expect(toast).not.toHaveBeenCalledWith("Reply sent to the team.");
    expect([...entries.values()].filter((e) => e.by === "u_asha")).toEqual([]);
  });

  it("stays new when it came while the page was being marked as read", async () => {
    write("u_ben", "p:tide", bens()); write("u_asha", "q:tide:ask6", passage(people.asha));
    await open("k1", { url: "https://tides.example/tables" });
    meanwhile = () => { meanwhile = undefined; write("u_ben", "y:tide:ask6:one1", reply("It moved to one", 20)); };
    await press("Mark as read", need(note()));
    meanwhile = undefined;
    await list();
    expect(root.querySelector(".tp-row .lnk")?.textContent).toMatch(/^New: /);
    await press("Mark as read: Tide tables");
    expect(root.querySelector(".tp-row .lnk")?.textContent).not.toMatch(/^New: /);
  });

  it("stands under its passage on the list, the last ones first shown, and one’s own can be taken off", async () => {
    write("u_ben", "p:tide", bens()); write("u_ben", "q:tide:ask4", passage());
    for (const n of [1, 2, 3, 4]) write("u_ben", `y:tide:ask4:no${n}x`, reply(`Reply ${n}`, 10 + n));
    await list();
    expect(says()).toEqual(["Ben: Reply 3", "Ben: Reply 4"]);
    await press("Show 2 earlier");
    expect(says()).toHaveLength(4);
    expect(document.activeElement?.className).toBe("tp-replies");
    await press(`Reply to “${words}”`);
    await type(need(dialog()).querySelector("textarea"), "Thanks");
    await press("Send", need(dialog()));
    expect(says().at(-1)).toBe("You: Thanks");
    await press("Remove your reply “Thanks”");
    expect(says()).toHaveLength(4);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("can be read but not written by somebody who may only look", async () => {
    write("u_ben", "p:tide", bens()); write("u_ben", "q:tide:ask5", passage()); write("u_ben", "y:tide:ask5:one1", reply("Yes", 20));
    await toScope(personal); await toScope(scopeOf("viewer"));
    await list();
    expect(says()).toEqual(["Ben: Yes"]);
    expect([...root.querySelectorAll("button")].filter((b) => /^Reply/.test(b.getAttribute("aria-label") ?? b.textContent ?? ""))).toEqual([]);
  });
});

describe("a note on a whole site", () => {
  const bensNote = (over: object = {}): TeamSiteNote => ({ v: 1, site: "https://a.example", text: "Resets every night at 2", at: Date.now() - 1_000, by: people.ben, ...over });
  const add = (id: string, over: object = {}) => act(async () => { write("u_ben", id, bensNote(over)); await wait(); });

  it("sends the site and the words, and nothing of the page it was written on", async () => {
    await open("s", { url: "https://s.example/orders/77?access_token=abc", title: "Order 77" });
    await item("menu:siteNote");
    const d = need(dialog());
    expect(d.textContent).toContain("Everyone in Harbour sees it when they open s.example.");
    expect(d.textContent).not.toMatch(/77|abc/);
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    expect(button("Add", d).disabled).toBe(true);
    await type(d.querySelector("textarea"), " Ask Priya \n before you change prices ");
    await press("Add", d);
    expect(inRoom()).toEqual([{ v: 1, site: "https://s.example", text: "Ask Priya before you change prices", at: expect.any(Number), by: people.asha }]);
    expect(toast).toHaveBeenLastCalledWith("Teammates see it when they open s.example.");
    expect(note()).toBeNull();
  });

  it("stands over every page of the site until Got it, told to nobody, and again once it was changed", async () => {
    await add("s:note1");
    expect(note()?.textContent).toContain("Ben on a.example: Resets every night at 2");
    await open("b");
    expect(note()).toBeNull();
    await open("sub", { url: "https://docs.a.example/x" });
    const before = JSON.stringify([...entries]);
    await press("Got it");
    expect(note()).toBeNull();
    await act(async () => { await dispatch({ type: "activate", id: "a", now: Date.now() } as never); await wait(); });
    expect(note()).toBeNull();
    expect(JSON.stringify([...entries])).toBe(before);
    expect(names).toEqual([]);
    await add("s:note1", { text: "Resets at 3 now", at: Date.now() });
    expect(note()?.textContent).toContain("Resets at 3 now");
  });

  it("goes through several one at a time, after what is said of the page itself", async () => {
    await add("s:note1", { at: 2 });
    await add("s:note2", { text: "Sign in with the shared card", at: 1 });
    await act(async () => { write("u_ben", "p:pageone", bens({ url: "https://a.example/story", title: "Story a" })); await wait(); });
    expect(note()?.textContent).toContain("For the Friday sailing");
    await press("Hide this note");
    expect(note()?.textContent).toContain("Resets every night at 2");
    expect(note()?.textContent).toContain("1 of 2");
    await press("Next");
    expect(note()?.textContent).toContain("Sign in with the shared card");
    await press("Got it");
    expect(note()?.textContent).toContain("Resets every night at 2");
    await press("Got it");
    expect(note()).toBeNull();
  });

  it("is not shown in a private tab or past its day, and is not offered on a private tab", async () => {
    await add("s:note1", { until: Date.now() - 1 });
    expect(note()).toBeNull();
    await add("s:note1");
    expect(note()).not.toBeNull();
    await open("p", { url: "https://a.example/p", private: true });
    expect(note()).toBeNull();
    await item("menu:siteNote");
    expect(dialog()).toBeNull();
    expect(toast).toHaveBeenLastCalledWith("Sites in private tabs are not shared.");
  });

  it.each([["note", "menu:siteNote"], ["page", "menu:teamPage"]])("leaves no dialog about a %s open over another workspace", async (_what, press) => {
    await item(press);
    expect(dialog()).not.toBeNull();
    await toScope(scopeOf("member", { key: "w:acc/org/other", workspaceId: "other", label: { workspace: "Studio" } }));
    expect(dialog()).toBeNull();
    expect(entries.size).toBe(0);
  });

  it("is on the Team side of Read later, where the writer changes it and others ask before removing it", async () => {
    await add("s:note1");
    await item("menu:siteNote");
    expect(need(dialog()).querySelector(".ts-has")?.textContent).toBe("Ben: Resets every night at 2");
    await type(need(dialog()).querySelector("textarea"), "Prices are in euros");
    await press("Add", need(dialog()));
    await open("l", { url: "mini://readlater" });
    await press("Team");
    expect(root.textContent).toContain("Notes on sites");
    expect(root.textContent).not.toContain("Nothing for the team to read yet");
    await press("Edit the note on a.example");
    await type(need(dialog()).querySelector("textarea"), "Prices are in dollars");
    await press("Save", need(dialog()));
    expect(inRoom()).toContainEqual(expect.objectContaining({ text: "Prices are in dollars", by: people.asha }));
    await press("Remove the note on a.example for everyone");
    expect(need(dialog()).textContent).toContain("Ben wrote it about a.example.");
    await press("Remove", need(dialog()));
    expect(entries.has("s:note1")).toBe(false);
    await press("Edit the note on a.example");
    await press("Remove", need(dialog()));
    expect(entries.size).toBe(0);
  });

  it("keeps what was typed when it did not go", async () => {
    await item("menu:siteNote");
    await type(need(dialog()).querySelector("textarea"), "Prices are in euros");
    offline = true;
    await press("Add", need(dialog()));
    expect(need(dialog()).textContent).toContain("The note was not saved. Check your connection");
    expect(need(dialog()).querySelector("textarea")?.value).toBe("Prices are in euros");
  });
});

describe("a page that is out of date", () => {
  const mark = (over: object = {}): TeamOld => ({ v: 1, url: "https://a.example/story", title: "Story a", why: "The times changed", to: { url: "https://b.example/story", title: "Story b" }, at: Date.now() - 1_000, by: people.ben, ...over });
  const add = (id: string, over: object = {}) => act(async () => { write("u_ben", id, mark(over)); await wait(); });
  const choice = () => need(need(dialog()).querySelector("select"), "the choice");
  const pick = (label: string) => act(async () => { const c = choice(); c.value = need([...c.options].find((o) => o.textContent === label), label).value; c.dispatchEvent(new Event("change", { bubbles: true })); await wait(); });
  const front = (id: string) => act(async () => { await dispatch({ type: "activate", id, now: Date.now() } as never); await wait(); });

  it("tells the team what is wrong with it and which open tab to use instead, with no sign-in in either address", async () => {
    await open("n", { url: "https://n.example/new?access_token=abc", title: "The new one" });
    await open("secret", { url: "https://secret.example/", title: "Secret", private: true });
    await open("o", { url: "https://me:pw@o.example/old", title: "The old one" });
    await item("menu:oldPage");
    const d = need(dialog());
    expect(d.textContent).toContain("Everyone in Harbour sees it when they open this page.");
    expect(d.textContent).toContain("You aren’t told who opens it.");
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    await type(d.querySelector("textarea"), " Prices are \n from 2025 ");
    expect([...choice().options].map((o) => o.textContent)).toEqual(["None yet", "The new one", "Story a", "Another address…"]);
    await pick("The new one");
    expect(need(dialog()).textContent).toContain("https://n.example/new");
    expect(need(dialog()).textContent).toContain("Sign-in details were taken out");
    await press("Tell the team", need(dialog()));
    expect(inRoom()).toEqual([{ v: 1, url: "https://o.example/old", title: "The old one", why: "Prices are from 2025", to: { url: "https://n.example/new", title: "The new one" }, at: expect.any(Number), by: people.asha }]);
    expect(dialog()).toBeNull();
    expect(toast).toHaveBeenLastCalledWith("Teammates who open this page now see that it’s out of date.");
    // One's own words are no news to oneself.
    expect(note()).toBeNull();
  });

  it("takes an address or a short link of the team, and refuses the page itself and what is no page", async () => {
    write("u_ben", "l:prices", { v: 1, url: "https://p.example/", title: "Prices", at: 1, by: people.ben });
    await item("menu:oldPage");
    await pick("Another address…");
    const field = () => need(dialog()).querySelector<HTMLInputElement>("input");
    for (const [typed, says] of [["", "Type the address of a web page."], ["go/nothing", "The team has no short link with that name."], ["a.example/story", "That is the same page."], ["localhost:3000", "Only this computer can open that page"]] as const) {
      await type(field(), typed);
      await press("Tell the team", need(dialog()));
      expect(need(dialog()).textContent, typed).toContain(says);
      expect(document.activeElement, typed).toBe(field());
    }
    expect(entries.size).toBe(1);
    await type(field(), "go/prices");
    await press("Tell the team", need(dialog()));
    expect(inRoom()).toContainEqual(expect.objectContaining({ url: "https://a.example/story", to: { url: "https://p.example/", title: "Prices" } }));
  });

  it("stands over the page first of all, opens the newer one, and stays away after Got it until it is changed", async () => {
    write("u_ben", "p:pageone", bens({ url: "https://a.example/story", title: "Story a" }));
    await add("o:mark1");
    expect(note()?.textContent).toContain("Ben says this page is out of date: The times changed");
    const before = JSON.stringify([...entries]);
    await press("Open the newer page");
    expect(activeTab.peek()?.url).toBe("https://b.example/story");
    expect(note()).toBeNull();
    const many = tabs.peek().tabs.length;
    await front("a");
    await press("Open the newer page");
    expect(tabs.peek().tabs).toHaveLength(many);
    await front("a");
    await press("Got it");
    expect(note()?.textContent).toContain("For the Friday sailing");
    expect(JSON.stringify([...entries])).toBe(before);
    expect(names).toEqual([]);
    await add("o:mark1", { why: "It moved again", at: Date.now() });
    expect(note()?.textContent).toContain("It moved again");
    await open("p", { url: "https://a.example/story", private: true });
    expect(note()).toBeNull();
  });

  it("says what a teammate wrote before one's own words take its place, and can be taken back", async () => {
    await add("o:mark1");
    await item("menu:oldPage");
    expect(need(dialog()).querySelector(".tl-has")?.textContent).toContain("“The times changed” Saving puts your words in place of theirs.");
    await type(need(dialog()).querySelector("textarea"), "Closed for good");
    await press("Save", need(dialog()));
    expect([...entries]).toEqual([["o:mark1", expect.objectContaining({ value: expect.objectContaining({ why: "Closed for good", to: { url: "https://b.example/story", title: "Story b" }, by: people.asha }) })]]);
    await item("menu:oldPage");
    expect(need(dialog()).querySelector("textarea")?.value).toBe("Closed for good");
    await press("It’s up to date", need(dialog()));
    expect(entries.size).toBe(0);
    expect(dialog()).toBeNull();
  });

  it("does not write over what somebody changed while the dialog was open, and keeps what was typed", async () => {
    await item("menu:oldPage");
    await type(need(dialog()).querySelector("textarea"), "Closed for good");
    offline = true;
    await press("Tell the team", need(dialog()));
    expect(need(dialog()).textContent).toContain("That was not saved. Check your connection");
    offline = false;
    await add("o:mark1");
    await press("Tell the team", need(dialog()));
    expect(need(dialog()).textContent).toContain("Somebody has just changed this. Close it and look again.");
    expect(need(dialog()).querySelector("textarea")?.value).toBe("Closed for good");
    expect(inRoom()).toEqual([expect.objectContaining({ by: people.ben })]);
  });

  it("is on the Team side of Read later, on the page's own row too, and others ask before they take it away", async () => {
    write("u_ben", "p:pageone", bens({ url: "https://a.example/story", title: "Story a" }));
    await add("o:mark1");
    await add("o:mark2", { url: "https://www.a.example/story/", at: 5 });
    await open("l", { url: "mini://readlater" });
    await press("Team");
    expect([...root.querySelectorAll("h2")].map((x) => x.textContent)).toContain("Out of date");
    expect(root.querySelectorAll(".tp-old")).toHaveLength(1);
    expect(root.textContent).toContain("Use “Story b” instead");
    await press("Story a is up to date");
    expect(need(dialog()).textContent).toContain("Ben said “Story a” is out of date.");
    await press("It’s up to date", need(dialog()));
    // Two people had marked it at the same moment: both marks go.
    expect([...entries.keys()]).toEqual(["p:pageone"]);
    expect(root.querySelector(".tp-old")).toBeNull();
  });

  it("is not offered on a private tab or to somebody who may only look, who is still told of it", async () => {
    await open("p", { url: "https://p.example/", private: true });
    await item("menu:oldPage");
    expect(dialog()).toBeNull();
    expect(toast).toHaveBeenLastCalledWith("Pages in private tabs are not shared.");
    await front("a");
    await add("o:mark1");
    await toScope(personal); await toScope(scopeOf("viewer"));
    expect(note()?.textContent).toContain("out of date");
    expect(need([...posted].reverse().find((x) => x.type === "toolbar.state" && x.state)).state).not.toMatchObject({ menu: expect.arrayContaining([expect.objectContaining({ id: "menu:oldPage" })]) });
    await open("l", { url: "mini://readlater" });
    await press("Team");
    expect(root.textContent).toContain("Out of date");
    expect([...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "").filter((x) => /up to date|Edit what/.test(x))).toEqual([]);
  });
});

describe("a short link", () => {
  const bensLink = (over: object = {}): TeamLink => ({ v: 1, url: "https://tides.example/tables", title: "Tide tables", at: Date.now() - 1_000, by: people.ben, ...over });
  const add = (name: string, over: object = {}) => act(async () => { write("u_ben", `l:${name}`, bensLink(over)); await wait(); });
  const suggest = async (text: string) => ((await need(handlers.get("toolbar.suggest"))({ text } as never, {} as never)) as { rows: { title: string; enter?: boolean }[] }).rows;
  const name = async (text: string) => type(need(dialog()).querySelector("input"), text);

  it("is given to the page in front, sent without its sign-in, and typed in the address bar", async () => {
    await open("s", { url: "https://s.example/plan?access_token=abc", title: "The plan" });
    await item("menu:teamLink");
    const d = need(dialog());
    expect(d.textContent).toContain("It opens the page for everyone in Harbour.");
    expect(d.textContent).toContain("Sign-in details were taken out of this address");
    expect(document.activeElement?.tagName).toBe("INPUT");
    expect(button("Add", d).disabled).toBe(true);
    await name("The Plan!");
    expect(d.textContent).toContain("Type go/the-plan in the address bar to open it.");
    await press("Add", d);
    expect([...entries]).toEqual([["l:the-plan", expect.objectContaining({ value: { v: 1, url: "https://s.example/plan", title: "The plan", at: expect.any(Number), by: people.asha } })]]);
    expect(toast).toHaveBeenLastCalledWith("Teammates can type go/the-plan now.");
    expect((await suggest("go/the-plan"))[0]).toMatchObject({ title: "go/the-plan", enter: true });
    await open("b");
    await act(async () => { await need(handlers.get("toolbar.commit"))({ text: "go/the-plan", row: null, alt: false, meta: false, shift: false } as never, {} as never); await wait(); });
    expect(activeTab.peek()?.url).toBe("https://s.example/plan");
  });

  it("says where a taken name leads and who said so before it is replaced", async () => {
    await add("plan");
    await item("menu:teamLink");
    await name("plan");
    const d = need(dialog());
    expect(d.textContent).toContain("go/plan opens “Tide tables” now. Ben added it.");
    await press("Replace", d);
    expect(inRoom()).toEqual([expect.objectContaining({ url: "https://a.example/story", by: people.asha })]);
    await item("menu:teamLink");
    expect(need(dialog()).textContent).toContain("go/plan opens this page already.");
    await name("plan");
    expect(button("Add", need(dialog())).disabled).toBe(true);
    await press("Cancel", need(dialog()));
  });

  it("is on the Team side of Read later: renamed by who added it, removed by others after a question", async () => {
    await item("menu:teamLink");
    await name("story");
    await press("Add", need(dialog()));
    await add("tides");
    await open("l", { url: "mini://readlater" });
    await press("Team");
    expect(root.textContent).toContain("Short links");
    expect(root.textContent).not.toContain("Nothing for the team to read yet");
    await press("Edit go/story");
    expect(need(dialog()).querySelector("input")?.value).toBe("story");
    await name("news");
    await press("Save", need(dialog()));
    expect([...entries.keys()].sort()).toEqual(["l:news", "l:tides"]);
    await press("Remove go/tides for everyone");
    expect(need(dialog()).textContent).toContain("Ben added it for “Tide tables”.");
    await press("Remove", need(dialog()));
    await press("Edit go/news");
    await press("Remove", need(dialog()));
    expect(entries.size).toBe(0);
  });

  it("keeps what was typed when it did not go, and is dropped when the workspace changes", async () => {
    await item("menu:teamLink");
    await name("story");
    offline = true;
    await press("Add", need(dialog()));
    expect(need(dialog()).textContent).toContain("The link was not saved. Check your connection");
    expect(need(dialog()).querySelector("input")?.value).toBe("story");
    offline = false;
    await toScope(scopeOf("member", { key: "w:acc/org/other", workspaceId: "other", label: { workspace: "Studio" } }));
    expect(dialog()).toBeNull();
    expect(entries.size).toBe(0);
  });

  it("is not offered on a private tab", async () => {
    await open("p", { url: "https://p.example/", private: true });
    await item("menu:teamLink");
    expect(dialog()).toBeNull();
    expect(toast).toHaveBeenLastCalledWith("Pages in private tabs are not shared.");
  });
});

describe("the search on the Team side", () => {
  it("looks through pages, tab groups, short links and notes on sites, and opens a group at the pages it found", async () => {
    const by = people.ben, at = Date.now() - 1_000;
    write("u_ben", "p:tides1", bens());
    write("u_ben", "g:trip1", { v: 1, name: "Whale trip", at, by } as never);
    for (const [i, title] of ["Boats", "Weather for sailing", "Lunch"].entries()) write("u_ben", `t:trip1:page${i}`, { v: 1, url: `https://trip${i}.example/`, title, at: at + i, by } as never);
    write("u_ben", "l:rota", { v: 1, url: "https://rota.example/", title: "Sailing rota", at, by });
    write("u_ben", "s:harbour1", { v: 1, site: "https://harbour.example", text: "Ask Asha for the gate code", at, by });
    for (let i = 0; i < 5; i++) write("u_ben", `l:other${i}`, { v: 1, url: `https://other${i}.example/`, title: `Other ${i}`, at, by });
    await open("l", { url: "mini://readlater" });
    await press("Team");
    const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Search the team’s list"]');
    const names = () => [...root.querySelectorAll('.hist-rows .ti')].map((el) => el.textContent);
    await type(field(), "sailing");
    expect(names()).toEqual(["Whale trip", "Weather for sailing", "New: Tide tables", "go/rota"]);
    expect(root.textContent).toContain("3 found");
    expect(root.textContent).toContain("1 of 3 pages");
    // Folded by the person, it stays so for this search.
    await act(async () => { need(root.querySelector<HTMLButtonElement>(".tg-item .lnk")).click(); await wait(); });
    expect(names()).not.toContain("Weather for sailing");
    await type(field(), "gate");
    expect(names()).toEqual(["harbour.example"]);
    await type(field(), "whale");
    expect(names()).toEqual(["Whale trip"]);
    await type(field(), "nowhere");
    expect(root.textContent).toContain("Nothing matches");
    await press("Show everything");
    expect(names()).toHaveLength(9);
  });
});

describe("a takeaway", () => {
  const bensTake = (over: object = {}): TeamTake => ({ v: 1, take: "Friday is fine, Saturday is not", at: 10, by: people.ben, ...over });
  const says = () => [...root.querySelectorAll(".tk-say")].map((x) => x.textContent);
  const list = async () => { await open("l", { url: "mini://readlater" }); await press("Team"); };

  it("is offered once a page is marked as read from the line over it, and sends nothing until Share", async () => {
    write("u_ben", "p:tide", bens()); write("u_ben", "h:tide:one1", bensTake());
    await open("k", { url: "https://tides.example/tables" });
    await press("Mark as read", need(note()));
    const before = entries.size;
    // The offer stands a while: over another workspace it opens nothing.
    await toScope(personal);
    const offer = need(said.at(-1));
    expect([offer.text, offer.action?.label]).toEqual(["Marked as read.", "Add a takeaway…"]);
    await act(async () => { offer.action?.run(); await wait(); });
    expect(dialog()).toBeNull();
    await toScope(scopeOf());
    await open("k2", { url: "https://tides.example/tables" });
    await act(async () => { askTake(need(teamPages.value[0])); await wait(); });
    const d = need(dialog());
    expect(d.textContent).toContain("Everyone in Harbour sees it under the page.");
    expect(d.textContent).toContain("Ben: Friday is fine, Saturday is not");
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    expect(button("Share", d).disabled).toBe(true);
    expect(entries.size).toBe(before);
    offline = true;
    await type(d.querySelector("textarea"), " Leave by ten,\n or wait a week ");
    await press("Share", d);
    expect(d.textContent).toContain("Your takeaway was not shared.");
    expect(d.querySelector("textarea")?.value).toContain("Leave by ten");
    offline = false;
    await press("Share", d);
    expect(dialog()).toBeNull();
    const [id, mine] = need([...entries].at(-1));
    expect(id).toMatch(/^h:tide:/);
    expect(mine.value).toEqual({ v: 1, take: "Leave by ten, or wait a week", at: expect.any(Number), by: people.asha });
    expect(toast).toHaveBeenLastCalledWith("Shared with the team.");
  });

  it("stands under its page on the list, where one’s own can be added, changed and removed", async () => {
    write("u_ben", "p:tide", bens()); write("u_ben", "h:tide:one1", bensTake());
    await list();
    expect(says()).toEqual(["Ben: Friday is fine, Saturday is not"]);
    // Somebody’s takeaway is no reason to read the page again.
    await press("Mark as read: Tide tables");
    await press("Add a takeaway…");
    await type(need(dialog()).querySelector("textarea"), "Leave by ten");
    await press("Share", need(dialog()));
    expect(says()).toEqual(["Ben: Friday is fine, Saturday is not", "You: Leave by ten"]);
    await act(async () => { write("u_ben", "h:tide:one1", bensTake({ take: "Sunday is best", at: 20 })); await wait(); });
    expect(says()[0]).toBe("Ben: Sunday is best");
    expect(root.querySelector(".tp-row .lnk")?.textContent).toMatch(/^Tide tables/);
    await press("Edit your takeaway from Tide tables");
    expect(need(dialog()).querySelector("textarea")?.value).toBe("Leave by ten");
    await type(need(dialog()).querySelector("textarea"), "Leave by nine");
    await press("Save", need(dialog()));
    expect(says()[1]).toBe("You: Leave by nine");
    expect([...entries.keys()].filter((id) => id.startsWith("h:"))).toHaveLength(2);
    await press("More for Tide tables");
    await press("Edit your takeaway…");
    await press("Remove", need(dialog()));
    expect(says()).toEqual(["Ben: Sunday is best"]);
    expect(names).toEqual([]);
  });

  it("can be read but not written by somebody who may only look", async () => {
    write("u_ben", "p:tide", bens()); write("u_ben", "h:tide:one1", bensTake());
    await toScope(personal); await toScope(scopeOf("viewer"));
    await list();
    expect(says()).toEqual(["Ben: Friday is fine, Saturday is not"]);
    await press("More for Tide tables");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent).filter((x) => x?.includes("takeaway"))).toEqual([]);
  });
});

describe("asking the team for a page", () => {
  const bensWant = (over: object = {}): TeamWant => ({ v: 1, want: "The winter ferry timetable", at: 10, by: people.ben, ...over });
  const list = async () => { await open("l", { url: "mini://readlater" }); await press("Team"); };
  const wants = () => [...root.querySelectorAll(".tn-row .ti")].map((x) => x.textContent);
  const finds = () => [...root.querySelectorAll(".tn-finds .ti")].map((x) => x.textContent);

  it("sends the words that were typed on Ask, shows the page a teammate gives, and offers to keep it once it is found", async () => {
    await list();
    await press("Ask for a page…");
    const d = need(dialog());
    expect(d.textContent).toContain("Everyone in Harbour sees it here");
    expect(button("Ask", d).disabled).toBe(true);
    offline = true;
    await type(d.querySelector("textarea"), " The winter\n ferry timetable ");
    await press("Ask", d);
    expect(d.textContent).toContain("The team was not asked.");
    offline = false;
    await press("Ask", d);
    expect(dialog()).toBeNull();
    const [id, mine] = need([...entries].at(-1));
    expect(id).toMatch(/^a:/);
    expect(mine.value).toEqual({ v: 1, want: "The winter ferry timetable", at: expect.any(Number), by: people.asha });
    expect(wants()).toEqual(["The winter ferry timetable"]);
    expect(root.querySelector(".tn-row .ho")?.textContent).toContain("No answer yet");
    expect(button("Edit “The winter ferry timetable”")).toBeTruthy();
    await act(async () => { write("u_ben", `b:${id.slice(2)}:one1`, { v: 1, url: "https://ferries.example/winter", title: "Winter ferries", at: 20, by: people.ben }); await wait(); });
    expect(finds()).toEqual(["Winter ferries"]);
    expect(root.querySelector(".tn-finds .ho")?.textContent).toBe("From Ben · ferries.example");
    await press("Got it: The winter ferry timetable");
    expect([...entries.keys()].filter((k) => /^[ab]:/.test(k))).toEqual([]);
    await press("Add to the reading list…");
    expect(need(dialog()).textContent).toContain("https://ferries.example/winter");
  });

  it("offers a teammate their own open tabs that may be it, never a private one, and shares only the one they press Share on", async () => {
    await open("w", { url: "https://ferries.example/winter?token=abc", title: "Winter ferries" });
    await open("p", { url: "https://ferries.example/private", title: "Ferry timetable", private: true });
    write("u_ben", "a:ferry", bensWant());
    await list();
    const before = entries.size;
    await press("Share a page for: The winter ferry timetable");
    const d = need(dialog());
    expect(d.textContent).toContain("Ben is looking for it");
    expect([...d.querySelectorAll(".tn-tabs .ti")].map((x) => x.textContent)).toEqual(["Winter ferries"]);
    // Written a letter at a time, the start of an address is not one yet.
    await type(d.querySelector("input"), "https://");
    await press("Share", d);
    expect(d.textContent).toContain("That is not the address of a web page.");
    await type(d.querySelector("input"), "http://localhost:3000/");
    await press("Share", d);
    expect(d.textContent).toContain("Only this computer can open that page.");
    await type(d.querySelector("input"), "ferries");
    await press("Share", d);
    expect(d.textContent).toContain("That is not the address of a web page.");
    expect(entries.size).toBe(before);
    await act(async () => { need(d.querySelector<HTMLElement>(".tn-tabs button")).click(); await wait(); });
    expect(d.textContent).toContain("Sign-in details were taken out of this address");
    await press("Share", d);
    expect(dialog()).toBeNull();
    expect(need([...entries].at(-1))[1].value).toEqual({ v: 1, url: "https://ferries.example/winter", title: "Winter ferries", at: expect.any(Number), by: people.asha });
    expect(toast).toHaveBeenLastCalledWith("Shared with Ben and the team.");
    expect(finds()).toEqual(["Winter ferries"]);
    await press("Take back Winter ferries");
    expect(finds()).toEqual([]);
    // Somebody else's ask goes only after a question.
    await press("Take “The winter ferry timetable” off for everyone");
    await press("Keep it", need(dialog()));
    expect(wants()).toHaveLength(1);
    await press("Take “The winter ferry timetable” off for everyone");
    await press("Take off", need(dialog()));
    expect(wants()).toEqual([]);
  });

  it("is told of on the new tab page until the list was seen", async () => {
    write("u_ben", "a:boats", bensWant());
    await open("n", { url: "mini://newtab" });
    expect(root.textContent).toContain("Ben is looking for “The winter ferry timetable”");
    await list();
    await open("n2", { url: "mini://newtab" });
    expect(root.textContent).not.toContain("is looking for");
  });

  it("takes what was searched for in vain, and is only read by somebody who may only look", async () => {
    write("u_ben", "a:ferry", bensWant());
    for (let i = 0; i < 9; i++) write("u_ben", `p:page${i}`, bens({ url: `https://tides.example/${i}`, title: `Tides ${i}` }));
    await list();
    await type(root.querySelector('input[type="search"], .lff input'), "harbour map");
    await press("Ask the team for it…");
    expect(need(dialog()).querySelector("textarea")?.value).toBe("harbour map");
    await press("Cancel", need(dialog()));
    await toScope(personal); await toScope(scopeOf("viewer"));
    await list();
    expect(wants()).toEqual(["The winter ferry timetable"]);
    expect([...root.querySelectorAll("button")].map((x) => x.textContent).filter((x) => /Ask|I have it/.test(x ?? ""))).toEqual([]);
  });
});
