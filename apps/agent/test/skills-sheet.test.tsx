// @vitest-environment happy-dom
// The Skills sheet (the shell's "Browse skills", the Agent's ⌘K): what it lists, and Try: a new chat, `/name` sent, the page
// being viewed attached only when the box is ticked, and a failed page read that sends nothing and keeps the sheet.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentSession } from "../src/core/session";
import type { SkillInfo } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";
import { SkillsSheet } from "../src/ui/SkillsSheet";
import { skillWords } from "../src/ui/SkillKeep";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const SKILLS: SkillInfo[] = [
  { id: "profile:triage", name: "triage", description: "Sort the inbox\nby what needs you", source: "profile" },
  { id: "app:dev.mini.notes:summarize", name: "summarize", description: "Summarize a note", source: "app:dev.mini.notes", bundled: true },
  { id: "app:dev.mini.other:triage", name: "triage", description: "Shadowed copy", source: "app:dev.mini.other", bundled: true, shadowed: true },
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
  vi.spyOn(c, "attachSources").mockReturnValue([{ kind: "page", label: "Page", action: "browser.page.read.v1" }] as never);
  return c;
}

const show = async (c: Controller) => {
  await act(async () => { render(<SkillsSheet c={c} s={c.state} />, root); });
};
const rerender = async (c: Controller) => { await act(async () => { render(<SkillsSheet c={c} s={c.state} />, root); }); };
const settle = async (c: Controller) => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); await rerender(c); };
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
    // The name reads as words; what a person types stands under it.
    expect([...root.querySelectorAll(".skill-name")].map((n) => n.textContent)).toContain("Triage");
    expect(skillWords("recap-my-browsing")).toBe("Recap my browsing");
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
    expect(root.textContent).toContain("Skills are saved in your personal workspace.");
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
    const filter = root.querySelector<HTMLInputElement>("input[type=text], input:not([type])");
    expect(filter).toBeTruthy();
    await act(async () => { if (filter) { filter.value = "needle"; filter.dispatchEvent(new Event("input", { bubbles: true })); } });
    expect([...root.querySelectorAll('[role="status"]')].map((x) => x.textContent)).toContain("1 skill found");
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

describe("a skill with details to fill in", () => {
  const BODY = "## Steps\n- Draft the report\n- Send it to {{client}}";
  /** A chat that could send: a model, and a skill whose text asks for a value. `sent` is what reached the session. */
  function ready() {
    const c = controller();
    c.set({ models: [{ id: "m", provider: "p", name: "M" }] as never, modelsLoaded: true, model: "p::m" });
    const platform = (c as unknown as { platform: { readSkill: unknown } }).platform;
    platform.readSkill = async (id: string) => ({ ...(SKILLS.find((k) => k.id === id) as SkillInfo), body: BODY });
    const run = vi.spyOn(AgentSession.prototype, "send").mockResolvedValue(true as never);
    return { c, run };
  }
  afterEach(() => { vi.restoreAllMocks(); });

  it("Try asks for them over the new chat's message box, and nothing starts", async () => {
    const { c, run } = ready();
    await c.openSkills();
    c.setSkillsPage(false);
    await c.trySkill("triage");
    expect(run).not.toHaveBeenCalled();
    expect(c.state.skillAsk).toMatchObject({ name: "triage", inputs: [{ name: "client", label: "Client" }] });
    expect(c.state.prefill).toMatchObject({ text: "/triage", skill: "triage" });
    expect(c.state.skillsSheet.open).toBe(false);
    expect(c.state.error).toBeFalsy();
  });

  it("keeps the page it was tried on as a chip until it starts", async () => {
    const { c, run } = ready();
    await c.openSkills();
    vi.spyOn(c as unknown as { tabChip: () => unknown }, "tabChip").mockReturnValue({ kind: "page", label: "Release notes", text: "Notes" });
    await c.trySkill("triage");
    expect(run).not.toHaveBeenCalled();
    expect(c.state.attachments).toEqual([{ kind: "page", label: "Release notes", text: "Notes" }]);
    expect(c.state.skillAsk?.name).toBe("triage");
    expect(c.state.skillsSheet.open).toBe(false);
  });

  it("asks when the shell's bar runs it by its whole name too", async () => {
    const { c, run } = ready();
    await c.loadSkills();
    expect(await c.runSkillFromPalette("triage", true)).toEqual({ ok: true, ran: true });
    await vi.waitFor(() => expect(c.state.skillAsk?.name).toBe("triage"));
    expect(run).not.toHaveBeenCalled();
  });

  it("starts once with the values in its text", async () => {
    const { c, run } = ready();
    await c.loadSkills();
    await c.send("/triage", { skillValues: { client: "Acme" } });
    expect(run).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(run.mock.calls[0]?.[1])).toContain("Send it to Acme");
  });

  it("shows the card in the message box, with the first detail ready to type", async () => {
    const { c } = ready();
    await c.loadSkills();
    await act(async () => { render(<Composer c={c} s={c.state} />, root); });
    await c.send("/triage");
    await act(async () => { render(<Composer c={c} s={c.state} />, root); await new Promise((r) => setTimeout(r, 30)); });
    await act(async () => { render(<Composer c={c} s={c.state} />, root); await new Promise((r) => setTimeout(r, 30)); });
    expect(root.textContent).toContain("What should /triage use?");
    expect((document.activeElement as HTMLInputElement).name).toBe("client");
  });
});

describe("changing a skill", () => {
  const LIST: SkillInfo[] = [
    { id: "profile:triage", name: "triage", description: "Sorts the inbox", source: "profile" },
    { id: "app:dev.mini.agent:weekly", name: "weekly", description: "Weekly digest", source: "app:dev.mini.agent", bundled: true },
    { id: "profile:recap", name: "recap", description: "My recap", source: "profile" },
    { id: "app:dev.mini.agent:recap", name: "recap", description: "Original recap", source: "app:dev.mini.agent", bundled: true, shadowed: true },
    { id: "app:dev.mini.canvas:diagram", name: "diagram", description: "Draw a diagram", source: "app:dev.mini.canvas", bundled: true },
    { id: "team:acme:style", name: "style", description: "House style", source: "team:acme" },
  ];

  function editable(canSave = true) {
    const writes: { op: string; arg: Record<string, string> }[] = [];
    const mini = {
      context: { workspace: "local:w" }, settings: {}, on: () => () => {},
      kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      model: { models: async () => [] },
      cap: async (c: string, op: string, arg: Record<string, string>) => {
        if (c === "skills.write" && op === "check") return canSave ? { ok: true } : Promise.reject(Object.assign(new Error("no"), { code: "capability_not_granted" }));
        if (c === "skills.write") { writes.push({ op, arg }); return op === "reset" ? { name: arg.name, reset: true } : { id: `profile:${arg.name}`, name: arg.name, copied: false }; }
        if (c === "actions.invoke" && op === "skills") return { skills: LIST };
        if (c === "actions.invoke" && op === "skill") { const k = LIST.find((s) => s.id === arg.id); return k ? { ...k, body: `1. Steps of ${k.name}.` } : null; }
        return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
      },
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView() {}, toast() {} },
      invoke: async () => ({ status: "ok", output: { tabs: [] } }),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" } } as never);
    return { c, writes };
  }
  const named = (label: string) => buttons().find((b) => b.getAttribute("aria-label") === label);
  const box = <T extends HTMLElement>(label: string): T => {
    const el = root.querySelector<T>(`[aria-label="${label}"]`);
    if (!el) throw new Error(`no ${label}`);
    return el;
  };
  const press = (b: HTMLButtonElement | undefined) => act(async () => { b?.click(); });
  /** The rows of a skill's More menu; the menu is left open. */
  const more = async (name: string) => {
    await press(named(`More for /${name}`));
    return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  };
  const choose = async (c: Controller, name: string, row: string) => {
    const it = (await more(name)).find((b) => b.textContent?.trim() === row);
    if (!it) throw new Error(`no ${row} for /${name}`);
    await press(it);
    await settle(c);
  };

  it("puts Try on every row and the rest behind More: Edit for the person's and starter skills, Read for another app's", async () => {
    const { c } = editable();
    await c.openSkills();
    await show(c);
    const rows = async (name: string) => { const all = (await more(name)).map((b) => b.textContent?.trim()); await press(named(`More for /${name}`)); return all; };
    expect(await rows("triage")).toEqual(["Edit", "Turn off", "Remove…"]);
    expect(await rows("weekly")).toEqual(["Edit", "Turn off"]);
    expect(await rows("recap")).toEqual(["Edit", "Turn off", "Reset to original"]);
    expect(await rows("diagram")).toEqual(["Read", "Turn off"]);
    expect(buttons().some((b) => b.getAttribute("aria-label")?.startsWith("Edit /"))).toBe(false);
  });

  it("offers no Edit, Reset or Remove when the host would not take a save", async () => {
    const { c } = editable(false);
    await c.openSkills();
    await show(c);
    expect((await more("triage")).map((b) => b.textContent?.trim())).toEqual(["Read", "Turn off"]);
    expect(named("Try /triage")).toBeTruthy();
  });

  it("opens the description and steps in two boxes, with Save and Cancel, and saves what is typed", async () => {
    const { c, writes } = editable();
    await c.openSkills();
    await show(c);
    await choose(c, "triage", "Edit");
    expect(box<HTMLInputElement>("What it does").value).toBe("Sorts the inbox");
    expect(box<HTMLTextAreaElement>("Steps").value).toBe("1. Steps of triage.");
    expect(named("More for /triage")).toBeUndefined();
    await act(async () => { box<HTMLTextAreaElement>("Steps").value = "1. New.\n2. Newer."; });
    await press(buttons().find((b) => b.textContent === "Save"));
    await settle(c);
    expect(writes).toEqual([{ op: "update", arg: { name: "triage", description: "Sorts the inbox", body: "1. New.\n2. Newer." } }]);
    expect(root.querySelector('[aria-label="Steps"]')).toBeNull();
    expect(root.textContent).toContain("Saved /triage.");
  });

  it("says a starter skill is saved as the person's own copy, and Escape cancels the editor, not the sheet", async () => {
    const { c } = editable();
    await c.openSkills();
    await show(c);
    await choose(c, "weekly", "Edit");
    expect(root.textContent).toContain("This is one of Mini's starter skills. Saving makes your own copy. The original stays.");
    await act(async () => { box("Steps").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await rerender(c);
    expect(c.state.skillsSheet.edit).toBeUndefined();
    expect(c.state.skillsSheet.open).toBe(true);
  });

  it("shows a refusal under the boxes and keeps what was typed", async () => {
    const { c } = editable();
    await c.openSkills();
    await show(c);
    await choose(c, "triage", "Edit");
    await act(async () => { box<HTMLTextAreaElement>("Steps").value = "   "; });
    await press(buttons().find((b) => b.textContent === "Save"));
    await rerender(c);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Add at least one step.");
    expect(box<HTMLTextAreaElement>("Steps").value).toBe("   ");
  });

  it("offers Reset to original only on a copy, and asks before removing it", async () => {
    const { c, writes } = editable();
    await c.openSkills();
    await show(c);
    await choose(c, "recap", "Reset to original");
    expect(root.textContent).toContain("Go back to Mini's version of /recap? Your changes will be removed.");
    expect(writes).toHaveLength(0);
    await press(buttons().find((b) => b.textContent === "Keep my changes"));
    await rerender(c);
    expect(c.state.skillsSheet.reset).toBeUndefined();
    await choose(c, "recap", "Reset to original");
    await press(buttons().find((b) => b.textContent === "Go back to Mini's version"));
    await settle(c);
    expect(writes).toEqual([{ op: "reset", arg: { name: "recap" } }]);
    expect(root.textContent).toContain("/recap is back to Mini's version.");
  });
});
