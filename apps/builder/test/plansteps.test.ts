import { describe, expect, it } from "vitest";
import {
  BUILD_STEPS,
  cleanPlan,
  inkLines,
  NO_STEPS,
  parsePlan,
  planStepsOn,
  pressLine,
  pressRows,
  readSteps,
  STEPS_ASK_CHANGE,
  STEPS_ASK_NEW,
  stepReader,
  stripSteps,
} from "../src/core/planSteps";

const PLAN = '@@STEPS {"name":"Grocery list","for":"Plan the week\'s shopping","icon":"list","steps":["Lay out the list","Add and tick items","Save between visits"]}';

describe("planStepsOn", () => {
  it("is on only for true", () => {
    expect(planStepsOn({ labsPlanSteps: true })).toBe(true);
    expect(planStepsOn({ labsPlanSteps: "true" })).toBe(false);
    expect(planStepsOn({})).toBe(false);
    expect(planStepsOn(null)).toBe(false);
  });
});

describe("parsePlan", () => {
  it("reads a good plan", () => {
    expect(parsePlan(PLAN.slice("@@STEPS ".length))).toEqual({
      name: "Grocery list",
      for: "Plan the week's shopping",
      icon: "list",
      steps: ["Lay out the list", "Add and tick items", "Save between visits"],
    });
  });

  it("accepts smart quotes and objects with title or t", () => {
    expect(parsePlan('{“steps”:[{“title”:“Draw the board”},{“t”:“Move the pieces”}]}')).toEqual({ steps: ["Draw the board", "Move the pieces"] });
  });

  it("keeps smart quotes that sit inside proper strings", () => {
    expect(parsePlan('{"steps":["Add a “Total” row","Sort by date"]}')?.steps).toEqual(["Add a “Total” row", "Sort by date"]);
  });

  it("needs at least two usable steps", () => {
    expect(parsePlan('{"steps":["Only one"]}')).toBeNull();
    expect(parsePlan('{"steps":["Same step","same STEP"," ","x"]}')).toBeNull();
    expect(parsePlan('{"name":"No steps"}')).toBeNull();
  });

  it("cuts long strings at a word and drops what does not fit", () => {
    const plan = parsePlan(JSON.stringify({
      name: "A name that is far too long to be the name of a small app",
      for: "A long purpose ".repeat(10),
      steps: ["Write every single part of the screen that shows the list of things", "Keep it", "Three", "Four", "Five", "Six"],
    }));
    expect(plan?.name).toBeUndefined();
    expect(plan?.for?.length).toBeLessThanOrEqual(90);
    expect(plan?.for?.endsWith(" ")).toBe(false);
    expect(plan?.steps).toHaveLength(5);
    expect(plan?.steps[0].length).toBeLessThanOrEqual(48);
    expect(plan?.steps[0]).toBe("Write every single part of the screen that shows");
  });

  it("cleans control characters, angle brackets and backticks", () => {
    expect(parsePlan('{"steps":["<b>Bold</b>\\u0007 step","`Code`  \\n step"]}')?.steps).toEqual(["bBold/b step", "Code step"]);
  });

  it("keeps a known icon, maps an alias and drops the rest", () => {
    expect(cleanPlan({ icon: "calendar", steps: ["One step", "Two steps"] })?.icon).toBe("cal");
    expect(cleanPlan({ icon: "List", steps: ["One step", "Two steps"] })?.icon).toBe("list");
    expect(cleanPlan({ icon: "rocket-ship", steps: ["One step", "Two steps"] })?.icon).toBeUndefined();
    expect(cleanPlan({ icon: "constructor", steps: ["One step", "Two steps"] })?.icon).toBeUndefined();
  });

  it("gives null for junk", () => {
    expect(parsePlan("")).toBeNull();
    expect(parsePlan("not json")).toBeNull();
    expect(parsePlan("{steps: [}")).toBeNull();
    expect(parsePlan("[1,2]")).toBeNull();
    expect(cleanPlan({ steps: [1, null, {}, ["a"]] })).toBeNull();
  });
});

describe("readSteps", () => {
  it("reads the plan only once its line is complete", () => {
    expect(readSteps(PLAN).plan).toBeNull();
    expect(readSteps(`${PLAN}\n`).plan?.steps).toHaveLength(3);
  });

  it("reads a plan line split across chunks", () => {
    const r = stepReader();
    let read = NO_STEPS;
    for (let i = 0; i < PLAN.length; i += 7) read = r.push(PLAN.slice(i, i + 7));
    expect(read.plan).toBeNull();
    expect(read.ink).toBe(0); // a partial plan line is not ink
    read = r.push("\n<!doctype html>\n");
    expect(read.plan?.name).toBe("Grocery list");
    expect(read.at).toBe(-1);
    expect(read.marked).toBe(false);
    expect(read.ink).toBe("<!doctype html>\n".length);
  });

  it("follows markers forward, ignoring backwards and out-of-range ones", () => {
    const r = stepReader();
    r.push(`${PLAN}\n`);
    let read = r.push("@@STEP 1\n<main>\n");
    expect(read).toMatchObject({ at: 0, marked: true, ink: "<main>\n".length });
    read = r.push("<!-- @@STEP 3 -->\n");
    expect(read).toMatchObject({ at: 2, ink: 0 });
    read = r.push("// @@STEP 2\n/* @@STEP 9 */\n@@STEP 0\nx\n");
    expect(read).toMatchObject({ at: 2, ink: 2 });
  });

  it("ignores markers before a plan and a second plan line", () => {
    const r = stepReader();
    expect(r.push("@@STEP 1\nhello\n")).toMatchObject({ at: -1, marked: false, ink: "hello\n".length });
    r.push(`${PLAN}\n`);
    const read = r.push('@@STEPS {"steps":["Other","Plan here"]}\n');
    expect(read.plan?.steps[0]).toBe("Lay out the list");
  });

  it("drops the whole plan when its line is bad, and then ignores markers", () => {
    const read = readSteps('@@STEPS {"steps":["one"]}\n@@STEP 1\nabc\n');
    expect(read).toMatchObject({ plan: null, at: -1, marked: false });
  });

  it("counts ink since the marker, a partial line too unless it may become a marker", () => {
    const r = stepReader();
    r.push(`${PLAN}\n@@STEP 1\n`);
    expect(r.push("abc").ink).toBe(3);
    expect(r.push("def\n@@ST").ink).toBe(7);
    expect(r.push("EP 2").ink).toBe(7);
    expect(r.push("\nxy").ink).toBe(2);
  });

  it("gives the same answer whatever the chunk size", () => {
    const text = `${PLAN}\n<!doctype html>\n@@STEP 1\n<p>a</p>\n@@STEP 2\n<p>bb</p>\n`;
    const whole = readSteps(text);
    for (const size of [1, 3, 11, 64]) {
      const r = stepReader();
      let read = NO_STEPS;
      for (let i = 0; i < text.length; i += size) read = r.push(text.slice(i, i + size));
      expect(read).toEqual(whole);
    }
    expect(whole).toMatchObject({ at: 1, ink: "<p>bb</p>\n".length });
  });

  it("handles CRLF lines", () => {
    expect(readSteps(`${PLAN}\r\n@@STEP 2\r\nab\r\n`)).toMatchObject({ at: 1, marked: true, ink: 4 });
  });
});

describe("stripSteps", () => {
  it("removes every marker shape and leaves the rest alone", () => {
    const reply = [
      PLAN,
      "@@SAY Made a list.",
      "@@APP",
      '{"name":"List"}',
      "@@END",
      "  @@STEP 1  ",
      "<!doctype html>",
      "<!-- @@STEP 2 -->",
      "<style>",
      "/* @@STEP 3 */",
      "</style><script>",
      "// @@STEP 4",
      "@@USES []",
      "</script></html>",
    ].join("\n");
    expect(stripSteps(reply)).toBe(["@@SAY Made a list.", "@@APP", '{"name":"List"}', "@@END", "<!doctype html>", "<style>", "</style><script>", "@@USES []", "</script></html>"].join("\n"));
  });

  it("leaves a reply without markers untouched", () => {
    const reply = "<p>@@STEPPING stones</p>\nStep 1 is fine\n";
    expect(stripSteps(reply)).toBe(reply);
  });

  it("keeps CRLF on the lines it keeps", () => {
    expect(stripSteps("a\r\n@@STEP 1\r\nb\r\n")).toBe("a\r\nb\r\n");
  });
});

describe("the asks", () => {
  it("say where the lines go", () => {
    expect(STEPS_ASK_NEW).toContain("@@STEPS {");
    expect(STEPS_ASK_NEW).toContain('"name"');
    expect(STEPS_ASK_NEW).toContain("@@STEP 1");
    expect(STEPS_ASK_CHANGE).not.toContain('"name"');
    expect(STEPS_ASK_CHANGE).toContain("never inside SEARCH or REPLACE");
    for (const ask of [STEPS_ASK_NEW, STEPS_ASK_CHANGE]) expect(ask).toContain("person's language");
  });
});

describe("pressRows", () => {
  const planned = (text: string) => readSteps(`${PLAN}\n${text}`);

  it("falls back to the three steps a build has always shown", () => {
    for (const [step, states] of [
      [undefined, ["now", "todo", "todo"]],
      ["reading", ["now", "todo", "todo"]],
      ["writing", ["done", "now", "todo"]],
      ["checking", ["done", "done", "now"]],
      ["fixing", ["done", "done", "now"]],
    ] as const) {
      const view = pressRows(readSteps("no plan here\n"), step);
      expect(view.planned).toBe(false);
      expect(view.rows.map((r) => r.label)).toEqual(BUILD_STEPS.map((s) => s.label));
      expect(view.rows.map((r) => r.state)).toEqual(states);
    }
    expect(pressRows(undefined, "writing").rows.map((r) => r.state)).toEqual(["done", "now", "todo"]);
  });

  it("waits before writing", () => {
    const view = pressRows(planned(""), "reading");
    expect(view.rows.map((r) => r.state)).toEqual(["todo", "todo", "todo", "todo"]);
    expect(view.counter).toBeUndefined();
  });

  it("shows the steps written together until a marker comes", () => {
    const view = pressRows(planned("<html>\n"), "writing");
    expect(view.planned).toBe(true);
    expect(view.rows.map((r) => r.state)).toEqual(["together", "together", "together", "todo"]);
    expect(view.rows.at(-1)).toEqual({ label: "Try it out", state: "todo", mine: true });
    expect(view.counter).toBeUndefined();
    expect(pressLine(view)).toBe("Steps 1 to 3, written together");
  });

  it("moves one step at a time with the markers", () => {
    const view = pressRows(planned("@@STEP 1\na\n@@STEP 2\nb\n"), "writing");
    expect(view.rows.map((r) => r.state)).toEqual(["done", "now", "todo", "todo"]);
    expect(view.counter).toEqual({ at: 2, of: 4 });
    expect(pressLine(view)).toBe("Step 2 of 4: Add and tick items");
  });

  it("gives Try it out to the engine", () => {
    for (const step of ["checking", "fixing"] as const) {
      const view = pressRows(planned("@@STEP 1\n"), step);
      expect(view.rows.map((r) => r.state)).toEqual(["done", "done", "done", "now"]);
      expect(pressLine(view)).toBe("Step 4 of 4: Try it out");
    }
  });
});

describe("inkLines", () => {
  it("adds a line per 600 characters, at most 5", () => {
    expect(inkLines(0)).toBe(0);
    expect(inkLines(1)).toBe(1);
    expect(inkLines(600)).toBe(2);
    expect(inkLines(100_000)).toBe(5);
  });
});
