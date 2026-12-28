// @vitest-environment happy-dom
// "Back to work" in My tasks over a small Portal: the line, what came of each task, and the way back for the ones ticked.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askBackBody, finishedBody, giveBackBody, handoverBody, takeBackBody, takeBody } from "@mini/briefs/handover";

const sdk = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), world: undefined as unknown, kv: new Map<string, unknown>(), view: { id: "mine" } as { id: string; params?: unknown; resume?: boolean }, commands: new Set<(c: unknown) => void>() }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: {
  // As the host does it: a value goes in only over the one that was read.
  kv: { get: async (k: string, ws: string) => structuredClone(sdk.kv.get(`${ws} ${k}`)) },
  cap: async (_cap: string, _call: string, p: { key: string; expected: { value?: unknown }; replacement: { value: unknown }; expectedWorkspace: string }) => {
    const at = `${p.expectedWorkspace} ${p.key}`, swapped = JSON.stringify(sdk.kv.get(at)) === JSON.stringify(p.expected.value);
    if (swapped) sdk.kv.set(at, p.replacement.value);
    return { swapped };
  },
  get view() { return sdk.view; }, on: (ev: string, fn: (c: unknown) => void) => { if (ev === "command") sdk.commands.add(fn); return () => { sdk.commands.delete(fn); }; }, activeInterval: () => () => {}, ui: { setTitle() {}, openView: sdk.openView, toast: sdk.toast, toastError: sdk.toastError } } }));
vi.mock("../src/api", async () => {
  const w = () => sdk.world as ReturnType<typeof import("./hand-world").world>;
  const bare = (s?: string) => (s ?? "").split("/").at(-1);
  return { whoAmI: async () => w().me, apiFor: (ctx: { workspace: string; project?: string }) => new Proxy({}, { get: (_, k) => k === "board" ? async () => w().board(`${bare(ctx.workspace)}/${ctx.project ?? ""}`) : (w().api as unknown as Record<string | symbol, unknown>)[k] }) };
});
vi.mock("../src/sidebar", () => ({ publishSidebar: async () => {}, onSidebarActivate: () => () => {}, onOpenRow: () => () => {} }));
import { MyTasks } from "../src/MyTasks";
import type { MyTask } from "../src/core";
import { forgetReads } from "../src/handReads";
import { asha, ben, cy, lost, refused, world } from "./hand-world";

const DAY = 86_400_000, ctx = { account: "acct", org: "o", workspace: "acct/w1" };
const root = document.createElement("div");
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}\n${document.body.textContent}`); return v; };
const text = () => document.body.textContent ?? "";
const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const find = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => name(b) === want).at(-1);
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r)); }); };
const doing = async (run: () => void) => { await act(async () => { run(); }); await settle(); };
const press = (want: string) => doing(() => must(find(want), `button ${want}`).click());
const tick = (title: string) => doing(() => must([...document.querySelectorAll("label.mini-check")].find((l) => l.textContent?.startsWith(title))?.querySelector("input"), `box ${title}`).click());
const group = (title: string) => document.querySelector(`section[aria-label="${title}"]`)?.textContent ?? "";
const show = async (w: ReturnType<typeof world>) => { sdk.world = w; await doing(() => { render(<MyTasks ctx={ctx} />, root); }); };
beforeEach(() => { sdk.kv.clear(); sdk.view = { id: "mine" }; forgetReads(); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); sdk.toast.mockReset(); sdk.toastError.mockReset(); sdk.openView.mockReset(); });

/** Asha handed these to Ben five days ago; `kept`: on this device. */
function away(ids: string[], more: { write?: boolean; kept?: boolean } = {}) {
  const w = world(asha, { "w1/": more }), at = Date.now() - 5 * DAY;
  for (const id of ids) {
    w.add(id, { holder: ben, by: asha }); w.say(id, asha, handoverBody("b", {}), { createdAt: at });
  }
  if (more.kept !== false) sdk.kv.set('acct/w1 teamboard.back.["o","a"]', { given: Object.fromEntries(ids.map((id) => [id, at])), shut: 0 });
  return w;
}
const move = (w: ReturnType<typeof world>, id: string, column: string) => w.tasks.set(id, { ...w.tasks.get(id), column, done: column === "done" } as MyTask);
/** Page is finished, Poster is with Ben, nobody answered about Plan, and Trip was passed on. */
function four() {
  const w = away(["Page", "Poster", "Plan", "Trip"]);
  w.say("Page", ben, finishedBody(["a"], "Printed and sent")); move(w, "Page", "done");
  w.say("Poster", ben, takeBody("a")); w.say("Poster", ben, "Waiting for the photos");
  w.give("Trip", cy, ben);
  return w;
}

describe("the line in My tasks", () => {
  it("offers a look, opens the tasks grouped by what came of them, and is gone once they were seen", async () => {
    const w = four();
    await show(w);
    expect(text()).toMatch(/You handed over 4 tasks on \w+/);
    // Nothing more is read for the line: only "to look over" reads the finished one.
    expect(w.calls.filter(([c]) => c === "comments" || c === "read").map(([, id]) => id)).toEqual(["Page"]);
    await press("See what happened");
    // The keyboard is in the dialog, on the first thing that can be done there.
    expect(document.activeElement?.closest('[role="dialog"]')?.textContent).toContain("Printed and sent");
    expect(group("Finished")).toContain("Printed and sent");
    expect(group("Still being worked on")).toContain("Ben, today: Waiting for the photos");
    expect(group("Nobody answered")).toContain("Ben has not answered");
    expect(group("Given back or passed on")).toContain("Ben passed it on to Cy");
    expect(document.querySelectorAll('[role="dialog"] input[type="checkbox"]')).toHaveLength(2);
    await press("Leave them");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(w.writes()).toEqual([]);
    expect(find("See what happened")).toBeUndefined();
    await press("More");
    expect(find("Back to work")).toBeDefined();
  });
  it("stays away once it is dismissed, also after My tasks is opened again", async () => {
    const w = four();
    await show(w);
    await press("Dismiss what happened to the tasks you handed over");
    expect(find("See what happened")).toBeUndefined();
    act(() => render(null, root));
    await show(w);
    expect(find("See what happened")).toBeUndefined();
  });
  it("comes from the press of \"Hand over my work\" itself, not on the same day", async () => {
    const w = world(asha); w.add("Page"); w.add("Poster");
    await show(w);
    await press("More"); await press("Hand over my work");
    await act(async () => { must(document.querySelector<HTMLButtonElement>(".hm-form > div .mini-listbox")).click(); });
    await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent === "Ben")).click(); });
    await press("Hand over 2 tasks"); await press("Done");
    expect(find("See what happened")).toBeUndefined();
    act(() => render(null, root));
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 3 * DAY });
    try { await show(w); expect(text()).toMatch(/You handed over 2 tasks on \w+\. See what happened/); } finally { vi.useRealTimers(); }
  });
});

describe("Back to work", () => {
  const open = async (w: ReturnType<typeof world>) => { await show(w); await press("More"); await press("Back to work"); };
  it("takes back what nobody answered and asks for what a teammate has, each once, and says so first", async () => {
    const w = four();
    await open(w);
    await tick("Poster"); await tick("Plan");
    expect(text()).toContain("1 task comes back to you at once, and Ben will be told. Ben will be asked for 1 task, and keeps it until it is given back.");
    expect(w.writes()).toEqual([]);
    const go = must(find("Take back 1, ask for 1"));
    await doing(() => { go.click(); go.click(); });
    expect(w.tasks.get("Plan")?.assignee).toBe("user:a");
    expect(w.tasks.get("Poster")?.assignee).toBe("user:b");
    expect(w.said("Plan").at(-1)).toBe(takeBackBody("b"));
    expect(w.said("Poster").at(-1)).toBe(askBackBody("b"));
    expect(w.writes()).toHaveLength(3);
    expect(text()).toContain("1 task came back to you. You asked for 1 task.");
    expect(text()).toContain("Asked Ben. It stays with them until they give it back");
    await press("Done");
    await press("More"); await press("Back to work");
    expect(group("Still being worked on")).toContain("You asked Ben for it back");
    expect(group("Given back or passed on")).toContain("You have it again");
    expect(document.querySelectorAll('[role="dialog"] input[type="checkbox"]')).toHaveLength(0);
  });
  it("leaves a task that was answered, finished or passed on after the list was read, and shows the tasks again", async () => {
    const w = away(["Page", "Poster", "Plan"]);
    await open(w);
    await press("Tick all: Nobody answered");
    w.say("Page", ben, takeBody("a")); move(w, "Poster", "done"); w.give("Plan", cy, ben);
    await press("Take back 3 tasks");
    expect(w.writes()).toEqual([]);
    expect(text()).toContain("Nothing was changed.");
    expect(text()).toContain("Ben answered a moment ago, so it stays with them.");
    must(find("Look at the tasks again")).focus();
    await press("Look at the tasks again");
    expect(document.activeElement?.className).toBe("bw-box");
    await tick("Page"); await press("Ask for 1 task");
    expect(w.writes()).toEqual([["say", "Page", askBackBody("b")]]);
  });
  it("tries the rest again after the portal was out of reach, and repeats nothing", async () => {
    const w = away(["Page", "Poster", "Plan"]);
    await open(w); await press("Tick all: Nobody answered");
    let down = false;
    w.trouble.on = (c) => { if (down) throw refused("network_error", 0); if (c === "say") down = true; return undefined; };
    await press("Take back 3 tasks");
    expect(text()).toContain("1 task came back to you.");
    w.trouble.on = () => undefined;
    await press("Try 2 tasks again");
    expect(text()).toContain("3 tasks came back to you.");
    for (const id of ["Page", "Poster", "Plan"]) expect(w.said(id).filter((b) => b === takeBackBody("b"))).toHaveLength(1);
  });
  it("keeps a word that did not go out, asks before closing over it, and sends it alone", async () => {
    const w = away(["Page", "Poster"]);
    await open(w); await tick("Page");
    w.trouble.on = (c) => { if (c === "say") throw refused("invalid_input", 400); return undefined; };
    await press("Take back 1 task");
    expect(text()).toContain("You have this task again, but Ben was not told.");
    await press("Done");
    expect(text()).toContain("One note was not sent. Close all the same?");
    await press("Go back");
    w.trouble.on = () => undefined;
    await press("Send the note again: Page");
    expect(w.said("Page").filter((b) => b === takeBackBody("b"))).toHaveLength(1);
    expect(w.calls.filter(([c]) => c === "give")).toHaveLength(1);
  });
  it("asks before it stops half way, and finishes the task on its way when My tasks is closed", async () => {
    const w = away(["Page", "Poster"]);
    await open(w); await press("Tick all: Nobody answered");
    let go = () => {};
    w.trouble.on = (c) => (c === "give" ? new Promise<undefined>((r) => { go = () => r(undefined); }) : undefined);
    await press("Take back 2 tasks");
    await press("Close");
    expect(text()).toContain("2 tasks not done yet. Stop here?");
    act(() => render(null, root));
    await doing(() => { go(); });
    expect(w.writes().map(([c]) => c)).toEqual(["give", "say"]);
  });
  it("says which tasks could not be read, and never names one that I can no longer see", async () => {
    const w = four();
    w.trouble.on = (c, id) => { if (c === "read" && id === "Plan") throw lost(); if (c === "read" && id === "Trip") throw refused("not_found", 404); return undefined; };
    w.tasks.delete("Page");
    await open(w);
    expect(text()).toContain("1 task could not be read.");
    expect(document.querySelector(".bw-unread")?.textContent).toBe("Plan");
    expect(text()).toContain("2 tasks left out: deleted, or on a board you can no longer see.");
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/Page|Trip/);
    w.trouble.on = () => undefined;
    await press("Try again");
    expect(group("Nobody answered")).toContain("Plan");
  });
  it("says when nothing can be read at all, and tries again", async () => {
    const w = four();
    await show(w);
    w.trouble.on = () => { throw lost(); };
    await press("See what happened");
    expect(find("Take back")).toBeUndefined();
    w.trouble.on = () => undefined;
    await press("Try again");
    expect(group("Finished")).toContain("Page");
  });
  it("shows a person who can only look at the board what happened, with nothing to tick", async () => {
    const w = away(["Page", "Poster"], { write: false });
    await open(w);
    expect(group("Nobody answered")).toContain("Page");
    expect(document.querySelector('[role="dialog"] input')).toBeNull();
    expect(find("Leave them")).toBeUndefined();
  });
  it("finds the tasks by their notes on another device, without a line, and opens one", async () => {
    const w = away(["Page", "Poster"], { kept: false });
    w.give("Poster", asha, ben); w.say("Poster", ben, giveBackBody("a", "No time"));
    w.add("Other", { holder: ben, by: asha }); w.say("Other", asha, "@{b} have a look");
    await open(w);
    expect(find("See what happened")).toBeUndefined();
    expect(group("Given back or passed on")).toContain("Ben gave it back to you: No time");
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Other");
    await press("Open: Page");
    expect(sdk.openView).toHaveBeenCalledWith(expect.objectContaining({ params: { task: "Page" } }));
  });
  it("is not in the menu for a person who handed nothing over", async () => {
    const w = world(asha); w.add("Page"); w.add("Poster");
    await show(w); await press("More");
    expect(find("Hand over my work")).toBeDefined();
    expect(find("Back to work")).toBeUndefined();
  });
});

describe("after somebody covered", () => {
  /** What was due meanwhile: Page is Asha's and finished, Poster is with Ben. Neither was handed over with a note. */
  const covered = () => { const w = world(asha); w.add("Page"); w.add("Poster", { holder: ben, by: ben }); w.add("Other", { holder: ben, by: ben }); move(w, "Page", "done"); return w; };
  const back = (tasks: unknown) => ({ back: { at: Date.now() - 5 * DAY, tasks } });
  it("opens with what came of the tasks Home names, and changes nothing by itself", async () => {
    sdk.view = { id: "mine", params: back(["Page", "Poster", "Gone", 4]) };
    const w = covered();
    await show(w);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("What came of 2 tasks while you were away.");
    expect(group("Finished")).toContain("Page");
    expect(group("Given back or passed on")).toContain("Ben has it now");
    expect(text()).toContain("1 task left out");
    expect(text()).not.toContain("Other");
    await press("Close");
    expect([document.querySelector('[role="dialog"]'), w.writes()]).toEqual([null, []]);
  });
  it("opens the same way while My tasks is up, and not again in a window that is loaded again", async () => {
    const w = covered();
    sdk.view = { id: "mine", params: back(["Page"]), resume: true };
    await show(w);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    for (const params of [null, { back: "Page" }, { back: { tasks: ["Page"] } }, back([])]) await doing(() => { for (const fn of sdk.commands) fn({ name: "view.params", args: { params } }); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await doing(() => { for (const fn of sdk.commands) fn({ name: "view.params", args: { params: back(["Page"]) } }); });
    expect(group("Finished")).toContain("Page");
  });
});
