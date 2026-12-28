// @vitest-environment happy-dom
// Thread (build plan §2, phase U2): each ask, what came of it, and the box for the next one.
import { usesLine } from "../src/core/app/crossApp";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Turn } from "../src/core/types";
import { Thread, type ThreadProps, capsSentence } from "../src/ui/Thread";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const turn = (id: string, over: Partial<Turn> = {}): Turn =>
  ({ id, at: 1, ask: `ask ${id}`, sha: `sha-${id}`, status: "done", fixes: 0, added: [], ...over });

const box = () => {
  const area = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
  if (!area) throw new Error("No composer");
  return area;
};
const button = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const buttons = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`No "${name}" button`);
  await act(async () => { b.click(); });
};
const type = async (value: string) => {
  await act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); });
};
const enter = async () => {
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
};
const texts = (sel: string) => [...root.querySelectorAll(sel)].map((e) => e.textContent?.trim());

function show(over: Partial<ThreadProps> = {}) {
  const props: ThreadProps = { turns: [], head: -1, onSend: vi.fn(), onStop: vi.fn(), ...over };
  act(() => { render(h(Thread, props), root); });
  return props;
}

describe("Thread", () => {
  it("says what a change also took away, and Put it back writes the ask without sending it", async () => {
    const turns = [turn("a"), turn("b", { gone: ["the “Export” button", "the Past view"] })];
    const { onSend } = show({ turns, head: 1 });
    expect(root.textContent).toContain("This change also took away the “Export” button and the Past view.");
    await click("Put them back");
    expect(box().value).toBe("Put back the “Export” button and the Past view, as before. Keep everything else as it is now.");
    expect(onSend).not.toHaveBeenCalled();
    // Undone, or changed again since: nothing to put back from here.
    show({ turns, head: 0 });
    expect(root.textContent).not.toContain("also took away");
    show({ turns: [...turns, turn("c")], head: 2 });
    expect(button("Put them back")).toBeUndefined();
  });

  it("does not offer a follow-up the person has already asked for in this thread", () => {
    show({ turns: [turn("a", { ask: "Make it look friendlier" }), turn("b", { ask: "add a search box." })], head: 1, suggestions: ["Make it look friendlier", "Add a search box", "Make the buttons bigger"] });
    expect(texts(".bd-turn-next button")).toEqual(["Make the buttons bigger"]);
  });

  it("keeps the person's own words when words are handed in, and replaces only words handed in before", async () => {
    const hand = (ask: string, key: number, words?: ThreadProps["words"]) => show({ turns: [turn("a")], head: 0, fill: { ask, key }, ...(words ? { words } : {}) });
    show({ turns: [turn("a")], head: 0 });
    await type("Make the total bigger");
    hand("On the Board screen, ", 1);
    expect(box().value).toBe("Make the total bigger\nOn the Board screen, ");
    hand("On the Report screen, ", 2);
    expect(box().value).toBe("Make the total bigger\nOn the Report screen, ");
    await type("Make the total bigger\nOn the Report screen, add a chart");
    hand("On the Report screen, ", 3);
    expect(box().value).toBe("Make the total bigger\nOn the Report screen, add a chart");
  });

  it("replaces an unfinished sentence after the chat was away, and never doubles an ask that was edited", async () => {
    let kept = "";
    const words = { get: () => kept, set: (t: string) => { kept = t; } } as NonNullable<ThreadProps["words"]>;
    show({ turns: [turn("a")], head: 0, words, fill: { ask: "On the Board screen, ", key: 1 } });
    act(() => { render(null, root); });
    show({ turns: [turn("a")], head: 0, words });
    expect(box().value).toBe("On the Board screen, ");
    show({ turns: [turn("a")], head: 0, words, fill: { ask: "A stock list", key: 2 } });
    expect(box().value).toBe("A stock list");
    await type("A stock list with photos");
    show({ turns: [turn("a")], head: 0, words, fill: { ask: "A stock list", key: 3 } });
    expect(box().value).toBe("A stock list with photos");
  });

  it("is a polite live log", () => {
    show({ turns: [turn("a")], head: 0 });
    const log = root.querySelector('[role="log"]');
    expect(log).toBeTruthy();
    expect(log?.getAttribute("aria-live")).toBe("polite");
    expect(box().placeholder).toBe("Ask for a change");
  });

  it("keeps an answer still being written out of what is read aloud, and names each turn by what was asked", () => {
    show({ turns: [turn("a", { ask: "Add a timer" })], head: 0, ask: { asked: [], answering: { q: "What does it keep?", soFar: "It ke" }, onAsk: vi.fn(), onStop: vi.fn() } });
    const names = [...root.querySelectorAll("article")].map((a) => [a.getAttribute("aria-label"), a.getAttribute("aria-live")]);
    expect(names).toEqual([["You asked: Add a timer", null], ["You asked: What does it keep?", "off"]]);
  });

  it("replaces the progress line in place", () => {
    const base = { onSend: vi.fn(), onStop: vi.fn(), turns: [], head: -1 };
    show({ ...base, running: { ask: "A timer", progress: "Reading your request…" } });
    expect(texts(".bd-turn-progress")).toEqual(["Reading your request…"]);
    show({ ...base, running: { ask: "A timer", progress: "Writing the app… (40 lines)" } });
    expect(texts(".bd-turn-progress")).toEqual(["Writing the app… (40 lines)"]);
    expect(texts(".bd-turn-ask")).toEqual(["A timer"]);
  });

  it("shows the say line, or \"Updated your app.\" when there is none", () => {
    show({ turns: [turn("a", { say: "Added a streak counter." }), turn("b")], head: 1 });
    expect(texts(".bd-turn-say")).toEqual(["Added a streak counter.", "Updated your app."]);
    expect(texts(".bd-turn-ask")).toEqual(["ask a", "ask b"]);
  });

  it("marks exactly the turn in the current draft and distinguishes undone changes", async () => {
    const turns = [turn("a"), turn("b"), turn("c")];
    const { onSend, onStop } = show({ turns, head: 2 });
    const statuses = () => [...root.querySelectorAll<HTMLElement>(".bd-turn")].map((row) => [
      row.getAttribute("aria-current"), row.querySelector(".bd-turn-version")?.textContent, row.querySelector(".bd-turn-state")?.textContent ?? "",
    ]);
    expect(statuses()).toEqual([[null, "Version 1", ""], [null, "Version 2", ""], ["step", "Version 3", "On screen"]]);
    await type("Keep this unsent");
    show({ turns, head: 0, onSend, onStop });
    expect(statuses()).toEqual([["step", "Version 1", "On screen"], [null, "Version 2", "Undone"], [null, "Version 3", "Undone"]]);
    show({ turns, head: 1, onSend, onStop });
    expect(statuses()).toEqual([[null, "Version 1", ""], ["step", "Version 2", "On screen"], [null, "Version 3", "Undone"]]);
    expect(box().value).toBe("Keep this unsent");
    expect(onSend).not.toHaveBeenCalled();
    show({ turns: [], head: -1, running: { ask: "Initial request" } });
    expect(root.querySelector(".bd-turn[aria-current]")).toBeNull();
    expect(root.textContent).not.toMatch(/On screen|Undone/);
  });

  it("says before the next change is sent which versions leave the chat", () => {
    const turns = ["a", "b", "c", "d"].map((id) => turn(id)), said = () => texts(".bd-going");
    show({ turns, head: 3 });
    expect(said()).toEqual([]);
    show({ turns, head: 2 });
    expect(said()).toEqual(["Your next change starts from version 3. Version 4 stays in History."]);
    show({ turns, head: 1 });
    expect(said()).toEqual(["Your next change starts from version 2. Versions 3 and 4 stay in History."]);
    show({ turns, head: 0 });
    expect(said()).toEqual(["Your next change starts from version 1. Versions 2 to 4 stay in History."]);
    // Under way, or with nothing made yet, there is nothing to say.
    show({ turns, head: 0, running: { ask: "A timer" } });
    expect(said()).toEqual([]);
    show({ turns: [], head: -1 });
    expect(said()).toEqual([]);
    show({ turns, head: 1, docked: true });
    expect(root.querySelector(".bd-dock-meta .num")?.textContent).toBe("Version 2 of 4");
    expect(said()).toEqual(["Your next change starts from version 2. Versions 3 and 4 stay in History."]);
  });

  it("leaves Undo to the header, and offers \"Undo this\" only beside a change that did not come out right", async () => {
    const onUndo = vi.fn();
    show({ turns: [turn("a"), turn("b"), turn("c")], head: 2, onUndo });
    expect(button("Undo this")).toBeUndefined();
    show({ turns: [turn("a"), turn("b"), turn("c", { status: "failed" })], head: 2, onUndo });
    expect(buttons("Undo this")).toHaveLength(1);
    const last = root.querySelectorAll(".bd-turn")[2];
    expect(last?.textContent).toContain("Undo this");
    await click("Undo this");
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it("drops \"Undo this\" once the last turn is undone", () => {
    show({ turns: [turn("a"), turn("b", { status: "failed" })], head: 0, onUndo: vi.fn() });
    expect(button("Undo this")).toBeUndefined();
  });

  it("keeps an ask that came to nothing in the chat, says why in plain words, and offers a way on", async () => {
    const onRetry = vi.fn();
    const unsent = { ask: "Call it Score", message: "The reply has no html document and no edits.", onRetry };
    show({ turns: [turn("a")], head: 0, unsent });
    expect(texts(".bd-turn-ask")).toEqual(["ask a", "Call it Score"]);
    expect(root.textContent).toContain("That change didn't go through.");
    expect(root.textContent).not.toMatch(/html|edits/);
    // The ideas for a next change step aside until this one is settled.
    expect(root.querySelector(".bd-turn-next")).toBeNull();
    await click("Change what I asked");
    expect(box().value).toBe("Call it Score");
    await click("Try again");
    expect(onRetry).toHaveBeenCalledOnce();
    // A reason that is already a sentence for the person is passed on as it is.
    show({ turns: [turn("a")], head: 0, unsent: { ...unsent, message: "The provider is down." } });
    expect(root.textContent).toContain("The provider is down.");
    // With no app at all, the stage holds the way on, so the chat only says what happened.
    show({ unsent: { ask: "A tally", message: "The provider is down." } });
    expect(root.textContent).toContain("there is no app yet");
    expect(button("Try again")).toBeUndefined();
  });

  it("under the app, offers Show changes from the first change on, not on the version it began with", () => {
    show({ turns: [turn("a")], head: 0, docked: true, onShowChanges: vi.fn() });
    expect(root.querySelector(".bd-dock-turn")).toBeTruthy();
    expect(buttons("Show changes")).toHaveLength(0);
    show({ turns: [turn("a"), turn("b")], head: 1, docked: true, onShowChanges: vi.fn() });
    expect(buttons("Show changes")).toHaveLength(1);
  });

  it("in a narrow window with the app on show, says what a new version did over the box, until it is dismissed or read in the chat", async () => {
    const news = () => root.querySelector(".bd-thread-news")?.textContent ?? "";
    show({ turns: [turn("a")], head: 0, apart: true, onShowChanges: vi.fn() });
    expect(news()).toBe("");
    show({ turns: [turn("a"), turn("b", { say: "Added a total." })], head: 1, apart: true, onShowChanges: vi.fn() });
    expect(news()).toContain("Added a total.");
    expect(news()).toContain("Version 2");
    await click("Dismiss");
    expect(news()).toBe("");
    expect(document.activeElement).toBe(box());
    const three = [turn("a"), turn("b"), turn("c", { say: "Added a chart." })];
    show({ turns: three, head: 2, apart: true });
    expect(news()).toContain("Added a chart.");
    show({ turns: three, head: 2 });
    show({ turns: three, head: 2, apart: true });
    expect(news()).toBe("");
  });

  it("opens the changes of the turn asked for", async () => {
    const onShowChanges = vi.fn();
    show({ turns: [turn("a"), turn("b")], head: 1, onShowChanges });
    expect(buttons("Show changes")).toHaveLength(2);
    await act(async () => { buttons("Show changes")[0]?.click(); });
    expect(onShowChanges).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
  });

  it("says what is still wrong after a failed turn and offers \"Try to fix it\"", async () => {
    const onFix = vi.fn();
    show({ turns: [turn("a", { status: "failed" })], head: 0, problem: "The Add button does nothing", onFix });
    expect(root.textContent).toContain("Something's still wrong: The Add button does nothing");
    await click("Try to fix it");
    expect(onFix).toHaveBeenCalledOnce();
  });

  it("says what does not work yet in an app that runs, and asks for it in plain words", async () => {
    const left = [{ code: "everyday.keep", message: "What a person adds is lost: gone." }];
    const onFixLeft = vi.fn();
    show({ turns: [turn("a", { left })], head: 0, onFixLeft });
    expect(texts(".bd-turn-problem p")).toEqual(["One thing doesn't work yet: What you add is gone when the app is opened again."]);
    await click("Fix it");
    expect(onFixLeft).toHaveBeenCalledWith("Fix what doesn't work yet: What you add is gone when the app is opened again.");
    // Only of the version on screen.
    show({ turns: [turn("a", { left }), turn("b")], head: 1, onFixLeft });
    expect(button("Fix it")).toBeUndefined();
  });

  it("does not offer a fix for a turn that worked", () => {
    show({ turns: [turn("a")], head: 0, problem: "stale", onFix: vi.fn() });
    expect(root.textContent).not.toContain("Something's still wrong");
    expect(button("Try to fix it")).toBeUndefined();
  });

  it("asks before a change gives the app something new, with Allow and Not now", async () => {
    const onAllow = vi.fn();
    const onNotNow = vi.fn();
    show({ turns: [turn("a")], head: 0, running: { ask: "Remind me", approval: ["notify"] }, onAllow, onNotNow });
    expect(root.textContent).toContain("This change lets the app show progress and messages in Mini.");
    await click("Allow");
    expect(onAllow).toHaveBeenCalledOnce();
    await click("Not now");
    expect(onNotNow).toHaveBeenCalledOnce();
  });

  it("asks before a new app reaches a website or uses the AI model, naming the site in plain words", () => {
    show({ running: { ask: "A weather app", approval: ["net.fetch:api.open-meteo.com", "model"] } });
    expect(root.textContent).toContain(
      "This app wants to send and receive information with api.open-meteo.com over the internet and use your AI model to answer questions, which can use up some of your AI allowance. Allow it only if that is what you asked for.",
    );
    expect(root.textContent).not.toContain("net.fetch");
    expect(button("Allow")).toBeDefined();
    expect(button("Not now")).toBeDefined();
  });

  it("asks before an app that reads from other apps is kept, with Allow and Not now", async () => {
    const onAllow = vi.fn();
    const onNotNow = vi.fn();
    show({ running: { ask: "My notes at a glance", uses: usesLine([{ id: "notes.list.v1", title: "List notes", app: "Notes" }]) }, onAllow, onNotNow });
    expect(root.textContent).toContain("This lets the app read \"List notes\" from Notes. It can only read, never change anything there.");
    expect(root.textContent).not.toContain("once more");
    await click("Allow");
    expect(onAllow).toHaveBeenCalledOnce();
    await click("Not now");
    expect(onNotNow).toHaveBeenCalledOnce();
    // Website data: Mini asks about each source itself, so the second question comes as no surprise.
    show({ running: { ask: "My rates", uses: usesLine([{ id: "browser.sitedata.read.v1", title: "Exchange rates", app: "rates.example" }]), usesWeb: true } });
    expect(root.textContent).toContain('This lets the app read "Exchange rates" from rates.example. It can only read, never change anything there. Mini asks you once more when the app first opens.');
  });

  it("names the exact site and the app's reason before a new app that reaches outside itself is kept", async () => {
    const onAllow = vi.fn();
    show({
      running: {
        ask: "Show the weather",
        approval: ["net.fetch", "activity.read"],
        asks: [
          { id: "net.fetch", hosts: ["api.open-meteo.com"], reason: "Get the forecast for the place you type." },
          { id: "activity.read", reason: "Show what ran today." },
        ],
      },
      onAllow,
      onNotNow: vi.fn(),
    });
    expect(root.textContent).toContain("This app will be able to send and receive data with api.open-meteo.com and read the activity log.");
    expect(root.textContent).toContain("Network: Get the forecast for the place you type.");
    // The sensitive one is marked in words, not by colour alone; the ordinary one is not.
    expect(root.textContent).toContain("Activity log: Show what ran today. Look closely");
    expect(root.textContent?.match(/Look closely/g)).toHaveLength(1);
    await click("Allow");
    expect(onAllow).toHaveBeenCalledOnce();
  });

  it("names several capabilities in one plain sentence", () => {
    expect(capsSentence(["storage.kv", "notify"])).toBe("keep its own data on this computer and show progress and messages in Mini");
  });

  it("sends with Enter and clears the box", async () => {
    const props = show();
    await type("Make it blue");
    await enter();
    expect(props.onSend).toHaveBeenCalledWith("Make it blue");
    expect(box().value).toBe("");
  });

  it("turns send into Stop while running, and Stop puts the text back", async () => {
    const onSend = vi.fn();
    const onStop = vi.fn();
    show({ onSend, onStop });
    await type("Make it blue");
    await click("Send");
    expect(box().value).toBe("");
    show({ onSend, onStop, running: { ask: "Make it blue", progress: "Writing the app…" } });
    expect(button("Send")).toBeUndefined();
    await click("Stop");
    expect(onStop).toHaveBeenCalledOnce();
    expect(box().value).toBe("Make it blue");
  });

  it("does not send while a turn runs", async () => {
    const props = show({ running: { ask: "First" } });
    await type("Second");
    await enter();
    expect(props.onSend).not.toHaveBeenCalled();
  });
});

describe("Thread with Point at your app", () => {
  const pinned = (text: string, path: string) => ({ kind: "button", text, path, html: "<button></button>" });

  it("shows nothing about pointing while the lab is off", () => {
    show();
    expect(root.querySelector(".bd-pins")).toBeNull();
  });

  it("lists pins by number and plain name, offers quick changes, and takes a pin off", async () => {
    const onUnpin = vi.fn();
    const props = show({ pins: [pinned("Add habit", "#add")], onUnpin });
    expect(texts(".bd-pin-n")).toEqual(["1"]);
    expect(root.querySelector(".bd-pin")?.textContent).toContain("Button: Add habit");
    expect(box().placeholder).toBe("What should change about it?");
    await click("Stand out more");
    expect(props.onSend).toHaveBeenCalledTimes(1);
    const stopBtn = root.querySelector<HTMLButtonElement>(".bd-pin button");
    await act(async () => { stopBtn?.click(); });
    expect(onUnpin).toHaveBeenCalledWith("#add");
  });

  it("keeps the selected parts and their quick changes in the box's own frame, with no other ideas beside them", () => {
    show({ turns: [turn("a")], head: 0, pins: [pinned("Add habit", "#add")] });
    expect(root.querySelector(".bd-thread-composer .bd-pins .bd-tweaks")).not.toBeNull();
    expect(root.querySelector(".bd-turn-next")).toBeNull();
    show({ turns: [turn("a")], head: 0, pins: [] });
    expect(root.querySelector(".bd-turn-next")).not.toBeNull();
  });

  it("lists what was said about each part and sends it as one change, with nothing in the box", async () => {
    const onUnpin = vi.fn(), onPin = vi.fn();
    const props = show({ pins: [{ ...pinned("Save", "#save"), said: "make it green" }, { ...pinned("Go", "#go"), said: "Bigger", by: "Ben", seek: true as const }], onUnpin, onPin });
    expect(root.querySelector(".bd-pin-head")?.textContent).toContain("2 changes to send as one");
    expect(texts(".bd-pin-go")).toEqual(["Button: Savemake it green", "Button: Go, from BenBigger"]);
    // A quick change is for parts with nothing said about them yet.
    expect(root.querySelector(".bd-tweaks")).toBeNull();
    const rows = [...root.querySelectorAll<HTMLButtonElement>(".bd-pin-go")];
    expect(rows.map((r) => r.disabled)).toEqual([false, true]);
    await act(async () => { rows[0]?.click(); });
    expect(onPin).toHaveBeenCalledWith("#save");
    await click("Take out the change to Button: Go");
    expect(onUnpin).toHaveBeenCalledWith("#go");
    await click("Send 2 changes");
    expect(props.onSend).toHaveBeenCalledWith("");
    await enter();
    expect(props.onSend).toHaveBeenCalledTimes(2);
    await click("Clear all");
    expect(onUnpin).toHaveBeenCalledTimes(3);
  });

  it("shows only the person's words in the chat, with what they pointed at under them", () => {
    show({ turns: [turn("a", { ask: "make it green\n\nAbout what I pointed at:\n1. the button “Go”, at #go: <button>Go</button>\nChange only what I pointed at, unless the change needs more." })], head: 0 });
    expect(texts(".bd-turn-ask")).toEqual(["make it green"]);
    expect(texts(".bd-turn-about")).toEqual(["About the button “Go”"]);
  });
});
