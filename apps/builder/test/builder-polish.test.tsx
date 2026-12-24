// @vitest-environment happy-dom
// BLD-03 example chips in the describe bar, and BLD-08 sample events with the dry-run "Actions it took" in the bot simulator.
// Build plan phase P: reduced motion, Escape on the header menus, and tokens only in the new working-screen CSS.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { parseBotPack } from "../src/core/bot";
import { setFile } from "../src/core/edit";
import { EXAMPLES } from "../src/core/examples";
import { EXAMPLES as SENTENCE_EXAMPLES } from "../src/core/sentenceApp";
import { DRY_RUN, sampleEvents, simulate } from "../src/core/simulate";
import { block, visualOf } from "../src/core/visual";
import { BotSimulator } from "../src/ui/BotSimulator";
import { DraftBar } from "../src/ui/DraftBar";
import { Header } from "../src/ui/Header";
import { PublishMenu } from "../src/ui/PublishMenu";
import { StartScreen } from "../src/ui/StartScreen";
import { Thread } from "../src/ui/Thread";

/** The item, or a failed test when it is not there. */
function must<T>(v: T | null | undefined, what = "value"): T {
  if (v === null || v === undefined) throw new Error(`no ${what}`);
  return v;
}
let root: HTMLElement | undefined;
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } document.getElementById("mini-overlay-root")?.remove(); });
const mount = async (node: ComponentChild) => {
  const el = document.createElement("div");
  root = el;
  document.body.append(el);
  await act(async () => { render(node, el); });
  return el;
};
const buttons = (r: HTMLElement) => [...r.querySelectorAll("button")] as HTMLButtonElement[];
const button = (r: HTMLElement, name: string) => {
  const b = buttons(r).find((x) => x.textContent?.trim() === name || x.getAttribute("aria-label") === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
};

describe("example chips in the describe bar", () => {
  it("are the hub's three, shared with From sentence to app", () => {
    expect(SENTENCE_EXAMPLES).toBe(EXAMPLES);
    expect(EXAMPLES.map((x) => x.label)).toEqual(["Timer", "Snippets", "Standup bot"]);
  });

  it("put the sentence in the box and draft nothing until Draft is pressed; the draft then offers Accept and Discard", async () => {
    const ask = vi.fn(async () => "not a plan");
    const onApply = vi.fn(async () => true);
    const r = await mount(h(DraftBar, { draft: draftOf("focus"), ask, onApply }));
    const group = must(r.querySelector('[role="group"][aria-label="Examples"]'));
    expect([...group.querySelectorAll("button")].map((b) => b.textContent)).toEqual(EXAMPLES.map((x) => x.label));
    const standup = must(EXAMPLES[2]);
    await act(async () => { button(r, standup.label).click(); });
    const input = r.querySelector("#db-in") as HTMLInputElement;
    expect(input.value).toBe(standup.text);
    expect(document.activeElement).toBe(input);
    expect(button(r, standup.label).getAttribute("aria-pressed")).toBe("true");
    expect(ask).not.toHaveBeenCalled();
    expect(r.querySelector('[aria-label="Proposed draft"]')).toBeNull();
    await act(async () => { must(r.querySelector("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(r.querySelector('[aria-label="Proposed draft"]')).toBeTruthy());
    expect(ask).toHaveBeenCalledTimes(1);
    expect(button(r, "Accept")).toBeTruthy();
    await act(async () => { button(r, "Discard").click(); });
    expect(r.querySelector('[aria-label="Proposed draft"]')).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
  });
});

const pack = () => draftOf("botpack").files.bot;
const botOf = (text = pack()) => must(parseBotPack(text).bots[0]);

describe("sample events", () => {
  it("are a mention, the pack's own schedule and a task assigned", () => {
    const ev = sampleEvents(botOf());
    expect(ev.map((e) => e.kind)).toEqual(["mention", "schedule", "event"]);
    expect(must(ev[1]).label).toBe("Weekdays at 09:00"); // the template's scheduleHint
    expect(must(ev[0]).text.startsWith("@Support desk bot ")).toBe(true);
    expect(must(ev[2]).label).toBe("task assigned");
  });

  it("fall back to the hub's weekday 09:30 when the pack has no schedule", () => {
    const p = JSON.parse(pack());
    p.bots[0].triggers = [];
    expect(must(sampleEvents(botOf(JSON.stringify(p)))[1]).label).toBe("weekday 09:30");
    expect(sampleEvents(undefined).map((e) => e.label)).toEqual(["mention", "weekday 09:30", "task assigned"]);
  });
});

describe("the dry run", () => {
  const visual = (kinds: Parameters<typeof block>[0][]) => ({ ...visualOf(draftOf("botpack")), blocks: kinds.map(block) });

  it("says what woke the bot and that the reply was not sent", () => {
    const bot = botOf();
    const [mention] = sampleEvents(bot);
    const r = simulate(bot, visual(["Trigger", "AI Step"]), must(mention).text, mention);
    expect(r.actions[0]).toBe("Woke on mention (When someone mentions the bot)");
    expect(r.actions).toContain("Wrote an answer (no model was asked)");
    expect(r.actions.at(-1)).toBe(`Replied in the conversation (${DRY_RUN})`);
    expect(r.steps[0]).toContain("wakes on mention");
  });

  it("notes a trigger that is off, and an event the pack does not listen for", () => {
    const bot = botOf();
    const [, schedule, task] = sampleEvents(bot);
    expect(simulate(bot, visual([]), must(schedule).text, schedule).steps[0]).toContain("the trigger is off in the pack");
    const r = simulate(bot, visual([]), must(task).text, task);
    expect(r.actions[0]).toBe("Would not wake for task assigned: no event trigger in the pack");
  });

  it("hands off without handing anything to anyone, and stops at a condition that does not match", () => {
    const bot = botOf();
    const hand = simulate(bot, visual(["Handoff"]), "I want a refund");
    expect(hand.target).toBe("Billing bot");
    expect(hand.actions.at(-1)).toBe(`Handed the conversation to Billing bot (${DRY_RUN})`);
    const v = visual(["Condition"]);
    must(v.blocks[0]).text = "urgent";
    const stop = simulate(bot, v, "hello");
    expect(stop.actions).toEqual(['Stopped: "urgent" did not match']);
  });

  it("is shown under the bot's turn when a sample event is sent, with the typed path untouched", async () => {
    const draft = { ...setFile(draftOf("botpack"), "bot", pack()), visual: { ...visualOf(draftOf("botpack")), blocks: [block("Handoff")] } };
    const r = await mount(h(BotSimulator, { draft }));
    const list = must(r.querySelector('[aria-label="Sample events to send to your bot"]'));
    expect([...list.querySelectorAll(".chip")].map((c) => c.textContent)).toEqual(["mention", "Weekdays at 09:00", "task assigned"]);
    await act(async () => { button(r, "Send mention").click(); });
    const log = must(r.querySelector('[role="log"]'));
    expect(log.textContent).toContain("Event: mention");
    // It scrolls inside its box, so the keyboard has to be able to stand on it.
    expect(log.getAttribute("tabindex")).toBe("0");
    const actions = must(log.querySelector('[aria-label="Actions it took"]'));
    expect([...actions.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Woke on mention (When someone mentions the bot)",
      `Replied in the conversation (${DRY_RUN})`,
    ]);
    expect(actions.textContent).toContain("nothing was sent");
    // The typed path still works, and still goes through the first input and form.
    const input = r.querySelector("input") as HTMLInputElement;
    await act(async () => { input.value = "Can I get a refund"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { must(r.querySelector("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(log.textContent).toContain("I would hand this to Billing bot.");
    expect(log.querySelectorAll('[aria-label="Actions it took"]').length).toBe(2);
  });
});

/** The CSS without comments, so a rule is found only where it really is. */
// By path from this file: under happy-dom `URL` is the DOM's, which readFileSync does not take.
const here = dirname(fileURLToPath(import.meta.url));
const cssOf = (rel: string) => readFileSync(resolve(here, rel), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const builderCss = cssOf("../src/styles.css");
/** The rules of the working screen and Start (build plan §2): the CSS written for this redesign. */
const workingCss = builderCss.split("\n").filter((l) => /\.bd-(start|thread|turn|work|stage|menu-cap|last)\b|\.bd\.bd-working|\.bd-narrow/.test(l)).join("\n");

describe("polish (build plan phase P)", () => {
  it("honours reduced motion: the progress line uses the kit shimmer that stops, and the stage does not move", async () => {
    const r = await mount(h(Thread, { turns: [], head: -1, running: { ask: "A tally", progress: "Writing the page…" }, onSend: () => {}, onStop: () => {} }));
    const line = must(r.querySelector(".bd-turn-progress"), "progress line");
    expect(line.classList.contains("mini-shimmer")).toBe(true);
    const kit = cssOf("../../../ui/kit/src/tokens.css");
    expect(kit).toContain(':root[data-motion="reduced"] .mini-shimmer { animation: none;');
    expect(kit).toContain(':root:not([data-motion="full"]) .mini-shimmer { animation: none;');
    // The stage never moves: no transition or animation on any of its rules, so reduced motion has nothing left there to stop.
    const stage = builderCss.split("\n").filter((l) => /\.bd-(stage|work-stage)\b/.test(l));
    expect(stage.length).toBeGreaterThan(0);
    for (const l of stage) expect(l, l).not.toMatch(/transition|animation/);
  });

  it("uses tokens only in the working-screen CSS: no raw hex and no --accent-wash", () => {
    expect(workingCss).toContain(".bd-thread");
    expect(workingCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(workingCss).not.toContain("--accent-wash");
  });

  it("closes the More and Publish menus on Escape", async () => {
    const r = await mount(h(Header, {
      name: "Tally", onName: () => {}, canUndo: false, canRedo: false, onUndo: () => {}, onRedo: () => {},
      scope: { visual: false, bot: false, org: false }, onOpen: () => {},
      publish: h(PublishMenu, { draft: draftOf("focus"), busy: false, check: () => new Promise<SmokeResult>(() => {}), keep: () => {}, onFix: () => {} }),
    }));
    const menuNamed = (label: string) => document.querySelector(`:is([role="menu"], [role="dialog"])[aria-label="${label}"]`);
    const pressEscape = () => act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    for (const label of ["More", "Publish"]) {
      await act(async () => { button(r, label).click(); });
      expect(menuNamed(label)).not.toBeNull();
      await pressEscape();
      expect(menuNamed(label)).toBeNull();
      expect(button(r, label).getAttribute("aria-expanded")).toBe("false");
    }
  });

  it("puts focus in the Start box, so a keyboard user can type at once", async () => {
    const r = await mount(h(StartScreen, { model: null, onSend: () => {}, onContinue: () => {} }));
    expect(document.activeElement).toBe(r.querySelector('textarea[aria-label="Describe your app"]'));
  });
});
