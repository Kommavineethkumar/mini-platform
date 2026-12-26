import { describe, expect, it } from "vitest";
import {
  actionNeedsInput, actionRisky, answerOf, confirmLabel, FOCUS_START, gateLine, nameScore, normalize, planFor, sentence, stepOf, withSlot,
  type SayCatalog, type SayPlan, type SaySlot,
} from "./sayIt";

const cat = (over: Partial<SayCatalog> = {}): SayCatalog => ({
  apps: [
    { id: "dev.mini.browser", name: "Browser" },
    { id: "dev.mini.notes", name: "Notes" },
    { id: "dev.mini.sysmon", name: "System Monitor" },
    { id: "dev.mini.terminal", name: "Terminal" },
  ],
  panes: [{ id: "p-browser", appId: "dev.mini.browser", name: "Browser" }, { id: "p-term", appId: "dev.mini.terminal", name: "Terminal" }],
  commands: [
    { name: "toggleSidebar", title: "Toggle sidebar", keywords: ["sidebar", "hide", "show"] },
    { name: "layout.undo", title: "Undo layout change", keywords: ["undo", "layout", "revert", "back"] },
    { name: "arrange.split-even", title: "Arrange: Split 50/50", keywords: ["layout", "arrange", "split", "columns"] },
    { name: "saveLayout", title: "Save current layout…", keywords: ["save", "layout"] },
  ],
  actions: [
    { id: "notes.create.v1", title: "Create a note", appName: "Notes", risky: false, needsInput: true },
    { id: "mail.send.v1", title: "Send an email", appName: "Mail", risky: true, needsInput: true },
    { id: "files.trash.empty.v1", title: "Empty the trash", appName: "Files", risky: true, needsInput: false },
    { id: "sysmon.refresh.v1", title: "Refresh readings", appName: "System Monitor", risky: false, needsInput: false },
  ],
  focus: true,
  agent: true,
  ...over,
});

/** The value, or a failed test. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}
const slots = (p: SayPlan): SaySlot[] => p.parts.flatMap((x) => ("slot" in x ? [x.slot] : []));
const slotOf = (p: SayPlan, key: SaySlot["key"]) => must(slots(p).find((s) => s.key === key));
const plan = (text: string, c: SayCatalog = cat()) => must(planFor(text, c));

describe("normalize", () => {
  it("reads number words and hours as digits and drops punctuation", () => {
    expect(normalize("Start a twenty-five minute focus block!")).toBe("start a 25 minute focus block");
    expect(normalize("focus for half an hour")).toBe("focus for 30 minute");
    expect(normalize("Fifteen")).toBe("15");
  });
});

describe("planFor: open an app", () => {
  it("open Notes beside Browser: both parts said, sure, and the step opens beside that pane", () => {
    const c = cat();
    const p = plan("open notes beside the browser", c);
    expect(p.kind).toBe("open");
    expect(sentence(p)).toBe("Open Notes beside Browser");
    expect(slotOf(p, "app")).toMatchObject({ value: "dev.mini.notes", heard: true });
    expect(slotOf(p, "beside")).toMatchObject({ value: "p-browser", heard: true });
    expect(p.gate).toBe("run");
    expect(stepOf(p, c)).toEqual({ kind: "open", appId: "dev.mini.notes", beside: "p-browser" });
  });

  it("picks the longest app name and opens where it usually opens when no pane was said", () => {
    const c = cat();
    const p = plan("launch system monitor", c);
    expect(sentence(p)).toBe("Open System Monitor");
    expect(slotOf(p, "beside")).toMatchObject({ value: "", heard: false });
    expect(stepOf(p, c)).toEqual({ kind: "open", appId: "dev.mini.sysmon", beside: null });
  });

  it("'on the right' is a guess beside the last pane, drawn as a guess", () => {
    const p = plan("open notes on the right", cat());
    expect(slotOf(p, "beside")).toMatchObject({ value: "p-term", heard: false });
  });

  it("a pane that is not on screen leaves the choice to the person with a note", () => {
    const p = plan("open notes next to system monitor", cat());
    expect(slotOf(p, "beside").value).toBe("");
    expect(p.note).toMatch(/did not find that pane/);
  });

  it("every slot can be changed to what is there", () => {
    const c = cat();
    const p = withSlot(plan("open notes", c), "app", "dev.mini.terminal", c);
    expect(sentence(p)).toBe("Open Terminal");
    const q = withSlot(p, "beside", "p-browser", c);
    expect(sentence(q)).toBe("Open Terminal beside Browser");
    expect(slotOf(q, "beside").heard).toBe(true);
    expect(withSlot(q, "app", "dev.mini.nothere", c)).toBe(q);
  });
});

describe("planFor: a focus block", () => {
  it("start a 25-minute focus block, minutes said", () => {
    const c = cat();
    const p = plan("start a twenty five minute focus block", c);
    expect(sentence(p)).toBe("Start a 25-minute focus block");
    expect(slotOf(p, "minutes")).toMatchObject({ value: "25", heard: true });
    expect(stepOf(p, c)).toMatchObject({ kind: "invoke", action: FOCUS_START, input: { minutes: 25 } });
  });

  it("guesses 25 minutes when none were said, and hours count", () => {
    expect(slotOf(plan("start focusing, focus session", cat()), "minutes")).toMatchObject({ value: "25", heard: false });
    expect(slotOf(plan("focus block for an hour", cat()), "minutes").value).toBe("60");
  });

  it("keeps the minutes inside what Focus takes and says so", () => {
    const p = plan("start a 5 minute focus block", cat());
    expect(slotOf(p, "minutes")).toMatchObject({ value: "15", heard: false });
    expect(p.note).toMatch(/15 to 180/);
  });

  it("no Focus app, no focus plan", () => {
    expect(planFor("start a 25 minute focus block", cat({ focus: false, agent: false }))).toBeNull();
  });
});

describe("planFor: Mini's commands and the apps' actions", () => {
  it("matches a shell command by its words and offers the near ones", () => {
    const c = cat();
    const p = plan("undo the layout change", c);
    expect(p.kind).toBe("command");
    expect(slotOf(p, "command")).toMatchObject({ value: "layout.undo", heard: true });
    expect(stepOf(p, c)).toEqual({ kind: "command", name: "layout.undo" });
    expect(slotOf(p, "command").choices.length).toBeGreaterThan(1);
    const q = withSlot(p, "command", "saveLayout", c);
    expect(sentence(q)).toBe("Save current layout…");
  });

  it("a weak match is drawn as a guess", () => {
    const p = plan("layout", cat());
    expect(p.kind).toBe("command");
    expect(slots(p)[0]?.heard).toBe(false);
  });

  it("a local action with nothing to fill in runs on confirm", () => {
    const c = cat();
    const p = plan("refresh the system monitor readings", c);
    expect(p.kind).toBe("action");
    expect(p.gate).toBe("run");
    expect(stepOf(p, c)).toMatchObject({ kind: "invoke", action: "sysmon.refresh.v1" });
  });

  it("an action that sends, deletes or needs input never runs from here: it goes to the bar's review", () => {
    const c = cat();
    for (const words of ["send an email to sam", "empty the trash", "create a note"]) {
      const p = plan(words, c);
      expect(p.kind).toBe("action");
      expect(p.gate).toBe("review");
      expect(stepOf(p, c)?.kind).toBe("review");
      // These say what they need only in the bar's own form (no schema was read here).
      expect(confirmLabel(p)).toBe(words === "empty the trash" ? "Check it first" : "Open the form");
      expect(gateLine(p)).toMatch(/never runs this/);
    }
  });
});

describe("planFor: the Agent", () => {
  it("'ask the agent …' is always a draft, with the words as said", () => {
    const c = cat();
    const p = plan("Ask the agent to summarise this page", c);
    expect(p.kind).toBe("agent");
    expect(p.gate).toBe("draft");
    expect(stepOf(p, c)).toEqual({ kind: "draft", text: "summarise this page" });
    expect(confirmLabel(p)).toBe("Put in the Agent's box");
  });

  it("words nothing in Mini fits become a draft for the Agent, said as a guess; with no Agent, nothing", () => {
    const p = plan("what's the weather in lisbon", cat());
    expect(p.kind).toBe("agent");
    expect(slots(p)[0]?.heard).toBe(false);
    expect(p.note).toMatch(/Nothing in Mini matched/);
    expect(planFor("what's the weather in lisbon", cat({ agent: false }))).toBeNull();
    expect(planFor("   ", cat())).toBeNull();
  });
});

describe("answerOf", () => {
  it("whole short answers confirm or cancel; a longer sentence is a new command", () => {
    expect(answerOf("Do it.")).toBe("confirm");
    expect(answerOf("yes, do it please")).toBe("confirm");
    expect(answerOf("Go ahead")).toBe("confirm");
    expect(answerOf("never mind")).toBe("cancel");
    expect(answerOf("cancel")).toBe("cancel");
    expect(answerOf("do it beside the browser")).toBeNull();
    expect(answerOf("open notes")).toBeNull();
  });
});

describe("risk", () => {
  it("data out, deleting, paying, sharing and the Agent's own actions are risky; local edits are not", () => {
    expect(actionRisky({ id: "x.v1", sideEffect: "external" })).toBe(true);
    expect(actionRisky({ id: "x.v1", sideEffect: "destructive" })).toBe(true);
    expect(actionRisky({ id: "x.v1", sideEffect: "local", card: { kind: "pay" } })).toBe(true);
    expect(actionRisky({ id: "x.v1", sideEffect: "local", card: { cost: { dataOut: true } } })).toBe(true);
    expect(actionRisky({ id: "agent.bot.trigger.v1", sideEffect: "local" })).toBe(true);
    expect(actionRisky({ id: "notes.create.v1", sideEffect: "local" })).toBe(false);
    expect(actionNeedsInput({ type: "object", required: ["text"] })).toBe(true);
    expect(actionNeedsInput({ type: "object" })).toBe(false);
  });

  it("scores names by how much of what was said they explain", () => {
    expect(nameScore(["undo", "layout"], "Undo layout change")).toBeGreaterThan(nameScore(["undo", "layout"], "Save current layout"));
    expect(nameScore(["weather"], "Undo layout change")).toBe(0);
  });
});
