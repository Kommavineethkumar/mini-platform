// @vitest-environment happy-dom
// The Agent's side list (src/ui/ChatList.tsx): the ways to start, the places as words, what narrows it kept behind one
// button, a line saying what a chat is on, and projects that stay folded.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConvList } from "../src/ui/ChatList";
import type { Controller, UiState } from "../src/ui/controller";
import { makeFromList, placeRow } from "./headerMore";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const DAY = 86_400_000;
type Row = UiState["convs"][number];
const row = (id: string, title: string, more: Partial<Row> = {}) => ({ id, title, updatedAt: Date.now(), ...more }) as Row;

const show = async (convs: Row[], state: Partial<UiState> = {}, props: Partial<Parameters<typeof ConvList>[0]> = {}, mini: Record<string, unknown> = {}) => {
  let s = { convs, sessions: {}, runs: {}, search: { query: "", hits: null }, ...state } as unknown as UiState;
  const c = {
    mini, get state() { return s; }, runSearch: async () => undefined, newChat: vi.fn(),
    set: vi.fn((next: Partial<UiState>) => { s = { ...s, ...next }; draw(); }),
    setChatFilter: vi.fn((chatFilter: UiState["chatFilter"]) => { s = { ...s, chatFilter } as UiState; draw(); }),
  };
  const draw = () => render(<ConvList c={c as unknown as Controller} s={s} {...props} />, root);
  await act(async () => { draw(); await Promise.resolve(); });
  return c;
};
const button = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = (label: string) => act(async () => { const b = button(label); if (!b) throw new Error(`no "${label}" button`); b.click(); await Promise.resolve(); });
const narrow = () => root.querySelector<HTMLElement>(".ag-narrow");
const chat = (title: string) => [...root.querySelectorAll<HTMLButtonElement>(".conv-open")].find((b) => b.querySelector(".t")?.textContent === title);
const titles = () => [...root.querySelectorAll(".conv-open .t")].map((n) => n.textContent);

it("starts a chat with one button, and keeps the rarer things to make in a menu beside it", async () => {
  const onNewWorktree = vi.fn(), onPicked = vi.fn(), onNewBot = vi.fn();
  const c = await show([row("a", "Trip")], {}, { onNewWorktree, onPicked, onNewBot }, { git: {} });
  await press("New chat");
  expect(c.newChat).toHaveBeenCalledOnce();
  expect(onPicked).toHaveBeenCalledOnce();
  await press("More ways to start");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent?.trim())).toEqual(["New bot", "New chat with its own branch and folder", "Import chats"]);
  await act(() => { document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[1]?.click(); });
  expect(onNewWorktree).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await makeFromList("New bot");
  expect(onNewBot).toHaveBeenCalledOnce();
});

it("names the places beside the chats, and marks the one that is open", async () => {
  const onTasks = vi.fn(), onBots = vi.fn();
  await show([row("a", "Trip")], { conv: { id: "a" } as UiState["conv"] }, { onTasks, onBots, place: "bots" });
  expect(placeRow("Bots")?.getAttribute("aria-current")).toBe("page");
  expect(placeRow("Tasks")?.getAttribute("aria-current")).toBeNull();
  // One thing at a time is the open page: the chat to come back to is marked, but not as that.
  expect(chat("Trip")?.closest(".row")?.getAttribute("aria-current")).toBe("true");
  // Shared chats is there in a team only.
  expect(placeRow("Shared chats")).toBeUndefined();
  await act(() => { placeRow("Tasks")?.click(); });
  expect(onTasks).toHaveBeenCalledOnce();
  expect(onBots).not.toHaveBeenCalled();
});

it("keeps what narrows the list behind Filter, in sight while something is narrowed, and clears it in one press", async () => {
  const c = await show([row("a", "Trip", { unread: true }), row("b", "Bills")]);
  expect(narrow()?.hidden).toBe(true);
  expect(button("Filter")?.getAttribute("aria-expanded")).toBe("false");
  await press("Filter");
  expect(narrow()?.hidden).toBe(false);
  await act(() => { [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Filter chats"] button')].find((b) => b.textContent?.startsWith("Unread"))?.click(); });
  expect(titles()).toEqual(["Trip"]);
  expect(narrow()?.hidden).toBe(false);
  await press("Clear filters");
  expect(c.setChatFilter).toHaveBeenLastCalledWith("all");
  expect(titles()).toEqual(["Trip", "Bills"]);
  expect(narrow()?.hidden).toBe(true);
});

const head = (title: string) => [...root.querySelectorAll<HTMLButtonElement>("button.list-head")].find((b) => b.querySelector(".mini-sh-t")?.textContent === title);

it("remembers a day that was folded away", async () => {
  const kept: Record<string, unknown> = {};
  const kv = { get: async (k: string) => kept[k], set: async (k: string, v: unknown) => { kept[k] = v; } };
  const convs = [row("a", "Plan"), row("b", "Trip", { updatedAt: Date.now() - DAY })];
  await show(convs, {}, {}, { kv });
  expect(head("Yesterday")?.getAttribute("aria-expanded")).toBe("true");
  await act(() => { head("Yesterday")?.click(); });
  expect(titles()).toEqual(["Plan"]);
  await act(() => render(null, root));
  await show(convs, {}, {}, { kv });
  await vi.waitFor(() => expect(head("Yesterday")?.getAttribute("aria-expanded")).toBe("false"));
  expect(titles()).toEqual(["Plan"]);
});

it("folds a day and keeps in sight what is new, open or at work; what waits, is pinned or a bot stands over the days", async () => {
  const convs = [
    row("a", "Trip"), row("o", "Open one"), row("n", "New one", { unread: true }), row("r", "Emails"),
    row("b", "Brief", { bot: true }), row("p", "Weekly review", { pinned: true }), row("w", "Tickets", { lastStatus: "waiting" }),
  ];
  await show(convs, { conv: { id: "o" } as UiState["conv"], sessions: { r: { conversationId: "r", running: true, queue: [] } } as unknown as UiState["sessions"] });
  expect(titles()).toEqual(["Tickets", "Weekly review", "Brief", "Trip", "Open one", "New one", "Emails"]);
  expect([...root.querySelectorAll(".list-head .mini-sh-t")].map((n) => n.textContent)).toEqual(["Needs you", "Today"]);
  expect(chat("Weekly review")?.querySelector('[aria-label="Pinned"]')).not.toBeNull();
  await act(() => { head("Today")?.click(); });
  expect(titles()).toEqual(["Tickets", "Weekly review", "Brief", "Open one", "New one", "Emails"]);
  expect(head("Today")?.getAttribute("aria-label")).toBe("Today, 4");
});

it("shows five bots and puts the rest behind one row, but for one with news", async () => {
  const bots = ["A", "B", "C", "D", "E", "F", "G", "H"].map((t) => row(t, t, { bot: true, unread: t === "G" }));
  await show(bots);
  expect(titles()).toEqual(["A", "B", "C", "D", "E", "G"]);
  await press("2 more bots");
  expect(titles()).toHaveLength(8);
  await press("Fewer bots");
  expect(titles()).toHaveLength(6);
});

it("keeps a project's chats among the others by day, with the project as a word of the row", async () => {
  await show([row("a", "Plan", { project: "Garden" }), row("b", "Trip"), row("c", "Beds", { project: "Garden", lastStatus: "running" })]);
  const line = (title: string) => chat(title)?.querySelector(".conv-line")?.textContent;
  expect(titles()).toEqual(["Plan", "Trip", "Beds"]);
  expect([line("Plan"), line("Trip"), line("Beds")]).toEqual(["Garden", undefined, "Garden · Working"]);
});

it("draws a bot with what it last said, else what it is for, and its trouble before both", async () => {
  await show([
    row("b1", "Brief", { bot: true, botRole: "Reads your mail", botSaid: "Three meetings today." }),
    row("b2", "Watcher", { bot: true, botRole: "Watches releases" }),
    row("b3", "Sorter", { bot: true, botSaid: "Filed 4 receipts.", lastStatus: "error" }),
    row("a", "Trip"),
  ]);
  const line = (title: string) => chat(title)?.querySelector(".conv-line")?.textContent;
  expect(["Brief", "Watcher", "Sorter", "Trip"].map(line)).toEqual(["Three meetings today.", "Watches releases", "Last run failed", undefined]);
  // Said once: on its face and in the line, not a third time at the row's end.
  expect(chat("Sorter")?.querySelector(".ag-status-dot") ?? null).toBeNull();
});

it("archives a chat with one press, with Undo, and offers that for no bot and no chat that waits or works", async () => {
  const c = await show([row("a", "Trip"), row("b", "Brief", { bot: true }), row("w", "Tickets", { lastStatus: "waiting" })]) as unknown as { archive: ReturnType<typeof vi.fn>; state: UiState; set(p: Partial<UiState>): void };
  c.archive = vi.fn(async (id: string, archived: boolean) => { c.set({ convs: c.state.convs.map((x) => (x.id === id ? { ...x, archived } : x)) }); });
  expect([...root.querySelectorAll(".put-away button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Archive chat Trip"]);
  await press("Archive chat Trip");
  await vi.waitFor(() => expect(root.textContent).toContain("Archived “Trip”"));
  await press("Undo archiving Trip");
  expect(c.archive).toHaveBeenLastCalledWith("a", false);
});

it("offers a first chat's worth of words when there is none, with importing as the quieter way", async () => {
  const c = await show([]);
  expect(root.textContent).toContain("No chats yet");
  expect(button("Filter")).toBeUndefined();
  expect(root.querySelector(".btn.primary")).toBeNull();
  await press("Import chats");
  expect(c.set).toHaveBeenCalledWith({ importChats: true });
});

it("tells what a row has no room for on a card beside it, and shows none for a short name with nothing behind it", async () => {
  await show([
    row("b", "Brief", { bot: true, botRole: "Reads your mail", botSaid: "Three meetings today, and the landlord wants an answer by noon." }),
    row("f", "Second try", { forkOf: { conversationId: "a", title: "Dunning copy" } }),
    row("l", "A name that is cut"), row("a", "Trip"),
  ]);
  const card = () => document.querySelector(".mini-hovercard");
  const rest = async (title: string) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => { chat(title)?.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" })); vi.advanceTimersByTime(700); });
    vi.useRealTimers();
  };
  const leave = async (title: string) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => { chat(title)?.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" })); vi.advanceTimersByTime(700); });
    vi.useRealTimers();
  };
  const lines = () => [...(card()?.querySelectorAll("span") ?? [])].map((n) => n.textContent?.replace(/^Last used .*/, "Last used"));
  await rest("Trip");
  expect(card()).toBeNull();
  await rest("Brief");
  expect(lines()).toEqual(["Brief", "Reads your mail", "Three meetings today, and the landlord wants an answer by noon.", "Last used"]);
  expect(chat("Brief")?.getAttribute("aria-describedby")).toBe(card()?.id);
  await leave("Brief");
  expect(card()).toBeNull();
  await rest("Second try");
  expect(lines()).toContain("Forked from Dunning copy");
  await leave("Second try");
  const cut = chat("A name that is cut")?.querySelector(".t");
  if (cut) Object.defineProperty(cut, "scrollWidth", { value: 300 });
  await rest("A name that is cut");
  expect(lines()[0]).toBe("A name that is cut");
});

it("stops saying what a chat is on as soon as its run is over, also while its session still closes", async () => {
  const sessions = { a: { conversationId: "a", running: true, runId: "r", queue: [] } } as unknown as UiState["sessions"];
  const run = (status: string) => ({ r: { id: "r", conversationId: "a", status, steps: [] } }) as unknown as UiState["runs"];
  await show([row("a", "Trip", { unread: true })], { sessions, runs: run("running") });
  expect(chat("Trip")?.querySelector(".conv-line")).not.toBeNull();
  expect(chat("Trip")?.querySelector(".ubadge")).toBeNull();
  await show([row("a", "Trip", { unread: true })], { sessions, runs: run("done") });
  expect(chat("Trip")?.querySelector(".conv-line")).toBeNull();
  expect(chat("Trip")?.querySelector(".ubadge")).not.toBeNull();
});
