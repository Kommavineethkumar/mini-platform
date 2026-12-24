// A tab group the team shares, from the group's menu to the shared room and back: what is sent and what never is, a teammate's group
// opened here and keeping step, and stopping.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, type CollabEntry, type CollabRole, type CollabScope } from "@mini/types";
import { NO_SHARED_INFO } from "@mini/types/sharedItem";

vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));

import "./ui/TeamGroupDialog";
import { Main } from "./ui/Main";
import { ready as init, mini } from "./mini";
import { activeTab, boot, dispatch, tabs } from "./state";
import { owners } from "./pages";
import { teamPagesProblem, type TeamEntry } from "./core/teamPages";
import { teamGroupProblem, type TeamGroup, type TeamGroupPage } from "./core/teamGroups";
import { shareGroupRows, teamGroupAsk } from "./teamGroups";
import { laterSide, teamGroups } from "./teamPages";

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const need = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`Expected ${what} to exist.`); return v; };
type Handler = Parameters<typeof mini.handle>[1];
const handlers = new Map<string, Handler>();
const originalUi = mini.ui;
let root: HTMLElement;
let spies: { mockRestore(): void }[] = [];
let toast: ReturnType<typeof vi.fn>;

type Entry = TeamEntry | TeamGroup | TeamGroupPage;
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
        const group = teamGroupProblem(id, value), problem = group === undefined ? teamPagesProblem(id, value) : group;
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
