// @vitest-environment happy-dom
// Passive Automation integration: no Controller, scheduler, SDK or host is started.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentChildren } from "preact";
import { BotStudioModal } from "../src/ui/BotStudio";

const unused = vi.hoisted(() => () => { throw new Error("Outside passive Automation fixture"); });
const button = ({ children, label, disabled, onClick }: { children?: ComponentChildren; label?: string; disabled?: boolean; onClick?: () => void }) =>
  <button type="button" aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>;
const placeholder = ({ title }: { title: string }) => <p>{title}</p>;
const sheet = ({ children }: { children: ComponentChildren }) => <div role="dialog">{children}</div>;
const bot = { id: "fixture", title: "Fixture", bot: true };
const state = { studioOpen: true, studioBotId: bot.id, studioTab: "triggers", convs: [bot], sessions: {}, models: [], skills: [], actions: [] };
type Studio = Parameters<typeof BotStudioModal>[0];
const studio = (c: unknown) => <BotStudioModal c={c as Studio["c"]} s={state as unknown as Studio["s"]} />;

vi.mock("@mini/kit", () => ({ Banner: () => null, Button: (props: Parameters<typeof button>[0]) => button(props), Checkbox: () => null, Chip: () => null, EmptyPanel: (props: Parameters<typeof placeholder>[0]) => placeholder(props), Icon: () => null, IconButton: (props: Parameters<typeof button>[0]) => button(props), LinkButton: () => null, Radio: () => null, Segmented: () => null, Select: () => null, Sheet: (props: Parameters<typeof sheet>[0]) => sheet(props), Spinner: () => null, NumberField: () => null, Tabs: () => null, Tile: () => null, TimeField: () => null, Toggle: () => null, useFieldId: (id: string) => id, useSettle: () => {}, SETTLE_SM: 0 }));
vi.mock("../src/core/bot-limits", () => ({ BOT_BOUNDS: { maxHops: { min: 1, max: 3 } }, BOT_LIMITS: { role: 160, instructions: 8000 }, DEFAULT_CIRCUIT_THRESHOLD: unused }));
vi.mock("../src/core/prompt", () => ({ personaPrompt: unused }));
vi.mock("../src/core/tools", () => ({ parseModelKey: unused }));
vi.mock("../src/ui/BotFace", () => ({ BotFace: () => null }));
vi.mock("../src/core/bot-engine", () => ({ deadLetterEvidence: unused, heldKeyWitness: unused, sameDeadLetterEvidence: unused }));
vi.mock("../src/ui/bot", () => ({ ALL_BLUEPRINTS: [], MODE_CHOICES: [], accessLine: () => '', botHealth: () => ({ tone: 'quiet', label: 'Idle' }), botStanding: () => 'idle', configOf: () => ({ role: '', instructions: '', persona: 'custom' }), lockChecks: unused, quietLine: unused, reconcileLine: unused, recoveryView: unused, scheduleFromDraft: () => null, stampText: unused, whenText: unused }));
vi.mock("../src/ui/common", () => ({ dur: unused, kTokens: unused, openRun: unused, openView: unused }));
vi.mock("../src/ui/parts", () => ({ RunBody: unused, StatusPill: unused }));
vi.mock("../src/ui/MailView", () => ({ BotMailAddress: () => null }));
vi.mock("../src/ui/WorkView", () => ({ BotWorkSettings: () => null, WorkRulesEditor: () => null }));
vi.mock("../src/ui/bots/Advanced", () => ({ Advanced: () => null }));
vi.mock("../src/ui/bots/Create", () => ({ BotCreate: unused }));
vi.mock("../src/ui/bots/actions", () => ({ errText: (e: unknown) => e instanceof Error ? e.message : String(e) }));
vi.mock("../src/ui/bots/Confirm", () => ({ Confirm: unused }));
vi.mock("../src/ui/bots/LoadFailed", () => ({ LoadFailed: unused }));
vi.mock("../src/ui/bots/draft", () => ({ BLANK_TEMPLATE: 'blank' }));
vi.mock("../src/ui/bots/Fleet", () => ({ FleetHome: unused }));
vi.mock("../src/ui/bots/Ledger", () => ({ RunLedger: unused }));
vi.mock("../src/ui/bots/Memory", () => ({ MemoryInspector: unused }));
vi.mock("../src/ui/bots/ProfileTab", () => ({ ProfileTab: () => null }));
vi.mock("../src/ui/bots/SaveBar", () => ({ SaveBar: () => null }));
vi.mock("../src/ui/bots/ScopePicker", () => ({ ScopePicker: unused }));
vi.mock("../src/ui/bots/options", () => ({ PERSONAS: [], TRIAGE_HINT: unused, botModelOptions: () => [] }));
vi.mock("../src/ui/bots/TestBench", () => ({ TestBench: unused }));
vi.mock("../src/ui/bots/TriggerPrecheck", () => ({ TriggerPrecheck: unused }));
vi.mock("../src/ui/bots/useBot", () => ({ useBot: () => ({ conv: bot, reload: unused }) }));
vi.mock("../src/ui/bots/useDraft", () => ({ useDraft: (_conv: unknown, defaults: unknown) => ({ draft: defaults, waiting: false, change: unused, discard: unused, save: unused, busy: false }), useUnsavedMark: () => {} }));
vi.mock("../src/ui/bots/listDraft", () => ({ editList: unused, listChanged: unused, listToWrite: unused, shownList: (_edit: unknown, list: unknown) => list }));
vi.mock("../src/ui/bots/Workflow", () => ({ EMPTY_CONDITIONS: unused, HandoffConditions: unused, NextRuns: unused, TimeZoneSelect: () => null, TriggerSnippet: unused, conditionsOf: unused, handoffConditionWords: unused }));

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

it.each(["already shown", "read pending"])("retires Wake-ups when %s as the Lab turns off", async (mode) => {
  const reads: ((value: { on: boolean; list: { id: string; at: number; note: string }[] }) => void)[] = [];
  const listeners = new Set<(s: Record<string, unknown>) => void>();
  let settings = { labsWakeLater: true };
  const c = {
    mini: {
      get settings() { return settings; },
      on: (event: string, listener: (s: Record<string, unknown>) => void) => {
        if (event !== "settings") throw new Error("Unexpected subscription");
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
    loadDeadLetters: async () => {},
    getBotWakes: vi.fn(() => new Promise(resolve => reads.push(resolve))),
    cancelBotWake: vi.fn(() => { throw new Error("Unexpected card action"); }),
  };
  const data = (note: string) => ({ on: true, list: [{ id: "fixture", at: 13500000, note }] });
  const set = (on: boolean) => act(() => { settings = { labsWakeLater: on }; for (const f of listeners) f(settings); });
  const card = () => root.querySelector('section[aria-label="Wake-ups it set"]');
  await act(() => render(studio(c), root));
  expect(reads).toHaveLength(1);
  await set(true); // Unrelated settings events do not retire the current visit.
  expect(reads).toHaveLength(1);
  if (mode === "already shown") {
    await act(async () => { reads[0]?.(data("Old wake note")); await Promise.resolve(); });
    expect(card()?.textContent).toContain("Old wake note");
  }
  await set(false);
  expect(root.querySelector('[role="tabpanel"][aria-label="Automation"]')?.hasAttribute("hidden")).toBe(false);
  expect(card()).toBeNull();
  if (mode === "read pending") {
    await act(async () => { reads[0]?.(data("Old wake note")); await Promise.resolve(); });
    expect(card()).toBeNull();
  }
  expect(reads).toHaveLength(1);
  await set(true);
  expect(card()).toBeNull();
  expect(reads).toHaveLength(2);
  await act(async () => { reads[1]?.(data("Fresh wake note")); await Promise.resolve(); });
  expect(card()?.textContent).toContain("Fresh wake note");
  expect(card()?.textContent).not.toContain("Old wake note");
  expect(c.cancelBotWake).not.toHaveBeenCalled();
});

it("uses a new read after a batched switch-off and switch-on", async () => {
  let settings = { labsWakeLater: true };
  const listeners = new Set<(s: Record<string, unknown>) => void>();
  const receipts: ((v: { on: boolean; list: { id: string; note: string; at: number }[] }) => void)[] = [];
  const c = {
    mini: {
      get settings() { return settings; },
      on: (_event: string, f: (s: Record<string, unknown>) => void) => { listeners.add(f); return () => listeners.delete(f); },
    },
    loadDeadLetters: async () => {},
    getBotWakes: vi.fn(() => new Promise(resolve => receipts.push(resolve))),
    cancelBotWake: vi.fn(() => { throw new Error("Unexpected card action"); }),
  };
  const emit = (on: boolean) => { settings = { labsWakeLater: on }; for (const f of listeners) f(settings); };
  await act(() => render(studio(c), root));
  expect(receipts).toHaveLength(1);
  await act(() => { emit(false); emit(true); });
  expect(receipts).toHaveLength(2);
  await act(async () => { receipts[0]?.({ on: true, list: [{ id: "old", note: "Old receipt", at: 0 }] }); await Promise.resolve(); });
  expect(root.textContent).not.toContain("Old receipt");
  await act(async () => { receipts[1]?.({ on: true, list: [{ id: "new", note: "Current receipt", at: 0 }] }); await Promise.resolve(); });
  expect(root.textContent).toContain("Current receipt");
  expect(c.cancelBotWake).not.toHaveBeenCalled();
});

const flushWakeFixture = () => act(async () => { await Promise.resolve(); });
const cancelWakeFixture = (note: string) => {
  const card = root.querySelector('section[aria-label="Wake-ups it set"]');
  return [...(card?.querySelectorAll(".bs-handoff-row") ?? [])]
    .find((row) => row.querySelector(".bd-s")?.textContent === note)
    ?.querySelector<HTMLButtonElement>("button");
};
const wakeFixtureCard = () => root.querySelector('section[aria-label="Wake-ups it set"]');
const firstWakeFixture = { id: "a", at: 13_500_000, note: "First wake" };
const secondWakeFixture = { id: "b", at: 27_000_000, note: "Second wake" };
const freshWakeFixture = { on: true, list: [secondWakeFixture] };
const initialWakeFixture = { on: true, list: [firstWakeFixture, secondWakeFixture] };

it("takes one cancellation for a wake while its receipt and refresh are pending", async () => {
  let confirm: (removed: boolean) => void = () => undefined;
  const receipt = new Promise<boolean>((resolve) => { confirm = resolve; });
  let releaseList: (v: typeof freshWakeFixture) => void = () => undefined;
  const pendingList = new Promise<typeof freshWakeFixture>((resolve) => { releaseList = resolve; });
  const c = {
    mini: { settings: { labsWakeLater: true }, on: () => () => {} },
    loadDeadLetters: async () => {},
    getBotWakes: vi.fn(() => pendingList).mockResolvedValueOnce(initialWakeFixture),
    cancelBotWake: vi.fn(() => receipt),
  };
  try {
    await act(async () => { render(studio(c), root); });
    await flushWakeFixture();
    if (!cancelWakeFixture(firstWakeFixture.note) || !cancelWakeFixture(secondWakeFixture.note)) throw new Error("Both fixture wakes must start visible");
    await act(() => cancelWakeFixture(firstWakeFixture.note)?.click());
    await act(() => cancelWakeFixture(firstWakeFixture.note)?.click());
    expect(c.cancelBotWake).toHaveBeenCalledExactlyOnceWith(bot.id, firstWakeFixture.id);
    expect(cancelWakeFixture(secondWakeFixture.note)?.disabled).toBe(false);
    expect(wakeFixtureCard()?.textContent).toContain(secondWakeFixture.note);
    await act(async () => { confirm(true); await receipt; });
    expect(c.getBotWakes).toHaveBeenCalledTimes(2);
    await act(() => cancelWakeFixture(firstWakeFixture.note)?.click());
    expect(c.cancelBotWake).toHaveBeenCalledTimes(1);
    await act(async () => { releaseList(freshWakeFixture); await pendingList; });
    expect(wakeFixtureCard()?.textContent).not.toContain(firstWakeFixture.note);
    expect(cancelWakeFixture(secondWakeFixture.note)?.disabled).toBe(false);
  } finally {
    confirm(false);
    releaseList(freshWakeFixture);
  }
});

it("keeps a refused wake visible for a deliberate retry", async () => {
  let current = initialWakeFixture;
  const refusal = "Cannot cancel this wake-up right now";
  const c = {
    mini: { settings: { labsWakeLater: true }, on: () => () => {} },
    loadDeadLetters: async () => {},
    getBotWakes: vi.fn(async () => current),
    cancelBotWake: vi.fn(async () => { current = freshWakeFixture; return true; }).mockRejectedValueOnce(new Error(refusal)),
  };
  await act(async () => { render(studio(c), root); });
  await flushWakeFixture();
  await act(async () => { cancelWakeFixture(firstWakeFixture.note)?.click(); });
  await flushWakeFixture();
  expect(c.cancelBotWake).toHaveBeenCalledExactlyOnceWith(bot.id, firstWakeFixture.id);
  expect(wakeFixtureCard()?.querySelector('[role="alert"]')?.textContent).toContain(refusal);
  expect(cancelWakeFixture(firstWakeFixture.note)?.disabled).toBe(false);
  expect(cancelWakeFixture(secondWakeFixture.note)?.disabled).toBe(false);
  await act(async () => { cancelWakeFixture(firstWakeFixture.note)?.click(); });
  await flushWakeFixture();
  expect(c.cancelBotWake).toHaveBeenCalledTimes(2);
  expect(wakeFixtureCard()?.textContent).not.toContain(firstWakeFixture.note);
  expect(wakeFixtureCard()?.querySelector('[role="alert"]')).toBeNull();
  expect(cancelWakeFixture(secondWakeFixture.note)?.disabled).toBe(false);
});

it.each(["success", "refusal"] as const)("keeps an old cancel %s out of a new enabled visit", async (outcome) => {
  let settings = { labsWakeLater: true };
  let current = initialWakeFixture;
  const listeners = new Set<(value: Record<string, unknown>) => void>();
  let confirm: (removed: boolean) => void = () => undefined;
  let refuse: (error: Error) => void = () => undefined;
  const receipt = new Promise<boolean>((resolve, reject) => { confirm = resolve; refuse = reject; });
  const c = {
    mini: {
      get settings() { return settings; },
      on: (_event: string, listener: (value: Record<string, unknown>) => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
    loadDeadLetters: async () => {},
    getBotWakes: vi.fn(async () => current),
    cancelBotWake: vi.fn(() => receipt),
  };
  const set = (on: boolean) => act(() => { settings = { labsWakeLater: on }; for (const f of listeners) f(settings); });
  try {
    await act(async () => { render(studio(c), root); });
    await flushWakeFixture();
    await act(() => cancelWakeFixture(firstWakeFixture.note)?.click());
    expect(c.cancelBotWake).toHaveBeenCalledExactlyOnceWith(bot.id, firstWakeFixture.id);
    await set(false);
    expect(wakeFixtureCard()).toBeNull();
    expect(c.getBotWakes).toHaveBeenCalledTimes(1);
    current = freshWakeFixture;
    await set(true);
    await flushWakeFixture();
    expect(wakeFixtureCard()?.textContent).toContain(secondWakeFixture.note);
    expect(c.getBotWakes).toHaveBeenCalledTimes(2);
    await act(async () => {
      if (outcome === "success") confirm(true);
      else refuse(new Error("Old cancel refusal"));
      await receipt.catch(() => undefined);
    });
    expect(c.getBotWakes).toHaveBeenCalledTimes(2);
    expect(c.cancelBotWake).toHaveBeenCalledTimes(1);
    expect(wakeFixtureCard()?.querySelector('[role="alert"]')).toBeNull();
    expect(wakeFixtureCard()?.textContent).not.toContain(firstWakeFixture.note);
    expect(cancelWakeFixture(secondWakeFixture.note)?.disabled).toBe(false);
  } finally {
    confirm(false);
  }
});

it.each(["already absent", "still present"] as const)(
  "checks the authoritative list after a false cancellation receipt (%s)",
  async (outcome) => {
    const a = { id: "false-a", at: 13_500_000, note: "Wake A" };
    const b = { id: "false-b", at: 27_000_000, note: "Wake B" };
    const initial = { on: true, list: [a, b] };
    const fresh = { on: true, list: outcome === "already absent" ? [b] : [a, b] };
    let resolveCancel: (removed: boolean) => void = () => undefined;
    const cancelReceipt = new Promise<boolean>((resolve) => { resolveCancel = resolve; });
    let resolveList: (value: typeof initial) => void = () => undefined;
    const heldList = new Promise<typeof initial>((resolve) => { resolveList = resolve; });
    const c = {
      mini: { settings: { labsWakeLater: true }, on: () => () => {} },
      loadDeadLetters: async () => {},
      getBotWakes: vi.fn(() => heldList).mockResolvedValueOnce(initial),
      cancelBotWake: vi.fn(() => cancelReceipt),
    };
    const card = () => root.querySelector('section[aria-label="Wake-ups it set"]');
    const control = (note: string) => [...(card()?.querySelectorAll(".bs-handoff-row") ?? [])]
      .find((row) => row.querySelector(".bd-s")?.textContent === note)
      ?.querySelector<HTMLButtonElement>("button");
    try {
      await act(async () => { render(studio(c), root); });
      await flushWakeFixture();
      expect(c.getBotWakes).toHaveBeenCalledTimes(1);
      expect(control(a.note)?.disabled).toBe(false);
      expect(control(b.note)?.disabled).toBe(false);
      await act(() => control(a.note)?.click());
      expect(c.cancelBotWake).toHaveBeenCalledExactlyOnceWith(bot.id, a.id);
      await act(async () => { resolveCancel(false); await cancelReceipt; });
      expect(c.getBotWakes).toHaveBeenCalledTimes(2);

      // False proves no removal. Keep A while the new snapshot is held, but make only A inert.
      expect(card()?.textContent).toContain(a.note);
      expect(control(a.note)?.disabled).toBe(true);
      expect(control(b.note)?.disabled).toBe(false);
      await act(() => control(a.note)?.click());
      expect(c.cancelBotWake).toHaveBeenCalledTimes(1);

      await act(async () => { resolveList(fresh); await heldList; });
      if (outcome === "already absent") {
        expect(card()?.textContent).not.toContain(a.note);
        expect(control(a.note)).toBeUndefined();
      } else {
        expect(card()?.textContent).toContain(a.note);
        expect(control(a.note)?.disabled).toBe(false);
      }
      expect(control(b.note)?.disabled).toBe(false);
      expect(c.cancelBotWake).toHaveBeenCalledExactlyOnceWith(bot.id, a.id);
      expect(c.getBotWakes).toHaveBeenCalledTimes(2);
    } finally {
      resolveCancel(false);
      resolveList(fresh);
    }
  },
);
