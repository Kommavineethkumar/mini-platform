// @vitest-environment happy-dom
// Flows AGT-03 (the composer's "Add to this message" menu and its "N attached · about X tokens" line) and AGT-30
// (the "/" list's All / Mine / Team chips, each skill's source, and "Save last run as skill…").
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachmentTokens, contextItems } from "../src/core/context-review";
import type { ContextAttachment, Run, SkillInfo } from "../src/core/types";
import { attachedLine, hasTeamSkills, lastRunTitle, savableLastRun, skillSource, slashSkillFilter } from "../src/ui/composerAdd";
import { Composer } from "../src/ui/parts";
import { slashSuggestions } from "../src/core/skills";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); vi.restoreAllMocks(); });

const MINE: SkillInfo = { id: "profile:summarise", name: "summarise", description: "Short summary of a selection", source: "profile" };
const APP: SkillInfo = { id: "app:dev.mini.notes:note-check", name: "note-check", description: "Check a note", source: "app:dev.mini.notes" };
const TEAM: SkillInfo = { id: "team:halden:month-end", name: "month-end", description: "Month-end close", source: "team:halden", scope: "org", version: 2 };
const SHADOWED: SkillInfo = { id: "team:halden:summarise", name: "summarise", description: "Team summary", source: "team:halden", shadowed: true };

const run = (o: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "a", title: "Q3 invoices vs budget", prompt: "Compare the Q3 invoices with the budgets", status: "done", steps: [], startedAt: 1, ...o }) as Run;

const sources = [
  { kind: "page", label: "This page", icon: "doc", action: "browser.read.v1" },
  { kind: "file", label: "File", icon: "file", action: "files.read.v1", needsPath: true },
  { kind: "image", label: "Browser screenshot", icon: "window", action: "browser.screenshot.v1" },
];

function stub(o: { sources?: typeof sources; saveRecipe?: (r: Run) => Promise<unknown> } = {}) {
  const toasts: string[] = [];
  const c = {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => o.sources ?? sources, contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {},
    attach: vi.fn(async () => {}), set: vi.fn(), saveRecipe: vi.fn(o.saveRecipe ?? (async (r: Run) => ({ where: "recipes", title: r.title, recipeId: "rcp_1" }))),
    mini: { ui: { toast: (t: string) => toasts.push(t) } },
  };
  return { c, toasts };
}

const base = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", runs: {}, ...o });

async function show(c: unknown, s: unknown) { await act(async () => { render(<Composer c={c as never} s={s as never} />, root); }); }
const buttons = () => [...root.querySelectorAll("button")];
const btnStarting = (t: string) => buttons().find((b) => b.textContent?.trim().startsWith(t));
/** The element, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
const el = <E extends Element = HTMLElement>(sel: string) => must(root.querySelector<E>(sel), sel);
const press = (t: string) => must(btnStarting(t), t).click();
const down = (e: Element) => e.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
async function type(v: string) {
  const ta = el<HTMLTextAreaElement>("textarea");
  await act(() => { ta.value = v; ta.dispatchEvent(new Event("input", { bubbles: true })); });
  return ta;
}
const key = async (ta: HTMLTextAreaElement, k: string) => { await act(() => { ta.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); };

describe("AGT-03 · the attached line uses the context review's token sizing", () => {
  const atts: ContextAttachment[] = [
    { kind: "file", label: "q3-invoices.csv", text: "vendor,amount\n".repeat(400) },
    { kind: "page", label: "Vendor budgets", text: "Budgets for each vendor. ".repeat(200) },
  ];

  it("counts what is attached and sums the same estimate each review item carries", async () => {
    const items = await contextItems({ scope: { workspaceId: "w" } as never, attachments: atts });
    const reviewed = items.reduce((n, x) => n + (x.tokens ?? 0), 0);
    expect(atts.reduce((n, a) => n + attachmentTokens(a), 0)).toBe(reviewed);
    expect(attachedLine(atts)).toMatch(/^2 attached · about [\d.]+k? tokens$/);
    expect(attachedLine([])).toBe("");
  });

  it("shows the line under the composer only while something is attached", async () => {
    const { c } = stub();
    await show(c, base({ attachments: atts }));
    const line = el(".ag-attached-total");
    expect(line.textContent).toBe(attachedLine(atts));
    expect(line.getAttribute("title")).toContain("Estimated");
    await show(c, base());
    expect(root.querySelector(".ag-attached-total")).toBeNull();
  });
});

describe("AGT-03 · Add to this message", () => {
  it("has three rows, each opening what today's controls do", async () => {
    const { c } = stub();
    await show(c, base());
    await act(() => { press("Add"); });
    const menu = el('[role="menu"]');
    expect(menu.getAttribute("aria-label")).toBe("Add to this message");
    expect(menu.querySelector(".menu-head")?.textContent).toBe("Add to this message");
    expect([...menu.querySelectorAll(".mrow .l")].map((x) => x.textContent)).toEqual(["Attach files…", "Add context", "Add an image"]);

    // Attach files…: the path form, then the file reader with that path.
    await act(() => { press("Attach files…"); });
    const input = el<HTMLInputElement>('input[aria-label="File path"]');
    expect(document.activeElement).toBe(input);
    await act(() => { input.value = "~/notes/plan.md"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { must(input.form, "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(c.attach).toHaveBeenLastCalledWith(sources[1], "~/notes/plan.md");
    expect(root.querySelector('[role="menu"]')).toBeNull();

    // Add context: what the apps can read, and the @ and / helpers.
    await act(() => { press("Add"); });
    await act(() => { press("Add context"); });
    expect(el('[role="menu"] .menu-head').textContent).toBe("Add context");
    expect(btnStarting("Mention a bot or skill")).toBeTruthy();
    expect(btnStarting("Commands and templates")).toBeTruthy();
    expect(btnStarting("Browser screenshot")).toBeUndefined();
    await act(() => { press("This page"); });
    expect(c.attach).toHaveBeenLastCalledWith(sources[0]);

    // Back returns to the three rows.
    await act(() => { press("Add"); });
    await act(() => { press("Add an image"); });
    expect(btnStarting("Image or screenshot…")).toBeTruthy();
    await act(() => { press("Back"); });
    expect(btnStarting("Attach files…")).toBeTruthy();
  });

  it("without a file reader or a screenshot, leaves Attach files out and opens the image picker at once", async () => {
    const { c } = stub({ sources: sources.slice(0, 1) });
    await show(c, base());
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    await act(() => { press("Add"); });
    expect([...root.querySelectorAll('[role="menu"] .mrow .l')].map((x) => x.textContent)).toEqual(["Add context", "Add an image"]);
    await act(() => { press("Add an image"); });
    expect(click).toHaveBeenCalled();
    expect(root.querySelector('[role="menu"]')).toBeNull();
  });
});

describe("AGT-30 · the / list", () => {
  it("filters skills by Mine and Team and labels each skill's source", () => {
    const skills = [MINE, APP, TEAM, SHADOWED];
    const all = slashSuggestions("/", skills, [], 40);
    expect(hasTeamSkills(skills)).toBe(true);
    expect(hasTeamSkills([MINE, APP, SHADOWED])).toBe(false);
    expect(slashSkillFilter(all, skills, "all")).toBe(all);
    expect(slashSkillFilter(all, skills, "mine").map((x) => x.name)).toEqual(["summarise", "note-check"]);
    expect(slashSkillFilter(all, skills, "team").map((x) => x.name)).toEqual(["month-end"]);
    expect(skillSource("month-end", skills)).toBe("from your team (halden)");
    expect(skillSource("summarise", skills)).toBe("from your skills folder");
    expect(skillSource("note-check", skills)).toBe("from the app dev.mini.notes");
  });

  it("shows All / Mine / Team only when team skills exist, and each row's source", async () => {
    const { c } = stub();
    await show(c, base({ skills: [MINE, TEAM] }));
    await type("/");
    const chips = [...root.querySelectorAll('.ag-slash-filter button')];
    expect(chips.map((b) => b.textContent)).toEqual(["All", "Mine", "Team"]);
    expect(chips[0]?.getAttribute("aria-pressed")).toBe("true");
    const skillRows = () => [...root.querySelectorAll('[role="group"][aria-label="Skills"] .mrow')].map((b) => b.textContent);
    expect(skillRows()).toEqual(["/summariseShort summary of a selection · from your skills folder", "/month-endMonth-end close · from your team (halden)"]);
    await act(() => { down(must(chips[2], "Team chip")); });
    expect(skillRows()).toEqual(["/month-endMonth-end close · from your team (halden)"]);
    expect(root.querySelector('[role="group"][aria-label="Commands"]')).toBeNull();
    await show(c, base({ skills: [MINE] }));
    await type("/");
    expect(root.querySelector(".ag-slash-filter")).toBeNull();
  });

  it("offers Save last run as skill… for a finished last run, and does the run view's save", async () => {
    const { c, toasts } = stub();
    const last = run();
    await show(c, base({ conv: { id: "a", lastRunId: "r1" }, runs: { r1: last } }));
    const ta = await type("/");
    const row = el(".ag-slash-save");
    expect(row.textContent).toContain("Save last run as skill…");
    expect(row.textContent).toContain(lastRunTitle(last));
    await act(async () => { down(row); });
    expect(c.saveRecipe).toHaveBeenCalledWith(last);
    expect(toasts).toEqual(["Saved “Q3 invoices vs budget” to Recipes"]);
    expect(ta.value).toBe("");

    // From the keyboard: ArrowUp from the first row wraps onto the save row; Enter saves.
    await type("/");
    await key(ta, "ArrowUp");
    expect(el(".ag-slash-save").getAttribute("aria-selected")).toBe("true");
    await act(async () => { await key(ta, "Enter"); });
    expect(c.saveRecipe).toHaveBeenCalledTimes(2);
  });

  it("leaves the save row out with no last run, a live one, or a name that is not save", async () => {
    const { c } = stub();
    await show(c, base());
    await type("/");
    expect(root.querySelector(".ag-slash-save")).toBeNull();
    await show(c, base({ conv: { id: "a", lastRunId: "r1" }, runs: { r1: run({ status: "running" }) } }));
    await type("/");
    expect(root.querySelector(".ag-slash-save")).toBeNull();
    await show(c, base({ conv: { id: "a", lastRunId: "r1" }, runs: { r1: run() } }));
    await type("/sum");
    expect(root.querySelector(".ag-slash-save")).toBeNull();
    await type("/sa");
    expect(root.querySelector(".ag-slash-save")).not.toBeNull();
    expect(savableLastRun({ conv: { lastRunId: "r1" }, runs: { r1: run({ prompt: "" }) } })).toBeUndefined();
  });

  it("says why a save failed", async () => {
    const { c } = stub({ saveRecipe: async () => { throw new Error("Recipes is busy"); } });
    await show(c, base({ conv: { id: "a", lastRunId: "r1" }, runs: { r1: run() } }));
    await type("/");
    await act(async () => { down(el(".ag-slash-save")); });
    expect(c.set).toHaveBeenCalledWith({ error: "Could not save the recipe: Recipes is busy" });
  });
});
