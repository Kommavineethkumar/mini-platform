// @vitest-environment happy-dom
// Kin, round two hundred and twenty-five (frame/sidebar/kinFoundPage.ts `foundChatOf`, state/openUrl.ts `OpenedFrom`): a page
// an Agent run cited, opened from its found row, joins its chat's thread. Before, the new Browser tab carried no Kin link, so it
// read as unrelated, away from the chat that cited it. Now the press names the chat it was found by in the view params the
// shell stamps (`kinFrom: { id, appId }`, ids only), only for Mini's own Browser, only for a live chat nobody hides, and the
// Browser keeps it on the tab (apps/browser/src/viewHandoff.ts), which then reads "opened from it" under the chat.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { openUrl } from "../../state/openUrl";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { sidebarCommand } from "./commands";
import { foundChatOf, foundPageMenu, openFoundPage } from "./kinFoundPage";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const T = 1_800_000_000_000;
const URL_DQ = "https://example.com/queues/durable";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, privateRows = false, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: T - 100 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: URL_DQ, parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const FROM_CHAT = { appId: A, id: "c1" };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("open", vi.fn());
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser")];
  sidebarEntries.value = [CHAT, PAGE];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A)] };
  focusedId.value = "a";
  toasts.value = [];
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
});
afterEach(() => { presenting.value = false; act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); resetLabsForTest(); __resetRoomsForTests(""); });

/** The params the Browser was opened with, newest last. */
const browserParams = () => layout.value.items.filter((i) => i.appId === B).map((i) => i.params);
const page = (e: SbEntry = PAGE) => ({ entry: e, private: false });

describe("the chat a found page was found by", () => {
  it("is the live chat its found link names, ids only", () => {
    expect(foundChatOf(PAGE)).toEqual(FROM_CHAT);
    expect(foundChatOf({ ...PAGE, from: [{ rel: "found", id: "c1", appId: A }] })).toEqual(FROM_CHAT);
  });

  it("is none for a private, stand-in or missing chat, another app's row, another kind of link, or a private Agent", () => {
    expect(foundChatOf(PAGE, [{ ...CHAT, private: true }, PAGE])).toBeNull();
    expect(foundChatOf(PAGE, [{ ...CHAT, redacted: true }, PAGE])).toBeNull();
    expect(foundChatOf(PAGE, [PAGE])).toBeNull();
    expect(foundChatOf(PAGE, [{ ...CHAT, kind: "item" }, PAGE])).toBeNull();
    expect(foundChatOf({ ...PAGE, from: [{ rel: "found", id: "c1", appId: B }] }, [CHAT, { ...CHAT, appId: B }])).toBeNull();
    expect(foundChatOf({ ...PAGE, from: [{ rel: "made", id: "c1" }] })).toBeNull();
    expect(foundChatOf({ ...PAGE, from: undefined })).toBeNull();
    apps.value = [app(A, "Agent", true), app(B, "Browser")];
    // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
    // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
    expect(foundChatOf(PAGE)).toEqual({ appId: A, id: "c1" });
    presenting.value = true;
    expect(foundChatOf(PAGE)).toBeNull();
    presenting.value = false;
  });
});

describe("a found page opened in Mini's Browser", () => {
  it("opens with its chat named as the row it came from, from the thread, the menu and the palette's press alike", () => {
    labKin.value = true;
    expect(openFoundPage(page(), "Durable queues")).toBe(true);
    expect(browserParams().at(-1)).toEqual({ url: URL_DQ, kinFrom: FROM_CHAT });
    layout.value = { mode: 2, items: [v("a", A)] };
    expect(must(foundPageMenu(PAGE), "menu").open()).toBe(true);
    expect(browserParams().at(-1)).toEqual({ url: URL_DQ, kinFrom: FROM_CHAT });
  });

  it("opens with the address alone for a chat that has gone, and not at all under a chat nobody may see", () => {
    labKin.value = true;
    sidebarEntries.value = [PAGE];
    expect(openFoundPage(page(), "Durable queues")).toBe(true);
    expect(browserParams()).toEqual([{ url: URL_DQ }]);
    // Round two hundred and fifty-five (state/kinMayShow.ts): a found row is offered only while the chat it sits under is drawn in
    // full too, so under a chat marked private, or a stand-in, the page is not offered and nothing opens (before, it opened with
    // the address alone).
    for (const rows of [[{ ...CHAT, private: true }, PAGE], [{ ...CHAT, redacted: true }, PAGE]]) {
      layout.value = { mode: 2, items: [v("a", A)] };
      sidebarEntries.value = rows;
      expect(openFoundPage(page(), "Durable queues")).toBe(false);
      expect(browserParams()).toEqual([]);
    }
  });

  it("names no chat to the system's browser or another browser app", () => {
    labKin.value = true;
    apps.value = [app(A, "Agent"), app(B, "Browser", false, false)];
    expect(openFoundPage(page(), "Durable queues")).toBe(true);
    expect(browserParams()).toEqual([]);
    expect(window.open).toHaveBeenCalledWith(URL_DQ, "_blank", "noopener,noreferrer");
  });

  it("keeps a tab that already shows the page as it was: it is brought forward, and nothing is opened", () => {
    labKin.value = true;
    const open: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Durable queues", url: URL_DQ, ownerInstance: "b", lastActiveAt: T };
    sidebarEntries.value = [CHAT, PAGE, open];
    expect(openFoundPage(page(), "Durable queues")).toBe(true);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(open, "activate");
    expect(browserParams()).toEqual([]);
  });

  it("opens nothing and names nothing with the lab off", () => {
    expect(openFoundPage(page(), "Durable queues")).toBe(false);
    expect(foundPageMenu(PAGE)).toBeNull();
    expect(browserParams()).toEqual([]);
  });

  it("goes only to the Browser asked for: openUrl drops the row for anything else", () => {
    // No app asked for: whatever opens it gets the address alone (here the system's browser).
    expect(openUrl(URL_DQ, undefined, FROM_CHAT)).toBe(true);
    expect(browserParams()).toEqual([]);
    expect(window.open).toHaveBeenCalledWith(URL_DQ, "_blank", "noopener,noreferrer");
    // Asked for Mini's Browser: the row goes with it.
    expect(openUrl(URL_DQ, B, FROM_CHAT)).toBe(true);
    expect(browserParams().at(-1)).toEqual({ url: URL_DQ, kinFrom: FROM_CHAT });
  });
});

describe("the tab it opened, on the chat's pulled thread", () => {
  it("is listed under the chat as opened from it, beside the page the chat found", () => {
    const opened: SbEntry = { appId: B, id: "t9", kind: "tab", title: "Durable queues", url: URL_DQ, ownerInstance: "b", openedAt: T - 50, lastActiveAt: T - 50, from: [{ rel: "opened", id: "c1", appId: A }] };
    sidebarEntries.value = [CHAT, PAGE, opened];
    act(() => { labKin.value = true; });
    saveAsRoom({ name: "Research" });
    act(() => render(h(RoomsList, { onMenu: () => {} }), root));
    act(() => { kinShown.value = keyOf(CHAT); });
    const items = [...root.querySelectorAll<HTMLElement>(".rm-kin-item")];
    const tabItem = must(items.find((b) => (b.getAttribute("aria-label") ?? "").includes("opened from")), "the tab on the thread");
    expect(tabItem.querySelector(".t")?.textContent).toBe("Durable queues");
    expect(items.some((b) => (b.getAttribute("aria-label") ?? "").includes("found by"))).toBe(true);
  });
});
