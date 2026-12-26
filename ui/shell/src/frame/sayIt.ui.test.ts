// @vitest-environment happy-dom
// Spoken commands, end to end in the shell: with the switch off the bar does not open and Voice is told nothing. On, opening it
// asks Voice to keep the words for the bar and to listen; the words show as Voice publishes them and the plan forms under them; the
// final words make a plan whose parts can be changed; nothing runs until "do it" (said in the next turn), Return or the button. A plan
// that sends only puts its question (state/sayItGate.test.ts), one only the bar's form can ask for opens that form, Agent words only become a draft, and closing gives Voice its words back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { SAYIT_COMMAND, SEND_COMMAND } from "@mini/types/sayIt";
import { labSayIt } from "../state/labs";
import type { SayCatalog, SayStep } from "../state/sayIt";
import {
  changeSlot, closeSayIt, confirmSayIt, followSayVoice, openSayIt, resetSayItForTests, sayFinal, sayNote, sayOpen, sayPlan, sayVoice, setSayDeps,
} from "../state/sayItStore";
import { SayItMount } from "./SayItBar";
import { SAYIT_OPEN, SAYIT_PALETTE_COMMANDS } from "./sayItCommands";
import { runCommand } from "./commands";
import { runStep } from "./sayItRun";
import { apps, layout } from "../state/store";

const VOICE = "dev.mini.voice";
const CAT: SayCatalog = {
  apps: [{ id: "dev.mini.browser", name: "Browser" }, { id: "dev.mini.notes", name: "Notes" }],
  panes: [{ id: "p1", appId: "dev.mini.browser", name: "Browser" }],
  commands: [{ name: "layout.undo", title: "Undo layout change", keywords: ["undo", "layout"] }],
  actions: [
    { id: "focus.session.start.v1", title: "Session Start", appName: "Focus", risky: false, needsInput: false },
    { id: "mail.send.v1", title: "Send an email", appName: "Mail", risky: true, needsInput: true },
  ],
  focus: true,
  agent: true,
};

let told: { name: string; args: Record<string, unknown> }[] = [];
let ran: SayStep[] = [];
let said: string[] = [];
let voiceThere = true;
let n = 1;

/** What Voice publishes: listening with live words, or the final words once it has them (sayit mode rests in "ready"). */
const listening = (interim = "", engine: "browser" | "server" = "browser") => followSayVoice("voice.session", VOICE, { v: 1, n, phase: "listening", face: "listening", muted: false, interim, heard: "", engine });
const heard = (text: string) => followSayVoice("voice.session", VOICE, { v: 1, n, phase: "ready", face: "ready", muted: false, interim: "", heard: text, engine: "browser" });
const speak = (text: string) => act(() => { listening(text.split(" ").slice(0, 1).join(" ")); listening(text); heard(text); });

let root: HTMLElement;
const byText = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const mount = () => act(() => { render(h(SayItMount, {}), root); });

beforeEach(() => {
  resetSayItForTests();
  told = []; ran = []; said = []; voiceThere = true; n = 1;
  setSayDeps({
    catalog: () => CAT,
    tellVoice: (name, args) => { if (!voiceThere) return false; told.push({ name, args }); return true; },
    run: (s) => { ran.push(s); return undefined; },
    announce: (t) => { said.push(t); },
  });
  labSayIt.value = true;
  root = document.createElement("div");
  document.body.appendChild(root);
});

afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labSayIt.value = false;
  resetSayItForTests();
});

describe("Say it, see it: the store", () => {
  it("stays shut with the switch off: Voice is told nothing", () => {
    labSayIt.value = false;
    expect(openSayIt()).toBe(false);
    expect(sayOpen.value).toBe(false);
    expect(told).toEqual([]);
    runCommand(SAYIT_OPEN);
    expect(told).toEqual([]);
    expect(SAYIT_PALETTE_COMMANDS[0]?.available()).toBe(false);
  });

  it("opening tells Voice to keep the words for the bar before it starts listening", () => {
    expect(openSayIt()).toBe(true);
    expect(told).toEqual([{ name: SAYIT_COMMAND, args: { on: true } }, { name: "voice.start", args: { source: "sayit" } }]);
  });

  it("the key again, Return or Done talking ends the turn in a noisy room, and the words so far are kept", () => {
    openSayIt();
    mount();
    act(() => { listening("", "server"); });
    act(() => { runCommand(SAYIT_OPEN); });
    expect(told.at(-1)).toEqual({ name: SEND_COMMAND, args: {} });
    expect(told.filter((t) => t.name === "voice.start")).toHaveLength(1);
    told = [];
    act(() => { byText("Done talking")!.click(); });
    expect(told).toEqual([{ name: SEND_COMMAND, args: {} }]);
    told = [];
    act(() => { document.querySelector(".si")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(told).toEqual([{ name: SEND_COMMAND, args: {} }]);
    act(() => { heard("open notes"); });
    expect(sayFinal.value).toBe(true);
    expect(ran).toEqual([]);
  });

  it("without the Voice app it says so and starts nothing", () => {
    voiceThere = false;
    expect(openSayIt()).toBe(false);
    expect(sayNote.value).toMatch(/needs the Voice app/);
  });

  it("the plan forms live, is final only with the final words, and nothing runs before a yes", () => {
    openSayIt();
    act(() => { listening("open notes"); });
    expect(sayVoice.value.words).toBe("open notes");
    expect(sayPlan.value?.kind).toBe("open");
    expect(sayFinal.value).toBe(false);
    expect(confirmSayIt()).toBeNull(); // live words cannot be confirmed
    act(() => { listening("open notes beside browser"); heard("open notes beside browser"); });
    expect(sayFinal.value).toBe(true);
    expect(ran).toEqual([]);
    // It listens on for "do it".
    expect(told.at(-1)).toEqual({ name: "voice.start", args: { source: "sayit" } });
    expect(confirmSayIt()).toBe("Open Notes beside Browser");
    expect(ran).toEqual([{ kind: "open", appId: "dev.mini.notes", beside: "p1" }]);
    expect(sayOpen.value).toBe(false);
    expect(told.slice(-2)).toEqual([{ name: SAYIT_COMMAND, args: { on: false } }, { name: "voice.end", args: {} }]);
  });

  it("'do it' said in the next turn confirms, and the plan stays while those words come", () => {
    openSayIt();
    speak("start a 25 minute focus block");
    const plan = sayPlan.value;
    act(() => { listening("do"); });
    expect(sayPlan.value).toBe(plan);
    act(() => { listening("do it"); heard("do it"); });
    expect(ran).toEqual([{ kind: "invoke", action: "focus.session.start.v1", input: { minutes: 25 }, title: "Start a 25-minute focus block" }]);
  });

  it("'cancel' closes and runs nothing", () => {
    openSayIt();
    speak("undo the layout change");
    act(() => { listening("cancel"); heard("cancel"); });
    expect(ran).toEqual([]);
    expect(sayOpen.value).toBe(false);
    expect(said.at(-1)).toMatch(/Nothing ran/);
  });

  it("a changed part is the one that runs", () => {
    openSayIt();
    speak("start a 25 minute focus block");
    changeSlot("minutes", "45");
    confirmSayIt();
    expect(ran[0]).toMatchObject({ input: { minutes: 45 } });
  });

  it("something that sends is never run from voice: 'do it' only opens its review", () => {
    openSayIt();
    speak("send an email to sam");
    expect(sayPlan.value?.gate).toBe("review");
    act(() => { listening("do it"); heard("do it"); });
    expect(ran).toEqual([{ kind: "review", action: "mail.send.v1", title: "Send an email", form: true }]);
  });

  it("words for the Agent only become a draft", () => {
    openSayIt();
    speak("ask the agent to summarise this page");
    act(() => { listening("do it"); heard("do it"); });
    expect(ran).toEqual([{ kind: "draft", text: "summarise this page" }]);
  });

  it("words Voice heard before the bar listened are not taken", () => {
    openSayIt();
    act(() => { heard("what is on my calendar"); });
    expect(sayPlan.value).toBeNull();
  });

  it("other apps' sessions and a closed bar are ignored; the switch going off closes the bar", () => {
    openSayIt();
    act(() => { followSayVoice("voice.session", "dev.mini.voice-island", { v: 1, n, phase: "listening", interim: "open notes" }); });
    expect(sayPlan.value).toBeNull();
    closeSayIt();
    act(() => { listening("open notes"); });
    expect(sayPlan.value).toBeNull();
  });
});

describe("Say it, see it: the bar", () => {
  it("shows the live words, the plan with its parts as chips, a guess drawn as one, and confirms on Return", () => {
    openSayIt();
    mount();
    act(() => { listening("open notes on the right"); });
    expect(document.querySelector(".si-words")?.textContent).toContain("open notes on the right");
    expect(document.querySelector(".si-plan")?.hasAttribute("data-final")).toBe(false);
    expect(byText("Do it")?.hasAttribute("disabled")).toBe(true);
    act(() => { heard("open notes on the right"); });
    const chips = [...document.querySelectorAll<HTMLSelectElement>("select.si-slot")];
    expect(chips.map((c) => c.getAttribute("aria-label"))).toEqual(["App", "Where, Mini's guess"]);
    expect(chips[1]?.hasAttribute("data-guess")).toBe(true);
    expect(document.querySelector(".si-gate")?.textContent).toMatch(/Nothing runs until you say/);
    expect(byText("Do it")?.hasAttribute("disabled")).toBe(false);
    const where = chips[1];
    if (!where) throw new Error("no Where chip");
    act(() => { where.value = ""; where.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(sayPlan.value?.args.beside).toBe("");
    // Focus starts on the words, so Return reaches the bar, not a button.
    expect(document.activeElement?.classList.contains("si-words")).toBe(true);
    const bar = document.querySelector<HTMLElement>(".si-words");
    act(() => { bar?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(ran).toEqual([{ kind: "open", appId: "dev.mini.notes", beside: null }]);
    expect(document.querySelector(".si")).toBeNull();
  });

  it("says what confirming a review or a draft does, and Cancel runs nothing", () => {
    openSayIt();
    mount();
    act(() => { listening("send an email"); heard("send an email"); });
    expect(byText("Open the form")).toBeTruthy();
    expect(document.querySelector(".si-gate")?.textContent).toMatch(/never runs this/);
    act(() => { byText("Cancel")?.click(); });
    expect(ran).toEqual([]);
    expect(sayOpen.value).toBe(false);
  });

  it("with a recording engine it says the words come when you stop", () => {
    openSayIt();
    mount();
    act(() => { listening("", "server"); });
    expect(document.querySelector(".si-status")?.textContent).toMatch(/appear when you stop/);
  });
});

describe("Say it, see it: the real steps", () => {
  it("a draft for the Agent opens it with the words in its message box and never asks it to send", () => {
    const agent = { id: "dev.mini.agent", enabled: true, scope: { kind: "local" }, manifest: { name: "Agent", category: "agent", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Agent", slots: ["pane"] }] } } as never;
    const before = { apps: apps.value, layout: layout.value };
    apps.value = [agent];
    vi.stubGlobal("fetch", async () => new Response("{}", { headers: { "content-type": "application/json" } })); // the layout is saved to a host that is not here
    try {
      runStep({ kind: "draft", text: "summarise this page" });
      const it = layout.value.items.find((i) => i.appId === "dev.mini.agent");
      expect(it?.params).toEqual({ prefill: "summarise this page", source: "sayit" });
      const params = (it?.params ?? {}) as Record<string, unknown>;
      expect(params.send).toBeUndefined();
    } finally {
      apps.value = before.apps;
      layout.value = before.layout;
      vi.unstubAllGlobals();
    }
  });
});
