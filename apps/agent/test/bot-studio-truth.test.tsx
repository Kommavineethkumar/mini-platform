// @vitest-environment happy-dom
// The Bot Studio only says what happened: a retry that failed again is not "Retried", a schedule waiting for approval
// is not "created", and a time zone Mini does not know is refused before anything is made.
import { render } from "preact";
import { describe, expect, it } from "vitest";
import type { DeadLetterEntry } from "../src/core/types";
import { TimeZoneSelect } from "../src/ui/bots/Workflow";
import { studioHarness } from "./studioHarness";

const h = studioHarness();

const runs = () => h.panel("runs");
const automation = () => h.panel("triggers");
const text = (el: Element) => el.textContent ?? "";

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
