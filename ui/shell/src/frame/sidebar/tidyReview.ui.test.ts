// @vitest-environment happy-dom
// Tidy loose tabs (flow TAB-07), on by default: Tidy opens a review card with a local proposal (no model call, nothing
// moves by looking); the person renames a stack, drops a tab or a stack; "Group all" files the kept stacks through the
// Browser's own browser.tabs.group.v1 with tab ids and names only; the toast's Undo puts every moved tab back. "Ask the
// agent to tidy" is the second way, as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import type { ViewItem } from "../../state/layout";
import { resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, reviewRequestId, toasts, winW } from "../../state/store";
import { StacksList } from "./Stacks";
import { ThreadList } from "./Thread";
import { closeTidy, tidyReview } from "./tidyApply";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, invoke: vi.fn(), actions: vi.fn(async () => []) } };
});
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const B = "dev.mini.browser";
const AG = "dev.mini.agent";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }, { id: "panel", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, title: string, url: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title, url, openedAt: T - 60_000, lastActiveAt: T - 1000, ownerInstance: "b", ...extra });
const ROWS: SbEntry[] = [
  tab("a", "Pull request 12", "https://github.com/x/y/pull/12", { state: { active: true } }),
  tab("b", "Flights to Bengaluru", "https://flights.example/q"),
  tab("c", "Issues · mini", "https://github.com/x/y/issues"),
  tab("d", "Bengaluru hotels", "https://hotels.example/b"),
  tab("e", "Weather today", "https://weather.example/"),
  tab("f", "Bengaluru trip notes", "https://notes.example/1"),
  tab("p", "Pinned", "https://github.com/pinned", { pinned: true }),
  tab("g1", "Grouped", "https://github.com/g", { group: { id: "g", title: "Mine" } }),
];

/** The Browser, as the host runs it: the tab list it answers after grouping, and the calls it got. */
function browser(after: { id: string; group: string | null }[]) {
  vi.mocked(api.invoke).mockImplementation(async (r) => {
    const input = (r.input ?? {}) as { groups?: unknown; ungroup?: unknown };
    return { status: "ok", invocation: "i", output: { tabs: after, groups: [], applied: input.groups ? { grouped: 5, ungrouped: 0, skipped: [] } : undefined } };
  });
}
const calls = () => vi.mocked(api.invoke).mock.calls.map(([r]) => r);

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app(AG, "Agent"), app("editor", "Editor")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  lensByApp.value = { [B]: "stacks" };
  now.value = T;
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor")] };
  focusedId.value = "b";
  toasts.value = [];
  reviewRequestId.value = null;
  setSidebarLayout("thread", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(api.invoke).mockReset();
});
afterEach(() => { closeTidy(); act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
const q = <E extends Element = HTMLElement>(sel: string) => must(root.querySelector<E>(sel), sel);
const stacks = () => [...root.querySelectorAll<HTMLElement>(".tidy-stack")];
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const openCard = () => { draw(); act(() => q<HTMLButtonElement>(".sb-tidy").click()); };

describe("Tidy opens a review card", () => {
  it("proposes stacks by site and shared words, moves nothing and asks no model", () => {
    openCard();
    expect(q(".sb-tidy").getAttribute("aria-label")).toBe("Tidy: review groups for the ungrouped tabs");
    expect(q("#tidy-review-h").textContent).toBe("Review groups");
    expect(stacks().map((s) => [must(s.querySelector<HTMLInputElement>(".tidy-name")).value, [...s.querySelectorAll(".tidy-tab .t")].map((x) => x.textContent)])).toEqual([
      ["Bengaluru", ["Flights to Bengaluru", "Bengaluru hotels", "Bengaluru trip notes"]],
      ["Github", ["Pull request 12", "Issues · mini"]],
    ]);
    expect(q(".tidy-review").textContent).toContain("5 tabs into 2 groups; 1 stays ungrouped.");
    expect(document.activeElement).toBe(q(".tidy-review"));
    expect(api.invoke).not.toHaveBeenCalled();
    expect(layout.value.items.some((x) => x.appId === AG)).toBe(false);
  });

  it("says so when no two tabs share anything, and still offers the agent", () => {
    sidebarEntries.value = [tab("a", "One", "https://a.dev/", { state: { active: true } }), tab("b", "Two", "https://b.dev/")];
    openCard();
    expect(q("#tidy-review-h").textContent).toBe("Nothing to group");
    expect(root.querySelector(".tidy-go")).toBeNull();
    expect(root.querySelector(".tidy-agent")).not.toBeNull();
  });

  it("is not offered for one tab, which has nothing to be grouped with", () => {
    for (const layout of ["thread", "stacks"] as const) {
      setSidebarLayout(layout, "window");
      const list = () => act(() => render(h(layout === "thread" ? ThreadList : StacksList, { onMenu: vi.fn() }), root));
      sidebarEntries.value = [tab("a", "One", "https://a.dev/", { state: { active: true } })];
      list();
      expect(root.querySelector(".sb-tidy"), `${layout}, one tab`).toBeNull();
      sidebarEntries.value = [tab("a", "One", "https://a.dev/", { state: { active: true } }), tab("b", "Two", "https://b.dev/")];
      list();
      expect(root.querySelector(".sb-tidy"), `${layout}, two tabs`).not.toBeNull();
      act(() => render(null, root));
    }
  });

  it("closes on Cancel and on Escape, with nothing moved", () => {
    openCard();
    act(() => q<HTMLButtonElement>(".tidy-cancel").click());
    expect(root.querySelector(".tidy-review")).toBeNull();
    act(() => q<HTMLButtonElement>(".sb-tidy").click());
    act(() => { q(".tidy-review").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".tidy-review")).toBeNull();
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("works in the Stacks layout too", () => {
    act(() => render(h(StacksList, { onMenu: vi.fn() }), root));
    act(() => q<HTMLButtonElement>(".sb-tidy").click());
    expect(stacks()).toHaveLength(2);
  });
});

describe("editing the proposal", () => {
  it("renames a stack, drops a tab and drops a stack, and Keep brings the stack back", () => {
    openCard();
    const name = must(stacks()[0]?.querySelector<HTMLInputElement>(".tidy-name"));
    act(() => { name.value = "Trip"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { must(stacks()[0]?.querySelectorAll<HTMLInputElement>(".tidy-tab input")[1]).click(); });
    expect(q(".tidy-review").textContent).toContain("4 tabs into 2 groups; 2 stay ungrouped.");
    act(() => must(stacks()[1]?.querySelector<HTMLButtonElement>(".tidy-drop")).click());
    expect(must(stacks()[1]).classList.contains("dropped")).toBe(true);
    expect(q(".tidy-review").textContent).toContain("2 tabs into 1 group; 4 stay ungrouped.");
    act(() => must(stacks()[1]?.querySelector<HTMLButtonElement>(".tidy-keep")).click());
    expect(q(".tidy-review").textContent).toContain("4 tabs into 2 groups; 2 stay ungrouped.");
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("can't group when every stack is dropped", () => {
    openCard();
    for (const i of [0, 0]) act(() => must(stacks().find((s) => !s.classList.contains("dropped"))?.querySelector<HTMLButtonElement>(".tidy-drop"), `group ${i}`).click());
    expect(q<HTMLButtonElement>(".tidy-go").disabled).toBe(true);
  });

  it("says when a stack's name adds to a stack that exists", () => {
    openCard();
    const name = must(stacks()[1]?.querySelector<HTMLInputElement>(".tidy-name"));
    act(() => { name.value = "mine"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(must(stacks()[1]).querySelector(".tidy-why")?.textContent).toBe("Adds to your group mine");
  });
});

describe("Group all, and Undo", () => {
  it("files the kept stacks through the Browser's group action, ids and names only, then Undo puts every tab back", async () => {
    browser([{ id: "b", group: "Trip" }, { id: "f", group: "Trip" }, { id: "a", group: "Github" }, { id: "c", group: "Github" }, { id: "d", group: null }]);
    openCard();
    const name = must(stacks()[0]?.querySelector<HTMLInputElement>(".tidy-name"));
    act(() => { name.value = "Trip"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { must(stacks()[0]?.querySelectorAll<HTMLInputElement>(".tidy-tab input")[1]).click(); });
    act(() => q<HTMLButtonElement>(".tidy-go").click());
    await flush();
    expect(calls()).toHaveLength(1);
    const sent = must(calls()[0]);
    expect(sent.action).toBe("browser.tabs.group.v1");
    const groups = (sent.input as { groups: { name: string; tabIds: string[]; color: string }[] }).groups;
    expect(groups.map((g) => [g.name, g.tabIds])).toEqual([["Trip", ["b", "f"]], ["Github", ["a", "c"]]]);
    expect(JSON.stringify(sent.input)).not.toContain("http");
    expect(JSON.stringify(sent.input)).not.toContain("Bengaluru");
    expect(root.querySelector(".tidy-review")).toBeNull();
    const t = must(toasts.value.find((x) => x.text === "Tidied 4 tabs into 2 groups"), "toast");
    expect(t.action).toBe("Undo");

    // Undo: the Browser lists the tabs again; one moved elsewhere since stays where it is.
    browser([{ id: "b", group: "Trip" }, { id: "f", group: "Later" }, { id: "a", group: "Github" }, { id: "c", group: "Github" }]);
    vi.mocked(api.invoke).mockClear();
    act(() => t.onAction?.());
    await flush();
    expect(calls().map((r) => r.input)).toEqual([{}, { ungroup: ["b", "a", "c"] }]);
    expect(toasts.value.some((x) => x.text === "Undone · 3 ungrouped tabs again. 1 moved since stays where it is.")).toBe(true);
  });

  it("leaves the card open with the Browser's words when it refuses", async () => {
    vi.mocked(api.invoke).mockResolvedValue({ status: "denied", invocation: "i", error: { code: "invalid_input", message: "Each group needs a name of 1 to 40 characters." } });
    openCard();
    act(() => q<HTMLButtonElement>(".tidy-go").click());
    await flush();
    expect(root.querySelector(".tidy-review")).not.toBeNull();
    expect(tidyReview.value?.busy).toBe(false);
    expect(toasts.value.some((x) => x.text === "Each group needs a name of 1 to 40 characters.")).toBe(true);
  });

  it("says it waits when the host asks for approval, with no Undo", async () => {
    vi.mocked(api.invoke).mockResolvedValue({ status: "pending", invocation: "i", request: "r1", expiresAt: T });
    openCard();
    act(() => q<HTMLButtonElement>(".tidy-go").click());
    await flush();
    const t = must(toasts.value.find((x) => x.text === "Tidy is waiting for approval."), "toast");
    expect(t.action).toBe("Review");
    act(() => t.onAction?.());
    expect(reviewRequestId.value).toBe("r1");
  });
});

describe("the agent, as the second way", () => {
  it("hands the same loose tabs to the Agent app and closes the card", () => {
    openCard();
    act(() => q<HTMLButtonElement>(".tidy-agent").click());
    expect(root.querySelector(".tidy-review")).toBeNull();
    const agent = must(layout.value.items.find((x) => x.appId === AG), "agent view");
    const prompt = String((agent.params as { prompt?: unknown } | undefined)?.prompt);
    expect(prompt).toContain("Tidy my ungrouped browser tabs");
    expect(prompt).toContain("[tab id e]");
    expect(api.invoke).not.toHaveBeenCalled();
  });
});
