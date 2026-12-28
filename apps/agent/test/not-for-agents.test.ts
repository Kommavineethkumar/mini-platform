// Actions that refuse an agent, or that only a timer, the launcher or another app runs, are never offered to the model.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOT_FOR_AGENTS, notForAgents } from "../src/core/not-for-agents";
import { buildTools, filterActions } from "../src/core/tools";
import type { ActionInfo } from "../src/core/types";

const APPS = join(__dirname, "../..");
/** Every action every manifest declares. */
const ALL: ActionInfo[] = readdirSync(APPS).flatMap((dir) => {
  const file = join(APPS, dir, "manifest.json");
  if (!existsSync(file)) return [];
  const m = JSON.parse(readFileSync(file, "utf8")) as { id: string; actions?: ActionInfo[] };
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id }));
});
const IDS = new Set(ALL.map((a) => a.id));
const STAY = [
  "notes.create.v1", "notes.search.v1", "people.lookup.v1", "platform.reminder.set.v1", "platform.launcher.open.v1", "schedule.events.list.v1",
  "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.origin.events.v1", "bills.upcoming.v1", "bills.linked.items.v1", "browser.navigate.v1",
  "browser.read.v1", "browser.kept.list.v1", "files.read.v1", "flashcards.review.list.v1", "keepintouch.coming.v1", "recipes.run.v1", "recipes.routine.run.v1",
  "tables.look.v1", "teamboard.today.list.v1", "terminal.run.v1", "voice.message.v1", "bills.widget.upcoming.v1", "articles.search.v1",
  // What the agent can do in the apps since the comparison in docs/dev/AGENT_ACTIONS.md.
  ...["bills", "chores", "habits", "cookbook", "trips", "keepintouch", "belongings"].map((app) => `${app}.reminder.set.v1`),
  "checkin.list.v1", "checkin.update.v1", "checkin.delete.v1", "checkin.restore.v1", "teamboard.task.get.v1", "recipes.routine.update.v1",
  "recipes.routine.restore.v1", "dashboard.widgets.available.v1", "dashboard.tile.update.v1", "dashboard.tile.restore.v1", "capital.hour.update.v1",
  "focus.together.start.v1", "platform.settings.get.v1", "platform.settings.set.v1", "chores.team.change.v1", "chores.team.add.v1",
  "sharedcosts.team.cost.add.v1", "sharedcosts.team.cost.update.v1", "sharedcosts.team.payment.add.v1",
];

describe("notForAgents", () => {
  it("names only actions that exist", () => {
    expect([...NOT_FOR_AGENTS].filter((id) => !IDS.has(id))).toEqual([]);
  });
  it("leaves what an agent uses", () => {
    expect(STAY.filter((id) => !IDS.has(id))).toEqual([]);
    expect(STAY.filter(notForAgents)).toEqual([]);
    expect([...NOT_FOR_AGENTS].filter((id) => id.includes(".widget."))).toEqual([]);
  });
  it("takes the launcher's rows of any app, and not Mini's own launcher", () => {
    expect(notForAgents("bills.launcher.find.v1")).toBe(true);
    expect(notForAgents("other.launcher.anything.v1")).toBe(true);
    expect(notForAgents("platform.launcher.show.v1")).toBe(false);
  });
  it("takes the dates of an app the team made, and leaves its records", () => {
    expect(notForAgents("local.pipeline.dates.list.v1")).toBe(true);
    for (const rest of ["leads.list.v1", "leads.change-shared.v1", "leads.remove-shared.v1", "linked.items.v1"]) expect(notForAgents(`local.pipeline.${rest}`)).toBe(false);
    // No app may lose an action it means an agent to have: all that end like this are in the list by name.
    expect(ALL.filter((a) => a.id.endsWith(".dates.list.v1") && !NOT_FOR_AGENTS.has(a.id))).toEqual([]);
  });
  it.each(["read", "ask", "full"] as const)("is never offered in %s mode, even when an allowlist names it", (mode) => {
    for (const allowedActions of [undefined, ["*"], [...NOT_FOR_AGENTS]]) {
      const f = { mode, tables: true, ...(allowedActions ? { allowedActions } : {}) } as Parameters<typeof filterActions>[1];
      expect(filterActions(ALL, f).filter((a) => notForAgents(a.id))).toEqual([]);
    }
    expect([...buildTools(ALL, { mode }).byName.values()].filter((a) => notForAgents(a.id))).toEqual([]);
  });
  it("leaves out a good part of all actions, and no more than that", () => {
    const out = ALL.filter((a) => notForAgents(a.id)).length;
    console.info(`left out: ${out} of ${ALL.length} actions`);
    expect(out).toBeGreaterThan(200);
    expect(out / ALL.length).toBeLessThan(0.3);
  });
});
