import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import type { Need } from "../src/askHelp";
import { waitsOf } from "../src/waits";
import { type Health, type Update, markdown } from "../src/core";
import type { CheckRun, ProjectCheck } from "../src/projectcheck";
import { checkIsHere, checkinWidget, gist, type Weekly } from "../src/widget";
import worker from "../src/worker";

const NOW = new Date(2026, 10, 18, 15).getTime();
const HOUR = 3_600_000;
const said = (id: string, hoursAgo: number, o: { done?: string; next?: string; blockers?: string; health?: Health; by?: string } = {}): Update => ({
  id, health: o.health ?? "on_track", body: markdown({ done: o.done ?? "", next: o.next ?? "", blockers: o.blockers ?? "" }), createdAt: NOW - hoursAgo * HOUR, author: { name: o.by ?? "You" },
});
const check = (o: Partial<ProjectCheck["scope"]> = {}) => ({ id: "chk", title: "Weekly test and review check", scope: { org: "org", workspace: "ws", project: "prj", audience: [], filters: {}, ...o } }) as unknown as ProjectCheck;
const weekly = (run: Partial<CheckRun>): Weekly[] => [{ check: check(), runs: [{ period: "2026-W47", scheduledFor: NOW, ...run } as CheckRun, { period: "2026-W46", scheduledFor: 0, status: "awaiting_approval" } as CheckRun] }];

describe("the Check-ins widget", () => {
  it("shows your own check-ins by what they say, newest first, and says whether today has one", () => {
    const w = checkinWidget({ shared: false, now: NOW, feed: [said("old", 30, { done: "Booked the venue" }), said("new", 1, { done: "- Sent the invoice\n- Called Ama", blockers: "Logo" })] });
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.title, i.subtitle, i.tint])).toEqual([["Sent the invoice, and 1 more", "On track", "ok"], ["Booked the venue", "On track", "ok"]]);
    expect(w).toMatchObject({ value: 2, subtitle: "this week", glance: { text: "Checked in today" } });
    expect(checkinWidget({ shared: false, now: NOW, feed: [said("old", 30)] }).glance?.text).toBe("No check-in yet today");
  });

  it("names the people of a project, puts the blocker first when something is off, and counts it", () => {
    const w = checkinWidget({ shared: true, now: NOW, feed: [said("a", 2, { by: "Priya", done: "Docs", blockers: "Waiting for the key", health: "at_risk" }), said("b", 3, { by: "Rahul", done: "Tests" }), said("c", 24 * 9, { by: "Rahul" })] });
    expect(w.items?.map((i) => [i.title, i.subtitle])).toEqual([["Priya", "At risk · Waiting for the key"], ["Rahul", "On track · Tests"], ["Rahul", "On track"]]);
    expect(w).toMatchObject({ value: 2, subtitle: "this week, 1 not on track", glance: { text: "1 not on track" } });
  });

  it("takes one line for your own check-in, and never for one that a whole project reads", () => {
    for (const feed of [[], [said("a", 1)]]) {
      const mine = checkinWidget({ shared: false, now: NOW, feed }), ours = checkinWidget({ shared: true, now: NOW, feed });
      expect(checkWidgetData(mine)).toBeNull();
      expect(checkWidgetData(ours)).toBeNull();
      expect(mine.add).toMatchObject({ id: "checkin.post.v1", field: "done", input: { health: "on_track" } });
      expect(ours.add).toBeUndefined();
      expect(ours.footer).toMatchObject({ text: "Write a check-in", open: { view: "main" } });
    }
  });

  it("puts a weekly check that waits first: approving is done in the app, a run that failed can be tried again here", () => {
    const row = (run: Partial<CheckRun>) => checkinWidget({ shared: true, now: NOW, feed: [said("a", 1)], weekly: weekly(run) }).items?.[0];
    expect(row({ status: "awaiting_approval" })).toMatchObject({ subtitle: "Waits for your approval" });
    expect(row({ status: "awaiting_approval" })?.action).toBeUndefined();
    expect(row({ status: "failed", failure: { stage: "gather", message: "Offline", retryable: true } })?.action).toMatchObject({ id: "checkin.check.run.v1", input: { checkId: "chk", trigger: "retry", retryPeriod: "2026-W47" } });
    // Only the newest run counts, and one that is over or cannot be tried again is no news here.
    for (const run of [{ status: "published" }, { status: "failed", failure: { stage: "access", message: "", retryable: false } }] as Partial<CheckRun>[]) expect(row(run)?.id).toBe("a");
  });

  it("puts what a teammate waits for first, and says it at a glance", () => {
    const need = (key: string, name = "Rico", text = "API keys"): Need => ({ b: { key, name, text } as Need["b"], at: NOW - HOUR, others: [] });
    const w = (needs: Need[]) => checkinWidget({ shared: true, now: NOW, feed: [said("a", 1, { blockers: "Key", health: "at_risk" })], waits: waitsOf({ me: "me1", now: NOW, today: "2026-11-18", zone: "UTC", needs }), weekly: weekly({ status: "awaiting_approval" }) });
    expect(checkWidgetData(w([need("k")]))).toBeNull();
    expect(w([need("k")]).items?.map((i) => i.id)).toEqual(["need:k", "check:chk", "a"]);
    expect(w([need("k")]).items?.[0]).toMatchObject({ title: "Rico needs you", subtitle: "API keys", open: { view: "main", params: { waits: "need:k" } } });
    expect(w([need("k")]).glance?.text).toBe("Rico needs you");
    expect(w([need("k", "Maximiliana Featherstonehaugh")]).glance?.text).toBe("1 blocker needs you");
    expect(w([need("k"), need("l")]).glance?.text).toBe("2 blockers need you");
    expect(w([]).glance?.text).toBe("1 not on track");
    const long = w([need("k", "N".repeat(300), "x".repeat(4000)), ...["b", "c", "d", "e", "f"].map((k) => need(k))]);
    expect(checkWidgetData(long)).toBeNull();
    expect(long.items?.filter((i) => i.id.startsWith("need:"))).toHaveLength(3);
    expect(long.footer?.text).toBe("3 more wait for you");
    expect(long.items?.every((i) => i.title.length <= 120 && i.subtitle.length <= 120)).toBe(true);
    expect(long.glance?.text).toBe("6 blockers need you");
  });

  it("shows only the weekly checks of the place it is in", () => {
    expect(checkIsHere(check(), { workspace: "org/ws" })).toBe(true);
    expect(checkIsHere(check(), { workspace: "org/ws", project: "org/prj" })).toBe(true);
    expect(checkIsHere(check(), { workspace: "org/ws", project: "org/other" })).toBe(false);
    expect(checkIsHere(check(), { workspace: "local:one" })).toBe(false);
  });

  it("reads a text in another shape by its first line", () => {
    expect(gist({ id: "x", health: "on_track", body: "## Weekly digest\nAll good", createdAt: 0 })).toBe("Weekly digest");
    expect(gist(said("x", 0))).toBe("");
  });

  it("its preview can be drawn and names only this app's own actions", () => {
    const own = new Set(manifest.actions.map((a) => a.id));
    for (const w of manifest.widgets) { expect(checkWidgetData(w.preview)).toBeNull(); expect(own.has(w.action)).toBe(true); if (w.preview.add) expect(own.has(w.preview.add.id)).toBe(true); }
  });

  it("a line typed in it is a check-in, and a board that cannot be read costs only the release line", async () => {
    const store = new Map<string, unknown>([["checkin:local:local%3Aone::milestones", [{ id: "m1", title: "Autumn release" }]]]);
    const ctx = { actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => { throw new Error("no board"); },
      cap: async (cap: string, op: string, a: { key: string; keys: string[]; replacement: { value: unknown } }) => {
        if (cap !== "storage.kv") throw new Error(cap);
        if (op === "get") return { value: store.get(a.key) };
        if (op === "getMany") return { values: Object.fromEntries(a.keys.filter((k) => store.has(k)).map((k) => [k, store.get(k)])) };
        if (op === "compareExchange") { store.set(a.key, a.replacement.value); return { swapped: true }; }
        throw new Error(op);
      } } as unknown as WorkerCtx;
    const before = await worker["checkin.widget.latest.v1"]({}, ctx);
    expect(before.items?.map((i) => [i.title, i.subtitle])).toEqual([["Autumn release", "Its tasks can't be read right now"]]);
    await worker["checkin.post.v1"]({ health: "on_track", ...before.add?.input, done: "Sent the invoice" }, ctx);
    const after = await worker["checkin.widget.latest.v1"]({}, ctx);
    expect(after).toMatchObject({ value: 1, glance: { text: "Checked in today" }, items: [{ title: "Sent the invoice" }, { title: "Autumn release" }] });
  });
});
