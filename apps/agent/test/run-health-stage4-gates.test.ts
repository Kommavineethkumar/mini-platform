// @vitest-environment node
// The stage 4 gates: the agent's own report_issue (closed, capped, local) and the stage 3 carry-ins, pinned together. Each `it` names
// the gate it holds; a gates file pins what the earlier tasks built and does not drive it. Where a gate has its own behaviour test, the
// comment says which file, so the two are read together.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensureDeadLetter } from "../src/core/bot-engine";
import type { BotVersion } from "../src/core/bot-history";
import { botStateLine } from "../src/core/bot-standing-words";
import { runTurn } from "../src/core/loop";
import { THRESHOLDS, factsOf, isTrackedToolId } from "../src/core/run-health";
import type { RunStamp } from "../src/core/run-health";
import { ALERT_ACTIVITIES, alertScheduleEntry, observeBots } from "../src/core/run-health-alerts";
import type { AlertDeps, AlertKey, Observed } from "../src/core/run-health-alerts";
import { applyStamp } from "../src/core/run-health-issues";
import type { Issue } from "../src/core/run-health-issues";
import { buildPrintout } from "../src/core/run-health-printout";
import { ALERT_DEVICE_KEY, FLOOR_KEY, ISSUES_KEY, RING_KEY, alertBotKey, runStampKey } from "../src/core/run-health-records";
import { REPORT_KINDS, reportScopeOf } from "../src/core/run-health-reports";
import { ringRowOf } from "../src/core/run-health-rules";
import type { RingRow } from "../src/core/run-health-rules";
import { versionStrip } from "../src/core/run-health-strip";
import { clearRunHealth, raiseFloor } from "../src/core/run-health-store";
import { HEALTH_SWEEP_EVENT } from "../src/core/run-health-sweep";
import { AgentStore, MemoryKv } from "../src/core/store";
import { filterActions } from "../src/core/tools";
import { AGENT_APP_ID } from "../src/core/types";
import type { ActionInfo, Conversation, DeadLetterEntry, Run } from "../src/core/types";
import { virtualSpecs } from "../src/core/virtual";
import { REPORT_ISSUE, SELF_NOTE_TOOLS } from "../src/core/virtual-names";
import { createUiPlatform } from "../src/platform/ui";
import { createWorkerPlatform } from "../src/platform/worker";
import { HealthActions } from "../src/ui/controllerHealth";
import { loadBotLedger } from "../src/ui/bots/actions";
import worker from "../src/worker";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const NOTE = "zzq-secret-note-4141";
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

interface Manifest { version: string; actions: ({ id: string } & Record<string, unknown>)[] }
const manifest = JSON.parse(read("../manifest.json")) as Manifest;
const catalog = JSON.parse(read("../../../packages/catalog.json")) as { packageId: string; version?: string; manifest: unknown }[];

// ---------------------------------------------------------------- a bot run that reports, on the fake platform

const botConv = (): Conversation =>
  ({ id: "b1", bot: true, title: "Scout", titleSet: true, createdAt: 1, updatedAt: 1, items: [], history: [] }) as unknown as Conversation;
const report = (id: string, kind: string, note: string) => tool(id, REPORT_ISSUE, { kind, note });

/** A bot run that calls the given chunks and then finishes, with the self-report offered the way the platforms offer it to a bot. */
async function runReporting(chunks: ReturnType<typeof tool>[], conv: Conversation = botConv(), scope = "bots", platform?: FakePlatform) {
  const p = platform ?? new FakePlatform({ script: [[...chunks, done("tool_use")], [text("Finished."), done()]] });
  Object.assign(p, { selfReportScope: async () => scope });
  await new AgentStore(p.store).saveConversation(conv);
  const { run } = await runTurn(p, { conversationId: conv.id, text: "Go", options: opts() });
  return { p, run, conv };
}

// ---------------------------------------------------------------- a worker over a fake host, for what the alerts send

type Call = { cap: string; op: string; args: Record<string, unknown> };
function fakeCtx() {
  const kv = new Map<string, unknown>();
  const scheduled: Call[] = [];
  const notified: Call[] = [];
  const entries = new Map<string, unknown>();
  const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const ctx = {
    actor: { kind: "app", appId: AGENT_APP_ID }, context: { workspace: "local:ws_1" }, settings: { runHealth: true, failureAlerts: true }, log() {},
    async cap(cap: string, op: string, args: Record<string, unknown> = {}) {
      if (cap === "schedule") {
        if (op === "list") return { schedules: [] };
        scheduled.push({ cap, op, args });
        if (op === "set") entries.set(String(args.id), args);
        if (op === "remove") entries.delete(String(args.id));
        return {};
      }
      if (cap === "notify") { notified.push({ cap, op, args }); return {}; }
      if (cap === "model" && op === "complete") throw Object.assign(new Error("model down"), { code: "unavailable" });
      if (cap === "actions.invoke") return op === "list" ? { actions: [] } : {};
      if (cap !== "storage.kv") throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      if (op === "get") return { value: copy(kv.get(args.key as string)) };
      if (op === "set") return void kv.set(args.key as string, copy(args.value));
      if (op === "delete") return void kv.delete(args.key as string);
      if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith((args.prefix as string) ?? "")) };
      if (op === "compareExchange") {
        const exp = args.expected as { present: boolean; value?: unknown }, rep = args.replacement as { present: boolean; value?: unknown };
        if (JSON.stringify(kv.get(args.key as string)) !== JSON.stringify(exp.present ? exp.value : undefined)) return { swapped: false };
        if (rep.present) kv.set(args.key as string, copy(rep.value)); else kv.delete(args.key as string);
        return { swapped: true };
      }
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, scheduled, notified, entries };
}
const sweep = (f: ReturnType<typeof fakeCtx>) =>
  worker["agent.bot.trigger.v1"]({ event: HEALTH_SWEEP_EVENT } as never, f.ctx as never) as unknown as Promise<Record<string, unknown>>;

/** A worker that holds the note (in a run's report step, as the loop keeps it) and has just sent a "needs a person" alert for a dead letter. */
async function workerAlertWithNote() {
  const f = fakeCtx();
  const p = createWorkerPlatform(f.ctx as never);
  const store = new AgentStore(p.store);
  await store.saveConversation({ ...botConv(), title: "Nightly digest" });
  const noteRun = {
    id: "r_note", conversationId: "b1", startedAt: 1, endedAt: 2, status: "done", origin: "worker", segments: [],
    steps: [{ id: "s1", kind: "tool", action: REPORT_ISSUE, virtualKind: "report", input: { kind: "blocked", note: NOTE }, title: "Reported an issue", status: "ok" }],
  } as unknown as Run;
  await store.saveRun(noteRun);
  const letter = (id: string): DeadLetterEntry =>
    ({ id, conversationId: "b1", botTitle: "Nightly digest", source: "trigger:t1", prompt: NOTE, error: "boom", failedAt: Date.now() - 1000, attempts: 1, status: "pending" });
  await sweep(f); // the baseline
  await ensureDeadLetter(p.store, letter("d1"));
  await sweep(f);
  return f;
}

// ---------------------------------------------------------------- the gates

describe("run health stage 4 gates", () => {
  it("1: tool schema: at most 3 reports, a note of at most 280 characters, five closed kinds", () => {
    const spec = virtualSpecs({ ask: false, delegate: false, report: true }).find((s) => s.name === REPORT_ISSUE);
    const props = (spec?.inputSchema as { properties: { kind: { enum: string[] }; note: { maxLength: number } }; required: string[] }) ?? undefined;
    expect(props.properties.kind.enum).toEqual(["missing_context", "tool_broken", "instruction_unclear", "blocked", "other"]);
    expect([...REPORT_KINDS]).toEqual(props.properties.kind.enum);
    expect(props.properties.note.maxLength).toBe(280);
    expect(props.required).toEqual(["kind", "note"]);
    expect(THRESHOLDS.reportsPerRun).toBe(3);
    expect(virtualSpecs({ ask: false, delegate: false }).some((s) => s.name === REPORT_ISSUE)).toBe(false);
  });

  it("2: local only: the note is kept in the run and the conversation and in no stamp, ring row, Issue, alert state, floor or printout", async () => {
    const { p, run } = await runReporting([report("r1", "tool_broken", NOTE)]);
    // Fill every health key there is, so the scan is not vacuous: an alert state, the device state and the floor.
    const alerts: AlertDeps = {
      kv: p.store, now: () => 9_000, enabled: async () => ({ health: true, alerts: true }), fire: async () => true, pendingDeadLetters: async () => [],
    };
    const bot = (extra: object): Observed["bot"] => ({ id: "b1", title: "Scout", botHealth: { consecutiveFailures: 0, totalRuns: 0, successRuns: 0, failedRuns: 0, ...extra } }) as Observed["bot"];
    await observeBots(alerts, [{ bot: bot({}) }]);
    await observeBots(alerts, [{ bot: bot({ circuitOpen: true, circuitOpenedAt: 8_000 }), run: { id: "r_fail", status: "error", triggerSource: "schedule" } as never }]);
    await raiseFloor(p.store, 5);

    const keys = [...p.store.data.keys()];
    expect(keys).toEqual(expect.arrayContaining([runStampKey(run.id), RING_KEY, alertBotKey("b1"), ALERT_DEVICE_KEY, FLOOR_KEY]));
    const holders = [...p.store.data].filter(([, v]) => JSON.stringify(v).includes(NOTE)).map(([k]) => k);
    expect(holders.length).toBeGreaterThan(0);
    expect(holders.every((k) => k.startsWith("run:") || k.startsWith("conv:"))).toBe(true);
    expect(holders).toContain(`run:${run.id}`);
    for (const k of [RING_KEY, ISSUES_KEY, FLOOR_KEY, ALERT_DEVICE_KEY, alertBotKey("b1"), runStampKey(run.id)]) {
      expect(JSON.stringify(p.store.data.get(k) ?? null)).not.toContain(NOTE);
    }
    expect(JSON.stringify(await buildPrintout(new AgentStore(p.store), p.store))).not.toContain(NOTE);
    // Nothing left the device: no action was invoked, no approval waited on (the fake has no other way out).
    expect(p.invocations).toEqual([]);
    expect(p.waits).toEqual([]);
  });

  it("3: no new field: a stamp, a ring row and an Issue hold the keys pinned here and no others", async () => {
    // `Required<...>` makes this fail to compile when a field is added to the type; the lists make it fail when one is added to what is written.
    const stamp: Required<RunStamp> = {
      v: 1, runId: "r", conversationId: "c", subject: "bot:c", status: "done", reason: "end_turn", startedAt: 1, endedAt: 2, durationMs: 1,
      steps: 1, toolSteps: 1, toolErrors: 1, errorsByTool: { "files.read.v1": 1 }, loopTool: "files.read.v1", attempts: 1, errorClass: "unknown",
      costUsd: 0.01, costEstimated: true, hasFinalText: true, hasChangeSet: false, handoffFailed: false, model: "m", fallbackUsed: false,
      escalated: false, guardTripped: false, origin: "worker", botVersionAt: 5, instrHash: "00000000", signals: [{ id: "run_failed", level: "bad", key: "k" }], backfilled: true,
    };
    const STAMP_KEYS = [
      "attempts", "backfilled", "botVersionAt", "conversationId", "costEstimated", "costUsd", "durationMs", "endedAt", "errorClass", "errorsByTool",
      "escalated", "fallbackUsed", "guardTripped", "handoffFailed", "hasChangeSet", "hasFinalText", "instrHash", "loopTool", "model", "origin", "reason",
      "runId", "signals", "startedAt", "status", "steps", "subject", "toolErrors", "toolSteps", "v",
    ];
    expect(Object.keys(stamp).sort()).toEqual(STAMP_KEYS);
    const ROW_KEYS = ["costUsd", "durationMs", "errTools", "hits", "runId", "startedAt", "status", "subject", "ver"];
    const row = ringRowOf({ ...stamp, botVersionAt: 5 });
    const fullRow: Required<RingRow> = row as Required<RingRow>;
    expect(Object.keys(fullRow).sort()).toEqual(ROW_KEYS);
    const ISSUE_KEYS = [
      "cameBack", "cleanSince", "count", "fp", "hitVer", "key", "lastSeenAt", "openedAt", "reopenedAt", "resolvedAt", "resolvedReason", "runIds", "signal",
      "snoozedUntil", "state", "subject",
    ];
    const fullIssue: Required<Issue> = {
      fp: "s|run_failed|k", subject: "s", signal: "run_failed", key: "k", state: "open", openedAt: 1, lastSeenAt: 2, count: 2, cameBack: true,
      resolvedReason: "clean", resolvedAt: 3, runIds: ["r"], cleanSince: 0, snoozedUntil: 4, reopenedAt: 5, hitVer: "v",
    };
    expect(Object.keys(fullIssue).sort()).toEqual(ISSUE_KEYS);

    // What is really written, from a real run and from the two Issue rules, stays inside the lists.
    const { p, run } = await runReporting([report("r1", "other", NOTE)]);
    const written = (await p.store.get<RunStamp>(runStampKey(run.id))) as RunStamp;
    expect(Object.keys(written).every((k) => STAMP_KEYS.includes(k))).toBe(true);
    expect(Object.keys(ringRowOf(written)).every((k) => ROW_KEYS.includes(k))).toBe(true);
    const bad = { ...stamp, signals: [{ id: "run_failed", level: "bad" }] } as RunStamp;
    const again = { ...bad, runId: "r2", startedAt: 3 } as RunStamp;
    let book = applyStamp({ v: 1, issues: [] }, bad, [ringRowOf(bad)], 9_000);
    book = applyStamp(book, again, [ringRowOf(bad), ringRowOf(again)], 9_100);
    expect(book.issues).toHaveLength(1);
    expect(Object.keys(book.issues[0] as Issue).every((k) => ISSUE_KEYS.includes(k))).toBe(true);
  });

  // The alert paths are driven through the worker (see also run-health-alerts-worker.test.ts and run-health-alert-activities.test.ts).
  it("4: alerts never carry notes: the host calls are exactly the closed entry, run once and removed", async () => {
    const f = await workerAlertWithNote();
    const entry = alertScheduleEntry("dead_letter");
    expect(f.scheduled.filter((c) => c.op !== "list")).toEqual([
      { cap: "schedule", op: "set", args: entry },
      { cap: "schedule", op: "run", args: { id: entry.id, wait: false } },
      { cap: "schedule", op: "remove", args: { id: entry.id } },
    ]);
    expect(f.notified).toEqual([]);
    expect(JSON.stringify([f.scheduled, f.notified])).not.toContain(NOTE);
  });

  it("5: the model cannot reach what it should not: the Agent's own actions are not offered, and there is no report or alert action", () => {
    const offered = manifest.actions.map((a) => ({ ...a, appId: AGENT_APP_ID, sideEffect: a.sideEffect ?? "none" }) as unknown as ActionInfo);
    expect(offered.length).toBeGreaterThan(0);
    const seen = filterActions(offered, { mode: "full" }).map((a) => a.id).sort();
    expect(seen).toEqual(["agent.conversations.read.v1", "agent.conversations.search.v1", "agent.memory.files.v1", "agent.memory.forget.v1", "agent.memory.recall.v1", "agent.memory.remember.v1", "agent.report.refresh.v1", "agent.report.write.v1", "agent.skill.read.v1"]);
    expect(seen).not.toContain("agent.bot.trigger.v1");
    expect(filterActions(offered, { mode: "full", memory: false }).map((a) => a.id)).toEqual(["agent.report.write.v1", "agent.report.refresh.v1", "agent.skill.read.v1"]);

    const ids = manifest.actions.map((a) => a.id);
    expect(ids.some((id) => id === REPORT_ISSUE || id.includes("report_issue") || id.includes("health.alert") || id.startsWith("rh.alert."))).toBe(false);
    // Include the Live Board action alongside the pre-existing Agent actions.
    expect(ids).toEqual([
      "agent.bot.create.v1", "agent.bot.state.v1", "agent.ask.v1", "agent.delegate.v1", "agent.run.cancel.v1", "agent.run.pause.v1", "agent.bot.trigger.v1",
      "agent.bot.work.v1", "agent.bot.deadletter.v1", "agent.bot.test.v1", "agent.bot.runs.v1", "agent.bot.replay.v1", "agent.bot.export.v1",
      "agent.bot.import.v1", "agent.delegate.parallel.v1", "agent.chat.fork.v1", "agent.chat.export.v1", "agent.run.steer.v1", "agent.run.tune.v1", "agent.run.moments.v1", "agent.run.board.v1", "agent.run.get.v1", "agent.ready.v1", "agent.runs.list.v1",
      "agent.health.printout.v1", "agent.conversations.list.v1", "agent.conversations.search.v1", "agent.conversations.read.v1", "agent.bots.list.v1", "agent.bot.picture.v1", "agent.stain.notes.v1",
      "agent.stain.carried.forget.v1", "agent.stain.carried.restore.v1", "agent.stain.copies.v1", "agent.stain.places.v1",
      "agent.memory.remember.v1", "agent.memory.forget.v1", "agent.memory.recall.v1",
      // the days ahead, joined from every app: read-only, offered only when there are apps to join
      "agent.coming.list.v1",
      "agent.memory.files.v1",
      // reports from facts: write and refresh for the model, and the facts for Notes' Update facts, never offered to the model
      "agent.report.write.v1", "agent.report.refresh.v1", "agent.report.facts.v1",
      "agent.receipt.review.v1", "agent.skill.read.v1",
      "agent.widget.runs.v1", "agent.widget.needs.v1", "agent.widget.bots.v1", "agent.chat.new.v1",
      // page.links for the Browser: read-only, answers no agent, and never offered to Mini's own model either
      "agent.page.links.v1",
      // kept.items for Notes: read-only, and never offered to Mini's own model (not an own tool)
      "agent.kept.list.v1", "agent.kept.about.v1", "agent.kept.item.v1",
    ]);
  });

  it("6: do-not-disturb: the declared alerts are high, not urgent, so the host drops them while it is on; no alert code shows anything itself", async () => {
    const { topbarActivities: ta } = await import("@mini/types");
    const activities = ta.activitiesOf(manifest);
    const gate = { policyOff: false, dnd: true, muted: false, triggerOff: false, consent: true, urgentOk: true };
    const keys = Object.keys(ALERT_ACTIVITIES) as AlertKey[];
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const a = activities.find((x) => x.id === ALERT_ACTIVITIES[key].id);
      const t = a?.triggers[0];
      if (!a || !t) throw new Error(`no declared activity with a trigger for ${key}`);
      const data = { id: ALERT_ACTIVITIES[key].entry, status: "ok", at: 1 };
      expect(ta.decide(new ta.Ledger(), 1_000_000, AGENT_APP_ID, a, t, data, gate)).toMatchObject({ verdict: "drop", reason: "dnd" });
      expect(ta.decide(new ta.Ledger(), 1_000_000, AGENT_APP_ID, a, t, data, { ...gate, dnd: false })).toMatchObject({ verdict: "start" });
    }
    // The worker must not take another route to the person: the in-app island is not gated by do-not-disturb, so the alert code may not mention notify at all.
    for (const file of ["../src/worker.ts", "../src/core/run-health-alerts.ts", "../src/core/run-health-sweep.ts"]) {
      expect(read(file), `${file} must not mention notify: do-not-disturb does not gate that route`).not.toMatch(/\bnotify\b/);
    }
    expect(read("../src/core/run-health-alerts.ts")).not.toMatch(/cap\(\s*["']notify["']/);
    expect((await workerAlertWithNote()).notified).toEqual([]);
  });

  it("7: catalog: the agent's entry is the manifest, whole, and no app went missing", () => {
    const entry = catalog.find((e) => e.packageId === AGENT_APP_ID);
    expect(entry?.manifest).toEqual(manifest);
    expect(entry?.version).toBe(manifest.version);
    // That every other entry still holds its value at 522af5a80 needs git, which a unit test does not call: Task 3 and Task 17 compare them and report it.
    // The apps there were then are all still there; new ones may join them.
    expect(catalog.map((e) => e.packageId)).toEqual(expect.arrayContaining([
      "dev.mini.agent", "dev.mini.browser", "dev.mini.builder", "dev.mini.canvas", "dev.mini.capital", "dev.mini.checkin", "dev.mini.creative",
      "dev.mini.dashboard", "dev.mini.editor", "dev.mini.engine.chromium", "dev.mini.files", "dev.mini.focus", "dev.mini.island", "dev.mini.moldable",
      "dev.mini.notes", "dev.mini.platform", "dev.mini.portal", "dev.mini.reader", "dev.mini.recipes", "dev.mini.remote", "dev.mini.schedule", "dev.mini.sysmon",
      "dev.mini.teamboard", "dev.mini.terminal", "dev.mini.theme-dusk", "dev.mini.vault", "dev.mini.voice",
    ]));
  });

  it("8: alert state is removed: deleting a bot takes its own, and Clear takes every bot's and the device's", async () => {
    const seed = async () => {
      const kv = new MemoryKv();
      const store = new AgentStore(kv);
      await store.saveConversation(botConv());
      await store.saveConversation({ ...botConv(), id: "b2" });
      await kv.set(alertBotKey("b1"), { v: 1, deadLetters: [], runs: [], sent: {} });
      await kv.set(alertBotKey("b2"), { v: 1, deadLetters: [], runs: [], sent: {} });
      await kv.set(ALERT_DEVICE_KEY, { v: 1, sent: [1], suppressed: 0 });
      return { kv, store };
    };
    const alertKeys = (kv: MemoryKv) => [...kv.data.keys()].filter((k) => k.startsWith("rh:alert")).sort();

    const deleted = await seed();
    await deleted.store.deleteConversation("b1");
    // The device's state is shared by every bot, so a delete leaves it (Task 7's ruling); Clear removes it.
    expect(alertKeys(deleted.kv)).toEqual([ALERT_DEVICE_KEY, alertBotKey("b2")].sort());

    const cleared = await seed();
    expect(await clearRunHealth(cleared.store, cleared.kv, () => 9_000)).toBeDefined();
    expect(alertKeys(cleared.kv)).toEqual([]);
  });

  it("9: versionStrip is total: stamps and versions of any shape return rows without throwing", () => {
    const versions = [{ at: 900, n: 2, title: "Scout", settings: {} }, { at: 500, n: 1, title: "Scout", settings: {} }] as unknown as BotVersion[];
    const nasty: unknown[] = [
      { botVersionAt: 900, signals: [null] }, { botVersionAt: 900, signals: [undefined, { level: "bad" }] }, { botVersionAt: 900, signals: "bad" },
      { botVersionAt: 900, signals: [{ level: 7 }] }, { botVersionAt: 900, signals: undefined }, { botVersionAt: 900, costUsd: Number.NaN },
      { botVersionAt: 900, costUsd: "3" }, { botVersionAt: "edited-during-run", signals: [] }, {}, null, undefined, "stamp", 7, [],
    ];
    for (const s of nasty) {
      expect(() => versionStrip([s as RunStamp], versions)).not.toThrow();
      expect(Array.isArray(versionStrip([s as RunStamp], versions))).toBe(true);
    }
    expect(() => versionStrip(nasty as RunStamp[], versions)).not.toThrow();
    expect(() => versionStrip(nasty as RunStamp[], [null, undefined, { n: 3 }] as unknown as BotVersion[])).not.toThrow();
  });

  // Task 9's behaviour test is run-health-worker-sweep.test.ts (the backoff and the margin, run); this pins that the worker passes the map.
  it("10: backoff and margin: the host sweep keeps a failed map, and a look keeps the deadline margin", () => {
    expect(THRESHOLDS.lookMarginMs).toBe(5000);
    expect(read("../src/worker.ts")).toMatch(/backfillStamps\([^)]*\bfailed:\s*stampFailed\b/);
    expect(read("../src/worker.ts")).toMatch(/ctx\.deadlineAt\s*-\s*Date\.now\(\)\s*-\s*THRESHOLDS\.lookMarginMs/);
  });

  // The controller's healthOn forwarding is pinned in run-health-controller.test.ts; the ledger tab's own draw is run-health-ledger-ui.test.tsx.
  it("11: the strip is hidden while the switch is off: the ledger loader reads no stamp", async () => {
    const kv = new MemoryKv();
    const reads: string[] = [];
    const get = kv.get.bind(kv);
    kv.get = (async (key: string) => { reads.push(key); return get(key); }) as typeof kv.get;
    let on = false;
    const slice = new HealthActions({
      store: new AgentStore(kv), kv, now: () => 1, getState: () => ({}) as never, set: () => {}, on: () => on, isDisposed: () => false,
    });
    const c = { healthOn: () => slice.enabled(), store: { kv } };
    expect(c.healthOn()).toBe(false);
    await kv.set(runStampKey("r1"), {
      v: 1, runId: "r1", conversationId: "b1", subject: "bot:b1", status: "done", startedAt: 10, steps: 1, toolSteps: 0, toolErrors: 0, errorsByTool: {},
      attempts: 1, hasFinalText: true, hasChangeSet: false, handoffFailed: false, fallbackUsed: false, escalated: false, guardTripped: false, origin: "worker", signals: [],
    });
    const { appendBotRunLedger } = await import("../src/core/bot-ledger");
    await appendBotRunLedger(kv, {
      runId: "r1", conversationId: "b1", at: 10, endedAt: 20, durationMs: 10, source: "manual", status: "done", steps: 1,
      tokens: { inputTokens: 1, outputTokens: 1 }, summary: "Did it.",
    });
    const ledger = await loadBotLedger(c as never, { id: "b1", botHealth: undefined } as never);
    expect(ledger.entries.map((e) => e.runId)).toEqual(["r1"]);
    expect(ledger.stamps.size).toBe(0);
    expect(reads.filter((k) => k.startsWith("runstamp:"))).toEqual([]);
    // The same loader reads the stamp once the switch is on, so the empty read above is the switch's doing.
    on = true;
    expect((await loadBotLedger(c as never, { id: "b1", botHealth: undefined } as never)).stamps.size).toBe(1);
  });

  it("12: words: the recipes app says the shared circuit words and not the old ones", () => {
    const circuit = botStateLine({ why: "circuit" });
    expect(circuit).toBe("Stopped after repeated failures");
    const recipes = read("../../recipes/src/core.ts");
    expect(recipes).toContain(circuit);
    expect(recipes).not.toContain("Circuit open");
  });

  it("13: the stage 3 pins still hold: the rule values are untouched; this stage adds three values and drops two", () => {
    expect(THRESHOLDS).toMatchObject({
      repeatedToolError: 3, retryStorm: 3, brokenToolRuns: 3, brokenToolWindow: 5, baselineRuns: 5, costMultiple: 3, costFloorUsd: 0.02,
      slowMultiple: 3, slowFloorMs: 60_000, loopRepeats: 3, errorRateMinTools: 5, errorRate: 0.5, issueOpenOf: 2, issueWindow: 5,
      autoResolveClean: 5, ageDays: 30, ringMax: 1000, issueMax: 200,
    });
    expect(THRESHOLDS).toMatchObject({
      stampRetryMs: 3_600_000, sweepTriesPerBatch: 3, ringPerSubject: 100, versionCleanRuns: 2, alertIssueMs: 21_600_000, alertBotMs: 3_600_000,
      alertDeviceMax: 4, alertDeviceMs: 3_600_000, alertDeadLettersKept: 200, alertRunsKept: 10, alertBudgetMs: 2_000, alertSweepBudgetMs: 10_000,
    });
    expect(THRESHOLDS).toMatchObject({ lookMarginMs: 5_000, reportsPerRun: 3, reportNoteChars: 280 });
    expect(THRESHOLDS).not.toHaveProperty("alertTitleChars");
    expect(THRESHOLDS).not.toHaveProperty("alertShowMs");
  });

  // The loop's own chat/bot cases are in report-issue-loop.test.ts; the platforms' reading of the setting is run-health-setting-platforms.test.ts.
  it("14: off for chats by default: the scope is bots on both platforms, and a chat run is not offered the tool", async () => {
    expect(reportScopeOf({})).toBe("bots");
    expect(reportScopeOf(undefined)).toBe("bots");
    expect(reportScopeOf({ reportIssueChats: true })).toBe("all");
    expect(reportScopeOf({ runHealth: false, reportIssueChats: true })).toBe("off");
    const workerPlatform = createWorkerPlatform({ actor: { kind: "app", appId: AGENT_APP_ID }, context: { workspace: "local:ws_1" }, settings: {}, log() {}, cap: async () => ({}) } as never);
    const workerScope = String(await workerPlatform.selfReportScope?.());
    expect(workerScope).toBe("bots");
    const ui = createUiPlatform({
      mini: { context: { workspace: "local:ws_1" }, settings: {}, cap: async () => ({}), kv: {} } as never, token: "tok", hostUrl: "http://host/", onEvent: () => {}, onBudget: async () => "stop",
    });
    expect(await ui.selfReportScope?.()).toBe("bots");
    const manifestSetting = (JSON.parse(read("../manifest.json")) as { settings: { key: string; default: unknown }[] }).settings.find((s) => s.key === "reportIssueChats");
    expect(manifestSetting?.default).toBe(false);

    const chat = await runReporting([], { ...botConv(), id: "c1", bot: undefined, title: "Chat" }, workerScope);
    expect(chat.p.requests[0]?.tools?.map((s) => s.name)).not.toContain(REPORT_ISSUE);
    const bot = await runReporting([], botConv(), workerScope);
    expect(bot.p.requests[0]?.tools?.map((s) => s.name)).toContain(REPORT_ISSUE);
  });

  // The budget and stall cases are in report-issue-loop.test.ts.
  it("15: reports are not work: they are not tracked tools, and a run's facts are the same with or without its report steps", async () => {
    expect(SELF_NOTE_TOOLS.has(REPORT_ISSUE)).toBe(true);
    expect(isTrackedToolId(REPORT_ISSUE)).toBe(false);
    const p = new FakePlatform({
      actions: [action("notes.read.v1")],
      script: [[tool("t1", "notes_read_v1", {}), report("a", "blocked", "one"), report("b", "other", "two"), report("c", "tool_broken", "three"), done("tool_use")], [text("Finished."), done()]],
    });
    const { run, conv } = await runReporting([], botConv(), "bots", p);
    const reports = run.steps.filter((s) => s.action === REPORT_ISSUE);
    expect(reports).toHaveLength(3);
    expect(run.steps.some((s) => s.kind === "tool" && s.action === "notes.read.v1")).toBe(true);
    const without = { ...run, steps: run.steps.filter((s) => s.action !== REPORT_ISSUE) };
    expect(factsOf(run, conv)).toEqual(factsOf(without, conv));
  });

  it("16: no standing schedule entries: nothing stays in the host after an alert, and every entry is written disabled", async () => {
    const f = await workerAlertWithNote();
    expect(f.scheduled.some((c) => c.op === "run")).toBe(true);
    expect([...f.entries.keys()].filter((k) => k.startsWith("rh.alert."))).toEqual([]);
    for (const key of Object.keys(ALERT_ACTIVITIES) as AlertKey[]) expect(alertScheduleEntry(key).enabled).toBe(false);
  });
});
