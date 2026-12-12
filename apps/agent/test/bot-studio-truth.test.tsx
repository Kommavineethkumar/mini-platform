// @vitest-environment happy-dom
// The Bot Studio only says what happened: a retry that failed again is not "Retried", a schedule waiting for approval
// is not "created", and a time zone Mini does not know is refused before anything is made.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import type { DeadLetterEntry } from "../src/core/types";
import { TimeZoneSelect, TriggerSnippet } from "../src/ui/bots/Workflow";
import { studioHarness } from "./studioHarness";

const h = studioHarness();

const runs = () => h.panel("runs");
const automation = () => h.panel("triggers");
const text = (el: Element) => el.textContent ?? "";
/** The question being asked, which must be an alert dialog. */
const dialog = () => {
  const el = document.querySelector<HTMLElement>('[role="alertdialog"]');
  if (!el) throw new Error("No alert dialog is open");
  return el;
};
const noDialog = () => document.querySelector('[role="alertdialog"]') === null;

/** A failed run of one bot, waiting to be retried. */
const failedRun = (conversationId: string, n = 1): DeadLetterEntry => ({
  id: `dlq_${n}`, conversationId, source: "schedule", prompt: `Check ${n}`, error: "timed out", failedAt: Date.now() - n, attempts: 1, status: "pending",
});

describe("retrying an undelivered run", () => {
  it("says it went through when the run ended well", async () => {
    const { c, data, scout } = await h.setup();
    data.set("bot-dlq:v2", [failedRun(scout)]);
    await h.open(c, scout, "runs");
    await h.click(h.button("Retry now", runs()));
    expect(text(runs())).toContain("Delivered: the run went through this time.");
    expect(text(runs())).not.toContain("Retried.");
  });

  it("says it failed again, with the reason, and keeps the run listed", async () => {
    const { c, data, mini, scout } = await h.setup();
    // biome-ignore lint/correctness/useYield: a model that fails before it says anything
    mini.capStream = async function* () { throw new Error("The model is out of quota."); };
    data.set("bot-dlq:v2", [failedRun(scout)]);
    await h.open(c, scout, "runs");
    await h.click(h.button("Retry now", runs()));
    const said = text(runs());
    expect(said).not.toContain("Retried.");
    expect(said).toContain("Tried again and it failed again: ");
    expect(said).toContain("out of quota");
    expect(runs().querySelectorAll(".bs-dlq-row")).toHaveLength(1);
  });
});

describe("creating a schedule", () => {
  const create = async () => h.click(h.button("Create schedule", automation()));
  const note = () => text(automation().querySelector(".bs-schedule") ?? automation());

  it("says Waiting for approval, not created, when the host holds it for an OK", async () => {
    const { c, scout } = await h.setup({ invoke: (action) => (action === "recipes.routine.create.v1" ? { status: "pending" } : { status: "ok", output: {} }) });
    await h.open(c, scout, "triggers");
    await create();
    expect(note()).toContain("Waiting for approval");
    expect(note()).not.toContain("Schedule created");
  });

  it("says Schedule created when it was made", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout, "triggers");
    await create();
    expect(note()).toContain("Schedule created: Weekdays at 09:00.");
  });

  it("shows why it failed from its own call, even when another bot's chat is the open one", async () => {
    const { c, relay, scout } = await h.setup({
      invoke: (action) => (action === "recipes.routine.create.v1" ? { status: "error", error: { code: "denied", message: "Recipes allows 5 routines and you have 5." } } : { status: "ok", output: {} }),
    });
    await c.open(relay);
    await h.open(c, scout, "triggers");
    await create();
    expect(note()).toContain("Recipes allows 5 routines and you have 5.");
    expect(note()).not.toContain("could not be created.");
  });
});

describe("a time zone Mini does not know", () => {
  it("is refused before anything is made, and says which zone", async () => {
    const { c, invoked, data, scout } = await h.setup();
    const before = JSON.stringify([...data.entries()]);
    const outcome = await c.createCustomSchedule(scout, { daily: "09:00" }, "Daily at 09:00", "", "Mars/Olympus");
    expect(outcome).toMatchObject({ status: "failed", field: "timeZone" });
    expect(JSON.stringify(outcome)).toContain("Mars/Olympus");
    expect(invoked.some((x) => x.action === "recipes.routine.create.v1")).toBe(false);
    expect(JSON.stringify([...data.entries()])).toBe(before);
  });
});

describe("the time zone field", () => {
  it("carries the error: marked invalid, with the message read with it", () => {
    const root = document.createElement("div");
    render(<TimeZoneSelect value="Mars/Olympus" onChange={() => {}} error={'Mini does not know the time zone "Mars/Olympus".'} />, root);
    const select = root.querySelector("select");
    expect(select?.getAttribute("aria-invalid")).toBe("true");
    const said = document.createElement("div");
    said.append(...root.children);
    const described = select?.getAttribute("aria-describedby");
    expect(described).toBeTruthy();
    expect(said.querySelector(`[id="${described}"]`)?.textContent).toContain("Mars/Olympus");
  });

  it("is not marked when there is no error", () => {
    const root = document.createElement("div");
    render(<TimeZoneSelect value="" onChange={() => {}} />, root);
    expect(root.querySelector("select")?.getAttribute("aria-invalid")).toBeNull();
    expect(root.querySelector("select")?.getAttribute("aria-describedby")).toBeNull();
  });
});

describe("a read that fails is not an empty list", () => {
  /** A host whose storage refuses to read the keys that start with any of `broken`, until the test empties it. */
  const flaky = () => {
    const broken = new Set<string>();
    const kvGet = (key: string, stored: unknown) => {
      if ([...broken].some((p) => key.startsWith(p))) throw new Error("The storage is not answering.");
      return stored;
    };
    return { broken, kvGet };
  };
  const failedBlock = (panel: HTMLElement, what: string) => [...panel.querySelectorAll('[role="alert"]')].find((x) => text(x).includes(`Could not load ${what}.`));

  it("undelivered runs: says it could not load, with a Retry, and lists them once it can", async () => {
    const { broken, kvGet } = flaky();
    const { c, data, scout } = await h.setup({ kvGet });
    data.set("bot-dlq:v2", [failedRun(scout)]);
    broken.add("bot-dlq");
    await h.open(c, scout, "runs");
    const block = failedBlock(runs(), "undelivered runs");
    expect(block).toBeTruthy();
    expect(text(block as Element)).toContain("The storage is not answering.");
    expect(text(runs())).not.toContain("Nothing waiting.");
    broken.clear();
    await h.click(h.button("Retry", block as Element));
    expect(failedBlock(runs(), "undelivered runs")).toBeUndefined();
    expect(runs().querySelectorAll(".bs-dlq-row")).toHaveLength(1);
  });

  it("what it keeps between runs: says it could not load, not that it keeps nothing", async () => {
    const { broken, kvGet } = flaky();
    const { c, data, scout } = await h.setup({ kvGet });
    data.set(`bot-state:${scout}`, JSON.stringify({ cursor: 7 }));
    broken.add("bot-state:");
    await h.open(c, scout, "runs");
    const keeps = h.section("runs", "What it keeps between runs") as HTMLElement;
    const block = failedBlock(keeps, "what it keeps between runs");
    expect(block).toBeTruthy();
    expect(text(keeps)).not.toContain("No saved check-in state yet.");
    broken.clear();
    await h.click(h.button("Retry", block as Element));
    expect(text(keeps)).toContain("cursor");
  });

  it("held keys: says it could not load, not that no key is waiting", async () => {
    const { broken, kvGet } = flaky();
    const { c, scout } = await h.setup({ kvGet });
    broken.add("bot-idem:");
    await h.open(c, scout, "runs");
    const held = h.section("runs", "Held trigger keys") as HTMLElement;
    const block = failedBlock(held, "held trigger keys");
    expect(block).toBeTruthy();
    expect(text(held)).not.toContain("No keyed firing is waiting");
    broken.clear();
    await h.click(h.button("Retry", block as Element));
    expect(failedBlock(held, "held trigger keys")).toBeUndefined();
    expect(text(held)).toContain("No keyed firing is waiting");
  });
});

describe("asking before something that cannot be undone", () => {
  const rows = () => [...runs().querySelectorAll(".bs-dlq-row")];
  const keeps = () => h.section("runs", "What it keeps between runs") as HTMLElement;
  const seedKept = (data: Map<string, unknown>, scout: string) => data.set(`bot-state:${scout}`, JSON.stringify({ cursor: 7 }));

  it("discarding a run asks first, naming the run, and discards nothing until the dialog's button is pressed", async () => {
    const { c, data, scout } = await h.setup();
    data.set("bot-dlq:v2", [failedRun(scout)]);
    const discard = vi.spyOn(c, "discardDeadLetter");
    await h.open(c, scout, "runs");
    await h.click(h.button("Discard", runs()));
    expect(discard).not.toHaveBeenCalled();
    expect(text(dialog())).toContain('Discard the run "Check 1"?');
    expect(text(dialog())).toContain("cannot be undone");
    await h.click(h.button("Discard run", dialog()));
    expect(discard).toHaveBeenCalledWith("dlq_1");
    expect(noDialog()).toBe(true);
    expect(rows()).toHaveLength(0);
    expect(text(runs())).toContain("Discarded.");
  });

  it("cancelling the discard calls nothing and leaves the run listed", async () => {
    const { c, data, scout } = await h.setup();
    data.set("bot-dlq:v2", [failedRun(scout)]);
    const discard = vi.spyOn(c, "discardDeadLetter");
    await h.open(c, scout, "runs");
    await h.click(h.button("Discard", runs()));
    await h.click(h.button("Cancel", dialog()));
    expect(noDialog()).toBe(true);
    expect(discard).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(1);
  });

  it("a discard that fails says why inside the dialog and keeps it open", async () => {
    const { c, data, scout } = await h.setup();
    data.set("bot-dlq:v2", [failedRun(scout)]);
    vi.spyOn(c, "discardDeadLetter").mockRejectedValue(new Error("A retry is already running."));
    await h.open(c, scout, "runs");
    await h.click(h.button("Discard", runs()));
    await h.click(h.button("Discard run", dialog()));
    expect(text(dialog())).toContain("A retry is already running.");
    expect(rows()).toHaveLength(1);
  });

  it("clearing what it keeps asks first, naming the bot, and clears nothing until the dialog's button is pressed", async () => {
    const { c, data, scout } = await h.setup();
    seedKept(data, scout);
    const clear = vi.spyOn(c, "clearBotState");
    await h.open(c, scout, "runs");
    await h.click(h.button("Clear state", keeps()));
    expect(clear).not.toHaveBeenCalled();
    expect(text(dialog())).toContain("Clear what Scout keeps between runs?");
    expect(text(dialog())).toContain("cannot be undone");
    await h.click(h.button("Clear what it keeps", dialog()));
    expect(clear).toHaveBeenCalledWith(scout);
    expect(noDialog()).toBe(true);
    expect(text(keeps())).toContain("starts fresh");
  });

  it("cancelling the clear calls nothing and keeps what it holds", async () => {
    const { c, data, scout } = await h.setup();
    seedKept(data, scout);
    const clear = vi.spyOn(c, "clearBotState");
    await h.open(c, scout, "runs");
    await h.click(h.button("Clear state", keeps()));
    await h.click(h.button("Cancel", dialog()));
    expect(noDialog()).toBe(true);
    expect(clear).not.toHaveBeenCalled();
    expect(text(keeps())).toContain("cursor");
  });

  it("a clear that fails says why inside the dialog and keeps it open", async () => {
    const { c, data, scout } = await h.setup();
    seedKept(data, scout);
    vi.spyOn(c, "clearBotState").mockRejectedValue(new Error("The storage is not answering."));
    await h.open(c, scout, "runs");
    await h.click(h.button("Clear state", keeps()));
    await h.click(h.button("Clear what it keeps", dialog()));
    expect(text(dialog())).toContain("The storage is not answering.");
    expect(text(keeps())).toContain("cursor");
  });
});

describe("a model that is no longer in the list", () => {
  const builder = () => h.panel("builder");
  const selectOf = (label: string) => h.field<HTMLSelectElement>(label, builder());
  const shownOption = (sel: HTMLSelectElement) => sel.selectedOptions[0]?.textContent ?? "";
  const hint = (sel: HTMLSelectElement) => {
    const id = sel.getAttribute("aria-describedby");
    return (id && document.getElementById(id)?.textContent) || "";
  };
  const gone = { botFallbackModel: "test::retired", botTriageModel: "test::retired-check", botModel: "test::retired-main" };

  it("the fallback select shows it selected, says it is no longer available, and is marked invalid", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, gone);
    await h.open(c, scout, "builder");
    const sel = selectOf("Fallback model (optional)");
    expect(sel.value).toBe("test::retired");
    expect(shownOption(sel)).toBe("retired (no longer available)");
    expect(sel.getAttribute("aria-invalid")).toBe("true");
    expect(hint(sel)).toContain("fall back to the default");
  });

  it("the check-in and main model selects do the same", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, gone);
    await h.open(c, scout, "builder");
    for (const [label, key, name] of [["Check-in model (optional)", "test::retired-check", "retired-check"], ["Model", "test::retired-main", "retired-main"]] as const) {
      const sel = selectOf(label);
      expect(sel.value).toBe(key);
      expect(shownOption(sel)).toBe(`${name} (no longer available)`);
      expect(sel.getAttribute("aria-invalid")).toBe("true");
    }
  });

  it("a model that is in the list is not marked", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, { botFallbackModel: "test::deep" });
    await h.open(c, scout, "builder");
    const sel = selectOf("Fallback model (optional)");
    expect(sel.value).toBe("test::deep");
    expect(sel.getAttribute("aria-invalid")).toBeNull();
    expect([...sel.options].some((o) => /no longer available/.test(o.textContent ?? ""))).toBe(false);
  });

  it("saving without touching it keeps the value", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, gone);
    await h.open(c, scout, "builder");
    await h.type(h.field<HTMLInputElement>("Role", builder()), "Field researcher");
    await h.click(h.button("Save bot settings"));
    expect(h.stored(data, scout)).toMatchObject({ botRole: "Field researcher", botFallbackModel: "test::retired" });
  });

  it("choosing None then saving clears it, and the missing option goes away", async () => {
    const { c, data, scout } = await h.setup();
    await h.patchBot(c, data, scout, gone);
    await h.open(c, scout, "builder");
    await h.choose(selectOf("Fallback model (optional)"), "");
    const sel = selectOf("Fallback model (optional)");
    expect(sel.getAttribute("aria-invalid")).toBeNull();
    await h.click(h.button("Save bot settings"));
    expect(h.stored(data, scout)?.botFallbackModel).toBeUndefined();
  });
});

describe("Release hold says what is still to tick", () => {
  const LOCK = { id: "run_stopped", at: 1, sealed: { at: 2, reason: "run_unfinished" } };
  const banner = () => {
    const el = document.querySelector<HTMLElement>(".bot-recovery");
    if (!el) throw new Error("No recovery banner");
    return el;
  };
  const release = () => {
    const b = h.button("Release hold", banner());
    if (!b) throw new Error("No Release hold button");
    return b;
  };
  const why = () => {
    const id = release().getAttribute("aria-describedby");
    return id ? document.getElementById(id) : null;
  };
  const boxes = () => [...banner().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  const hold = async (lock: object) => {
    const ctx = await h.setup();
    ctx.data.set(`conv-lock:${ctx.scout}`, lock);
    await h.open(ctx.c, ctx.scout, "runs");
    await act(async () => { await ctx.c.refreshBotStatus(ctx.scout); });
    return ctx;
  };

  it("with the one box unticked: disabled, described by a line that says to tick it, gone once ticked", async () => {
    await hold(LOCK);
    expect(release().disabled).toBe(true);
    expect(why()?.textContent).toBe("Tick the box above first.");
    expect(release().hasAttribute("title")).toBe(false);
    await h.click(boxes()[0]);
    expect(release().disabled).toBe(false);
    expect(release().hasAttribute("aria-describedby")).toBe(false);
    expect(text(banner())).not.toContain("Tick the box above first.");
  });

  it("with several left: names each of them, and the line shrinks as they are ticked", async () => {
    await hold({ ...LOCK, unresolvedRequests: ["req_1", "req_2"] });
    expect(release().disabled).toBe(true);
    expect(why()?.textContent).toBe("Still to tick: what it already changed, 2 approval requests.");
    await h.click(boxes()[0]);
    expect(why()?.textContent).toBe("Still to tick: 2 approval requests.");
    await h.click(boxes()[1]);
    expect(why()?.textContent).toBe("Tick the box above first.");
    await h.click(boxes()[2]);
    expect(release().disabled).toBe(false);
    expect(why()).toBeNull();
  });
});

it("does not copy a retired trigger call after a Clipboard API refusal", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const command = Object.getOwnPropertyDescriptor(document, "execCommand");
  let refuse!: (reason: Error) => void;
  const held = new Promise<void>((_, reject) => { refuse = reject; });
  const writeText = vi.fn(async (_text: string) => {}).mockImplementationOnce(() => held);
  const fallback = vi.fn(() => true);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
  const show = (id: string) => act(() => render(<TriggerSnippet botId="fixture-bot" trigger={{ id, kind: "event", label: id, enabled: true, eventTopic: id }} />, root));
  const copy = () => {
    const button = Array.from(root.querySelectorAll("button")).find(b => b.textContent === "Copy trigger call");
    if (!button) throw new Error("Missing Copy trigger call");
    button.click();
  };
  try {
    await show("old-topic");
    await act(copy);
    expect(writeText.mock.calls[0]?.[0]).toContain("old-topic");
    await show("new-topic");
    await act(async () => { refuse(new Error("Fixture clipboard denied")); await held.catch(() => {}); });
    expect(fallback).not.toHaveBeenCalled();
    expect(root.querySelector('[role="status"]')).toBeNull();
    await act(copy);
    expect(writeText.mock.calls[1]?.[0]).toContain("new-topic");
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe("Copied the trigger call."));
  } finally {
    refuse(new Error("Fixture reset"));
    await act(() => render(null, root));
    root.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
    if (command) Object.defineProperty(document, "execCommand", command); else Reflect.deleteProperty(document, "execCommand");
  }
});
