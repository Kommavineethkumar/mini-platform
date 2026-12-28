// @vitest-environment happy-dom
// Team rules, in the shell against a small stand-in for the Portal: what the dialog says to each person, and what adding, changing,
// switching and taking out a rule writes. state/teamRulesRun.test.ts has what rules do; teamRules.e2e.test.ts has several real people.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ruleId, ruleValue, runValue, type RuleWords } from "@mini/types/teamRules";
import { apps, contexts, status, toasts } from "../state/store";
import { goalsSheet } from "../state/goalsStore";
import { looksSheet } from "../state/lookBackStore";
import { pollsSheet } from "../state/pollsStore";
import { openRules, openRulesFor, rulesHeard, rulesSheet } from "../state/teamRulesOpen";
import { forgetRules } from "../state/teamRulesStore";
import { paletteCommands } from "./commands";
import { RulesDialog } from "./RulesDialog";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, rooms: {} as Record<string, Record<string, Entry>>, seq: 0, writes: 0, down: false, shut: [] as string[], actions: [] as object[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  // A room, by its name, that takes ops as the Portal does.
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    await Promise.resolve();
    const [, id = "", room_ = ""] = /\/collab\/[a-z]+\/(?:acc%2F)?([^/]+)\/([a-z-]+)/.exec(path) ?? [], name = id === "ws" ? room_ : `${id}:${room_}`;
    if (portal.shut.includes(id)) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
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
  return { ...m, req, api: { ...m.api, actions: async () => structuredClone(portal.actions), portal: async (_a: string, _m: string, path: string) => { await Promise.resolve(); if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never); return structuredClone(portal.answers[path.split("?")[0]] ?? {}); } } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const named = <T extends Element>(name: string) => [...must(dialog()).querySelectorAll<HTMLElement>("select, input")].find((e) => e.getAttribute("aria-label") === name || (e as HTMLInputElement).labels?.[0]?.textContent === name) as unknown as T | undefined;
const type = async (name: string, v: string) => { const el = must(named<HTMLInputElement>(name)); await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const choose = async (name: string, v: string) => { const el = must(named<HTMLSelectElement>(name)); expect([...el.options].map((o) => o.value)).toContain(v); await act(async () => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }); };
const offered = (name: string) => [...must(named<HTMLSelectElement>(name)).options].map((o) => o.textContent);
const says = () => dialog()?.querySelector(".rules-says")?.textContent;
const list = () => [...must(dialog()).querySelectorAll(".rules-one h3")].map((e) => e.textContent);
const tree = (role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const open = async (did = false) => { await act(async () => { render(h(RulesDialog, {}), root); openRules(undefined, did); }); await flush(); };
const ASHA = { id: "u_asha", name: "Asha" }, ME = { id: "u_me", name: "Ben" };
const put = (room: string, id: string, value: unknown, by = "u_asha") => { portal.rooms[room] ??= {}; portal.rooms[room][id] = { value, seq: ++portal.seq, by, at: Date.now() }; };
const rule = (id: string, r: Partial<RuleWords> = {}, on = true) => put("rules", ruleId(id), ruleValue({ when: { on: "done" }, does: [{ do: "shelf" }], ...r, on, by: ASHA, pos: portal.seq }));
const kept = () => Object.entries(portal.rooms.rules ?? {}).filter(([id]) => id.startsWith("rule-")).map(([, e]) => e.value as Record<string, unknown>);

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); forgetRules(); rulesSheet.value = null;
  Object.assign(portal, { rooms: {}, seq: 0, writes: 0, down: false, shut: [] as string[], actions: [] });
  portal.answers = { "workspaces/ws/board": { board: { columns: [{ id: "todo", name: "To do" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }] }, tasks: [], people: [ME, { id: "u_priya", name: "Priya" }] } };
  status.value = "online" as never; toasts.value = []; contexts.value = tree(); apps.value = [];
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("a day that comes", () => {
  it("is set with how often and which day, and says when it runs first", async () => {
    await open(); await click(button("Add a rule"));
    await choose("What starts the rule", "time");
    expect(offered("What the rule does")).toEqual(["Add a task", "Start a look back", "Ask everybody a question", "Start a note", "Put a time on the Schedule"]);
    expect(offered("For")).toEqual(["Nobody yet", "Ben (you)", "Priya"]);
    await type("Name of the new task", "Plan the week"); await choose("On which day", "5");
    expect(says()).toBe("Every Friday, add a task “Plan the week”.");
    expect(dialog()?.querySelector(".rules-hint")?.textContent).toMatch(/^First on Friday, .+\. The first Mini/);
    await choose("How often", "month"); await choose("On which day", "31");
    expect(says()).toBe("On the last day of each month, add a task “Plan the week”.");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ when: { on: "time", each: "month", day: 31 } });
    expect(toasts.value[0]?.text).toMatch(/^The rule is on, and first runs on /);
    expect(dialog()?.querySelector(".rules-one")?.textContent).toMatch(/You added this\. Next on /);
  });
  it("is listed with the task it added, which opens, and no item to open", async () => {
    put("ruleruns", "run-1", runValue({ rule: "r", words: "Every Monday, add a task “Plan”", item: { app: "core", key: "day:2026-12-28", title: "Monday, December 28" }, steps: [{ words: "Added the task “Plan: Dec 28”", ok: true, back: { kind: "task", id: "t9", at: 1 } }], state: "done", day: "time", who: ASHA, at: Date.now() }));
    rule("r"); await open(true);
    expect(dialog()?.querySelector("[data-run] h3 button")).toBeNull();
    expect(dialog()?.textContent).toContain("It ran in Asha’s Mini");
    expect(button("Open the task")).toBeDefined();
  });
});

describe("a row in a table", () => {
  const COLUMNS = [{ id: "c1", name: "Customer" }, { id: "c2", name: "Status" }];
  it("is offered where the team shares a table, and asks which one and what the row says", async () => {
    await open(); await click(button("Add a rule"));
    expect(offered("What starts the rule")).not.toContain("A row is added to a table");
    await click(button("Back"));
    put("tables", "t:orders", { name: "Orders", columns: COLUMNS }); await act(async () => { render(null, root); }); forgetRules(); await open(); await click(button("Add a rule"));
    await choose("What starts the rule", "row");
    expect(offered("Which table")).toEqual(["Choose a table", "In Orders"]);
    expect(named("Which rows")).toBeUndefined();
    await choose("Which table", "orders");
    expect(offered("Which rows")).toEqual(["Any new row", "When it says something under Customer", "When it says something under Status"]);
    await choose("Which rows", "c2"); await type("Name of the new task", "Pack it");
    expect(must(button("Save rule")).disabled).toBe(true);
    await type("What it says there", "Paid"); await choose("For", "who");
    expect(says()).toBe("When a row in Orders says “Paid” under Status, add a task “Pack it” for whoever wrote it.");
    expect(offered("For")).toContain("Whoever wrote it");
    expect(must(named("What starts the rule")).getAttribute("aria-describedby")).toBe(must(dialog()?.querySelector(".rules-when .rules-hint")).id);
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ when: { on: "row", table: { id: "orders", name: "Orders" }, where: { id: "c2", name: "Status", is: "Paid" } } });
    expect(toasts.value[0]?.text).toBe("The rule is on, for rows that say so from now on");
  });
  it("says when its table is gone, and what it ran for opens the table", async () => {
    rule("r", { when: { on: "row", table: { id: "orders", name: "Orders" } }, does: [{ do: "task", title: "Pack it", to: "none" }] });
    put("ruleruns", "run-1", runValue({ rule: "r", words: "w", item: { app: "dev.mini.tables", key: "orders", title: "Lin, a lamp" }, steps: [], state: "done", day: "row", who: ASHA, at: Date.now() }));
    await open();
    expect(dialog()?.querySelector(".rules-gone")?.textContent).toBe("The table Orders is no longer shared here. This rule does nothing now.");
    await act(async () => { render(null, root); }); await open(true);
    expect(dialog()?.textContent).toContain("It ran in Asha’s Mini");
    expect(button("Lin, a lamp")).toBeTruthy();
  });
});

describe("somebody who joins", () => {
  it("is offered with first tasks for them, and named in what the rule did", async () => {
    await open(); await click(button("Add a rule"));
    await choose("What starts the rule", "joined");
    expect(named("In which app")).toBeUndefined(); expect(named("Which tasks")).toBeUndefined();
    expect(offered("What the rule does")).toEqual(["Add a task", "Start a note", "Put a time on the Schedule"]);
    expect(offered("For")).toEqual(["Nobody yet", "Whoever joined", "Ben (you)", "Priya"]);
    expect(dialog()?.querySelector(".rules-hint")?.textContent).toContain("from now on");
    await type("Name of the new task", "Read how we work"); await choose("For", "who");
    expect(says()).toBe("When somebody joins, add a task “Read how we work” for whoever joined.");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ when: { on: "joined" } });
    expect(toasts.value[0]?.text).toBe("The rule is on, for whoever joins from now on");
  });
  it("is no link in what a rule did, which says in whose Mini", async () => {
    rule("r"); put("ruleruns", "run-1", runValue({ rule: "r", words: "w", item: { app: "core", key: "member:u_zoe", title: "Zoe" }, steps: [], state: "done", day: "joined", who: ASHA, at: Date.now() })); await open(true);
    expect(button("Zoe")).toBeUndefined();
    expect(dialog()?.textContent).toContain("Zoe"); expect(dialog()?.textContent).toMatch(/Mini/);
  });
});

describe("a goal that is reached and a poll that closes", () => {
  it("are offered with what goes with them, for whoever asked", async () => {
    await open(); await click(button("Add a rule"));
    await choose("What starts the rule", "closed");
    expect(named("In which app")).toBeUndefined(); expect(named("Which tasks")).toBeUndefined();
    expect(offered("What the rule does")).toEqual(["Add a task", "Start a note", "Put a time on the Schedule"]);
    expect(offered("For")).toEqual(["Nobody yet", "Whoever asked", "Ben (you)", "Priya"]);
    expect(dialog()?.querySelector(".rules-hint")?.textContent).toContain("A poll nobody answered is left alone");
    await type("Name of the new task", "Carry out"); await choose("For", "who");
    expect(says()).toBe("When a poll closes, add a task “Carry out” for whoever asked.");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ when: { on: "closed" } });
    expect(toasts.value[0]?.text).toBe("The rule is on, for polls that close from now on");
  });
  it("open from what a rule did", async () => {
    const ran = (id: string, day: "closed" | "reached", key: string, title: string) => put("ruleruns", id, runValue({ rule: "r", words: "w", item: { app: "core", key, title }, steps: [], state: "done", day, who: ASHA, at: Date.now() }));
    rule("r"); ran("run-1", "closed", "poll:p1:u_asha", "Where do we meet?"); ran("run-2", "reached", "goal:g1", "Launch"); await open(true);
    expect(dialog()?.textContent).toContain("It ran in Asha’s Mini");
    await click(button("Where do we meet?"));
    expect([rulesSheet.value, pollsSheet.value]).toMatchObject([null, { at: "poll:p1:u_asha" }]);
    await open(true); await click(button("Launch"));
    expect(goalsSheet.value).toMatchObject({ at: "g1" });
  });
});

describe("setting a rule", () => {
  it("fills in the parts, says it in words before it is kept, and can be undone", async () => {
    await open();
    expect(dialog()?.textContent).toContain("No rules here yet");
    await click(button("Add a rule"));
    expect(button("Save rule")?.disabled).toBe(true);
    await choose("What starts the rule", "moved"); await choose("Which column", "review");
    await type("Name of the new task", "Check it"); await choose("For", "u_priya"); await choose("Due", "1");
    expect(says()).toBe("When a task is moved to Review, add a task “Check it” for Priya, due the next day.");
    await click(button("And then…"));
    expect((document.activeElement as HTMLElement | null)?.getAttribute("aria-label")).toBe("What the rule does, step 2");
    expect(button("Save rule")?.disabled).toBe(true);
    await choose("What the rule does, step 2", "shelf");
    expect(portal.writes).toBe(0);
    await click(button("Save rule"));
    expect(kept()).toEqual([{ v: 1, when: { on: "moved", column: { id: "review", name: "Review" } }, does: [{ do: "task", title: "Check it", to: { id: "u_priya", name: "Priya" }, days: 1 }, { do: "shelf" }], on: true, by: ME, pos: 1 }]);
    expect(list()).toEqual(["When a task is moved to Review, add a task “Check it” for Priya, due the next day, and put it on the team shelf"]);
    expect((document.activeElement as HTMLElement | null)?.tagName).toBe("H3");
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(kept()).toEqual([]);
  });
  it("opens over an app that asks for it, for the team in front, and leaves every other page to Settings", async () => {
    await act(async () => { render(h(RulesDialog, {}), root); });
    expect([openRulesFor({ section: "general" }), openRulesFor(null), rulesSheet.value]).toEqual([false, false, null]);
    await act(async () => { expect(openRulesFor({ section: "team-rules", did: true })).toBe(true); }); await flush();
    expect(dialog()?.textContent).toContain("Team rules in Design");
    expect(rulesSheet.value?.did).toBe(true);
    contexts.value = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }], accounts: [] } as never; await flush();
    expect(openRulesFor({ section: "team-rules" })).toBe(false);
  });
  it("starts from a rule many teams want", async () => {
    await open();
    await click([...must(dialog()).querySelectorAll<HTMLElement>(".rules-ideas button")][0]);
    expect(says()).toBe("Fill in what is missing, and the rule stands here in words.");
    expect(offered("Whom to tell")[0]).toBe("Choose who to tell");
    await choose("Whom to tell", "u_priya");
    expect(says()).toMatch(/^When a task is moved to Review, .*This is ready for you to look at.*Priya/);
    await click(button("Back"));
    expect(list()).toEqual([]);
  });
  it("shows a few ideas first, and offers a team that has rules the ones it does not have", async () => {
    const titles = () => [...must(dialog()).querySelectorAll<HTMLElement>(".rules-ideas button")].map((b) => b.textContent ?? "");
    await open();
    expect(titles()).toHaveLength(5);
    await click([...must(dialog()).querySelectorAll<HTMLElement>("button")].find((b) => /^Show \d+ more$/.test(b.textContent ?? "")));
    expect(titles().length).toBeGreaterThan(8);
    expect(document.activeElement?.textContent).toBe(titles()[5]);
    rule("a", { when: { on: "done" }, does: [{ do: "shelf" }] }); await act(async () => { rulesHeard.value++; }); await flush(400);
    expect(titles()).toEqual([]);
    await click(button("Ideas for more rules…"));
    expect(document.activeElement?.textContent).toBe(titles()[0]);
    expect(titles().some((t) => t.startsWith("Keep what is finished at hand"))).toBe(false);
    await click(document.activeElement as HTMLElement);
    await choose("Whom to tell", "u_priya");
    expect(says()).toContain("When a task is moved to Review");
  });
  it("never offers to finish a task: that is a person's to say", async () => {
    await open(); await click(button("Add a rule"));
    await choose("What the rule does", "move");
    expect(offered("Which column it goes to")).toEqual(["Choose a column", "To do", "Review"]);
  });
  it("starts from any item too, and offers only what can be done to one", async () => {
    await open(); await click(button("Add a rule"));
    await choose("What the rule does", "give"); await choose("Who gets it", "u_priya"); await choose("What starts the rule", "good");
    expect([offered("What the rule does"), must(named<HTMLSelectElement>("What the rule does")).value]).toEqual([["Add a task", "Write a comment on it", "Hand it to somebody", "Put it on the team shelf", "Start a note", "Put a time on the Schedule"], "hand"]);
    expect(says()).toBe("When somebody says that something looks good, hand it to Priya.");
    await click(button("And then…")); await choose("What the rule does, step 2", "event");
    await type("Name of the event, step 2", "Talk about it"); await choose("Day", "7"); await choose("Time", "870");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ when: { on: "good" }, does: [{ do: "hand", to: { id: "u_priya", name: "Priya" } }, { do: "event", title: "Talk about it", days: 7, at: 870 }] });
  });
  it("is for tasks with one label, which it can add too", async () => {
    (portal.answers["workspaces/ws/board"] as { tasks: object[] }).tasks = [{ id: "t", labels: ["Design"] }];
    await open(); await click(button("Add a rule"));
    expect(offered("Which tasks")).toEqual(["With any label or none", "Labelled Design"]);
    await choose("Which tasks", "Design"); await choose("What starts the rule", "late"); await choose("What the rule does", "label"); await type("The label", "Late");
    expect(says()).toBe("When a task labelled Design is late, add the label Late.");
    expect(dialog()?.textContent).toContain("A task nobody has is left alone.");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ v: 2, when: { on: "late", label: "Design" }, does: [{ do: "label", label: "Late" }] });
    expect(toasts.value.at(-1)?.text).toBe("The rule is on, for what becomes late from now on");
  });
  it("waits for a milestone or a label to be finished, and starts a look back then", async () => {
    portal.answers["workspaces/ws/milestones"] = { milestones: [{ id: "m1", title: "Launch", status: "open" }] };
    await open(); await click(button("Add a rule"));
    await choose("What starts the rule", "all");
    expect(offered("Which tasks")).toEqual(["Choose a milestone or a label", "In the milestone Launch"]);
    await choose("Which tasks", "m m1");
    await choose("What the rule does", "look");
    expect(says()).toBe("When all tasks in the milestone Launch are finished, start a look back.");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ v: 1, when: { on: "all", milestone: { id: "m1", name: "Launch" } }, does: [{ do: "look" }] });
  });
  it("says what to do first where there is no milestone and no label", async () => {
    await open(); await click(button("Add a rule"));
    await choose("What starts the rule", "all");
    expect(named("Which tasks")).toBeUndefined();
    expect(dialog()?.textContent).toContain("Give the tasks a label or a milestone on the Board first.");
  });
  it("is for the items of one app, among those a team shares", async () => {
    apps.value = [["dev.mini.notes", "Notes"], ["dev.mini.canvas", "Canvas"], ["dev.mini.vault", "Vault"]].map(([id, name]) => ({ id, enabled: true, manifest: { name } })) as never;
    await open(); await click(button("Add a rule"));
    expect(named("In which app")).toBeUndefined();
    await choose("What starts the rule", "good");
    expect(offered("In which app")).toEqual(["In any app", "In Canvas", "In Notes"]);
    await choose("In which app", "dev.mini.canvas"); await choose("What the rule does", "shelf");
    expect(says()).toBe("When somebody says that something in Canvas looks good, put it on the team shelf.");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ v: 2, when: { on: "good", app: { id: "dev.mini.canvas", name: "Canvas" } } });
  });
  it("says what a rule for tasks that are due soon goes by", async () => {
    await open(); await click(button("Add a rule"));
    await choose("What starts the rule", "soon"); await type("Name of the new task", "Get ready"); await choose("For", "who");
    expect(says()).toBe("When a task is due soon, add a task “Get ready” for whoever has it.");
    expect(dialog()?.textContent).toContain("from the day before it is due. A task nobody has is left alone.");
    await click(button("Save rule"));
    expect(toasts.value.at(-1)?.text).toBe("The rule is on, for what becomes due soon from now on");
  });
  it("asks about a task that stands still in one column", async () => {
    await open(); await click(button("Add a rule"));
    await choose("What starts the rule", "still"); await choose("Which column", "review"); await choose("For how long", "5"); await choose("What the rule does", "say"); await type("The comment", "Is anything in the way?");
    expect(says()).toBe("When nothing happens to a task in Review for 5 days, write “Is anything in the way?” on it.");
    expect(dialog()?.textContent).toContain("When somebody changes the task or writes on it, the days start again. A task nobody has is left alone.");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ when: { on: "still", column: { id: "review" }, days: 5 } });
    expect(toasts.value.at(-1)?.text).toBe("The rule is on, for tasks that stand still from now on");
  });
  it("sees to a task nobody takes, for which nobody can be whoever has it", async () => {
    await open(); await click(button("Add a rule"));
    await choose("For", "who"); await choose("What starts the rule", "free"); await choose("Which column", "todo"); await type("Name of the new task", "Find somebody");
    expect(says()).toBe("When nobody takes a task in To do for 3 days, add a task “Find somebody”.");
    expect(dialog()?.textContent).toContain("The first Mini of your team that is open then sees to it.");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ when: { on: "free", column: { id: "todo" }, days: 3 } });
    expect(toasts.value.at(-1)?.text).toBe("The rule is on, for tasks nobody takes from now on");
  });
  it("does not add the same rule twice", async () => {
    await open(); rule("a");
    await click(button("Add a rule")); await choose("What the rule does", "shelf"); await click(button("Save rule"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("Your team has this rule already.");
    expect(kept()).toHaveLength(1);
  });
});

describe("the rules a team has", () => {
  it("switches one off for everybody, and back on", async () => {
    rule("a"); await open();
    const it = () => must(dialog()).querySelector<HTMLElement>("[data-rule=a] [role=switch]");
    expect(it()?.getAttribute("aria-label")).toBe("When a task is finished, put it on the team shelf: on");
    await click(it());
    expect([kept()[0]?.on, it()?.getAttribute("aria-checked"), document.activeElement === it()]).toEqual([false, "false", true]);
    expect(kept()[0]?.by).toEqual(ASHA);
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(kept()[0]?.on).toBe(true);
  });
  it("says who changed it last by the Portal's word, whoever the rule says added it", async () => {
    rule("a"); await open();
    const said = () => dialog()?.querySelector("[data-rule=a] .rules-words + p")?.textContent;
    expect(said()).toBe("Added by Asha");
    await click(must(dialog()).querySelector<HTMLElement>("[data-rule=a] [role=switch]"));
    expect(said()).toBe("Added by Asha, last changed by you");
  });
  it("changes one, takes it out, and does not write over a teammate", async () => {
    rule("a"); await open();
    await click(button("Change the rule: When a task is finished, put it on the team shelf"));
    expect(button("Save rule")?.disabled).toBe(true);
    await choose("What starts the rule", "added");
    rule("a", { when: { on: "given" } });
    await click(button("Save rule"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("A teammate changed this rule");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ when: { on: "added" }, by: ASHA });
    await click(button("Change the rule: When a task is added, put it on the team shelf"));
    await click(button("Take this rule out"));
    expect(kept()).toEqual([]);
    // The keyboard is on the first thing to do now, not nowhere.
    expect(document.activeElement?.closest(".rules-ideas")).not.toBeNull();
  });
  it("says that a rule cannot add a task where the board asks for more", async () => {
    const at = portal.answers["workspaces/ws/board"] as { board: Record<string, unknown> };
    at.board.fields = [{ id: "f", name: "Client", type: "text", required: true, hidden: false }];
    rule("a", { does: [{ do: "task", title: "Check it", to: "none" }] }); rule("b");
    await open();
    expect([...must(dialog()).querySelectorAll(".rules-gone")].map((e) => e.textContent)).toEqual(["Every new task here needs Client, which a rule cannot fill in. That part does not go through."]);
    await click(button("Add a rule"));
    expect(dialog()?.textContent).toContain("needs Client, which a rule cannot fill in. Whoever looks after the Board can give it something to start with.");
    await choose("What the rule does", "shelf");
    expect(dialog()?.textContent).not.toContain("needs Client");
  });
  it("keeps what is chosen while the starts are gone through, until another is chosen", async () => {
    await open(); await click(button("Add a rule"));
    await choose("What the rule does", "shelf"); await choose("What starts the rule", "time");
    expect(must(named<HTMLSelectElement>("What the rule does")).value).toBe("task");
    await choose("What starts the rule", "added");
    expect(says()).toBe("When a task is added, put it on the team shelf.");
    await choose("What starts the rule", "time"); await choose("What the rule does", "note"); await choose("What starts the rule", "added");
    expect(must(named<HTMLSelectElement>("What the rule does")).value).toBe("note");
  });
  it("says when a column or a person a rule names is gone, and what a newer Mini wrote", async () => {
    rule("a", { does: [{ do: "give", to: { id: "u_zoe", name: "Zoe" } }] });
    put("rules", "rule-b", { v: 2, on: true, by: ASHA, pos: 9 });
    await open();
    expect(dialog()?.querySelector("[data-rule=a] .rules-gone")?.textContent).toBe("Zoe is no longer here. That part does not go through.");
    expect(dialog()?.querySelector("[data-rule=b]")?.textContent).toContain("It does not run in this Mini until you update it.");
    // Switching it off still works, and loses nothing of what it says.
    await click(must(dialog()).querySelector<HTMLElement>("[data-rule=b] [role=switch]"));
    expect(portal.rooms.rules?.["rule-b"]?.value).toEqual({ v: 2, on: false, by: ASHA, pos: 9 });
  });
  it("lets a person have no rules run for what they do", async () => {
    rule("a"); await open();
    const box = () => must(dialog()).querySelector<HTMLInputElement>("input[type=checkbox]");
    expect(box()?.checked).toBe(true);
    await click(box());
    expect(portal.rooms.rules?.["off-u_me"]?.value).toEqual({ v: 1, off: true });
    // It stays that way on this device, whatever becomes of the entry.
    if (portal.rooms.rules) delete portal.rooms.rules["off-u_me"];
    await act(async () => { rulesHeard.value++; }); await flush(340);
    expect(box()?.checked).toBe(false);
    await click(box());
    expect([portal.rooms.rules?.["off-u_me"], box()?.checked]).toEqual([undefined, true]);
  });
  it("shows a teammate's change while it is open", async () => {
    await open(); rule("a");
    await act(async () => { rulesHeard.value++; }); await flush(340);
    expect(list()).toHaveLength(1);
  });
});

describe("what they did", () => {
  it("is shown when a notice asks for it, also while the rules are open, and leaves a rule that is being written", async () => {
    rule("a"); await open();
    const shown = () => must(dialog()).querySelector("[aria-label='Team rules'] [aria-checked=true], [aria-label='Team rules'] [aria-selected=true], [aria-label='Team rules'] [aria-pressed=true]")?.textContent;
    expect(shown()).toBe("Rules");
    await act(async () => { openRules(undefined, true); }); await flush();
    expect(shown()).toBe("What they did");
    await act(async () => { openRules(); }); await flush();
    await click([...must(dialog()).querySelectorAll<HTMLElement>("button, [role=radio], [role=tab]")].find((b) => b.textContent === "Rules"));
    await click(button("Add a rule")); await choose("What the rule does", "say"); await type("The comment", "Hello");
    await act(async () => { openRules(undefined, true); }); await flush();
    expect(named<HTMLInputElement>("The comment")?.value).toBe("Hello");
  });
  const run = (id: string, who: typeof ME, title: string, o: object = {}) => put("ruleruns", `run-${id}`, runValue({ rule: "a", words: "When a task is finished, put it on the team shelf", item: { app: "dev.mini.teamboard", key: id, title }, steps: [{ words: "Put it on the team shelf", ok: true, back: { kind: "shelf" } }], state: "done", who, at: 0, ...o }), who.id);
  it("lists what each did and who set it off, and offers to take back only your own", async () => {
    rule("a"); run("t1", ASHA, "Launch page"); run("t2", ME, "Beta", { steps: [{ words: "Not given to Priya: you may not do that here", ok: false }, { words: "Put it on the team shelf", ok: true, back: { kind: "shelf" } }] });
    await open(true);
    expect(list()).toEqual(["Beta", "Launch page"]);
    expect(dialog()?.querySelector("[data-run=run-t2]")?.textContent).toMatch(/Not given to Priya: you may not do that herePut it on the team shelfYou set it off/);
    expect(dialog()?.querySelector("[data-run=run-t1]")?.textContent).toContain("Asha set it off");
    run("t3", ASHA, "Late one", { day: "late" }); await act(async () => { rulesHeard.value++; }); await flush(400);
    expect(dialog()?.querySelector("[data-run=run-t3]")?.textContent).toContain("It was late, and Asha had it. The rule ran");
    run("t4", ASHA, "Stuck one", { day: "still", since: 5 }); await act(async () => { rulesHeard.value++; }); await flush(400);
    expect(dialog()?.querySelector("[data-run=run-t4]")?.textContent).toContain("Nothing happened to it, and Asha had it. The rule ran");
    run("t5", ASHA, "Free one", { day: "free", since: 5 }); await act(async () => { rulesHeard.value++; }); await flush(400);
    expect(dialog()?.querySelector("[data-run=run-t5]")?.textContent).toContain("Nobody had it. The rule ran in Asha’s Mini");
    expect(button("Take back what the rule did for “Launch page”")).toBeUndefined();
    await click(button("Take back what the rule did for “Beta”"));
    expect(portal.rooms.ruleruns?.["run-t2"]?.value).toMatchObject({ state: "undone" });
  });
  it("asks everybody a question, and says what is wrong with it", async () => {
    await open(); await click(button("Add a rule")); await choose("What starts the rule", "time"); await choose("What the rule does", "ask");
    await type("The question", "Lunch together?"); await type("Answer 1", "Yes"); await type("Answer 2", "yes");
    expect(dialog()?.textContent).toContain("Two answers are the same. Change one of them.");
    expect(button("Save rule")?.disabled).toBe(true);
    await type("Answer 2", "No"); await choose("How long it takes answers", "1");
    expect(says()).toBe("Every Monday, ask everybody “Lunch together?” and take answers for a day.");
    await click(button("Save rule"));
    expect(kept()[0]).toMatchObject({ does: [{ do: "ask", text: "Lunch together?", answers: ["Yes", "No"], days: 1 }] });
  });
  it("leads everybody to the question a rule asked", async () => {
    rule("a"); run("t1", ASHA, "Launch page", { steps: [{ words: "Asked everybody “Lunch?”", ok: true, back: { kind: "ask", id: "poll:abc:u_asha" } }] });
    await open(true);
    await click(button("Open the question"));
    expect([rulesSheet.value, pollsSheet.value?.at]).toEqual([null, "poll:abc:u_asha"]);
    pollsSheet.value = null;
  });
  it("leads everybody to the look back a rule started", async () => {
    rule("a"); run("t1", ASHA, "Launch page", { steps: [{ words: "Started a look back on “Launch”", ok: true, back: { kind: "look", id: "abc" } }] });
    await open(true);
    await click(button("Open the look back"));
    expect([rulesSheet.value, looksSheet.value?.at]).toEqual([null, "abc"]);
    looksSheet.value = null;
  });
});

describe("rules from another place", () => {
  const near = (more: object[] = []) => { const t = tree() as unknown as { accounts: { orgs: { workspaces: object[] }[] }[] }; must(t.accounts[0]?.orgs[0]).workspaces.push({ id: "acc/ws2", name: "Studio", role: "viewer", projects: [{ id: "p1", name: "Website", role: "member" }] }, ...more); return t as never; };
  const there = (id: string, r: Partial<RuleWords>, on = true, at = "ws2") => put(`${at}:rules`, ruleId(id), ruleValue({ when: { on: "done" }, does: [{ do: "shelf" }], ...r, on, by: ASHA, pos: portal.seq }));
  const box = (part: string) => must([...must(dialog()).querySelectorAll<HTMLElement>(".rules-take li")].find((li) => li.textContent?.includes(part))).querySelector<HTMLInputElement>("input");
  const go = "Use rules from another place…";

  it("adds the ones chosen, with this place's own column, and takes them out again together", async () => {
    contexts.value = near();
    there("a", {}); there("b", { when: { on: "moved", column: { id: "elsewhere", name: "review" } }, does: [{ do: "task", title: "Look at it", to: "who" }] });
    there("c", { does: [{ do: "label", label: "Shipped" }] }, false);
    await open(); await click(button(go));
    expect(dialog()?.textContent).toContain("From Studio");
    expect([...must(dialog()).querySelectorAll<HTMLInputElement>(".rules-take input")].map((i) => i.checked)).toEqual([true, true, false]);
    await click(button("Add 2 rules"));
    expect(list()).toHaveLength(2);
    expect(kept().map((r) => r.when)).toEqual([{ on: "done" }, { on: "moved", column: { id: "review", name: "Review" } }]);
    expect(kept().every((r) => r.on === true && (r.by as { id: string }).id === "u_me")).toBe(true);
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush(30);
    expect(kept()).toEqual([]);
    expect(list()).toEqual([]);
    expect(Object.keys(portal.rooms["ws2:rules"] ?? {})).toHaveLength(3);
  });
  it("says why one cannot be used here, and does not offer it", async () => {
    contexts.value = near(); rule("mine");
    there("a", {}); there("b", { when: { on: "moved", column: { id: "x", name: "Legal" } } }); there("c", { does: [{ do: "give", to: { id: "u_gone", name: "Kim" } }] }); there("d", { does: [{ do: "move", column: { id: "done", name: "Done" } }] });
    await open(); await click(button(go));
    const says = dialog()?.querySelector(".rules-take")?.textContent;
    for (const why of ["It is here already.", "There is no column Legal here.", "Kim is not in this workspace.", "only a person can finish one"]) expect(says).toContain(why);
    expect([box("Legal")?.disabled, box("Kim")?.checked]).toEqual([true, false]);
    expect(button("Add rules")?.disabled).toBe(true);
    await click(button("Back"));
    expect(list()).toHaveLength(1);
  });
  it("looks only where this person can open, and leaves out what does not answer", async () => {
    contexts.value = near([{ id: "acc/ws3", name: "Closed", role: "member", projects: [] }]); portal.shut = ["ws3"];
    there("a", {}); there("b", { does: [{ do: "label", label: "Web" }] }, true, "p1"); there("c", {}, true, "ws3"); there("z", {}, true, "ws9");
    await open(); await click(button(go));
    expect(offered("From")).toEqual(["Studio", "Website, in Studio"]);
    await choose("From", must([...must(named<HTMLSelectElement>("From")).options][1]).value);
    expect(dialog()?.querySelector(".rules-take")?.textContent).toContain("Web");
    portal.down = true; await click(button("Add 1 rule"));
    expect(dialog()?.querySelector("[role=alert]")).toBeTruthy();
    portal.down = false; await click(button("Add 1 rule"));
    expect(list()).toHaveLength(1);
  });
  it("is offered to somebody who may change rules and has another place, and says when none has any", async () => {
    await open(); expect(button(go)).toBeUndefined();
    await act(async () => { contexts.value = near(); render(null, root); }); await open();
    await click(button(go));
    expect(dialog()?.textContent).toContain("No other place has rules");
    const t = near() as unknown as { accounts: { orgs: { workspaces: { role: string }[] }[] }[] }; must(t.accounts[0]?.orgs[0]?.workspaces[0]).role = "viewer";
    await act(async () => { contexts.value = t as never; render(null, root); }); await open();
    expect(button(go)).toBeUndefined();
  });
});

describe("who may do what", () => {
  it("shows everything to somebody who may only look, and nothing they could press for nothing", async () => {
    rule("a"); contexts.value = tree("viewer"); await open();
    expect(list()).toHaveLength(1);
    expect(dialog()?.querySelector("[data-rule=a]")?.textContent).toContain("On");
    expect([dialog()?.querySelector("[role=switch]"), dialog()?.querySelector("input"), button("Add a rule")]).toEqual([null, null, undefined]);
    expect(dialog()?.textContent).toContain("People who can change this workspace set its rules.");
  });
  it("can be found by name, and says when the team cannot be reached", async () => {
    portal.down = true; await open();
    expect(dialog()?.textContent).toContain("Mini could not read the rules");
    portal.down = false;
    await click(button("Try again"));
    expect(dialog()?.textContent).toContain("No rules here yet");
    expect(paletteCommands().some((c) => c.name === "teamRules")).toBe(true);
  });
});

it("says when a rule runs together with the choice of what starts it", async () => {
  await open(); await click(button("Add a rule")); await choose("What starts the rule", "late");
  const start = must(dialog()?.querySelector('select[aria-label="What starts the rule"]')), says = document.getElementById(start.getAttribute("aria-describedby") ?? "");
  expect(says?.textContent).toMatch(/^The Mini of whoever has the task sees to it, once the day it was due has passed/);
});

describe("what is so already", () => {
  const late = (id: string, title: string) => ({ id, title, column: "todo", assignee: "user:u_priya", due: "2020-01-02", updatedAt: 1, commentCount: 0 });
  const fill = (tasks: object[]) => { (portal.answers["workspaces/ws/board"] as { tasks: object[] }).tasks = tasks; for (const t of tasks as { id: string }[]) portal.answers[`tasks/${t.id}`] = { task: t, comments: [], standing: { done: false, columnName: "To do" } }; };
  const tick = () => [...must(dialog()).querySelectorAll<HTMLElement>(".mini-check")].find((e) => e.textContent?.includes("Do this once"));
  const start = async () => { await open(); await click(button("Add a rule")); await choose("What starts the rule", "late"); await choose("What the rule does", "say"); await type("The comment", "What does it need?"); await flush(); };
  it("is named, and left alone unless they ask for it", async () => {
    fill([late("t1", "Launch page"), late("t2", "Price list")]); await start();
    expect(tick()?.textContent).toBe("Do this once for the 2 tasks that are late already“Launch page” and “Price list”. Without this, the rule leaves them as they are.");
    // The box comes a moment after the last choice, so it is told aloud as well.
    await vi.waitFor(() => expect(must(dialog()).querySelector(".sr-only[role=status]")?.textContent).toMatch(/\. Below, you can have it done once for the 2 tasks that are late already\.$/), 3000);
    await click(button("Save rule")); await flush(30);
    expect(kept()).toHaveLength(1); expect(portal.rooms.ruleruns ?? {}).toEqual({});
  });
  it("is seen to when they do, and the list says who asked", async () => {
    fill([late("t1", "Launch page")]); await start();
    await click(tick()?.querySelector("input")); await click(button("Save rule")); await flush(30);
    expect(Object.values(portal.rooms.ruleruns ?? {}).map((e) => e.value)).toMatchObject([{ asked: true, late: true, item: { key: "t1" }, state: "done" }]);
    await act(async () => { rulesHeard.value++; }); await flush(400);
    await click([...must(dialog()).querySelectorAll<HTMLElement>("[role=radio], [role=tab], .mini-seg button")].find((b) => b.textContent === "What they did"));
    expect(dialog()?.textContent).toContain("It was there before the rule. You had the rule see to it");
  });
  it("can be asked for in a rule that is there already, with nothing else changed", async () => {
    fill([late("t1", "Launch page")]); rule("r", { when: { on: "late" }, does: [{ do: "say", text: "What does it need?" }] }); await open();
    await click(button("Change")); await flush();
    expect(must(button("Save rule")).hasAttribute("disabled")).toBe(true);
    await click(tick()?.querySelector("input")); await click(button("Save rule")); await flush(30);
    expect(Object.values(portal.rooms.ruleruns ?? {}).map((e) => e.value)).toMatchObject([{ asked: true, item: { key: "t1" } }]);
  });
  it("is not offered for a start nobody is at, and a tick does not stay for another start", async () => {
    fill([late("t1", "Launch page")]); await start();
    await click(tick()?.querySelector("input"));
    await choose("What starts the rule", "done"); await flush(); expect(tick()).toBeUndefined();
    await choose("What starts the rule", "late"); await flush(); expect(tick()?.querySelector("input")?.checked).toBe(false);
  });
  it("is not offered to somebody who has rules off for what they do", async () => {
    fill([late("t1", "Launch page")]); put("rules", "off-u_me", { v: 1, off: true }, "u_me"); await start();
    expect(tick()).toBeUndefined();
  });
});

describe("an app the team made", () => {
  const app = (name: string, team: string | null, x: { one: string; many: string; fields: Record<string, string>; enums?: Record<string, string[]>; required?: string[] }) => [
    { id: `${name}.${x.many}.list.v1`, appId: `local.${name}`, appName: name.replace(/^./, (c) => c.toUpperCase()), sideEffect: "none", input: { properties: Object.fromEntries(Object.entries(x.enums ?? {}).map(([k, v]) => [k, { enum: v }])) }, output: { "x-record": { one: x.one, many: x.many, title: "name", ...(team ? { team } : {}), fields: { name: "text", ...x.fields } }, properties: { items: { items: { properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } } },
    { id: `${name}.${x.many}.add.v1`, appId: `local.${name}`, input: { required: x.required ?? [] } },
  ];
  const PIPELINE = app("pipeline", "k3y9k3y9", { one: "lead", many: "leads", fields: { stage: "choice", paid: "yesno", owner: "text", files: "list" }, enums: { stage: ["New", "Talking", "Won", "Lost"] } });
  const VISITS = app("visits", "v1s1ts00", { one: "visit", many: "visits", fields: { day: "date", host: "text", notes: "text" }, required: ["name", "day"] });
  const have = async (...all: object[][]) => { portal.actions = all.flat(); const { eventTaps } = await import("../state/store"); for (const tap of eventTaps) tap({ type: "apps.changed" } as never); };
  const LEAD = { app: { id: "local.pipeline", name: "Pipeline" }, table: "leads", one: "lead" }, VISIT = { app: { id: "local.visits", name: "Visits" }, table: "visits", one: "visit" };
  afterEach(() => have());

  it("is nowhere in the form while no app shares its records", async () => {
    await have(app("mine", null, { one: "thing", many: "things", fields: { stage: "choice" }, enums: { stage: ["New", "Done"] } }));
    await open(); expect(dialog()?.textContent).not.toContain("Carry on from"); await click(button("Add a rule"));
    expect(offered("What starts the rule")).not.toContain("A record is added or changed in an app");
    expect(offered("What the rule does").join()).not.toMatch(/record/);
  });
  it("starts a rule with what most wait for chosen already, and adds a record elsewhere", async () => {
    await have(PIPELINE, VISITS); await open(); await click(button("Add a rule"));
    await choose("What starts the rule", "record");
    expect(offered("In which app")).toEqual(["Leads in Pipeline", "Visits in Visits"]);
    expect(offered("What happens to it")).toEqual(["A lead is added", "Its stage becomes…", "“paid” is ticked or unticked"]);
    expect(offered("What it becomes")).toEqual(["New", "Talking", "Won", "Lost"]);
    await choose("What the rule does", "record"); await choose("What to add", "local.visits visits");
    // What each visit needs is there to fill in; it is named after the lead unless they say how.
    expect(offered("Day")).toContain("The next day"); expect(offered("Fill in a field")).toEqual(["Fill in a field…", "Host", "Notes"]);
    await choose("Fill in a field", "host"); expect(offered("Host")).toEqual(["Whoever did it", "Ben (you)", "Priya", "Its owner"]);
    await choose("Host", "w u_priya"); await type("Its name", "Hand over");
    expect(says()).toBe("When a lead in Pipeline becomes Won, add a visit “Hand over” in Visits (day: the next day, host: Priya).");
    await click(button("Save rule")); await flush(30);
    expect(kept()).toMatchObject([{ v: 2, when: { on: "record", ...LEAD, is: "becomes", field: "stage", words: "stage", value: "Won" }, does: [{ do: "record", ...VISIT, title: "Hand over", fields: [{ field: "day", value: { days: 1 } }, { field: "host", value: { who: { id: "u_priya", name: "Priya" } } }] }] }]);
    expect(toasts.value.at(-1)?.text).toBe("The rule is on, for what happens in Pipeline from now on");
  });
  it("changes the record itself, with another field than the rule waits for", async () => {
    await have(PIPELINE); await open(); await click(button("Add a rule")); await choose("What starts the rule", "record");
    await choose("What the rule does", "set");
    expect(offered("Change")).toEqual(["Choose a field", "Paid", "Owner"]);
    expect(button("Save rule")?.hasAttribute("disabled")).toBe(true);
    await choose("Change", "owner"); await choose("Owner", "w who");
    expect(says()).toBe("When a lead in Pipeline becomes Won, set its owner to whoever did it.");
    await choose("What happens to it", "paid"); await choose("What it becomes", "n");
    expect(says()).toBe("When “paid” is unticked on a lead in Pipeline, set its owner to whoever did it.");
    await choose("What happens to it", "");
    expect(says()).toBe("When a lead is added in Pipeline, set its owner to whoever did it.");
  });
  it("is offered as an idea, and for the record a task was made from", async () => {
    await have(PIPELINE); await open();
    await click([...must(dialog()).querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.startsWith("Carry on from Pipeline")));
    expect(says()).toBe("When a lead in Pipeline becomes Won, add a task “Follow up”, due the next day.");
    await choose("What starts the rule", "done"); await choose("What the rule does", "set"); await choose("Which record", "local.pipeline leads"); await choose("Change", "paid");
    expect(says()).toBe("When a task is finished, tick “paid” on its lead in Pipeline.");
  });
  it("that is not here is told, opens as it was and can be switched off; what is gone from it is told too", async () => {
    const words: RuleWords = { when: { on: "record", ...LEAD, is: "becomes", field: "stage", words: "stage", value: "Signed" }, does: [{ do: "task", title: "Send the contract", to: "none" }] };
    rule("a", words); await open();
    expect(list()).toEqual(["When a lead in Pipeline becomes Signed, add a task “Send the contract”"]);
    expect(dialog()?.textContent).toContain("Pipeline is not in your Mini, or does not share its records, so this waits for a teammate who has it.");
    await click(button("Change the rule: When a lead in Pipeline becomes Signed, add a task “Send the contract”"));
    expect(offered("What it becomes")).toEqual(["Signed"]); expect(says()).toBe("When a lead in Pipeline becomes Signed, add a task “Send the contract”.");
    await type("Name of the new task", "Send it"); await click(button("Save rule")); await flush(30);
    expect(kept()).toMatchObject([{ when: words.when, does: [{ title: "Send it" }] }]);
    await have(PIPELINE); await act(async () => { rulesHeard.value++; }); await flush(400);
    expect(dialog()?.textContent).toContain("“Signed” is no longer to choose for “stage” in Pipeline.");
  });
  it("a record a rule added can be opened from what it did, and somebody who may only look changes nothing", async () => {
    await have(PIPELINE, VISITS); contexts.value = tree("viewer");
    put("ruleruns", "run-1", runValue({ rule: "a", words: "When a lead in Pipeline becomes Won, add a visit in Visits", item: { app: "local.pipeline", key: "record:leads:r1", title: "Acme" }, steps: [{ ok: true, words: "Added the visit “Acme” in Visits", back: { kind: "record", app: "local.visits", key: "record:visits:v1", seq: 3 } }], state: "done", who: ASHA, at: Date.now() }));
    await open(true);
    expect(button("Open what it added")).toBeDefined(); expect(dialog()?.textContent).toContain("Asha set it off"); expect(button("Take back what the rule did for “Acme”")).toBeUndefined();
  });
});

describe("one app the team made reacts to another", () => {
  const app = (name: string, title: string, team: string, one: string, many: string, fields: Record<string, string>, enums: Record<string, string[]> = {}) => [
    { id: `${name}.${many}.list.v1`, appId: `local.${name}`, appName: title, sideEffect: "none", input: { properties: Object.fromEntries(Object.entries(enums).map(([k, v]) => [k, { enum: v }])) }, output: { "x-record": { one, many, title: "name", team, fields: { name: "text", ...fields } }, properties: { items: { items: { properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } } },
    { id: `${name}.${many}.add.v1`, appId: `local.${name}`, input: { required: [] } },
  ];
  const SHOP = app("shop", "Shop", "sell5ell", "sale", "sales", { product: "text", price: "number", quantity: "number", sku: "text", paid: "yesno", due: "date" });
  const STOCK = app("stock", "Stockroom", "st0cst0c", "product", "products", { sku: "text", stock: "number", status: "choice", checked: "date" }, { status: ["Fine", "Low"] });
  const PLAN = app("plan", "Rooms", "r00mr00m", "room", "rooms", { host: "text" });
  const have = async (...all: object[][]) => { portal.actions = all.flat(); const { eventTaps } = await import("../state/store"); for (const tap of eventTaps) tap({ type: "apps.changed" } as never); };
  const start = async () => { await open(); await click(button("Add a rule")); await choose("What starts the rule", "record"); await choose("In which app", "local.shop sales"); await choose("What happens to it", ""); };
  const OTHER = "Change the record that goes with it in another app", SALE = { app: { id: "local.shop", name: "Shop" }, table: "sales", one: "sale" }, PRODUCT = { app: { id: "local.stock", name: "Stockroom" }, table: "products", one: "product" };
  const TAKES: RuleWords = { when: { on: "record", ...SALE, is: "added" }, does: [{ do: "other", ...PRODUCT, match: { field: "name", words: "name", from: "product", fromWords: "product" }, field: "stock", words: "stock", how: "down", by: { from: "quantity", words: "quantity" } }] };
  afterEach(() => have());

  it("has what most want chosen already, so that it can be saved at once", async () => {
    await have(SHOP, STOCK); await start(); expect(offered("What the rule does")).toContain(OTHER);
    await choose("What the rule does", "other");
    expect(offered("In which app")).toBeDefined();
    expect(offered("Which product")).toEqual(["The one named in its “product”", "The one with the same sku", "The one with the same name", "The one named in its “sku”"]);
    expect(offered("Change")).toEqual(["Its sku", "Its stock", "Its status", "Its checked"]);
    expect(offered("How")).toEqual(["Goes down", "Goes up", "Becomes the same as"]);
    expect(offered("By how much")).toEqual(["By its quantity", "By its price", "By the same number each time"]);
    expect(says()).toBe("When a sale is added in Shop, take its quantity off the stock of the product in Stockroom whose name is its product.");
    await click(button("Save rule")); await flush(30);
    expect(kept()).toMatchObject([TAKES]);
  });
  it("changes other fields too, by a number of their own, by another way to find it, or with what the sale says", async () => {
    await have(SHOP, STOCK); await start(); await choose("What the rule does", "other");
    await choose("How", "up"); await choose("By how much", "n"); await type("How many each time", "2"); await choose("Which product", "sku sku");
    expect(says()).toBe("When a sale is added in Shop, add 2 to the stock of the product in Stockroom with the same sku.");
    // What it is found by is not what changes.
    expect(offered("Change")).toEqual(["Its stock", "Its status", "Its checked"]);
    await type("How many each time", ""); expect(button("Save rule")?.hasAttribute("disabled")).toBe(true);
    await choose("Change", "status"); await choose("Status", "t Low"); expect(says()).toBe("When a sale is added in Shop, set the status of the product in Stockroom with the same sku to Low.");
    await choose("Change", "checked"); expect(offered("Checked").slice(-1)).toEqual(["Its due"]); await choose("Checked", "f due");
    expect(says()).toBe("When a sale is added in Shop, set the checked of the product in Stockroom with the same sku to its due.");
    await choose("Change", "stock"); await choose("How", "to"); expect(says()).toMatch(/set the stock of .* to its quantity\.$/);
  });
  it("waits for a number to come to its line, and then changes no other record", async () => {
    await have(SHOP, STOCK); await start(); await choose("What the rule does", "other");
    await choose("In which app", "local.stock products"); await choose("What happens to it", "under stock");
    expect(offered("What the rule does")).not.toContain(OTHER);
    await type("Name of the new task", "Order more"); await type("This or less", "3");
    expect(says()).toBe("When the stock of a product in Stockroom falls to 3 or less, add a task “Order more”.");
    await click(button("Save rule")); await flush(30);
    expect(kept()).toMatchObject([{ when: { on: "record", ...PRODUCT, is: "under", field: "stock", words: "stock", value: 3 } }]);
  });
  it("is offered as an idea where two apps go together, and not once the team has it", async () => {
    await have(SHOP, STOCK); await open();
    expect(dialog()?.textContent).toContain("Keep the numbers in Stockroom right"); expect(dialog()?.textContent).toContain("Order more in time");
    await click([...must(dialog()).querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.startsWith("Keep the numbers")));
    expect(says()).toBe("When a sale is added in Shop, take its quantity off the stock of the product in Stockroom whose name is its product.");
    await click(button("Save rule")); await flush(30);
    expect(dialog()?.textContent).not.toContain("Keep the numbers in Stockroom right");
  });
  it("is not offered where nothing goes together, or while there is one app only", async () => {
    await have(SHOP); await start(); expect(offered("What the rule does")).not.toContain(OTHER);
  });
  it("gives a new record what the first one says", async () => {
    await have(SHOP, PLAN); await start(); await choose("What the rule does", "record"); await choose("What to add", "local.shop sales");
    await choose("Fill in a field", "quantity"); expect(offered("Quantity")).toEqual(["Its price", "Its quantity"]); await choose("Quantity", "f quantity");
    await choose("Fill in a field", "product"); expect(offered("Product")).toEqual(["Words of your own", "Its name", "Its product", "Its sku"]); await choose("Product", "f product");
    expect(says()).toBe("When a sale is added in Shop, add a sale in Shop (quantity: its quantity, product: its product).");
  });
  it("opens as it was where the other app is not here, or a field of it is gone", async () => {
    rule("a", TAKES); await have(SHOP); await open();
    expect(dialog()?.textContent).toContain("Stockroom is not in your Mini, or does not share its records, so this waits for a teammate who has it.");
    const words = "When a sale is added in Shop, take its quantity off the stock of the product in Stockroom whose name is its product";
    await click(button(`Change the rule: ${words}`)); expect(says()).toBe(`${words}.`);
    await choose("By how much", "n"); await click(button("Save rule")); await flush(30);
    expect(kept()).toMatchObject([{ ...TAKES, does: [{ ...TAKES.does[0], by: 1 }] }]);
  });
});
