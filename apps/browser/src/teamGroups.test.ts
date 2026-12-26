// A tab group the team shares, from the group's menu to the shared room and back: what is sent and what never is, a teammate's group
// opened here and keeping step, and stopping.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, type CollabEntry, type CollabRole, type CollabScope } from "@mini/types";
import { NO_SHARED_INFO } from "@mini/types/sharedItem";

vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));

import "./ui/TeamGroupDialog";
import "./ui/TeamPageDialog";
import { Main } from "./ui/Main";
import { ready as init, mini } from "./mini";
import { activeTab, boot, dispatch, tabs } from "./state";
import { owners } from "./pages";
import { teamPagesProblem, type TeamEntry } from "./core/teamPages";
import { teamGroupProblem, type TeamGroup, type TeamGroupPage } from "./core/teamGroups";
import { teamPickProblem, type TeamChoice, type TeamPicked } from "./core/teamPicks";
import { shareGroupRows, teamGroupAsk } from "./teamGroups";
import { pickLabel, pickTab } from "./teamPicks";
import { KEEP_WALK, askKeepWalk, showedPage, walkOver, walkToKeep } from "./walkthroughShown";
import { askTeamPage, laterSide, openTeamPages, teamGroups } from "./teamPages";

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const need = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
type Handler = Parameters<typeof mini.handle>[1];
const handlers = new Map<string, Handler>();
const originalUi = mini.ui;
let root: HTMLElement;
let spies: { mockRestore(): void }[] = [];
let toast: ReturnType<typeof vi.fn>;

type Entry = TeamEntry | TeamGroup | TeamGroupPage | TeamPicked | TeamChoice;
let entries: Map<string, CollabEntry<Entry>>;
let listeners: Set<() => void>;
let seq = 0, failAfter = Infinity;
let scope: CollabScope;
const people = { asha: { id: "u_asha", name: "Asha" }, ben: { id: "u_ben", name: "Ben" } };
const scopeOf = (role: CollabRole = "member"): CollabScope => ({ kind: "workspace", key: "w:acc/org/ws", workspaceId: "ws", label: { workspace: "Harbour" }, role, capabilities: capabilitiesFor(role, "workspace"), self: people.asha });
const tell = () => { for (const l of [...listeners]) l(); };
const write = (by: string, id: string, value: Entry) => { entries.set(id, { id, value: structuredClone(value), by, seq: ++seq, at: seq }); tell(); };
const collab = {
  scope: () => scope, onScope: () => () => {},
  room: async () => {
    const at = scope;
    return {
      scope: at, readOnly: !at.capabilities.canWrite, status: "live",
      get: (id: string) => entries.get(id), entries: () => [...entries.values()],
      update: async (id: string, value: Entry) => {
        const picked = teamPickProblem(id, value), group = picked === undefined ? teamGroupProblem(id, value) : picked, problem = group === undefined ? teamPagesProblem(id, value) : group;
        if (problem) throw new Error(problem);
        if (failAfter-- <= 0) throw Object.assign(new Error("offline"), { collabCode: "collab_offline" });
        write(need(at.self).id, id, value);
      },
      remove: async (id: string) => { entries.delete(id); tell(); },
      subscribe: (ev: string, cb: () => void) => { if (ev === "change") listeners.add(cb); return () => { listeners.delete(cb); }; },
      close: () => {},
    };
  },
};
const show = vi.fn();
const shared = { show, onOpen: () => () => {}, discuss: vi.fn(), handOver: vi.fn(), info: () => NO_SHARED_INFO, onInfo: () => () => {} };
const install = (key: string, value: unknown) => Object.defineProperty(mini, key, { value, configurable: true });

const open = (id: string, extra: Record<string, unknown> = {}) => dispatch({ type: "open", id, url: `https://${id}.example/story`, title: `Story ${id}`, now: Date.now(), ...extra } as Parameters<typeof dispatch>[0]);
const trip = async () => act(async () => {
  await dispatch({ type: "createGroup", id: "gtrip", name: "Trip", tabId: "a" });
  await open("s", { group: "gtrip", url: "https://me:pw@s.example/plan?id=7&access_token=abc", title: "The plan" });
  await open("h", { group: "gtrip", url: "mini://history", title: "History" });
  await wait();
});
const bens = async (pages: [string, string][], group = "gben1") => act(async () => {
  for (const [id, site] of pages) write("u_ben", `t:${group}:${id}`, { v: 1, url: `https://${site}.example/`, title: `Page ${id}`, at: seq + 1, by: people.ben });
  if (!entries.has(`g:${group}`)) write("u_ben", `g:${group}`, { v: 1, name: "Ferries", at: Date.now() - 1_000, by: people.ben } satisfies TeamGroup);
  await wait();
});
const share = async (id = "a") => act(async () => { await need(handlers.get("sidebar.action"))({ id, action: "shareGroup" } as never, {} as never); await wait(); });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const button = (label: string, within: ParentNode = document) => need([...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), label);
const press = async (label: string, within?: ParentNode) => { await act(async () => { const b = button(label, within); b.focus(); b.click(); await wait(); }); };
const list = async () => { await act(async () => { await open("l", { url: "mini://readlater" }); await wait(); }); await press("Team"); };
const inGroup = (g: string) => tabs.value.tabs.filter((t) => t.group === g);
const offered = (id: string) => shareGroupRows.value.get(tabs.value.tabs.find((t) => t.id === id)?.group ?? "");

beforeEach(async () => {
  handlers.clear(); entries = new Map(); listeners = new Set(); scope = scopeOf(); failAfter = Infinity; laterSide.value = "mine"; teamGroupAsk.value = null; show.mockClear();
  install("collab", collab); install("shared", shared);
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const), ...tabs.peek().groups.map((g) => ({ type: "removeGroup", id: g.id }) as const));
  owners.value = {};
  toast = vi.fn();
  const handle = mini.handle.bind(mini);
  spies = [vi.spyOn(mini, "handle").mockImplementation((name: string, fn: Handler) => { handlers.set(name, fn); return handle(name, fn); })];
  Object.defineProperty(mini, "ui", { value: new Proxy(originalUi, { get: (t, f) => (f === "toast" || f === "toastError" ? toast : Reflect.get(t, f)) }) });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Main, {}), root); await wait(); });
  await act(async () => { await open("a"); await wait(); });
});
afterEach(() => { render(null, root); root.remove(); for (const s of spies) s.mockRestore(); Object.defineProperty(mini, "ui", { value: originalUi }); document.body.innerHTML = ""; });

describe("sharing a group", () => {
  it("lists what goes, sends nothing until Share, and then sends that", async () => {
    await trip();
    expect(offered("a")).toBe("Share group with the team…");
    await share();
    const d = need(dialog());
    expect(d.textContent).toContain("Everyone in Harbour sees these pages.");
    expect(d.textContent).toContain("https://s.example/plan?id=7");
    expect(d.textContent).not.toContain("abc");
    expect(d.textContent).toContain("Sign-in details taken out");
    expect(d.textContent).toContain("One tab is left out");
    expect(entries.size).toBe(0);
    await press("Share 2 pages", d);
    expect(dialog()).toBeNull();
    expect(teamGroups.value).toMatchObject([{ id: "gtrip", name: "Trip", mine: true, pages: [{ url: "https://a.example/story" }, { url: "https://s.example/plan?id=7" }] }]);
    expect(JSON.stringify([...entries.values()])).not.toMatch(/abc|pw@|history/i);
    expect(toast).toHaveBeenLastCalledWith("Shared “Trip” with the team.");
    expect(inGroup("gtrip")).toHaveLength(3);
    expect(show.mock.calls.every(([x]) => x === null)).toBe(true);
  });

  it("never tells the team where the group's links came from, or which tab was opened for which", async () => {
    await trip();
    const from = { appId: "dev.mini.notes", view: "main", params: { noteId: "n_private" }, title: "Surprise for Ben", pages: { k1: "a" } };
    await act(async () => { await dispatch({ type: "setGroupFrom", id: "gtrip", from }); await wait(); });
    await share();
    expect(need(dialog()).textContent).not.toContain("Surprise");
    await press("Share 2 pages", dialog() ?? undefined);
    await act(async () => { await open("later", { group: "gtrip" }); await wait(); });
    await share();
    await press("Share 1 page", dialog() ?? undefined);
    expect(entries.size).toBe(4);
    for (const e of entries.values()) expect(Object.keys(e.value).sort()).toEqual(e.id.startsWith("g:") ? ["at", "by", "name", "v"] : ["at", "by", "title", "url", "v"]);
    expect(JSON.stringify([...entries.values()])).not.toMatch(/n_private|Surprise|dev\.mini\.notes|"from"|"pages"/);
    expect(tabs.value.groups.find((g) => g.id === "gtrip")).toMatchObject({ team: expect.any(Array), from });
  });

  it("leaves out what is unticked, and keeps a page opened later to the person until they share it", async () => {
    await trip();
    await share();
    await act(async () => { need(need(dialog()).querySelector<HTMLInputElement>('input[type="checkbox"]')).click(); await wait(); });
    await press("Share 1 page");
    expect(teamGroups.value[0]?.pages.map((p) => p.url)).toEqual(["https://s.example/plan?id=7"]);
    await act(async () => { await open("later", { group: "gtrip" }); await wait(); });
    expect(teamGroups.value[0]?.pages).toHaveLength(1);
    expect(offered("a")).toBe("Share 2 more with the team…");
  });

  it("does not tick a page whose address may let anyone in, or that opens only on this network", async () => {
    await act(async () => {
      await dispatch({ type: "createGroup", id: "gtrip", name: "Trip", tabId: "a" });
      await open("k", { group: "gtrip", url: "https://k.example/d/9f8Kq2LmX7wPzR4tVb6NcY1sHj3Dg5Ae" });
      await open("n", { group: "gtrip", url: "http://192.168.1.20/printer" });
      await wait();
    });
    await share();
    expect([...need(dialog()).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map((x) => x.checked)).toEqual([true, false, false]);
    expect(need(dialog()).textContent).toContain("may open for anyone who has the address");
  });

  it("takes back what went when the rest did not, and says so in the dialog", async () => {
    await trip();
    await share();
    failAfter = 1;
    await press("Share 2 pages");
    expect(need(dialog()).textContent).toContain("The group was not shared.");
    expect(entries.size).toBe(0);
    expect(tabs.value.groups.find((g) => g.id === "gtrip")?.team).toBeUndefined();
  });

  it("is not offered for an ungrouped tab, an agent's group, or somebody who may only look", async () => {
    expect(offered("a")).toBeUndefined();
    await trip();
    await act(async () => { await dispatch({ type: "createGroup", id: "gagent", name: "Agent", tabId: "" }); await open("ag", { agent: true, group: "gagent", activate: false }); await wait(); });
    expect(shareGroupRows.value.has("gagent")).toBe(false);
    expect(shareGroupRows.value.has("gtrip")).toBe(true);
  });
});

describe("a teammate's group", () => {
  it("is listed with who, how many and its pages, and opens as a group of sleeping tabs that keeps step", async () => {
    await bens([["pg01", "one"], ["pg02", "two"]]);
    await list();
    const item = need(root.querySelector(".tg-item"));
    expect(item.querySelector(".lnk")?.textContent).toBe("FerriesBen, today · 2 pages");
    expect(root.textContent).not.toContain("Nothing for the team to read yet");
    await act(async () => { need(item.querySelector<HTMLElement>(".lnk")).click(); await wait(); });
    expect(item.querySelector(".lnk")?.getAttribute("aria-expanded")).toBe("true");
    expect([...item.querySelectorAll(".tg-pages .ti")].map((e) => e.textContent)).toEqual(["Page pg01", "Page pg02"]);
    expect([...item.querySelectorAll("button")].some((b) => /Stop sharing|Remove/.test(b.textContent + (b.getAttribute("aria-label") ?? "")))).toBe(false);
    await press("Open Ferries as a tab group");
    expect(inGroup("gben1").map((t) => t.url)).toEqual(["https://one.example/", "https://two.example/"]);
    expect(activeTab.value?.url).toBe("https://one.example/");
    expect(inGroup("gben1")[1]?.sleeping).toBe(true);
    const front = activeTab.value?.id;
    await bens([["pg03", "three"]]);
    expect(inGroup("gben1").map((t) => t.url)).toContain("https://three.example/");
    expect(activeTab.value?.id).toBe(front);
    expect(toast).toHaveBeenLastCalledWith("Ben added “Page pg03” to Ferries.");
    // Opening tells the team nothing.
    expect([...entries.values()].every((e) => e.by === "u_ben")).toBe(true);
  });

  it("is told once on the new tab page, until the list was looked at", async () => {
    await bens([["pg01", "one"]], "gnews1");
    await act(async () => { await open("n", { url: "mini://newtab" }); await wait(); });
    expect(root.textContent).toContain("Ben shared the tab group “Ferries”");
    await act(async () => { need([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes("Ben shared the tab group"))).click(); await wait(); });
    expect(root.querySelector(".tg-item")).not.toBeNull();
    await act(async () => { await open("n2", { url: "mini://newtab" }); await wait(); });
    expect(root.textContent).not.toContain("Ben shared the tab group");
  });

  it("adds nothing to a person who has not opened it", async () => {
    await bens([["pg01", "one"]]);
    expect(tabs.value.groups.some((g) => g.id === "gben1")).toBe(false);
    expect(tabs.value.tabs.some((t) => t.url.includes("one.example"))).toBe(false);
  });

  it("keeps the tabs open when it is no longer shared", async () => {
    await bens([["pg01", "one"]]);
    await list();
    await press("Open Ferries as a tab group");
    await act(async () => { for (const id of [...entries.keys()]) entries.delete(id); tell(); await wait(); });
    expect(inGroup("gben1")).toHaveLength(1);
  });

  it("marks what teammates added to a group since the person last looked into it, and says so on a new tab until the list was seen", async () => {
    await bens([["pg01", "one"], ["pg02", "two"]], "gmark1");
    await list();
    const row = () => need([...document.querySelectorAll<HTMLElement>(".tg-item")].find((x) => x.textContent?.includes("Ferries")), "the group");
    expect(row().textContent).not.toContain("new");
    await act(async () => { await open("away"); await wait(); });
    await bens([["pg03", "three"], ["pg04", "four"]], "gmark1");
    await act(async () => { await open("n", { url: "mini://newtab" }); await wait(); });
    expect(root.textContent).toContain("Ben added 2 pages to “Ferries”");
    await dispatch({ type: "activate", id: "l", now: Date.now() } as never); await act(async () => { await wait(); });
    expect(row().textContent).toContain("2 new · Ben");
    await act(async () => { need(row().querySelector<HTMLButtonElement>(".lnk")).click(); await wait(); });
    const marked = () => [...row().querySelectorAll(".tg-lnk")].filter((x) => x.querySelector(".tg-new")).map((x) => x.querySelector(".ti")?.textContent);
    expect(marked()).toEqual(["Page pg03", "Page pg04"]);
    // One that comes while the group stands open is marked with them.
    await bens([["pg05", "five"]], "gmark1");
    expect(marked()).toEqual(["Page pg03", "Page pg04", "Page pg05"]);
    await act(async () => { need(row().querySelector<HTMLButtonElement>(".lnk")).click(); await wait(); });
    expect(row().textContent).not.toContain("new");
    await act(async () => { await open("n2", { url: "mini://newtab" }); await wait(); });
    expect(root.textContent).not.toContain("added");
  });
  it("folds a group open and shut from its arrow as well", async () => {
    await bens([["pg01", "one"]], "garrow1");
    await list();
    const arrow = () => act(async () => { need(document.querySelector<HTMLElement>(".tg-fold")).click(); await wait(); });
    await arrow();
    expect(document.querySelectorAll(".tg-lnk")).toHaveLength(1);
    await arrow();
    expect(document.querySelectorAll(".tg-lnk")).toHaveLength(0);
  });
  it("counts a page as seen when it comes to the group among the tabs here", async () => {
    await bens([["pg01", "one"]], "gmark2");
    await list();
    await press("Open Ferries as a tab group");
    await bens([["pg02", "two"]], "gmark2");
    await dispatch({ type: "activate", id: "l", now: Date.now() } as never); await act(async () => { await wait(); });
    expect(document.querySelector(".tg-item .tg-new")).toBeNull();
  });
});

describe("the sharer", () => {
  it("removes one page, and stops sharing after a question, with every tab kept", async () => {
    await trip();
    await share();
    await press("Share 2 pages");
    await list();
    await act(async () => { need(root.querySelector<HTMLElement>(".tg-item .lnk")).click(); await wait(); });
    await press("Remove The plan for everyone");
    expect(teamGroups.value[0]?.pages).toHaveLength(1);
    await press("Stop sharing…");
    expect(need(dialog()).textContent).toContain("Everyone keeps the tabs they have open.");
    await press("Stop sharing", need(dialog()));
    expect(entries.size).toBe(0);
    expect(inGroup("gtrip")).toHaveLength(3);
    expect(tabs.value.groups.find((g) => g.id === "gtrip")?.team).toBeUndefined();
    expect(offered("a")).toBe("Share group with the team…");
  });
});

describe("the pages of a walkthrough", () => {
  const walk = { room: "walkthrough-1", title: "Harbour tour", scopeKey: "w:acc/org/ws" };
  const show = (seq: number, site: string, highlight?: string) => showedPage(walk, { seq, url: `https://${site}.example/`, title: `Page ${site}`, at: seq, ...(highlight ? { highlight } : {}) });

  it("go to the team only from the dialog, with the words shown, and into no tab group here", async () => {
    show(1, "one", "The ferry leaves at nine");
    show(2, "two");
    walkOver("walkthrough-9");
    expect(toast).not.toHaveBeenCalled();
    walkOver(walk.room);
    expect(toast).toHaveBeenLastCalledWith("The walkthrough is over. You showed 2 pages.", KEEP_WALK);
    expect(entries.size).toBe(0);
    await act(async () => { askKeepWalk(); await wait(); });
    const d = need(dialog());
    expect(d.textContent).toContain("Keep the walkthrough for the team");
    expect(d.textContent).toContain("“The ferry leaves at nine”");
    expect(entries.size).toBe(0);
    await press("Share 2 pages", d);
    expect(dialog()).toBeNull();
    expect(teamGroups.value).toMatchObject([{ name: "Harbour tour", mine: true, pages: [{ url: "https://one.example/", quote: "The ferry leaves at nine" }, { url: "https://two.example/" }] }]);
    expect(tabs.value.groups).toEqual([]);
    // Kept once: the offer goes with it.
    expect(walkToKeep.value).toBeNull();
    await list();
    await act(async () => { need(root.querySelector<HTMLElement>(".tg-item .lnk")).click(); await wait(); });
    expect(root.querySelector(".tg-quote")?.textContent).toBe("“The ferry leaves at nine”");
  });

  it("stay offered when the dialog is closed or the team could not be reached, and are not kept from another project", async () => {
    showedPage({ ...walk, scopeKey: "p:another" }, { seq: 1, url: "https://x.example/", title: "X", at: 1 });
    expect(walkToKeep.value).toBeNull();
    show(1, "one");
    await act(async () => { askKeepWalk(); await wait(); });
    await press("Cancel");
    expect(walkToKeep.value).toEqual({ title: "Harbour tour", pages: 1 });
    failAfter = 0;
    await act(async () => { askKeepWalk(); await wait(); });
    await press("Share 1 page");
    expect(need(dialog()).textContent).toContain("The group was not shared.");
    expect(walkToKeep.value).toEqual({ title: "Harbour tour", pages: 1 });
  });
});

describe("choosing between the pages", () => {
  const item = (name: string) => need([...root.querySelectorAll<HTMLElement>(".tg-pages li")].find((x) => x.textContent?.includes(name)), name);
  const line = () => need(root.querySelector<HTMLElement>(".tg-item .ho")).textContent;
  const openRow = async () => { await list(); await act(async () => { need(root.querySelector<HTMLElement>(".tg-item .lnk")).click(); await wait(); }); };
  const star = (page: string) => button(`Pick Page ${page}`);

  it("shows who picked what, and marks the page somebody chose until it is undone", async () => {
    await bens([["one1", "one"], ["two2", "two"]]);
    await openRow();
    expect(star("one1").getAttribute("aria-pressed")).toBe("false");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Choose")).toBe(false);
    await act(async () => { write("u_ben", "k:u_ben", { v: 1, picks: ["gben1:two2"], by: people.ben }); await wait(); });
    expect(item("Page two2").textContent).toContain("Picked by Ben");
    await press("Pick Page two2");
    expect(entries.get("k:u_asha")).toMatchObject({ by: "u_asha", value: { picks: ["gben1:two2"] } });
    expect(star("two2").getAttribute("aria-pressed")).toBe("true");
    expect(item("Page two2").textContent).toContain("Picked by you and Ben");
    expect(line()).toContain("2 picks");
    await press("Choose Page two2 for the team");
    expect(entries.get("c:gben1")).toMatchObject({ by: "u_asha", value: { page: "two2" } });
    expect(item("Page two2").textContent).toContain("Chosen by you");
    expect(line()).toContain("Chosen: Page two2");
    await press("Undo choosing Page two2");
    expect(entries.has("c:gben1")).toBe(false);
    expect(line()).toContain("2 picks");
  });

  it("keeps the keyboard in the row when undoing the choice of a page nobody picked", async () => {
    await bens([["one1", "one"]]);
    await act(async () => { write("u_ben", "c:gben1", { v: 1, page: "one1", at: 1, by: people.ben }); await wait(); });
    await openRow();
    expect(item("Page one1").textContent).toContain("Chosen by Ben");
    await press("Undo choosing Page one1");
    expect(document.activeElement).toBe(star("one1"));
  });

  it("says why when a pick was not saved, and leaves the star as it was", async () => {
    await bens([["one1", "one"]]);
    await openRow();
    failAfter = 0;
    await press("Pick Page one1");
    expect(root.querySelector('[role="alert"]')?.textContent).toMatch(/\S/);
    expect(star("one1").getAttribute("aria-pressed")).toBe("false");
  });

  it("shows the picks without the buttons to somebody who may only look", async () => {
    scope = scopeOf("viewer");
    await act(async () => { await openTeamPages(); await wait(); });
    await bens([["one1", "one"]]);
    await act(async () => { write("u_ben", "k:u_ben", { v: 1, picks: ["gben1:one1"], by: people.ben }); await wait(); });
    await openRow();
    expect(item("Page one1").textContent).toContain("Picked by Ben");
    expect(item("Page one1").querySelectorAll("button")).toHaveLength(1);
  });

  it("is offered on the page itself, only in the group that follows the team's, and never on a private tab", async () => {
    await bens([["one1", "one"]]);
    const at = () => tabs.value.tabs.find((t) => t.url.startsWith("https://one.example"));
    await act(async () => { await open("loose", { url: "https://one.example/" }); await wait(); });
    expect(pickLabel(at())).toBeUndefined();
    await act(async () => { await dispatch({ type: "close", id: "loose" }); await wait(); });
    await list();
    await press("Open Ferries as a tab group");
    const tab = need(at());
    expect(tab.group).toBe("gben1");
    expect(pickLabel(tab)).toBe("Pick this page for the team");
    expect(pickLabel({ ...tab, private: true })).toBeUndefined();
    await act(async () => { await pickTab(tab); await wait(); });
    expect(entries.get("k:u_asha")).toMatchObject({ value: { picks: ["gben1:one1"] } });
    expect(pickLabel(tab)).toBe("Take back your pick");
    expect(toast).toHaveBeenLastCalledWith("Picked for the team in Ferries.");
  });

  it("takes the choice away with a group that is no longer shared", async () => {
    await trip();
    await share();
    await press("Share 2 pages");
    const page = need(teamGroups.value[0]?.pages[0]);
    await act(async () => { write("u_ben", "c:gtrip", { v: 1, page: page.id, at: 1, by: people.ben }); await wait(); });
    await openRow();
    await press("Stop sharing…");
    await press("Stop sharing", need(dialog()));
    expect(entries.size).toBe(0);
  });
});

describe("adding one page to a group the team shares", () => {
  const ask = async (url = "https://fresh.example/plan", title = "The plan") => { await act(async () => { askTeamPage({ url, title }); await wait(); }); return need(dialog(), "the dialog"); };
  const pick = async (d: ParentNode, value: string) => act(async () => { const s = need(d.querySelector("select"), "the choice"); s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); await wait(); });
  const sent = () => [...entries.values()].filter((e) => e.by === "u_asha");

  it("puts it in the group that was picked, and not on the reading list", async () => {
    await bens([["pg01", "one"]], "gput1");
    const d = await ask("https://me:pw@fresh.example/plan?access_token=abc", "The plan");
    expect([...need(d.querySelector("select")).options].map((o) => o.textContent)).toEqual(["Team reading list", "Tab group: Ferries"]);
    expect(d.querySelector("textarea")).not.toBeNull();
    await pick(d, "gput1");
    expect(d.textContent).toContain("Ben shared it, with 1 page so far.");
    expect(d.querySelector("textarea")).toBeNull();
    expect(sent()).toEqual([]);
    await press("Add", d);
    expect(dialog()).toBeNull();
    expect(sent().map((e) => [e.id.slice(0, 8), e.value])).toEqual([["t:gput1:", { v: 1, url: "https://fresh.example/plan", title: "The plan", at: expect.any(Number), by: people.asha }]]);
    expect(toast).toHaveBeenLastCalledWith("Added to “Ferries”.");
    // It was in no group here, and stays so.
    expect(inGroup("gput1")).toEqual([]);
  });

  it("comes into the group here as well when the person has it open", async () => {
    await bens([["pg01", "one"]], "gput2");
    await list();
    await press("Open Ferries as a tab group");
    const d = await ask();
    await pick(d, "gput2");
    await press("Add", d);
    expect(inGroup("gput2").map((t) => t.url)).toEqual(["https://one.example/", "https://fresh.example/plan"]);
  });

  it("offers no group that has the page, and never makes one again that is gone", async () => {
    await bens([["pg01", "one"]], "gput3");
    expect((await ask("https://www.one.example")).querySelector("select")).toBeNull();
    await press("Cancel");
    const d = await ask();
    await pick(d, "gput3");
    await act(async () => { entries.delete("g:gput3"); tell(); await wait(); });
    await press("Add", d);
    expect(d.textContent).toContain("That tab group is no longer shared. Pick another.");
    expect(sent()).toEqual([]);
    await pick(d, "");
    expect(d.textContent).not.toContain("no longer shared");
    await press("Add", d);
    expect(sent()).toEqual([expect.objectContaining({ value: expect.objectContaining({ url: "https://fresh.example/plan" }) })]);
  });

  it("can put a page there that a teammate has on the reading list already", async () => {
    await bens([["pg01", "one"]], "gput4");
    await act(async () => { write("u_ben", "p:plan0001", { v: 1, url: "https://fresh.example/plan", title: "The plan", at: Date.now(), by: people.ben }); await wait(); });
    const d = await ask();
    expect(d.textContent).toContain("Already on the team reading list");
    await press("Add to a shared tab group…", d);
    const now = need(dialog(), "the dialog");
    expect(now.textContent).toContain("Ben shared it, with 1 page so far.");
    await press("Add", now);
    expect(sent().map((e) => e.id.slice(0, 8))).toEqual(["t:gput4:"]);
  });
});
