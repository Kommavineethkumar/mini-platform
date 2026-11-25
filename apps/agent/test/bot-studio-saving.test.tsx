// @vitest-environment happy-dom
// One way of saving in the Bot Studio: nothing a person edits on Profile, Behaviour or Automation is written until they
// press Save; the tab says "Unsaved changes" and its label in the tab strip says so from every other tab; Discard
// puts it back; and Save reads the bot again first, so what changed elsewhere in the meantime is not written over.
import { describe, expect, it, vi } from "vitest";
import { editList, layOver } from "../src/ui/bots/listDraft";
import { studioHarness } from "./studioHarness";

const h = studioHarness();

const behaviour = () => h.panel("builder");
const automation = () => h.panel("triggers");
const role = () => h.field("Edit bot role", behaviour());
const instructions = () => h.field<HTMLTextAreaElement>("Edit bot instructions", behaviour());
const saveBehaviour = () => h.button("Save bot settings", behaviour());
const said = (panel: HTMLElement) => [...panel.querySelectorAll('[role="status"]')].map((x) => x.textContent?.trim() ?? "");
const waiting = (panel: HTMLElement) => said(panel).includes("Unsaved changes");
const snapshot = (data: Map<string, unknown>, id: string) => JSON.stringify(h.stored(data, id));
/** A change to the stored bot that the open Studio has not been told about, as another window would make it. */
const behindBack = (data: Map<string, unknown>, id: string, patch: Record<string, unknown>) => { data.set(`conv:${id}`, { ...(data.get(`conv:${id}`) as object), ...patch }); };

/** One of a stored bot's lists (empty when it has none). */
const listOf = <T,>(data: Map<string, unknown>, id: string, key: "botTriggers" | "botHandoffs") => (h.stored(data, id)?.[key] ?? []) as T[];

const deploys = { id: "trg_dep", kind: "event" as const, label: "Deploys", enabled: true, eventTopic: "deploy.finished" };
const alerts = { id: "trg_alert", kind: "event" as const, label: "Alerts", enabled: true, eventTopic: "alert.raised" };

/** Fill in and press "Add trigger" on the Automation tab. */
const addTrigger = async (label: string, topic: string) => {
  await h.type(h.field("Trigger label", automation()), label);
  await h.type(h.field("Event topic", automation()), topic);
  await h.click(h.button("Add trigger", automation()));
};

describe("Behaviour keeps what a person changed until they save it", () => {
  it("writes nothing when a field is edited, says so, and saves on Save", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "builder");
    const before = snapshot(data, scout);
    expect(waiting(behaviour())).toBe(false);
    expect(saveBehaviour()?.disabled).toBe(true);
    await h.type(role(), "Analyst");
    expect(snapshot(data, scout)).toBe(before);
    expect(waiting(behaviour())).toBe(true);
    expect(h.button("Discard changes", behaviour())).toBeTruthy();
    await h.click(saveBehaviour());
    expect(h.stored(data, scout)?.botRole).toBe("Analyst");
    expect(waiting(behaviour())).toBe(false);
    expect(said(behaviour())).toContain("Saved. The next run uses these settings.");
    expect(role().value).toBe("Analyst");
  });

  it("puts the field back on Discard and writes nothing", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "builder");
    const before = snapshot(data, scout);
    await h.type(role(), "Analyst");
    await h.click(h.button("Discard changes", behaviour()));
    expect(role().value).toBe("Researcher");
    expect(waiting(behaviour())).toBe(false);
    expect(snapshot(data, scout)).toBe(before);
  });

  it("is not waiting on a change that was typed back to what the bot has", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "builder");
    await h.type(role(), "Analyst");
    await h.type(role(), "Researcher");
    expect(waiting(behaviour())).toBe(false);
  });

  it("saves a setting changed elsewhere as it is now, next to the one changed here (as the chat's settings would)", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "builder");
    await h.type(role(), "Analyst");
    await h.patchBot(c, data, scout, { botInstructions: "Changed in the chat." });
    await h.click(saveBehaviour());
    expect(h.stored(data, scout)).toMatchObject({ botRole: "Analyst", botInstructions: "Changed in the chat." });
  });

  it("reads the bot again on Save, even when this view was never told it changed", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "builder");
    await h.type(role(), "Analyst");
    behindBack(data, scout, { botInstructions: "Changed in another window." });
    await h.click(saveBehaviour());
    expect(h.stored(data, scout)).toMatchObject({ botRole: "Analyst", botInstructions: "Changed in another window." });
  });

  it("does not write triggers, handoffs or identity back from an older copy", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "builder");
    await h.type(role(), "Analyst");
    behindBack(data, scout, { botTriggers: [deploys], botHandoffs: [{ id: "hof_1", targetBotId: "x", on: "always" }], botIdentity: { tagline: "Finds things" } });
    await h.click(saveBehaviour());
    expect(h.stored(data, scout)).toMatchObject({ botRole: "Analyst", botTriggers: [deploys], botIdentity: { tagline: "Finds things" } });
    expect(h.stored(data, scout)?.botHandoffs).toHaveLength(1);
  });

  it("shows what the chat changed in a field nobody touched here", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "builder");
    await h.type(role(), "Analyst");
    await h.patchBot(c, data, scout, { botInstructions: "Changed in the chat." });
    expect(instructions().value).toBe("Changed in the chat.");
    expect(role().value).toBe("Analyst");
  });
});

describe("Automation keeps its changes until they are saved", () => {
  it("adds a trigger to a draft, writes it only on Save, and Discard puts the list back", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "triggers");
    const before = snapshot(data, scout);
    await addTrigger("Deploys", "deploy.finished");
    expect(automation().querySelector('[aria-label="Delete trigger: Deploys"]')).toBeTruthy();
    expect(snapshot(data, scout)).toBe(before);
    expect(waiting(automation())).toBe(true);
    await h.click(h.button("Discard changes", automation()));
    expect(automation().querySelector('[aria-label="Delete trigger: Deploys"]')).toBeNull();
    expect(waiting(automation())).toBe(false);
    await addTrigger("Deploys", "deploy.finished");
    await h.click(h.button("Save automation", automation()));
    expect(listOf<{ label: string }>(data, scout, "botTriggers").map((t) => t.label)).toEqual(["Deploys"]);
    expect(waiting(automation())).toBe(false);
    expect(said(automation())).toContain("Saved.");
  });

  it("removes and switches a trigger in the draft, and writes neither until Save", async () => {
    const { c, data, scout } = await h.setup();
    await c.saveBotTriggers(scout, [deploys, alerts]);
    await h.open(c, scout, "triggers");
    const before = snapshot(data, scout);
    await h.click(h.field("Delete trigger: Deploys", automation()));
    await h.click(h.field("Disable trigger: Alerts", automation()));
    expect(snapshot(data, scout)).toBe(before);
    expect(waiting(automation())).toBe(true);
    await h.click(h.button("Save automation", automation()));
    expect(h.stored(data, scout)?.botTriggers).toEqual([{ ...alerts, enabled: false }]);
  });

  it("puts a removed trigger back on Discard", async () => {
    const { c, data, scout } = await h.setup();
    await c.saveBotTriggers(scout, [deploys]);
    await h.open(c, scout, "triggers");
    const before = snapshot(data, scout);
    await h.click(h.field("Delete trigger: Deploys", automation()));
    expect(automation().querySelector('[aria-label="Delete trigger: Deploys"]')).toBeNull();
    await h.click(h.button("Discard changes", automation()));
    expect(automation().querySelector('[aria-label="Delete trigger: Deploys"]')).toBeTruthy();
    expect(snapshot(data, scout)).toBe(before);
  });

  it("adds and removes a handoff in the draft, and writes only on Save", async () => {
    const { c, data, relay, scout } = await h.setup();
    await h.open(c, scout, "triggers");
    const before = snapshot(data, scout);
    await h.click(h.button("Add handoff", automation()));
    expect(automation().querySelector('[aria-label="Delete handoff to Relay"]')).toBeTruthy();
    expect(snapshot(data, scout)).toBe(before);
    expect(waiting(automation())).toBe(true);
    await h.click(h.button("Discard changes", automation()));
    expect(automation().querySelector('[aria-label="Delete handoff to Relay"]')).toBeNull();
    await h.click(h.button("Add handoff", automation()));
    await h.click(h.button("Save automation", automation()));
    expect(h.stored(data, scout)?.botHandoffs).toMatchObject([{ targetBotId: relay, on: "always" }]);
    await h.click(h.field("Delete handoff to Relay", automation()));
    expect(h.stored(data, scout)?.botHandoffs).toHaveLength(1);
    await h.click(h.button("Save automation", automation()));
    expect(h.stored(data, scout)?.botHandoffs ?? []).toHaveLength(0);
  });

  it("writes only the list that changed", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "triggers");
    const triggers = vi.spyOn(c, "saveBotTriggers");
    const handoffs = vi.spyOn(c, "saveBotHandoffs");
    await h.click(h.button("Add handoff", automation()));
    await h.click(h.button("Save automation", automation()));
    expect(handoffs).toHaveBeenCalledTimes(1);
    expect(triggers).not.toHaveBeenCalled();
  });

  it("saves a trigger added elsewhere next to the one added here", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "triggers");
    await addTrigger("Deploys", "deploy.finished");
    behindBack(data, scout, { botTriggers: [alerts] });
    await h.click(h.button("Save automation", automation()));
    expect(listOf<{ id: string }>(data, scout, "botTriggers").map((t) => t.id)).toEqual(expect.arrayContaining(["trg_alert", expect.stringMatching(/^trg_(?!alert$)/)]));
    expect(listOf<{ label: string }>(data, scout, "botTriggers").map((t) => t.label).sort()).toEqual(["Alerts", "Deploys"]);
  });

  it("keeps a schedule made by Create schedule while a draft is waiting", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "triggers");
    await addTrigger("Deploys", "deploy.finished");
    await c.saveBotTriggers(scout, [{ id: "trg_sched", kind: "schedule", label: "Weekdays 09:00", enabled: true, scheduleHint: "weekdays at 09:00" }]);
    await h.click(h.button("Save automation", automation()));
    expect(listOf<{ label: string }>(data, scout, "botTriggers").map((t) => t.label).sort()).toEqual(["Deploys", "Weekdays 09:00"]);
  });

  it("says why when another change already filled the list", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout, "triggers");
    await addTrigger("Deploys", "deploy.finished");
    behindBack(data, scout, { botTriggers: Array.from({ length: 16 }, (_, i) => ({ ...alerts, id: `trg_x${i}`, label: `X${i}` })) });
    await h.click(h.button("Save automation", automation()));
    expect(automation().querySelector('[role="alert"]')?.textContent).toMatch(/at most/);
    expect(h.stored(data, scout)?.botTriggers).toHaveLength(16);
  });
});

describe("the tab strip", () => {
  const marked = () => h.unsavedTabs();

  it("marks Behaviour and Automation while each has unsaved changes, and clears the mark after Save and after Discard", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "builder");
    expect(marked()).toEqual([]);
    await h.type(role(), "Analyst");
    expect(marked()).toEqual(["Behaviour"]);
    expect(h.tabs().find((t) => t.textContent?.includes("Behaviour"))?.textContent).toContain("unsaved changes");
    await h.goTab("Automation");
    await addTrigger("Deploys", "deploy.finished");
    expect(marked()).toEqual(["Behaviour", "Automation"]);
    await h.click(h.button("Save automation", automation()));
    expect(marked()).toEqual(["Behaviour"]);
    await h.goTab("Behaviour");
    await h.click(h.button("Discard changes", behaviour()));
    expect(marked()).toEqual([]);
    await h.type(role(), "Analyst");
    await h.click(saveBehaviour());
    expect(marked()).toEqual([]);
  });

  it("marks Profile too", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "overview");
    await h.type(h.field("Name", h.panel("overview")), "Scout 2");
    expect(marked()).toEqual(["Profile"]);
    await h.click(h.button("Discard changes", h.panel("overview")));
    expect(marked()).toEqual([]);
  });
});

type Item = { id: string; label?: string; enabled?: boolean; fireCount?: number };

describe("laying one person's changes over a list as it is now", () => {
  const a: Item = { id: "a", label: "A", enabled: true, fireCount: 1 };
  const b: Item = { id: "b", label: "B", enabled: true };
  const c: Item = { id: "c", label: "C", enabled: true };
  const d: Item = { id: "d", label: "D", enabled: true };
  const ids = (xs: Item[]) => xs.map((x) => x.id);

  it("removes what this person removed and keeps what was added elsewhere", () => {
    const r = layOver([a, b, c], [a, c], [a, b, c, d], 20);
    expect(ids(r.list)).toEqual(["a", "c", "d"]);
    expect(r.left).toEqual([]);
  });

  it("applies only the fields this person changed to the item as it is now", () => {
    const r = layOver([a], [{ ...a, enabled: false }], [{ ...a, fireCount: 5 }], 20);
    expect(r.list).toEqual([{ id: "a", label: "A", enabled: false, fireCount: 5 }]);
  });

  it("drops a field this person cleared", () => {
    const r = layOver([a], [{ id: "a", label: "A", enabled: true }], [{ ...a, fireCount: 5 }], 20);
    expect(r.list).toEqual([{ id: "a", label: "A", enabled: true }]);
  });

  it("appends what was added here, once, after what is there now", () => {
    const r = layOver([a], [a, b, c], [a, d, b], 20);
    expect(ids(r.list)).toEqual(["a", "d", "b", "c"]);
  });

  it("leaves an item removed elsewhere removed, even if this person edited it", () => {
    const r = layOver([a, b], [a, { ...b, label: "B2" }], [a], 20);
    expect(r.list).toEqual([a]);
  });

  it("keeps to the limit and hands back what did not fit", () => {
    const x = { id: "x" };
    const y = { id: "y" };
    const full = layOver([a], [a, x, y], [a, b, c], 3);
    expect(ids(full.list)).toEqual(["a", "b", "c"]);
    expect(ids(full.left)).toEqual(["x", "y"]);
    const room = layOver([a], [a, x, y], [a, b], 3);
    expect(ids(room.list)).toEqual(["a", "b", "x"]);
    expect(ids(room.left)).toEqual(["y"]);
  });

  it("starts an edit from the list as it is, and a later edit of an item added elsewhere sticks", () => {
    const first = editList<Item>(undefined, [a], (list) => list.filter((x) => x.id !== "a"));
    expect(first).toEqual({ was: [a], list: [] });
    const now = [a, b];
    const shown = layOver(first.was, first.list, now, 20).list;
    expect(ids(shown)).toEqual(["b"]);
    const second = editList(first, now, (list) => list.map((x) => (x.id === "b" ? { ...x, enabled: false } : x)));
    const saved = layOver(second.was, second.list, [a, b, d], 20).list;
    expect(saved).toEqual([{ ...b, enabled: false }, d]);
  });
});
