// @vitest-environment happy-dom
// How the week went, in the shell against a small stand-in for the Portal: what is offered, what sharing, changing and taking back a
// recap writes, and what Home says of it. state/weekRecap.e2e.test.ts does the same with three people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { goalId, goalValue } from "../state/goals";
import { goalsChanged, goalsSheet, resetGoalsForTests } from "../state/goalsStore";
import { apps, contexts, layout, status, toasts } from "../state/store";
import { dayKey } from "../state/starterSets";
import { recapId, recapValue, weekKey } from "../state/weekRecap";
import { openWeek, resetWeekForTests, weekSheet } from "../state/weekRecapStore";
import { paletteCommands } from "./commands";
import { HomeGoals } from "./HomeGoals";
import { WeekCard } from "./WeekCard";
import { WeekDialog } from "./WeekDialog";

const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, rooms: {} as Record<string, Record<string, Entry>>, seq: 0, writes: 0, down: false }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  // A room, by its name, that takes ops as the Portal does.
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    const name = /\/([a-z-]+)(?:\/ops)?(?:\?|$)/.exec(path)?.[1] ?? "";
    portal.rooms[name] ??= {};
    const room = portal.rooms[name];
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    portal.writes++;
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, portal: async (_a: string, _m: string, path: string) => { await Promise.resolve(); return structuredClone(portal.answers[path.split("?")[0]] ?? {}); } } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const type = async (el: HTMLTextAreaElement | null | undefined, v: string) => { await act(async () => { must(el).value = v; must(el).dispatchEvent(new Event("input", { bubbles: true })); }); };
const box = (label: string) => [...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.querySelector("input");
const words = () => must(dialog()).querySelector("textarea");
const card = () => root.querySelector<HTMLElement>(".week-told");
const tree = (role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(WeekCard, { quiet }), h(HomeGoals, { quiet }), h(WeekDialog, {})), root); }); await flush(); };
const WEEK = weekKey(Date.now());
const open = async (week = WEEK) => { await act(async () => { openWeek(undefined, week); }); await flush(); };
const put = (room: string, id: string, value: unknown) => { portal.rooms[room] ??= {}; portal.rooms[room][id] = { value, seq: ++portal.seq, by: "u_asha", at: Date.now() }; };
const goal = (id: string, title: string, tasks: string[] = [], more: object = {}) => put("goals", goalId(id), goalValue({ title, tasks, milestones: [], shelf: [], pos: portal.seq, ...more }));
const kept = () => portal.rooms.goals?.[recapId(WEEK)]?.value as Record<string, unknown> | undefined;
const recap = (words: string, by = "Asha", lines: object = {}) => put("goals", recapId(WEEK), recapValue({ words, lines: { goals: [], done: [], decided: [], open: [], ...lines } }, by));
const changed = () => heard({ type: "portal.collab.ops", target: { id: "core/goals" } });
const undo = async () => { await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush(); };
const heard = async (ev: object, ms = 8) => { await act(async () => { goalsChanged({ account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, ...ev } as never); }); await flush(ms); };
const task = (id: string, title: string, column = "todo", more: object = {}) => ({ id, title, column, updatedAt: Date.now() - 1, assignee: "user:u_asha", assigneeLabel: "Asha", ...more });

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetGoalsForTests(); resetWeekForTests();
  Object.assign(portal, { rooms: {}, seq: 0, writes: 0, down: false });
  portal.answers = {
    "workspaces/ws/board": { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [task("t1", "Write the copy", "done"), task("t2", "Take the pictures"), task("t3", "Check it on phones", "todo", { due: dayKey(Date.now()) })] },
    "workspaces/ws/milestones": { milestones: [] },
  };
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never;
  apps.value = [[NOTES, "Notes"], [BOARD, "Board"]].map(([id, name]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, views: [{ id: "main", title: "Main", slots: ["pane"] }] } })) as never;
  contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("sharing a recap", () => {
  it("offers what the work says, and writes only what was chosen, once it is shared", async () => {
    goal("a", "Open the beta", ["t1", "t2"]);
    await show(); await open();
    await flush(30);
    expect(document.activeElement).toBe(words()); // the field to type in, not a button in the footer
    expect(dialog()?.textContent).toContain("Nobody sees it before you share it");
    expect([...must(dialog()).querySelectorAll("legend")].map((x) => x.textContent)).toEqual(["Goals", "Finished", "Still open"]);
    expect(dialog()?.textContent).not.toContain("Asha");
    await click(box("1 more open task on the board"));
    await type(words(), "A good week");
    expect(portal.writes).toBe(0);
    await click(button("Share recap"));
    const now = must(kept());
    expect(now).toMatchObject({ v: 1, by: "Ben", words: "A good week", goals: ["Open the beta: 1 of 2 done"], done: ["Write the copy"], decided: [] });
    expect(now.open).toEqual([expect.stringMatching(/^Check it on phones, due /)]);
    // It reads as everybody reads it, and is no news to whoever wrote it.
    expect(dialog()?.querySelector(".week-said")?.textContent).toContain("A good week");
    expect(card()).toBeNull();
    await undo();
    expect(kept()).toBeUndefined();
    expect(button("Share recap")).toBeTruthy();
  });
  it("needs a line or a word, and says so when a week has nothing", async () => {
    portal.answers["workspaces/ws/board"] = { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [] };
    await show(); await open();
    expect(dialog()?.textContent).toContain("Nothing was finished, decided or planned that week.");
    expect(button("Share recap")?.disabled).toBe(true);
    await type(words(), "We were all away");
    expect(button("Share recap")?.disabled).toBe(false);
  });
  it("chooses all or none of a longer part", async () => {
    portal.answers["workspaces/ws/board"] = { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: Array.from({ length: 9 }, (_, i) => task(`d${i}`, `Done ${i}`, "done")) };
    await show(); await open();
    expect(must(dialog()).querySelectorAll(".week-part input").length).toBe(6);
    await click(button("Choose none: Finished"));
    expect(button("Share recap")?.disabled).toBe(true);
    await click(button("Show 3 more: Finished"));
    await click(box("Done 8"));
    await click(button("Share recap"));
    expect(kept()?.done).toEqual(["Done 8"]);
  });
  it("keeps both when a teammate shared one a moment before", async () => {
    await show(); await open();
    await type(words(), "Mine");
    recap("Theirs", "Asha", { done: ["Something else"] });
    await click(button("Share recap"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toMatch(/A teammate shared a recap of this week/);
    expect(kept()?.words).toBe("Theirs");
    expect(words()?.value).toBe("Theirs\n\nMine");
    await click(button("Save changes"));
    expect(kept()).toMatchObject({ words: "Theirs\n\nMine", done: ["Something else", "Write the copy"] });
  });
  it("says that nothing was kept while the Portal is away, and keeps the words", async () => {
    await show(); await open();
    await type(words(), "Mine");
    portal.down = true;
    await click(button("Share recap"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toMatch(/cannot reach your team/);
    expect(words()?.value).toBe("Mine");
  });
});

describe("a recap that is there", () => {
  it("is changed from what it says, and taken out, each with a way back", async () => {
    recap("Good", "Asha", { done: ["Old line"] });
    await show(); await open();
    expect(dialog()?.textContent).toContain("Shared by Asha");
    await click(button("Change it"));
    // What was chosen is ticked; what Mini offers beside it is not.
    expect([box("Old line")?.checked, box("Write the copy")?.checked]).toEqual([true, false]);
    expect(button("Save changes")?.disabled).toBe(true);
    await click(box("Write the copy"));
    await click(button("Save changes"));
    expect(kept()).toMatchObject({ words: "Good", done: ["Old line", "Write the copy"] });
    await undo();
    expect(kept()?.done).toEqual(["Old line"]);
    await click(button("Change it")); await click(button("Take this recap out"));
    expect(kept()).toBeUndefined();
    await undo();
    expect(kept()?.words).toBe("Good");
  });
  it("is only read by somebody who may only look", async () => {
    contexts.value = tree("viewer");
    await show(); await open();
    expect(dialog()?.textContent).toContain("No recap of this week yet");
    recap("Good");
    await changed(); await flush(30);
    expect(dialog()?.querySelector(".week-said")?.textContent).toContain("Good");
    expect([button("Change it"), button("Share recap")]).toEqual([undefined, undefined]);
  });
});

describe("on Home", () => {
  it("shows a teammate's recap until it is read, and again when it is changed", async () => {
    await show();
    expect(card()).toBeNull();
    recap("Good", "Asha", { done: ["a", "b", "c", "d", "e"], decided: ["Yearly plans only"] });
    await changed();
    expect(card()?.querySelector("h2")?.textContent).toBe("This week in Design");
    expect([...must(card()).querySelectorAll("dd")].map((d) => d.textContent)).toEqual(["a", "b", "c", "2 more", "Yearly plans only"]);
    await click(button("Got it: how the week went", root));
    expect(card()).toBeNull();
    recap("Better");
    await changed();
    expect(card()?.textContent).toContain("Better");
    await click(button("Open the recap", root));
    expect(weekSheet.value?.week).toBe(WEEK);
    await show(true);
    expect(card()).toBeNull();
  });
  it("draws what a teammate wrote as text", async () => {
    recap("<img src=x onerror=alert(1)>", "<b>A</b>", { done: ["<script>1</script>"] });
    await show();
    expect(card()?.querySelector("img, b, script")).toBeNull();
  });
});

it("is a command where a team is, and leads to the goals", async () => {
  await show(); await open();
  expect(paletteCommands().some((c) => c.title === "How the week went…")).toBe(true);
  await click(button("Goals…"));
  expect([weekSheet.value, goalsSheet.value?.scope.kind]).toEqual([null, "workspace"]);
});
