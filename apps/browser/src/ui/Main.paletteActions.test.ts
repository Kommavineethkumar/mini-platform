// Command bar actions for Close unpinned tabs, Tidy inactive tabs, Mute or unmute this site, Copy page link as Markdown and Reopen
// closed tabs (manifest-actions). They are
// manifest actions answered by the Browser view (ui/Main.tsx through paletteActions.ts), so the command bar finds them. They run
// the same code as the menu rows (Undo and Bring back toasts included), and only the person may run them.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { MiniApiError, type UiHandlerCtx } from "@mini/sdk";

vi.mock("../mini", async (orig) => ({ ...(await orig<typeof import("../mini")>()), standalone: false }));
const addFromPage = vi.hoisted(() => vi.fn(async (_tab: string) => {}));
vi.mock("../offersOpen", async (orig) => ({ ...(await orig<typeof import("../offersOpen")>()), addFromPage }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { boot, bookmarks, dispatch, settings, tabs } from "../state";
import { toasts } from "../live";
import { visible } from "../pages";
import { siteMutes } from "../siteMute";
import { readLater } from "../readLater";
import { AGENT_ACTION_NAMES } from "../agent";
import { lookForSchedule } from "../pageDates";
import { PALETTE_ACTION_IDS } from "../paletteActions";
import { closedTabsOn } from "../closedTabsLab";
import { isApplePlatform } from "@mini/kit";
import { openLinksLab } from "@mini/kit/src/openLinksLab";
import { KV } from "../core/types";
import type { TabAction } from "../core/tabs";
import { teamAsk, teamPagesStatus, teamPlace } from "../teamPages";
import { teamLinkAsk } from "../teamLinks";
import { teamOldAsk } from "../teamOld";
import { teamSiteAsk } from "../teamSites";
import { teamWatchAsk } from "../teamWatches";
import manifest from "../../manifest.json";

const IDS = {
  close: "browser.tabs.closeUnpinned.v1", tidy: "browser.tabs.tidy.v1", mute: "browser.site.mute.v1", agentsRead: "browser.page.agentsRead.v1",
  markdown: "browser.page.copyMarkdownLink.v1", reopen: "browser.tabs.reopenAll.v1",
  recent: "browser.tabs.recent.v1", bookmarkAll: "browser.tabs.bookmarkAll.v1", bookmarkGroup: "browser.tabs.bookmarkGroup.v1",
  backToPin: "browser.tabs.backToPin.v1", newInGroup: "browser.tabs.newInGroup.v1", media: "browser.media.control.v1", readLater: "browser.page.readLater.v1", readGroupLater: "browser.tabs.readGroupLater.v1", translate: "browser.page.translate.v1", compare: "browser.tabs.compare.v1", groupBack: "browser.tabs.groupBack.v1", pageSet: "browser.tabs.pageSet.v1", laterReady: "browser.readLater.ask.v1", readAloud: "browser.page.readAloud.v1", offers: "browser.page.use.v1", takeNotes: "browser.page.takeNotes.v1", videoNotes: "browser.video.notes.v1",
  sendTeammate: "browser.page.sendTeammate.v1", teamAdd: "browser.page.teamAdd.v1", teamWatch: "browser.page.teamWatch.v1", teamLink: "browser.page.teamLink.v1",
  outOfDate: "browser.page.outOfDate.v1", teamNote: "browser.site.teamNote.v1",
  pointOut: "browser.page.pointOut.v1", watch: "browser.page.watch.v1", watched: "browser.watched.open.v1", pageData: "browser.page.data.v1", siteData: "browser.sitedata.open.v1", pageApi: "browser.page.api.v1", siteApis: "browser.siteapi.open.v1",
} as const;
const DAY = 86_400_000;
type Handler = (input: unknown, ctx?: UiHandlerCtx) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const commandListeners = new Set<(c: { name: string; args?: unknown }) => void>();
const originalUi = mini.ui;
let root: HTMLElement;
let restore: Array<{ mockRestore(): void }> = [];
let toast: ReturnType<typeof vi.fn>;
let toastError: ReturnType<typeof vi.fn>;

const settle = (ms = 80) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const user = { kind: "user" } as UiHandlerCtx["actor"];
const ctxOf = (actor: unknown, extra: Record<string, unknown> = {}) => ({ actor, ...extra }) as unknown as UiHandlerCtx;
const run = async (id: string, ctx?: UiHandlerCtx) => {
  const fn = handlers.get(id);
  if (!fn) throw new Error(`No handler for ${id}`);
  let out: unknown;
  await act(async () => { out = await fn({}, ctx); });
  return out;
};
const refusal = async (id: string, ctx?: UiHandlerCtx) => {
  try { await run(id, ctx); } catch (err) { return err as MiniApiError; }
  throw new Error(`${id} did not refuse`);
};
const open = (id: string, extra: Record<string, unknown> = {}) =>
  dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: Date.now(), ...extra } as TabAction);
/** Start from these tabs only (the first one opened ends up in front unless a later one is activated). */
const fresh = async (...makers: Array<() => Promise<unknown>>) => {
  await dispatch({ type: "replace", state: { tabs: [], groups: [], activeId: null, rev: tabs.peek().rev } });
  for (const make of makers) await make();
  await settle(20);
  // The view opens a blank tab of its own when it finds no tabs; take it out so only the tabs named here are open.
  const now = tabs.peek(), kept = now.tabs.filter((t) => !t.id.startsWith("t_"));
  if (kept.length === now.tabs.length) return;
  await dispatch({ type: "replace", state: { ...now, tabs: kept, activeId: kept.some((t) => t.id === now.activeId) ? now.activeId : kept[0]?.id ?? null } });
};
/** The tabs these tests opened (the view's own blank tab, whose id starts with "t_", is left out). */
/** No tab at all. The view keeps one open while it is shown, so hide it first (a hidden view never invents tabs). */
const noTabs = async () => { visible.value = false; await dispatch({ type: "replace", state: { tabs: [], groups: [], activeId: null, rev: tabs.peek().rev } }); };
const front = (id: string) => dispatch({ type: "activate", id, now: Date.now() });
const openIds = () => tabs.peek().tabs.map((t) => t.id).filter((id) => !id.startsWith("t_")).sort();
const said = () => toast.mock.calls.map((c) => String(c[0]));
const toastText = () => [...said(), ...toastError.mock.calls.map((c) => String(c[0])), ...toasts.value.map((t) => t.text)].join("\n");
const setDays = (tidyAfterDays: number) => { settings.value = { ...settings.value, tidyAfterDays }; };

beforeEach(async () => {
  handlers.clear(); commandListeners.clear(); toasts.value = []; siteMutes.value = {};
  await init(); await boot({ wipePrivate: false });
  toast = vi.fn(); toastError = vi.fn();
  const handle = mini.handle.bind(mini);
  restore = [
    vi.spyOn(mini, "handle").mockImplementation((name: string, fn: (input: never, ctx: UiHandlerCtx) => unknown) => { handlers.set(name, fn as unknown as Handler); return handle(name, fn); }),
    vi.spyOn(mini, "on").mockImplementation(((ev: string, fn: (c: { name: string; args?: unknown }) => void) => {
      if (ev !== "command") return () => {};
      commandListeners.add(fn);
      return () => { commandListeners.delete(fn); };
    }) as never),
  ];
  Object.defineProperty(mini, "ui", { value: new Proxy(originalUi, { get: (target, field) => field === "toast" ? toast : field === "toastError" ? toastError : Reflect.get(target, field) }) });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 60)); });
  setDays(0);
});
afterEach(() => { visible.value = true; render(null, root); root.remove(); for (const r of restore) r.mockRestore(); Object.defineProperty(mini, "ui", { value: originalUi }); document.body.innerHTML = ""; toasts.value = []; });

describe("the manifest and the registration", () => {
  type Entry = { id: string; title: string; description: string; handler: string; sideEffect: string; input: unknown; output: { properties: unknown }; preview: { kind: string; template: string } };
  const actions = (manifest as unknown as { actions: Entry[] }).actions;
  const entry = (id: string) => actions.find((a) => a.id === id);

  it("every id in PALETTE_ACTION_IDS is in the manifest with handler \"ui\" and has a registered handler", () => {
    expect([...PALETTE_ACTION_IDS].sort()).toEqual(Object.values(IDS).sort());
    for (const id of PALETTE_ACTION_IDS) {
      expect(entry(id)?.handler, id).toBe("ui");
      expect(handlers.has(id), id).toBe(true);
    }
  });

  it("the literal list in automation.test.ts equals PALETTE_ACTION_IDS, and none of them is an assistant action", () => {
    const source = readFileSync("src/automation.test.ts", "utf8");
    const line = source.split("\n").find((l) => l.includes("const palette = ")) ?? "";
    expect([...line.matchAll(/"(browser\.[a-zA-Z.]+\.v1)"/g)].map((m) => m[1]).sort()).toEqual([...PALETTE_ACTION_IDS].sort());
    for (const id of PALETTE_ACTION_IDS) expect(AGENT_ACTION_NAMES as readonly string[], id).not.toContain(id);
  });

  it("the entries use plain words, take no input, and carry the right side effects", () => {
    expect(entry(IDS.close)?.title).toBe("Close unpinned tabs");
    expect(entry(IDS.tidy)?.title).toBe("Tidy inactive tabs");
    expect(entry(IDS.mute)?.title).toBe("Mute or unmute this site");
    expect(entry(IDS.markdown)?.title).toBe("Copy page link as Markdown");
    expect(entry(IDS.reopen)?.title).toBe("Reopen closed tabs");
    expect(entry(IDS.recent)?.title).toBe("Switch to your last tab");
    for (const id of PALETTE_ACTION_IDS) {
      const a = entry(id);
      if (!a) throw new Error(`${id} is not in the manifest`);
      expect(a.input).toEqual({ type: "object", properties: {} });
      expect(a.preview.kind).toBe("text");
      expect(String(a.preview.template).length).toBeLessThanOrEqual(160);
      expect(String(a.preview.template)).not.toMatch(/[{}<>]/);
    }
    expect(entry(IDS.close)?.sideEffect).toBe("destructive");
    expect(entry(IDS.tidy)?.sideEffect).toBe("destructive");
    expect(entry(IDS.mute)?.sideEffect).toBe("local");
    // The empty message is how the command bar knows not to say "…: done." over what each of these shows for itself.
    for (const id of PALETTE_ACTION_IDS) expect(entry(id)?.output.properties, id).toMatchObject({ message: { type: "string", maxLength: 0 } });
    expect(entry(IDS.mute)?.output.properties).toEqual({ muted: { type: "boolean" }, message: { type: "string", maxLength: 0 } });
    expect(entry(IDS.agentsRead)?.sideEffect).toBe("local");
    expect(entry(IDS.readLater)?.title).toBe("Read page later");
    expect(entry(IDS.agentsRead)?.output.properties).toEqual({ readOnly: { type: "boolean" }, message: { type: "string", maxLength: 0 } });
    expect(entry(IDS.markdown)?.sideEffect).toBe("local");
    expect(entry(IDS.reopen)?.sideEffect).toBe("local");
    expect(entry(IDS.recent)?.sideEffect).toBe("local");
    // A page's text leaves for the person's model.
    expect(entry(IDS.translate)?.sideEffect).toBe("external");
    expect(entry(IDS.tidy)?.description).toContain("Count tabs as inactive after (days)");
    // Export is already a command bar action.
    expect(entry("browser.tabs.export.v1")?.handler).toBe("worker");
  });
});

describe("Translate page", () => {
  const labs = (on: boolean) => { settings.value = { ...settings.peek(), labsTranslate: on }; };
  afterEach(() => labs(false));
  it("is refused with the switch off, off the web, and on a private tab or the assistant's", async () => {
    const no = async () => (await refusal(IDS.translate, ctxOf(user))).message;
    await fresh(() => open("a"));
    expect(await no()).toBe("Turn on Translate a page in Labs first.");
    labs(true);
    await fresh(() => open("hush", { private: true })); expect(await no()).toBe("Mini never sends a private tab's text to a model.");
    await fresh(() => open("robot", { agent: true })); await front("robot"); expect(await no()).toContain("This tab is the assistant's.");
    await fresh(() => open("blank", { url: "mini://newtab" })); expect(await no()).toBe("Open a web page first.");
  });
  it("is refused to an assistant, another app and anything that runs in a task", async () => {
    await fresh(() => open("a")); labs(true);
    for (const c of [ctxOf({ kind: "agent" }), ctxOf({ kind: "app", app: "dev.x" }), ctxOf(user, { task: "t" })]) expect((await refusal(IDS.translate, c)).message).toBe("Only you can run this from the command bar.");
  });
  it("opens the translation's bar on the page in front", async () => {
    await fresh(() => open("a")); labs(true); await settle();
    await run(IDS.translate, ctxOf(user)); await settle(200);
    expect(root.querySelector('[aria-label="Translation of this page"]')).not.toBeNull();
    labs(false); await settle();
    expect(root.querySelector('[aria-label="Translation of this page"]')).toBeNull();
  });
});

describe("Close unpinned tabs", () => {
  it("closes three unpinned tabs, says so with Undo, and Undo brings them back", async () => {
    await fresh(() => open("a"), () => open("b"), () => open("c"));
    expect(await run(IDS.close, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(openIds().filter((id) => ["a", "b", "c"].includes(id))).toEqual([]);
    const note = toasts.value.find((t) => t.text.startsWith("Closed 3 tabs."));
    expect(note?.action?.label).toBe("Undo");
    await act(async () => { note?.action?.run(); await new Promise((r) => setTimeout(r, 150)); });
    expect(openIds()).toEqual(["a", "b", "c"]);
  });

  it("with one unpinned tab it refuses in a plain sentence and closes nothing", async () => {
    await fresh(() => open("solo"));
    const err = await refusal(IDS.close, ctxOf(user));
    expect(err).toBeInstanceOf(MiniApiError);
    expect(err).toMatchObject({ code: "conflict", message: "There aren't two unpinned tabs to close." });
    expect(openIds()).toEqual(["solo"]);
  });

  it("with a private tab in front it closes nothing, and every tab stays open", async () => {
    await fresh(() => open("a"), () => open("b"), () => open("hush", { private: true, title: "Secret plans" }));
    await front("hush");
    await refusal(IDS.close, ctxOf(user));
    expect(openIds()).toEqual(["a", "b", "hush"]);
    expect(toastText()).not.toContain("Secret plans");
  });

  it("never closes pinned tabs or the agent's tabs", async () => {
    await fresh(() => open("a"), () => open("b"), () => open("pin", { pinned: true }), () => open("bot", { agent: true }));
    await front("bot");
    await run(IDS.close, ctxOf(user));
    expect(openIds()).toEqual(["bot", "pin"]);
  });
});

describe("Tidy inactive tabs", () => {
  const idle = (id: string, days = 10) => () => open(id, { now: Date.now() - days * DAY, activate: false });

  it("with the setting off (the default) it says to turn it on, closes nothing and shows no \"Nothing to tidy.\"", async () => {
    await fresh(() => open("front"), idle("old"));
    setDays(0);
    const err = await refusal(IDS.tidy, ctxOf(user));
    expect(err).toMatchObject({ code: "conflict", message: "Turn on inactive tabs in Browser settings first." });
    expect(openIds()).toEqual(["front", "old"]);
    expect(said()).not.toContain("Nothing to tidy.");
  });

  it("closes the idle tabs through the sidebar path, and Bring back reopens them", async () => {
    await fresh(() => open("front"), idle("old1"), idle("old2", 12));
    setDays(7);
    expect(await run(IDS.tidy, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(openIds()).toEqual(["front"]);
    expect(toast).toHaveBeenCalledWith("Tidied 2 tabs.", "Bring back");
    await act(async () => { for (const fn of [...commandListeners]) fn({ name: "toast.action", args: { action: "Bring back" } }); await new Promise((r) => setTimeout(r, 150)); });
    expect(openIds()).toEqual(["front", "old1", "old2"]);
  });

  it("with the setting on and nothing idle it says \"Nothing to tidy.\" and resolves", async () => {
    await fresh(() => open("front"), idle("fresh", 1));
    setDays(7);
    expect(await run(IDS.tidy, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(said()).toContain("Nothing to tidy.");
    expect(openIds()).toEqual(["fresh", "front"]);
  });

  it("refuses a private tab and an agent tab in front, closing nothing", async () => {
    setDays(7);
    await fresh(() => open("old", { now: Date.now() - 10 * DAY }), () => open("hush", { private: true, title: "Secret plans" }));
    await front("hush");
    expect(await refusal(IDS.tidy, ctxOf(user))).toMatchObject({ code: "conflict", message: "Private tabs can't tidy other tabs." });
    await fresh(() => open("old", { now: Date.now() - 10 * DAY }), () => open("bot", { agent: true }));
    await front("bot");
    expect(await refusal(IDS.tidy, ctxOf(user))).toMatchObject({ code: "conflict", message: "Agent tabs can't tidy other tabs." });
    expect(openIds()).toEqual(["bot", "old"]);
    expect(toastText()).not.toContain("Secret plans");
  });

  it("with no tab open it says to open one", async () => {
    await noTabs();
    setDays(7);
    expect(await refusal(IDS.tidy, ctxOf(user))).toMatchObject({ code: "conflict", message: "Open a tab first." });
  });
});

describe("Let agents only read this page", () => {
  it("marks the page, then takes the mark off on the next run", async () => {
    await fresh(() => open("news"));
    expect(await run(IDS.agentsRead, ctxOf(user))).toEqual({ readOnly: true, message: "" });
    expect(toastText()).toContain("Agents can only read this page now.");
    expect(await run(IDS.agentsRead, ctxOf(user))).toEqual({ readOnly: false, message: "" });
  });

  it("refuses a private tab and a page that is not on the web", async () => {
    await fresh(() => open("hush", { private: true, title: "Secret plans" }));
    await front("hush");
    expect(await refusal(IDS.agentsRead, ctxOf(user))).toMatchObject({ code: "conflict" });
    await fresh(() => open("start", { url: "mini://newtab" }));
    expect(await refusal(IDS.agentsRead, ctxOf(user))).toMatchObject({ code: "conflict" });
  });
});

describe("Read page later", () => {
  it("saves the page in front and leaves its tab open", async () => {
    await fresh(() => open("news"));
    expect(await run(IDS.readLater, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(toastText()).toContain("Saved to Read later.");
    expect(readLater.peek().items.map((x) => x.url)).toEqual(["https://news.example/"]);
    expect(openIds()).toEqual(["news"]);
  });

  it("refuses a private tab, a page that is not on the web, and everyone but the person", async () => {
    await fresh(() => open("hush", { private: true, title: "Secret plans" }));
    await front("hush");
    const before = readLater.peek().items.length;
    expect(await refusal(IDS.readLater, ctxOf(user))).toMatchObject({ code: "conflict", message: "Pages in private tabs are not saved to Read later." });
    await fresh(() => open("start", { url: "mini://newtab" }));
    expect(await refusal(IDS.readLater, ctxOf(user))).toMatchObject({ code: "conflict", message: "Open a web page first." });
    await fresh(() => open("news"));
    expect(await refusal(IDS.readLater, ctxOf({ kind: "agent" }))).toMatchObject({ code: "conflict", message: "Only you can run this from the command bar." });
    expect(readLater.peek().items).toHaveLength(before);
  });
});

describe("the team commands of the page menu", () => {
  const TEAM = [
    [IDS.sendTeammate, () => teamAsk.value?.offer.url], [IDS.teamAdd, () => teamAsk.value?.offer.url], [IDS.teamWatch, () => teamWatchAsk.value?.offer.url],
    [IDS.teamLink, () => teamLinkAsk.value?.offer.url], [IDS.outOfDate, () => teamOldAsk.value?.offer.url], [IDS.teamNote, () => teamSiteAsk.value?.site],
  ] as const;
  const asks = [teamAsk, teamWatchAsk, teamLinkAsk, teamOldAsk, teamSiteAsk];
  const inTeam = (readOnly = false) => act(async () => { teamPagesStatus.value = "ready"; teamPlace.value = { name: "Studio", project: false, readOnly }; });
  afterEach(() => { for (const a of asks) a.value = null; teamPagesStatus.value = "none"; });

  it.each(TEAM)("%s opens its own dialog about the page in front, and shares nothing", async (id, asked) => {
    await fresh(() => open("news")); await inTeam();
    expect(await run(id, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(asked()).toMatch(/^https:\/\/news\.example\/?$/);
    expect(asks.filter((a) => a.value)).toHaveLength(1);
    expect(said()).toEqual([]);
  });
  it("sending asks who it is for, and adding does not", async () => {
    await fresh(() => open("news")); await inTeam();
    await run(IDS.sendTeammate, ctxOf(user)); expect(teamAsk.value?.send).toBe(true);
    await run(IDS.teamAdd, ctxOf(user)); expect(teamAsk.value?.send).toBeUndefined();
  });
  it.each(TEAM)("%s says why it can't, and opens nothing", async (id) => {
    const why = async (text: string | RegExp) => { expect((await refusal(id, ctxOf(user))).message).toMatch(text); expect(asks.filter((a) => a.value)).toEqual([]); };
    await fresh(() => open("news")); await why("Switch to a workspace or project you share with others first.");
    await inTeam(true); await why("You can only look here");
    await inTeam(); expect((await refusal(id, ctxOf({ kind: "agent" }))).message).toBe("Only you can run this from the command bar.");
    await fresh(() => open("bot", { agent: true })); await front("bot"); await why("This tab is the assistant's.");
    await fresh(() => open("hush", { private: true, title: "Secret plans" })); await front("hush"); await why(/rivate/);
    expect(toastText()).not.toContain("Secret plans");
  });
});

describe("Mute or unmute this site", () => {
  it("mutes the site, then unmutes it on the next run", async () => {
    await fresh(() => open("news"), () => open("news2", { url: "https://news.example/two", activate: false }));
    expect(await run(IDS.mute, ctxOf(user))).toEqual({ muted: true, message: "" });
    expect(Object.keys(siteMutes.peek())).toHaveLength(1);
    expect(toast).toHaveBeenCalledWith("news.example is muted.");
    expect(await run(IDS.mute, ctxOf(user))).toEqual({ muted: false, message: "" });
    expect(siteMutes.peek()).toEqual({});
    expect(toast).toHaveBeenCalledWith("news.example is unmuted.");
  });

  it("refuses private tabs, agent tabs and pages that are not on the web, and keeps no rule", async () => {
    await fresh(() => open("hush", { private: true, title: "Secret plans" }));
    await front("hush");
    expect(await refusal(IDS.mute, ctxOf(user))).toMatchObject({ code: "conflict" });
    await fresh(() => open("bot", { agent: true }));
    await front("bot");
    expect(await refusal(IDS.mute, ctxOf(user))).toMatchObject({ code: "conflict" });
    await fresh(() => open("start", { url: "mini://newtab" }));
    expect(await refusal(IDS.mute, ctxOf(user))).toMatchObject({ code: "conflict" });
    expect(siteMutes.peek()).toEqual({});
    expect(toastText()).not.toContain("Secret plans");
  });

  it("with no tab open it says to open a web page", async () => {
    await noTabs();
    expect(await refusal(IDS.mute, ctxOf(user))).toMatchObject({ code: "conflict", message: "Open a web page first." });
  });
});

describe("Copy page link as Markdown", () => {
  it("copies the front page as a Markdown link through the menu row's path", async () => {
    await fresh(() => open("docs"));
    expect(await run(IDS.markdown, ctxOf(user))).toEqual({ ok: true, message: "" });
    await settle(20);
    expect(toastText()).toMatch(/Markdown link copied|Couldn't copy the link/);
  });

  it("refuses a private tab and a page that can't be linked, without naming the page", async () => {
    await fresh(() => open("hush", { private: true, title: "Secret plans" }));
    await front("hush");
    expect(await refusal(IDS.markdown, ctxOf(user))).toMatchObject({ code: "conflict" });
    await fresh(() => open("start", { url: "mini://newtab" }));
    expect(await refusal(IDS.markdown, ctxOf(user))).toMatchObject({ code: "conflict" });
    expect(toastText()).not.toContain("Secret plans");
  });

  it("with no tab open it says to open a web page", async () => {
    await noTabs();
    expect(await refusal(IDS.markdown, ctxOf(user))).toMatchObject({ code: "conflict", message: "Open a web page first." });
  });
});

describe("Reopen closed tabs", () => {
  afterEach(() => { closedTabsOn.value = false; });

  it("with the lab off it says where to turn it on and reopens nothing", async () => {
    await fresh(() => open("a"));
    expect(await refusal(IDS.reopen, ctxOf(user))).toMatchObject({ code: "conflict", message: "Turn on Closed tabs in the sidebar in Labs first." });
    expect(said()).toEqual([]);
  });

  it("with the lab on it runs the menu row's reopen and says what happened", async () => {
    closedTabsOn.value = true;
    await fresh(() => open("a"));
    expect(await run(IDS.reopen, ctxOf(user))).toEqual({ ok: true, message: "" });
    await settle(20);
    // Earlier tests in this file closed tabs in the same Browser session, so the count depends on the order they ran in.
    expect(said()).toEqual([expect.stringMatching(/^(Reopened 1 tab\.|Reopened \d+ tabs\.|No closed tabs to reopen\.)$/)]);
  });

  it("refuses a private tab in front", async () => {
    closedTabsOn.value = true;
    await fresh(() => open("hush", { private: true }));
    await front("hush");
    expect(await refusal(IDS.reopen, ctxOf(user))).toMatchObject({ code: "conflict" });
  });
});

describe("Switch to your last tab", () => {
  it("goes to the tab that was in front before this one", async () => {
    await fresh(() => open("a"), () => open("b"), () => open("c"));
    await front("a"); await front("c");
    expect(await run(IDS.recent, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(tabs.peek().activeId).toBe("a");
    expect(await run(IDS.recent)).toEqual({ ok: true, message: "" });
    expect(tabs.peek().activeId).toBe("c");
  });

  it("with one tab it says there is no other tab, and stays put", async () => {
    await fresh(() => open("a"));
    expect(await refusal(IDS.recent, ctxOf(user))).toMatchObject({ code: "conflict", message: "There's no other tab to switch to." });
    expect(tabs.peek().activeId).toBe("a");
  });

  it("never lands on a private tab from an ordinary one", async () => {
    await fresh(() => open("a"), () => open("hush", { private: true }));
    await front("a");
    expect(await refusal(IDS.recent, ctxOf(user))).toMatchObject({ code: "conflict" });
    expect(tabs.peek().activeId).toBe("a");
  });
});

describe("who may run them", () => {
  const WHO = "Only you can run this from the command bar.";

  it.each([
    ["an assistant", ctxOf({ kind: "agent", runId: "r1", appId: "a" })],
    ["another app", ctxOf({ kind: "app", appId: "other" })],
    ["an outside caller", ctxOf({ kind: "external" })],
    ["the system", ctxOf({ kind: "system" })],
    ["a person with a task attached", ctxOf({ kind: "user" }, { task: "t1" })],
    ["a caller with no kind", ctxOf({})],
  ])("refuses %s and changes nothing", async (_who, ctx) => {
    setDays(7);
    await fresh(() => open("a"), () => open("b"), () => open("old", { now: Date.now() - 10 * DAY, activate: false }));
    for (const id of PALETTE_ACTION_IDS) expect(await refusal(id, ctx), id).toMatchObject({ code: "conflict", message: WHO });
    expect(openIds()).toEqual(["a", "b", "old"]);
    expect(siteMutes.peek()).toEqual({});
  });

  it("answers a person, and a direct call with no context", async () => {
    await fresh(() => open("a"));
    expect(await run(IDS.mute, ctxOf(user))).toEqual({ muted: true, message: "" });
    expect(await run(IDS.mute)).toEqual({ muted: false, message: "" });
  });
});

describe("Bookmark all tabs and Bookmark this group", () => {
  // The saved bookmarks outlive a test, so each one starts with none.
  beforeEach(async () => { await mini.kv.set(KV.bookmarks, { folders: [], items: [] }); bookmarks.value = { folders: [], items: [] }; });

  it("are command bar actions with plain titles, answered by the view and kept to the person", () => {
    const actions = (manifest as unknown as { actions: Array<{ id: string; title: string; handler: string; sideEffect: string }> }).actions;
    expect(actions.find((a) => a.id === IDS.bookmarkAll)).toMatchObject({ title: "Bookmark all tabs", handler: "ui", sideEffect: "local" });
    expect(actions.find((a) => a.id === IDS.bookmarkGroup)).toMatchObject({ title: "Bookmark this group", handler: "ui", sideEffect: "local" });
    expect(PALETTE_ACTION_IDS).toContain(IDS.bookmarkAll);
    expect(PALETTE_ACTION_IDS).toContain(IDS.bookmarkGroup);
  });

  it("refuse an assistant, and a task", async () => {
    await fresh(() => open("a"), () => open("b"));
    for (const id of [IDS.bookmarkAll, IDS.bookmarkGroup]) {
      expect(await refusal(id, ctxOf({ kind: "agent" }))).toMatchObject({ code: "conflict", message: "Only you can run this from the command bar." });
      expect(await refusal(id, ctxOf(user, { task: "t1" }))).toMatchObject({ code: "conflict" });
    }
    expect(bookmarks.peek().items).toEqual([]);
  });

  it("save every open page into a new folder, with the one Remove folder toast", async () => {
    await fresh(() => open("a"), () => open("b"));
    expect(await run(IDS.bookmarkAll, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(bookmarks.peek().items.map((b) => b.url).sort()).toEqual(["https://a.example/", "https://b.example/"]);
    expect(bookmarks.peek().folders).toHaveLength(1);
    expect(toast.mock.calls.at(-1)?.[1]).toBe("Remove folder");
  });

  it("say what is missing: a group for the group action, a second page for either", async () => {
    await fresh(() => open("a"), () => open("b"));
    expect(await refusal(IDS.bookmarkGroup, ctxOf(user))).toMatchObject({ code: "conflict", message: "Put this tab in a group first." });
    await fresh(() => open("solo"));
    expect(await refusal(IDS.bookmarkAll, ctxOf(user))).toMatchObject({ code: "conflict", message: "There are no other pages to bookmark." });
    await fresh(() => open("hush", { private: true }), () => open("b"));
    await front("hush");
    expect(await refusal(IDS.bookmarkAll, ctxOf(user))).toMatchObject({ code: "conflict" });
  });

  it("save only the group's pages", async () => {
    await fresh(() => open("a"), () => open("b"), () => open("c"));
    await dispatch({ type: "createGroup", id: "g1", name: "Trip", tabId: "a" });
    await dispatch({ type: "setGroup", id: "b", group: "g1" });
    await front("a");
    expect(await run(IDS.bookmarkGroup, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(bookmarks.peek().items.map((b) => b.url).sort()).toEqual(["https://a.example/", "https://b.example/"]);
    expect(bookmarks.peek().folders.map((f) => f.name)).toEqual(["Trip"]);
  });
});

describe("Back to the pinned page and New tab in this group", () => {
  const BACK = IDS.backToPin, IN_GROUP = IDS.newInGroup;
  const pinned = (id: string, extra: Record<string, unknown> = {}) => open(id, { pinned: true, ...extra });
  const urlOf = (id: string) => tabs.peek().tabs.find((t) => t.id === id)?.url;

  it("are command bar actions with plain titles, answered by the view", () => {
    const actions = (manifest as unknown as { actions: Array<{ id: string; title: string; handler: string; sideEffect: string }> }).actions;
    expect(actions.find((a) => a.id === BACK)).toMatchObject({ title: "Back to the pinned page", handler: "ui", sideEffect: "local" });
    expect(actions.find((a) => a.id === IN_GROUP)).toMatchObject({ title: "New tab in this group", handler: "ui", sideEffect: "local" });
    expect(PALETTE_ACTION_IDS).toContain(BACK);
    expect(PALETTE_ACTION_IDS).toContain(IN_GROUP);
  });

  it("refuse an assistant, and a task", async () => {
    await fresh(() => open("a"));
    for (const id of [BACK, IN_GROUP]) {
      expect(await refusal(id, ctxOf({ kind: "agent" }))).toMatchObject({ code: "conflict", message: "Only you can run this from the command bar." });
      expect(await refusal(id, ctxOf(user, { task: "t1" }))).toMatchObject({ code: "conflict" });
    }
  });

  it("Back to the pinned page says what is missing: a tab, a pin, or that it is already there", async () => {
    await noTabs();
    expect(await refusal(BACK, ctxOf(user))).toMatchObject({ code: "conflict", message: "Open a tab first." });
    visible.value = true;
    await fresh(() => open("plain"));
    expect(await refusal(BACK, ctxOf(user))).toMatchObject({ code: "conflict", message: "Pin this tab first." });
    await fresh(() => open("hush", { private: true }));
    expect(await refusal(BACK, ctxOf(user))).toMatchObject({ code: "conflict", message: "Pin this tab first." });
    await fresh(() => pinned("home"));
    expect(await refusal(BACK, ctxOf(user))).toMatchObject({ code: "conflict", message: "This tab is already on its pinned page." });
  });

  it("New tab in this group opens at the end of the group and joins it; outside a group it is an ordinary tab", async () => {
    await fresh(() => open("a"), () => open("b"), () => open("c"));
    await dispatch({ type: "createGroup", id: "g1", name: "Trip", tabId: "a" });
    await dispatch({ type: "setGroup", id: "b", group: "g1" });
    await front("a");
    expect(await run(IN_GROUP, ctxOf(user))).toEqual({ ok: true, message: "" });
    const list = tabs.peek().tabs;
    const made = list.find((t) => t.id === tabs.peek().activeId);
    expect(made?.group).toBe("g1");
    expect(made?.private).toBeFalsy();
    expect(list.findIndex((t) => t.id === made?.id)).toBe(list.findIndex((t) => t.id === "b") + 1);
    await front("c");
    await run(IN_GROUP, ctxOf(user));
    expect(tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId)?.group ?? null).toBeNull();
    expect(urlOf("a")).toBe("https://a.example/");
  });
});

describe("the tab chords, pressed in the view", () => {
  const apple = isApplePlatform();
  const press = async (init: KeyboardEventInit, target: EventTarget = window) => {
    const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    await act(async () => { target.dispatchEvent(ev); await new Promise((r) => setTimeout(r, 40)); });
    return ev;
  };
  const mod = apple ? { metaKey: true } : { ctrlKey: true };
  const enter = { key: "Enter", code: "Enter", ...mod };
  const away = async (id: string, extra: Record<string, unknown> = {}) => {
    await fresh(() => open(id, { pinned: true, ...extra }));
    await dispatch({ type: "update", id, patch: { url: `https://elsewhere.example/${id}` } });
  };
  const urlNow = (id: string) => tabs.peek().tabs.find((t) => t.id === id)?.url;

  it("⌥⌘T opens a tab at the end of the group; it is not Ctrl+Alt+T", async () => {
    await fresh(() => open("a"), () => open("b"), () => open("c"));
    await dispatch({ type: "createGroup", id: "g1", name: "Trip", tabId: "a" });
    await dispatch({ type: "setGroup", id: "b", group: "g1" });
    await front("a");
    const before = tabs.peek().tabs.length;
    const ev = await press({ key: "t", code: "KeyT", metaKey: true, altKey: true });
    expect(ev.defaultPrevented).toBe(true);
    const made = tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId);
    expect(tabs.peek().tabs.length).toBe(before + 1);
    expect(made?.group).toBe("g1");
    expect(tabs.peek().tabs.findIndex((t) => t.id === made?.id)).toBe(tabs.peek().tabs.findIndex((t) => t.id === "b") + 1);
    const held = tabs.peek().tabs.length;
    await press({ key: "t", code: "KeyT", metaKey: true, altKey: true, repeat: true });
    expect(tabs.peek().tabs.length).toBe(held);
    // Ctrl+Alt+T is not this chord: it stays an ordinary new tab, which joins no group.
    await press({ key: "t", code: "KeyT", ctrlKey: true, altKey: true });
    expect(tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId)?.group ?? null).toBeNull();
  });

  it("⌘Return sends a pinned tab that has wandered back to its page, and says nothing on an unpinned tab", async () => {
    await away("p");
    expect(urlNow("p")).toBe("https://elsewhere.example/p");
    const ev = await press(enter);
    expect(ev.defaultPrevented).toBe(true);
    await settle(120);
    expect(urlNow("p")).not.toBe("https://elsewhere.example/p");
    await fresh(() => open("plain"));
    const quiet = await press(enter);
    expect(quiet.defaultPrevented).toBe(true);
    expect(toastText()).not.toContain("pinned");
  });

  it("⌘Return on a pinned tab that is on its page says so", async () => {
    await fresh(() => open("home", { pinned: true }));
    toasts.value = [];
    await press(enter);
    expect(toastText()).toContain("This tab is already on its pinned page.");
  });

  it("⌘Return is left to a text field, to a dialog, to Shift and Option, and to a held key", async () => {
    await away("p");
    const field = document.body.appendChild(document.createElement("input"));
    expect((await press(enter, field)).defaultPrevented).toBe(false);
    field.remove();
    const dialog = document.body.appendChild(document.createElement("div")); dialog.setAttribute("role", "dialog");
    expect((await press(enter)).defaultPrevented).toBe(false);
    dialog.remove();
    for (const extra of [{ shiftKey: true }, { altKey: true }, { repeat: true }]) expect((await press({ ...enter, ...extra })).defaultPrevented).toBe(false);
    expect(urlNow("p")).toBe("https://elsewhere.example/p");
  });
});

describe("Pause or resume playing tabs", () => {
  it("is a command bar action with a plain title, local, and for a person only", async () => {
    await fresh(() => open("a"));
    const entry = (manifest.actions as Array<{ id: string; title: string; handler: string; sideEffect: string }>).find((a) => a.id === IDS.media);
    expect(entry).toMatchObject({ title: "Pause or resume playing tabs", handler: "ui", sideEffect: "local" });
    expect(await refusal(IDS.media, ctxOf({ kind: "agent" }))).toMatchObject({ code: "conflict", message: "Only you can run this from the command bar." });
    expect(await refusal(IDS.media, ctxOf(user, { task: "t1" }))).toMatchObject({ code: "conflict" });
  });

  it("says so when nothing is playing sound", async () => {
    await fresh(() => open("a"));
    expect(await refusal(IDS.media, ctxOf(user))).toMatchObject({ code: "conflict", message: "Nothing is playing sound right now." });
  });
});

describe("Compare pages (Labs)", () => {
  const lab = (on: boolean) => act(async () => { settings.value = { ...settings.value, labsComparePages: on }; });
  const comparing = () => tabs.peek().tabs.filter((t) => t.url === "mini://compare").length;
  afterEach(() => lab(false));

  it("is refused while the switch is off, for anyone but the person, and with fewer than two pages to compare", async () => {
    await fresh(() => open("a"), () => open("b"));
    expect((await refusal(IDS.compare, ctxOf(user))).message).toBe("Turn on Compare pages in Settings › Advanced › Labs first.");
    await lab(true);
    await refusal(IDS.compare, ctxOf({ kind: "agent", id: "x" }));
    await fresh(() => open("a"), () => open("p", { private: true }), () => open("g", { agent: true }));
    expect((await refusal(IDS.compare, ctxOf(user))).message).toContain("Open at least two web pages first.");
    expect(comparing()).toBe(0);
  });
  it("opens the page to tick the tabs on, and answers with nothing about them", async () => {
    await lab(true);
    await fresh(() => open("a"), () => open("b"));
    expect(await run(IDS.compare, ctxOf(user))).toEqual({ ok: true, message: "" });
    await settle();
    expect(comparing()).toBe(1);
  });
});

describe("Back to where this group came from (Labs)", () => {
  const from = { appId: "dev.mini.notes", view: "main", params: { noteId: "n_1" }, title: "Trip plan" };
  const grouped = async () => { await fresh(() => dispatch({ type: "createGroup", id: "g1", name: "Trip plan", from }), () => open("a", { group: "g1" }), () => open("b")); await front("a"); };
  afterEach(() => act(async () => { openLinksLab.set(false); }));

  it("is refused while the switch is off, for anyone but the person, and outside such a group", async () => {
    await grouped();
    expect((await refusal(IDS.groupBack, ctxOf(user))).message).toBe("Turn on Open links together in Settings › Advanced › Labs first.");
    await act(async () => { openLinksLab.set(true); });
    await refusal(IDS.groupBack, ctxOf({ kind: "agent", id: "x" }));
    await refusal(IDS.groupBack, ctxOf({ kind: "app", app: "dev.mini.notes" }));
    await front("b");
    expect((await refusal(IDS.groupBack, ctxOf(user))).message).toBe("This tab is not in a group that was opened from another app.");
  });
  it("opens the note, and answers with nothing about it", async () => {
    const openView = vi.fn(), ui = mini.ui;
    Object.defineProperty(mini, "ui", { value: new Proxy(ui, { get: (target, field) => (field === "openView" ? openView : Reflect.get(target, field)) }) });
    await act(async () => { openLinksLab.set(true); });
    await grouped();
    expect(await run(IDS.groupBack, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } });
  });
});

describe("Add from this page", () => {
  const lab = (on: boolean) => act(async () => { settings.value = { ...settings.value, labsPageOffers: on }; });
  const installed = (...apps: string[]) => act(async () => {
    vi.spyOn(mini.actions, "list").mockResolvedValue(apps.map((a) => ({ id: `${a}.list.v1`, appId: `dev.mini.${a}` })) as never);
    await lookForSchedule(-1);
  });
  beforeEach(() => { addFromPage.mockClear(); });
  afterEach(async () => { await lab(false); await installed(); });

  it("is refused with nothing here to take anything, for anyone but the person, in an agent's or a private tab and on Mini's own pages", async () => {
    await installed();
    await fresh(() => open("a"));
    expect((await refusal(IDS.offers, ctxOf(user))).message).toBe("Add Schedule or Trips from the Library first, or turn on Add from a page in Labs.");
    await installed("schedule");
    await refusal(IDS.offers, ctxOf({ kind: "agent", id: "x" }));
    await fresh(() => open("p", { private: true }));
    expect((await refusal(IDS.offers, ctxOf(user))).message).toBe("Private pages are not shared with other apps.");
    await lab(true);
    await fresh(() => open("g", { agent: true }));
    expect((await refusal(IDS.offers, ctxOf(user))).message).toContain("This tab is the assistant's.");
    expect(addFromPage).not.toHaveBeenCalled();
  });
  it.each([["Schedule and no Labs switch", ["schedule"], false], ["the Labs switch alone", [], true]] as const)("reads the tab in front with %s, and answers with nothing about the page", async (_what, apps, on) => {
    await installed(...apps); await lab(on);
    await fresh(() => open("a"));
    expect(await run(IDS.offers, ctxOf(user))).toEqual({ ok: true, message: "" });
    expect(addFromPage).toHaveBeenCalledExactlyOnceWith(tabs.peek().activeId);
  });
});
