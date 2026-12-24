// @vitest-environment happy-dom
// Bot Studio 2.0 in a real DOM: Fleet Home and one-click archetypes, `.bot.json` packs out and in (previewed first),
// the sandbox Test Bench and its regression cases, the editable working memory, and the workflow extras (time zones and
// next runs, the trigger call, conditional handoffs, per-action scopes, the run ledger with replay).
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendBotRunLedger } from "../src/core/bot-ledger";
import { BOT_ARCHETYPES } from "../src/core/bot-pack";
import type { ModelChunk } from "../src/core/types";
import { BotStudioModal } from "../src/ui/BotStudio";
import { setBotMemory } from "../src/ui/bots/actions";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { action, done, text, tool } from "./fake";

type Invoke = (action: string, input: unknown) => unknown;
const ACTIONS = [action("notes.create.v1", "local"), action("notes.list.v1")];

function stub(o: { invoke?: Invoke; script?: ModelChunk[][] } = {}) {
  const data = new Map<string, unknown>();
  const invoked: { action: string; input: unknown }[] = [];
  const caps: { cap: string; op: string; arg: unknown }[] = [];
  const script = [...(o.script ?? [])];
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void (v === undefined ? data.delete(k) : data.set(k, structuredClone(v))), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }, { id: "deep", name: "Deep", provider: "test" }] },
    cap: async (cap: string, op: string, arg: any) => {
      caps.push({ cap, op, arg });
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") return { status: "ok", output: { real: true } };
      return { actions: ACTIONS };
    },
    capStream: async function* () { for (const ch of script.shift() ?? [text("Nothing to do."), done()]) yield ch; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async (a: string, input: unknown) => { invoked.push({ action: a, input }); return o.invoke ? o.invoke(a, input) : { status: "ok", output: {} }; },
  };
  return { mini, data, invoked, caps };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => c.dispose());
  vi.restoreAllMocks();
});

/** A controller with two bots: Relay, then Scout (the open chat). */
async function setup(o: Parameters<typeof stub>[0] = {}) {
  const s = stub(o);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Relay", "Escalations"); });
  const relay = c.state.conv!.id;
  await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
  return { c, ...s, id: c.state.conv!.id, relay };
}

function Host({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <BotStudioModal c={c} s={s} />;
}
const show = async (c: Controller) => { await act(() => render(<Host c={c} />, root)); };
const settle = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const btn = (label: string, within: ParentNode = root) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
const click = async (label: string, within: ParentNode = root, ms = 60) => {
  const b = btn(label, within);
  if (!b) throw new Error(`no button: ${label}`);
  await act(async () => { b.click(); await new Promise((r) => setTimeout(r, ms)); });
};
const labelled = (text: string, within: ParentNode = root) => [...within.querySelectorAll("label")].find((l) => l.textContent?.startsWith(text))?.querySelector("input") as HTMLInputElement;
const byLabel = <T extends Element = HTMLInputElement>(label: string, within: ParentNode = root) => within.querySelector<T>(`[aria-label="${label}"]`)!;
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const field = <T extends HTMLElement = HTMLSelectElement>(label: string) => {
  const l = [...root.querySelectorAll<HTMLLabelElement>("label.lbl")].find((x) => x.htmlFor && x.textContent === label)!;
  return document.getElementById(l.htmlFor) as T;
};
const choose = async (label: string, value: string) => { await act(() => { const s = field(label); s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
const tick = async (labelText: string, within: ParentNode = root) => {
  const box = [...within.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((x) => x.closest("label")?.textContent?.includes(labelText));
  if (!box) throw new Error(`no checkbox: ${labelText}`);
  await act(() => { box.click(); });
};
const panel = (t: string) => root.querySelector<HTMLElement>(`.bs-panel[data-tab="${t}"]`)!;
const stored = (data: Map<string, unknown>, id: string) => data.get(`conv:${id}`) as any;
const mem = (data: Map<string, unknown>, id: string) => data.get(`bot-mem:${id}`) as any;
const open = async (c: Controller, id: string | undefined, tab?: "overview" | "builder" | "triggers" | "playground" | "runs" | "memory") => {
  await act(() => { c.openBotStudio(id, tab); });
  await show(c);
  await settle();
};

describe("Bot Studio 2.0: Fleet Home", () => {
  it("shows the fleet's health strip and opens a bot from it", async () => {
    const { c, data, id, relay } = await setup();
    data.set(`conv:${relay}`, { ...stored(data, relay), botHealth: { consecutiveFailures: 5, circuitOpen: true, totalRuns: 5, successRuns: 0, failedRuns: 5 } });
    await open(c, undefined);
    const fleet = root.querySelector(".bsx-fleet")!;
    expect(fleet).not.toBeNull();
    const stat = (k: string) => fleet.querySelector(`[data-stat="${k}"] dd`)!.textContent;
    expect(stat("Bots")).toBe("2");
    expect(stat("Stopped after failures")).toBe("1");
    expect(fleet.querySelector(`[data-bot="${relay}"]`)!.getAttribute("data-circuit")).toBe("open");
    expect(fleet.querySelector(`[data-bot="${relay}"]`)!.textContent).toContain("Stopped after repeated failures");
    expect(fleet.querySelectorAll("[data-archetype]")).toHaveLength(BOT_ARCHETYPES.length);
    await act(() => { fleet.querySelector<HTMLButtonElement>(`[data-bot="${id}"]`)!.click(); });
    expect(c.state.studioBotId).toBe(id);
  });

  it("adds a ready-made bot through the create flow, with its triggers, test cases and starter memory", async () => {
    const { c, data } = await setup();
    await open(c, undefined);
    const a = BOT_ARCHETYPES[0];
    await click(`Add ${a.title}`, root, 60);
    // Add opens the flow on that ready-made bot; nothing exists until Create
    expect(root.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-template")).toBe(`archetype:${a.slug}`);
    expect(c.state.studioBotId).toBeFalsy();
    await act(() => { [...root.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Steps"] [role="tab"]')].find((b) => b.textContent?.trim() === "Identity")!.click(); });
    await click("Create bot", root, 120);
    const botId = c.state.studioBotId!;
    expect(botId).toBeTruthy();
    const conv = stored(data, botId);
    expect(conv).toMatchObject({ bot: true, title: a.title });
    expect(conv.botTriggers).toHaveLength(a.triggers!.length);
    expect(conv.botTriggers[0]).toMatchObject({ kind: a.triggers![0].kind, label: a.triggers![0].label });
    expect(conv.botTestCases).toHaveLength(a.testCases!.length);
    expect(Object.keys(mem(data, botId).keys).length).toBeGreaterThan(0);
    expect(c.state.convs.some((x) => x.id === botId && x.bot)).toBe(true);
    await settle(80);
    expect(root.querySelectorAll('.bs-tabs [role="tab"]')).toHaveLength(6);
  });
});

describe("Bot Studio 2.0: packs", () => {
  it("exports a bot as a .bot.json pack", async () => {
    const { c, id } = await setup();
    await open(c, id, "overview");
    await click("Export pack", panel("overview"));
    const pack = JSON.parse(byLabel<HTMLTextAreaElement>("Exported pack").value);
    expect(pack).toMatchObject({ schema: "mini.bot-pack/v2", bots: [{ title: "Scout", role: "Researcher", mode: "ask" }] });
    expect(btn("Download scout.bot.json")).toBeTruthy();
  });

  it("previews an import (new and updated bots, scopes gained) and changes nothing until it is applied", async () => {
    const { c, data, id } = await setup();
    await open(c, undefined);
    const pack = { schema: "mini.bot-pack/v2", exportedAt: 1, bots: [
      { slug: "scout", title: "Scout", role: "Lead researcher", mode: "ask", allowedActions: ["files.*"] },
      { slug: "night-owl", title: "Night Owl", role: "Watcher", mode: "read", allowedActions: ["notes.*"], starterState: { cursor: 3 }, triggers: [{ id: "beat", kind: "heartbeat", label: "Beat", enabled: true }] },
    ] };
    await type(byLabel<HTMLTextAreaElement>("Pack to import"), "{ nope");
    await click("Preview import");
    expect(root.querySelector(".bsx-pack-import [role=alert]")).not.toBeNull();
    await type(byLabel<HTMLTextAreaElement>("Pack to import"), JSON.stringify(pack));
    await click("Preview import");
    const rows = [...root.querySelectorAll<HTMLElement>(".bsx-plan-row")];
    expect(rows.map((r) => [r.dataset.slug, r.dataset.action])).toEqual([["scout", "update"], ["night-owl", "create"]]);
    expect(rows[0].textContent).toContain("files.*");
    expect(rows[1].textContent).toContain("notes.*");
    expect(stored(data, id).botRole).toBe("Researcher");
    expect(c.state.convs.filter((x) => x.bot)).toHaveLength(2);
    await click("Apply import (2)", root, 120);
    expect(stored(data, id)).toMatchObject({ botRole: "Lead researcher", botAllowedActions: ["files.*"] });
    expect(c.state.conv).toMatchObject({ id, botRole: "Lead researcher" });
    const owl = c.state.convs.find((x) => x.title === "Night Owl")!;
    expect(stored(data, owl.id)).toMatchObject({ bot: true, botMode: "read", botAllowedActions: ["notes.*"], botTriggers: [{ kind: "heartbeat" }] });
    expect(mem(data, owl.id).keys.cursor.value).toBe(3);
    expect(root.querySelector(".bsx-pack-import .bs-ok")!.textContent).toContain("1 new, 1 updated");
  });

  it("imports a pack whole or not at all: a busy bot is named, no new bot stays, and the same pack goes in once it is idle", async () => {
    const { c, data, id } = await setup();
    await open(c, undefined);
    const pack = { schema: "mini.bot-pack/v2", exportedAt: 1, bots: [
      { slug: "night-owl", title: "Night Owl", role: "Watcher", mode: "read" },
      { slug: "scout", title: "Scout", role: "Lead researcher", mode: "ask" },
    ] };
    const bots = c.state.convs.filter((x) => x.bot).length;
    await type(byLabel<HTMLTextAreaElement>("Pack to import"), JSON.stringify(pack));
    await click("Preview import");
    // Scout starts a run after the preview: its claim is held
    data.set(`conv-lock:${id}`, { id: "run_live", at: 1 });
    await click("Apply import (2)", root, 120);
    expect(root.querySelector(".bsx-pack-import .bs-error")?.textContent).toBe("Scout is busy right now, so nothing was imported. Import again when it is idle.");
    expect(stored(data, id).botRole).toBe("Researcher");
    expect(c.state.convs.filter((x) => x.bot)).toHaveLength(bots);
    expect([...data.keys()].filter((k) => k.startsWith("conv:") && (data.get(k) as { title?: string }).title === "Night Owl")).toEqual([]);
    // the plan is still on screen, and applying it again works once Scout is idle
    data.delete(`conv-lock:${id}`);
    await click("Apply import (2)", root, 120);
    expect(root.querySelector(".bsx-pack-import .bs-ok")?.textContent).toContain("1 new, 1 updated");
    expect(stored(data, id).botRole).toBe("Lead researcher");
    expect(c.state.convs.filter((x) => x.title === "Night Owl")).toHaveLength(1);
  });
});

describe("Bot Studio 2.0: sandbox Test Bench", () => {
  const prepare = async (script: ModelChunk[][]) => {
    const x = await setup({ script });
    await x.c.saveBotTriggers(x.id, [{ id: "t_pr", kind: "webhook", label: "PR opened", enabled: true, filter: { action: "opened" }, prompt: "Review {{payload}}" }]);
    await x.c.saveBotHandoffs(x.id, [{ id: "h", targetBotId: x.relay, targetBotTitle: "Relay", on: "keyword", keyword: "urgent" }]);
    await setBotMemory(x.c, x.id, "cursor", 1);
    await open(x.c, x.id, "playground");
    return x;
  };
  const round = (): ModelChunk[][] => [
    [tool("t1", "notes__create__v1", { text: "review" }), tool("t2", "bot_state_set", { patch: { cursor: 2 } }), done("tool_use")],
    [text("Reviewed PR 7: urgent fix needed."), done()],
  ];

  it("says why a filtered payload is skipped, then shows the match, prompt, simulated writes, memory diff and handoff", async () => {
    const { c, data, caps, id } = await prepare(round());
    const bench = root.querySelector<HTMLElement>(".bsx-bench")!;
    await choose("Fire as", "t_pr");
    await type(byLabel<HTMLTextAreaElement>("Test sample data"), '{ "action": "closed" }');
    await click("Run sandbox test", bench, 150);
    const verdict = () => bench.querySelector<HTMLElement>(".bsx-verdict")!;
    expect(verdict().dataset.matched).toBe("false");
    expect(verdict().textContent).toContain("filtered");

    const before = JSON.stringify(mem(data, id));
    await type(byLabel<HTMLTextAreaElement>("Test sample data"), '{ "action": "opened", "n": 7 }');
    await click("Run sandbox test", bench, 250);
    expect(bench.querySelector(".bs-error")).toBeNull();
    expect(verdict().dataset.matched).toBe("true");
    expect(verdict().textContent).toContain("PR opened");
    expect(bench.querySelector('[aria-label="Rendered prompt"]')!.textContent).toContain("trigger_event");
    expect(bench.querySelector('[aria-label="Simulated writes"]')!.textContent).toContain("notes.create.v1");
    expect(bench.querySelector('.bsx-diff[data-key="cursor"]')!.textContent).toMatch(/cursor.*1.*2/);
    expect(bench.querySelector(".bsx-handoff")!.getAttribute("data-fire")).toBe("true");
    expect(bench.querySelector(".bsx-handoff")!.textContent).toContain("Relay");
    expect(bench.querySelector('[aria-label="Answer"]')!.textContent).toContain("urgent fix needed");
    // Nothing real changed: no app action ran, the bot's memory and history are as they were.
    expect(caps.some((x) => x.cap === "actions.invoke" && x.op === "invoke")).toBe(false);
    expect(JSON.stringify(mem(data, id))).toBe(before);
    expect(stored(data, id).history).toHaveLength(0);
    expect(c.state.sessions[id]?.running).toBeFalsy();
  });

  it("saves the bench as a regression test case and runs it against its expectations", async () => {
    const { data, id } = await prepare(round());
    const bench = root.querySelector<HTMLElement>(".bsx-bench")!;
    await choose("Fire as", "t_pr");
    await type(byLabel<HTMLTextAreaElement>("Test sample data"), '{ "action": "opened", "n": 7 }');
    await type(labelled("Name", bench), "Opened PR");
    await type(labelled("Answer must contain", bench), "urgent");
    await tick("Must not write or send anything", bench);
    await click("Save test case", bench, 120);
    expect(stored(data, id).botTestCases).toEqual([expect.objectContaining({ label: "Opened PR", triggerId: "t_pr", payload: { action: "opened", n: 7 }, expect: { contains: ["urgent"], noMutations: true } })]);
    await settle();
    const row = root.querySelector<HTMLElement>(".bsx-case")!;
    expect(row.textContent).toContain("Opened PR");
    await click("Run test case: Opened PR", root, 250);
    const asserts = root.querySelector<HTMLElement>('[aria-label="Assertions"]')!;
    expect(asserts.dataset.passed).toBe("false"); // it contains "urgent", but it proposed a write
    expect(asserts.querySelectorAll("li.ok").length).toBeGreaterThan(0);
    expect(asserts.querySelectorAll("li.bad").length).toBeGreaterThan(0);
    expect(root.querySelector('.bsx-case .mini-chip[data-tone="danger"]')!.textContent).toBe("Failed");
    await click("Delete test case: Opened PR", root, 120);
    await click("Delete test", document.body, 120);
    expect(stored(data, id).botTestCases).toBeUndefined();
  });
});

describe("Bot Studio 2.0: working memory inspector", () => {
  it("adds, edits and deletes keys of bot-mem:<id>", async () => {
    const { c, data, id } = await setup();
    await open(c, id, "memory");
    const box = () => root.querySelector<HTMLElement>(".bsx-memory")!;
    await type(labelled("Key", box()), "seenPrs");
    await type(byLabel<HTMLTextAreaElement>("Memory value", box()), '["pr-7"]');
    await click("Add key", box());
    expect(mem(data, id).keys.seenPrs.value).toEqual(["pr-7"]);
    expect(box().querySelector('[data-key="seenPrs"]')!.textContent).toContain("pr-7");
    await click("Edit memory key: seenPrs", box(), 10);
    await type(byLabel<HTMLTextAreaElement>("Value of seenPrs", box()), "plain words");
    await click("Save value", box());
    expect(mem(data, id).keys.seenPrs.value).toBe("plain words");
    await click("Delete memory key: seenPrs", box());
    await click("Delete key", document.body);
    expect(mem(data, id)?.keys?.seenPrs).toBeUndefined();
    expect(box().querySelector('[data-key="seenPrs"]')).toBeNull();
    // Refused while the bot runs.
    await act(() => { c.set({ sessions: { ...c.state.sessions, [id]: { ...(c.state.sessions[id] ?? {}), running: true } as never } }); });
    expect(btn("Add key", box())!.disabled).toBe(true);
  });
});

describe("Bot Studio 2.0: workflow", () => {
  it("a schedule takes a time zone and previews its next 3 runs", async () => {
    const { c, data, invoked, id } = await setup({ invoke: (a) => (a === "recipes.routine.create.v1" ? { status: "error", error: { code: "not_found", message: "no recipes" } } : { status: "ok", output: {} }) });
    await open(c, id, "triggers");
    const p = panel("triggers");
    await choose("Time zone", "Asia/Kolkata");
    const next = p.querySelector('.bs-schedule [aria-label="Next 3 runs"]')!;
    expect(next.querySelectorAll("li time")).toHaveLength(3);
    await click("Create schedule", p, 120);
    expect(invoked.find((x) => x.action === "recipes.routine.create.v1")!.input).toMatchObject({ timeZone: "Asia/Kolkata", tzOffsetMinutes: 330 });
    expect(stored(data, id).botTriggers).toEqual([expect.objectContaining({ kind: "schedule", scheduleHint: "Weekdays at 09:00", timeZone: "Asia/Kolkata" })]);
    await settle();
    expect(p.querySelector('.bsx-trigger [aria-label="Next 3 runs"]')!.querySelectorAll("li")).toHaveLength(3);
  });

  it("copies a trigger's agent.bot.trigger.v1 call", async () => {
    const { c, id } = await setup();
    await c.saveBotTriggers(id, [{ id: "t_dep", kind: "event", label: "Deploys", enabled: true, eventTopic: "deploy.finished", filter: { status: "fail*" } }]);
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await open(c, id, "triggers");
    await click("Copy agent.bot.trigger.v1 call: Deploys");
    const copied = JSON.parse(writeText.mock.calls[0][0]);
    expect(copied).toMatchObject({ action: "agent.bot.trigger.v1", input: { botId: id, triggerId: "t_dep", event: "deploy.finished", payload: { status: "fail" } } });
    await click("Show trigger call: Deploys", root, 10);
    expect(root.querySelector(".bsx-snippet pre")!.textContent).toContain("agent.bot.trigger.v1");
  });

  it("adds a handoff with whenContains, whenJson and a prompt template", async () => {
    const { c, data, id, relay } = await setup();
    await open(c, id, "triggers");
    await type(byLabel("Handoff output contains"), "needs-review, failing");
    await type(byLabel("Handoff result JSON matches"), "verdict=REQUEST_CHANGES");
    await type(byLabel<HTMLTextAreaElement>("Handoff prompt template"), "Look at {{output}} from {{bot.title}}");
    await click("Add handoff", root, 120);
    expect(stored(data, id).botHandoffs).toBeUndefined();
    await click("Save automation", root, 120);
    expect(stored(data, id).botHandoffs).toEqual([expect.objectContaining({ targetBotId: relay, on: "always", whenContains: ["needs-review", "failing"], whenJson: { verdict: "REQUEST_CHANGES" }, template: "Look at {{output}} from {{bot.title}}" })]);
    await settle();
    const row = root.querySelector(".bs-handoff-row")!.textContent;
    expect(row).toContain("output contains “needs-review” and “failing”");
    expect(row).toContain("verdict=REQUEST_CHANGES");
    expect(row).toContain("custom prompt template");
    await type(byLabel("Handoff result JSON matches"), "nonsense");
    await click("Add handoff", root, 60);
    expect(panel("triggers").textContent).toContain("is not path=value");
    expect(stored(data, id).botHandoffs).toHaveLength(1);
  });

  it("the scope picker finds single actions by search and saves them", async () => {
    const { c, data, id } = await setup();
    expect(c.state.actions.map((a) => a.id)).toContain("notes.create.v1");
    await open(c, id, "builder");
    const b = panel("builder");
    await type(byLabel("Search apps and actions", b), "create");
    const group = b.querySelector<HTMLElement>('[aria-label="Notes actions"]')!;
    expect(group.textContent).toContain("notes.create.v1");
    expect(group.textContent).not.toContain("notes.list.v1");
    await tick("notes.create.v1", group);
    await type(byLabel("Search apps and actions", b), "zzz");
    expect(b.textContent).toContain("Nothing matches “zzz”");
    await click("Save bot settings", b, 120);
    expect(stored(data, id).botAllowedActions).toEqual(["notes.create.v1"]);
  });

  it("the run ledger replays a run and loads it into the Test Bench", async () => {
    const { c, id, invoked } = await setup({ invoke: (a) => (a === "agent.bot.replay.v1" ? { status: "ok", output: { status: "done", exact: true } } : { status: "ok", output: {} }) });
    await c.saveBotTriggers(id, [{ id: "t_pr", kind: "webhook", label: "PR opened", enabled: true }]);
    await appendBotRunLedger(c.store.kv, { runId: "run_1", conversationId: id, at: Date.now() - 5000, endedAt: Date.now(), durationMs: 5000, triggerId: "t_pr", source: "trigger:t_pr", status: "done", steps: 2, tokens: { inputTokens: 900, outputTokens: 100 }, summary: "Reviewed PR 7." }, { action: "opened", n: 7 });
    await open(c, id, "runs");
    const row = root.querySelector<HTMLElement>('.bsx-ledger-row[data-run="run_1"]')!;
    expect(row.textContent).toContain("trigger:t_pr");
    expect(row.textContent).toContain("Reviewed PR 7.");
    expect(root.querySelector('[aria-label="Ledger health"]')).not.toBeNull();
    await click("Replay as dry run", row, 80);
    expect(invoked.find((x) => x.action === "agent.bot.replay.v1")!.input).toEqual({ botId: id, runId: "run_1", dryRun: true });
    expect(root.querySelector('[aria-label="Run ledger"] .bs-ok')!.textContent).toContain("Dry-run replay ended: done");
    await click("Load into Test Bench", root.querySelector<HTMLElement>('.bsx-ledger-row[data-run="run_1"]')!, 120);
    expect(c.state.studioTab).toBe("playground");
    expect(panel("playground").hidden).toBe(false);
    expect(JSON.parse(byLabel<HTMLTextAreaElement>("Test sample data").value)).toEqual({ action: "opened", n: 7 });
    expect(field("Fire as").value).toBe("t_pr");
  });
});

describe("bot-studio.css", () => {
  const css = readFileSync("src/ui/bots/bot-studio.css", "utf8");
  const kit = readFileSync("../../ui/kit/src/tokens.css", "utf8");
  it("has no literal colours and uses only the kit's custom properties", () => {
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
    expect(css).not.toMatch(/\brgba?\(|\bhsla?\(/);
    const defined = new Set(kit.match(/--[a-z0-9-]+(?=\s*:)/g));
    // A look variable (--c-*) is emitted by the shell and the SDK, not declared in the kit; each is read with a fallback (tools/check-look-adoption.mjs).
    expect([...new Set(css.match(/var\((--[a-z0-9-]+)/g)!.map((v) => v.slice(4)))].filter((v) => !v.startsWith("--c-") && !defined.has(v))).toEqual([]);
  });
});
