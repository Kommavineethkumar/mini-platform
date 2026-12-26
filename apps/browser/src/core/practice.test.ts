import { describe, expect, it } from "vitest";
import { validateRecipe, resolveInputs, renderDeep } from "../../../recipes/src/core";
import { refByLabel, type SnapNode } from "./automation";
import { pageAddress, practicePage, practiceProblem, PRACTICE_LIMITS, pressAsks, recipeOf, stepLine, tryAction, withStep, type Part, type Step } from "./practice";

const N = (role: string, name: string, extra: Partial<SnapNode> = {}): SnapNode => ({ ref: `e${name}`, role, name, ...extra });
const page = practicePage({ url: "https://www.desk.example/tickets/new?session=abc#top", title: "New ticket", nodes: [
  N("heading", "New ticket"), N("textbox", "Subject", { value: "what I typed" }), N("textbox", "", { ref: "e9", placeholder: "Details" }), N("combobox", "Priority", { value: "Low" }),
  N("textbox", "Password"), N("button", "Create\n ticket"), N("button", "Delete"), N("button", "Delete", { ref: "e8" }), N("button", "Off", { disabled: true }), N("generic", "words"), N("button", ""), N("link", "All tickets", { href: "https://desk.example/?secret=1" }),
] });
const part = (name: string) => page.parts.find((p) => p.name === name) as Part;
const build = (...uses: [string, string?][]) => uses.reduce<Step[]>((all, [name, text]) => withStep(all, part(name), text), []);

describe("the copy", () => {
  it("keeps what parts are called and nothing the person typed, chose or could follow", () => {
    expect(page.site).toBe("desk.example");
    expect(page.parts.map((p) => `${p.kind}: ${p.name}`)).toEqual(["heading: New ticket", "field: Subject", "field: Details", "choice: Priority", "field: Password", "button: Create ticket", "button: Delete", "button: Delete", "link: All tickets"]);
    expect(JSON.stringify(page.parts)).not.toMatch(/what I typed|Low|secret/);
  });

  it("says which parts can't be used, and why", () => {
    expect(part("Password").blocked).toBe("Mini never fills in a password field.");
    expect(part("Delete").blocked).toContain("2 of these with the same name");
    expect(build(["Password", "x"], ["Delete"], ["New ticket"])).toEqual([]);
  });

  it("stops at its limit and says how much is left out", () => {
    const long = practicePage({ url: "https://a.example/", title: "", nodes: Array.from({ length: 100 }, (_, i) => N("button", `B${i}`)) });
    expect([long.parts.length, long.more]).toEqual([PRACTICE_LIMITS.parts, 20]);
  });
});

describe("building an action", () => {
  it("turns what is used into steps, one per field however often it is typed in", () => {
    const steps = build(["Subject", "H"], ["Subject", "Hello"], ["Priority", "High"], ["Create ticket"]);
    expect(steps.map(stepLine)).toEqual(["Fill in Subject with “Hello”", "Choose “High” in Priority", "Press Create ticket"]);
    expect(withStep(steps, part("Subject"), "")).toHaveLength(2); // emptied: the step goes
  });

  it("asks before a press unless its words only look around", () => {
    const press = (name: string, kind: Part["kind"] = "button", role = "button") => pressAsks({ kind, role, name });
    for (const n of ["Create ticket", "Delete", "Send", "Pay now", "OK", "Opening hours form: submit"]) expect(press(n), n).toBe(true);
    for (const n of ["Search", "Next page", "Show more", "Filter"]) expect(press(n), n).toBe(false);
    expect(press("Inbox", "link", "link")).toBe(false);
  });

  it("has a limit and says what is missing before it can be saved", () => {
    expect(Array.from({ length: 20 }).reduce<Step[]>((all) => withStep(all, part("Create ticket")), [])).toHaveLength(PRACTICE_LIMITS.steps);
    expect(practiceProblem("", [])).toContain("add a step");
    expect(practiceProblem(" ", build(["Create ticket"]))).toBe("Give it a name.");
    expect(practiceProblem("Go", build(["Create ticket"]))).toBeNull();
  });
});

describe("how the site might answer", () => {
  const steps = build(["Subject", "Hello"], ["Create ticket"]);
  it("goes as the person says", () => {
    expect(tryAction(page, steps, { kind: "works", says: "Ticket 12 created" })).toMatchObject({ ok: true, result: "It hands back what the page says: “Ticket 12 created”" });
    expect(tryAction(page, steps, { kind: "refuses", says: "Too many tickets" })).toMatchObject({ ok: false });
    expect(tryAction(page, steps, { kind: "refuses", says: "Too many tickets" }).result).toContain("Too many tickets");
  });
  it("stops at the first step on a sign-in page", () => {
    const t = tryAction(page, steps, { kind: "signin", says: "" });
    expect(t.steps.map((s) => s.state)).toEqual(["stopped", "skipped"]);
    expect(t.result).toContain("never types a password");
  });
});

describe("the recipe", () => {
  it("is one Recipes accepts, opens the page without its query, and asks before the press", () => {
    const steps = build(["Subject", "Hello"], ["Priority", "High"], ["Create ticket"]).map((s) => (s.name === "Priority" ? { ...s, ask: false } : s));
    const r = validateRecipe(recipeOf(page, " New ticket ", steps));
    expect(r.title).toBe("New ticket");
    expect(r.inputs).toEqual([{ name: "subject", label: "Subject", type: "text", required: true, placeholder: "Hello" }]);
    expect(r.steps.map(({ action, input, ask }) => ({ action, input, ask }))).toEqual([
      { action: "browser.navigate.v1", input: { url: "https://www.desk.example/tickets/new" }, ask: undefined },
      { action: "browser.fill.v1", input: { label: "Subject", role: "textbox", text: "{{subject}}" }, ask: undefined },
      { action: "browser.select.v1", input: { label: "Priority", role: "combobox", values: ["High"] }, ask: undefined },
      { action: "browser.click.v1", input: { label: "Create ticket", role: "button" }, ask: true },
      { action: "browser.read.v1", input: {}, ask: undefined },
    ]);
  });

  it("puts back a text with template signs as it was written", () => {
    const r = validateRecipe(recipeOf(page, "T", build(["Subject", "a {{today}} b"]).map((s) => ({ ...s, ask: false }))));
    const vars = resolveInputs(r, {});
    expect(renderDeep(r.steps[1]?.input, vars)).toMatchObject({ text: "a {{today}} b" });
  });

  it("fits Recipes' limits at its fullest", () => {
    const many = practicePage({ url: "https://a.example/", title: "", nodes: Array.from({ length: 8 }, (_, i) => N("textbox", `Field name ${i % 2 ? "é" : ""}`.trim() + "!".repeat(i))) });
    const steps = many.parts.reduce<Step[]>((all, p) => withStep(all, p, "x"), []);
    expect(steps).toHaveLength(8);
    expect(validateRecipe(recipeOf(many, "Full", steps)).inputs).toHaveLength(8);
    expect(practiceProblem("Full", steps)).toBeNull();
  });

  it("keeps an address readable", () => { expect(pageAddress("https://a.example/x/?q=1#k")).toBe("https://a.example/x/"); });
});

describe("finding a part again by its name", () => {
  const nodes = [N("button", "Save"), N("textbox", "", { ref: "p1", placeholder: "Search  mail" }), N("heading", "Save", { ref: "h1" }), N("button", "Go"), N("button", "Go", { ref: "g2" })];
  it("needs exactly one", () => {
    expect(refByLabel(nodes, " Save ")).toEqual({ ref: "eSave" }); // a heading is not something to press
    expect(refByLabel(nodes, "Search mail", "textbox")).toEqual({ ref: "p1" });
    expect(refByLabel(nodes, "Go")).toEqual({ found: 2 });
    expect(refByLabel(nodes, "Save", "textbox")).toEqual({ found: 0 });
  });
});
