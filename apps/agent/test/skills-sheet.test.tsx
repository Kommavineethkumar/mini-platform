// @vitest-environment happy-dom
// The Skills sheet (the shell's "Browse skills", the Agent's ⌘K): what it lists, and Try: a new chat, `/name` sent, the page
// being viewed attached only when the box is ticked, and a failed page read that sends nothing and keeps the sheet.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SkillInfo } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { SkillsSheet } from "../src/ui/SkillsSheet";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const SKILLS: SkillInfo[] = [
  { id: "profile:triage", name: "triage", description: "Sort the inbox\nby what needs you", source: "profile" },
  { id: "app:dev.mini.notes:summarize", name: "summarize", description: "Summarize a note", source: "app:dev.mini.notes" },
  { id: "app:dev.mini.other:triage", name: "triage", description: "Shadowed copy", source: "app:dev.mini.other", shadowed: true },
];

const TABS = { tabs: [{ id: "t1", title: "Release notes", url: "https://a.test/r", active: true }, { id: "t2", title: "Other", url: "https://b.test/" }] };

function controller(tabs: unknown = TABS) {
  const mini = {
    context: { workspace: "local:w" }, settings: {}, on: () => () => {},
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    model: { models: async () => [] },
    cap: async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: [] } : c === "actions.invoke" && op === "skills" ? { skills: SKILLS } : {}),
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {}, toast() {} },
    invoke: async () => ({ status: "ok", output: tabs }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" } } as never);
  // The Browser's tab list and page read are offered as actions the composer can use.
  c.set({ actions: [{ id: "browser.tabs.list.v1", sideEffect: "none" }, { id: "browser.page.read.v1", sideEffect: "none" }] as never });
  vi.spyOn(c, "attachSources").mockReturnValue([{ kind: "page", action: "browser.page.read.v1" }] as never);
  return c;
}

const show = async (c: Controller) => {
  await act(async () => { render(<SkillsSheet c={c} s={c.state} />, root); });
};
const rerender = async (c: Controller) => { await act(async () => { render(<SkillsSheet c={c} s={c.state} />, root); }); };
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const tryButton = (name: string) => buttons().find((b) => b.getAttribute("aria-label") === `Try /${name}`);

describe("opening the sheet", () => {
  it("lists the skills / lists, each with its one-line description, where it comes from and a Try button", async () => {
    const c = controller();
    await c.openSkills();
    await show(c);
    expect(root.textContent).toContain("Pick one to try. It starts a new chat.");
    expect(root.textContent).toContain("/triage");
    expect(root.textContent).toContain("Sort the inbox by what needs you");
    expect(root.textContent).toContain("From your skills folder");
    expect(root.textContent).not.toContain("Shadowed copy");
    expect(tryButton("triage")).toBeTruthy();
    expect(tryButton("summarize")).toBeTruthy();
  });

  it("offers the viewed page, ticked, only when a page tab is open", async () => {
    const c = controller();
    await c.openSkills();
    expect(c.state.skillsSheet).toMatchObject({ open: true, loading: false, usePage: true, page: { id: "t1", title: "Release notes" } });
    await show(c);
    expect(root.textContent).toContain("Use the page I'm viewing: “Release notes”");
    expect(root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);

    const none = controller({ tabs: [] });
    await none.openSkills();
    expect(none.state.skillsSheet.page).toBeUndefined();
    await show(none);
    expect(root.textContent).not.toContain("the page I'm viewing");
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it("says there are no skills yet, in plain words", async () => {
    const c = controller();
    c.set({ skillsSheet: { open: true, loading: false, usePage: true }, skills: [] });
    vi.spyOn(c, "loadSkills").mockResolvedValue(undefined);
    await show(c);
    expect(root.textContent).toContain("No skills yet");
    expect(root.textContent).toContain("Put a folder with a SKILL.md in your skills folder, or ask the Agent to save one.");
  });

  it("closes without sending anything", async () => {
    const c = controller();
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await c.openSkills();
    c.closeSkills();
    expect(c.state.skillsSheet.open).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("a long list", () => {
  const many: SkillInfo[] = Array.from({ length: 11 }, (_, i) => ({ id: `profile:s${i}`, name: `skill-${i}`, description: i === 10 ? "needle" : "plain", source: "profile" }));

  it("shows eight at first with Show all, and a filter field", async () => {
    const c = controller();
    c.set({ skills: many, skillsSheet: { open: true, loading: false, usePage: true } });
    await show(c);
    expect(buttons().filter((b) => b.getAttribute("aria-label")?.startsWith("Try /")).length).toBe(8);
    const all = buttons().find((b) => b.textContent === "Show all 11");
    expect(all).toBeTruthy();
    await act(async () => { all?.click(); });
    expect(buttons().filter((b) => b.getAttribute("aria-label")?.startsWith("Try /")).length).toBe(11);
    expect(root.querySelector("input[type=text], input:not([type])")).toBeTruthy();
  });

  it("has no filter field for eight or fewer", async () => {
    const c = controller();
    c.set({ skills: many.slice(0, 8), skillsSheet: { open: true, loading: false, usePage: true } });
    await show(c);
    expect(root.textContent).not.toContain("Show all");
    expect(root.querySelector("input[type=text], input:not([type])")).toBeNull();
  });
});

describe("Try", () => {
  it("starts a new chat and sends /name with the viewed page attached, then closes the sheet", async () => {
    const c = controller();
    await c.openSkills();
    const nc = vi.spyOn(c, "newChat");
    const page = vi.spyOn(c, "sendPage").mockResolvedValue(true);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await c.trySkill("summarize");
    expect(nc).toHaveBeenCalledTimes(1);
    expect(page).toHaveBeenCalledWith({ id: "t1", title: "Release notes" }, { text: "/summarize" });
    expect(send).not.toHaveBeenCalled();
    expect(c.state.skillsSheet.open).toBe(false);
  });

  it("sends /name alone when the page box is unticked or there is no page", async () => {
    const c = controller();
    await c.openSkills();
    c.setSkillsPage(false);
    const page = vi.spyOn(c, "sendPage").mockResolvedValue(true);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await c.trySkill("summarize");
    expect(send).toHaveBeenCalledWith("/summarize");
    expect(page).not.toHaveBeenCalled();
    expect(c.state.skillsSheet.open).toBe(false);

    const bare = controller({ tabs: [] });
    await bare.openSkills();
    const bareSend = vi.spyOn(bare, "send").mockResolvedValue(true);
    await bare.trySkill("triage");
    expect(bareSend).toHaveBeenCalledWith("/triage");
  });

  it("keeps the sheet open and shows why when nothing was sent (a page that could not be read)", async () => {
    const c = controller();
    await c.openSkills();
    vi.spyOn(c, "sendPage").mockImplementation(async () => { c.set({ error: "Could not read “Release notes”: it was closed." }); return undefined; });
    await c.trySkill("summarize");
    expect(c.state.skillsSheet).toMatchObject({ open: true, trying: undefined, error: "Could not read “Release notes”: it was closed." });
    await show(c);
    expect(root.textContent).toContain("Could not read “Release notes”: it was closed.");
    expect(tryButton("summarize")?.disabled).toBe(false);
  });

  it("says Could not start when the send gave no reason", async () => {
    const c = controller();
    await c.openSkills();
    c.setSkillsPage(false);
    vi.spyOn(c, "send").mockResolvedValue(false);
    await c.trySkill("triage");
    expect(c.state.skillsSheet).toMatchObject({ open: true, trying: undefined, error: "Could not start /triage." });
  });

  it("ignores a second press while one is starting", async () => {
    const c = controller();
    await c.openSkills();
    c.setSkillsPage(false);
    let release: (v: boolean) => void = () => {};
    const send = vi.spyOn(c, "send").mockImplementation(() => new Promise<boolean>((r) => { release = r; }));
    const first = c.trySkill("triage");
    await Promise.resolve();
    await c.trySkill("triage");
    await c.trySkill("summarize");
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    release(true);
    await first;
    expect(send).toHaveBeenCalledTimes(1);
    expect(c.state.skillsSheet.open).toBe(false);
  });

  it("does not send a skill that is gone, and says so", async () => {
    const c = controller();
    await c.openSkills();
    c.set({ skills: [] });
    vi.spyOn(c, "loadSkills").mockResolvedValue(undefined);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await c.trySkill("triage");
    expect(send).not.toHaveBeenCalled();
    expect(c.state.skillsSheet).toMatchObject({ open: true, error: "That skill is no longer available." });
  });

  it("does not send a skill the new chat does not have, and says so", async () => {
    const c = controller();
    await c.openSkills();
    c.setSkillsPage(false);
    vi.spyOn(c, "loadSkills").mockImplementation(async () => { c.set({ skills: [] }); });
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await c.trySkill("triage");
    expect(send).not.toHaveBeenCalled();
    expect(c.state.skillsSheet).toMatchObject({ open: true, trying: undefined, error: "/triage is not available in a new chat." });
  });

  it("the Try button on a row starts that skill", async () => {
    const c = controller();
    await c.openSkills();
    const spy = vi.spyOn(c, "trySkill").mockResolvedValue(undefined);
    await rerender(c);
    await act(async () => { tryButton("summarize")?.click(); });
    expect(spy).toHaveBeenCalledWith("summarize");
  });
});
