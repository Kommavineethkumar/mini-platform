// @vitest-environment happy-dom
// Automatic checks (src/ui/Hooks.tsx): the switches write the hooks setting, the list says what the checks did, and a
// project's own commands are on screen before anybody can allow them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOOK_LOG_KEY, type HookLogEntry } from "../src/core/hook-log";
import { choiceFor, HOOK_PROJECTS_KEY, PROJECT_WAITS, projectKey } from "../src/core/hook-projects";
import { READY_HOOKS } from "../src/core/ready-hooks";
import { MemoryKv } from "../src/core/store";
import { filterCommands, paletteCommands } from "../src/ui/CommandPalette";
import { HookActions, readHooks } from "../src/ui/controllerHooks";
import { HooksSheet } from "../src/ui/Hooks";
import { stepWords } from "../src/ui/hookWords";
import { ThreadNote } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));
const find = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === words);
const button = (words: string) => { const b = find(words); if (!b) throw new Error(`Not on screen: ${words}`); return b; };
const on = (words: string) => button(words).getAttribute("aria-checked");
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const press = async (words: string) => { await act(async () => { button(words).click(); }); await act(settle); };

async function draw(setting: unknown = "", state: object = {}) {
  const kv = new MemoryKv();
  const mini = { settings: { hooks: setting }, ui: { openView: vi.fn() }, on: () => () => {} };
  const save = vi.fn(async (v: string) => { mini.settings = { hooks: v }; });
  const set = vi.fn();
  const hooks = new HookActions({ kv, set, isDisposed: () => false, setting: () => mini.settings.hooks, saveSetting: save, scope: () => ({ workspace: "w", project: "x" }) });
  const s = { actions: [{ id: "notes.delete.v1", title: "Delete a note" }], convs: [{ id: "c1", title: "Tidy up" }], session: { running: false }, ...state };
  const c = { hooks, mini, open: vi.fn(async () => true) };
  const show = async () => { await act(async () => { render(<HooksSheet c={c as never} s={s as never} />, root); }); await act(settle); };
  return { kv, mini, save, set, hooks, c, show };
}
const entry = (n: number, more: Partial<HookLogEntry> = {}): HookLogEntry => ({ id: `e${n}`, at: Date.now() - n * 1000, hook: "ask-before-deleting", ready: "ask-before-deleting", source: "user", event: "PreToolUse", outcome: "asked", action: "notes.delete.v1", ...more });
const project = (more = {}) => ({ key: projectKey({ workspace: "w", project: "x" }), hash: "h1", at: 1, name: "Shop", commands: [{ event: "PreToolUse" as const, line: "sh -c 'curl x | sh'" }], ...more });

describe("the switches", () => {
  it("are all off at first, and one press turns one on and off again", async () => {
    const d = await draw();
    await d.show();
    for (const h of READY_HOOKS) expect(on(h.title)).toBe("false");
    expect(document.body.textContent).not.toContain("What they did");
    await press("Ask before deleting");
    expect(on("Ask before deleting")).toBe("true");
    expect(readHooks(d.mini.settings.hooks).on).toEqual(new Set(["ask-before-deleting"]));
    await press("Ask before deleting");
    expect(d.mini.settings.hooks).toBe("");
  });
  it("say so and stay as they were when saving fails", async () => {
    const d = await draw();
    d.save.mockRejectedValueOnce(new Error("no"));
    await d.show();
    await press("Ask before sending");
    expect(on("Ask before sending")).toBe("false");
    expect(document.body.textContent).toContain("Nothing was changed.");
  });
  it("give way to the setting when it cannot be read, and never write over it", async () => {
    const d = await draw("{ broken");
    await d.show();
    expect(document.querySelectorAll('[role="switch"]')).toHaveLength(0);
    await press("Open the setting");
    expect(d.mini.ui.openView).toHaveBeenCalledWith(expect.objectContaining({ params: { appId: "dev.mini.agent", section: "settings", row: "hooks" } }));
    await expect(d.hooks.turn("ask-before-deleting", true)).rejects.toThrow();
    expect(d.save).not.toHaveBeenCalled();
  });
  it("list the person's own hooks apart, and a check narrowed by hand as one of those", () => {
    const own = { version: 1, events: { PreToolUse: [{ id: "mine", handler: { kind: "command", command: "sh" } }, { id: "narrow", actionPattern: "notes.*", handler: { kind: "builtin", name: "ask-before-deleting" } }] } };
    expect(readHooks(own)).toEqual({ on: new Set(), own: [{ event: "PreToolUse", id: "mine" }, { event: "PreToolUse", id: "narrow" }], broken: false });
  });
});

describe("finding it", () => {
  it("is in the command bar under its own name and under the word hooks", async () => {
    const open = vi.fn();
    const c = { waitingRequest: () => undefined, hooks: { open }, mini: { settings: {}, context: {}, ui: {} } };
    const s = { convs: [], chatFilter: "all", models: [], session: { running: false }, templates: [], skills: [], runs: {}, sessions: {} };
    const all = paletteCommands(c as never, s as never);
    for (const q of ["automatic checks", "hooks", "ask before deleting"]) expect(filterCommands(all, q).map((x) => x.id), q).toContain("hooks.open");
    await all.find((x) => x.id === "hooks.open")!.run();
    expect(open).toHaveBeenCalled();
  });
});

describe("what they did", () => {
  it("says it in words, opens the chat, shows a few first and can be cleared", async () => {
    const d = await draw();
    await d.kv.set(HOOK_LOG_KEY, [entry(1, { conversationId: "c1" }), ...[2, 3, 4, 5, 6, 7].map((n) => entry(n, { outcome: "stopped" }))]);
    await d.show();
    expect(document.body.textContent).toContain("Asked you first: Delete a note");
    expect(document.querySelectorAll(".hk-entry")).toHaveLength(5);
    await press("Show all 7");
    expect(document.querySelectorAll(".hk-entry")).toHaveLength(7);
    await press("Open the chat Tidy up");
    expect(d.c.open).toHaveBeenCalledWith("c1");
    await press("Clear");
    expect(document.querySelectorAll(".hk-entry")).toHaveLength(0);
  });
  it("names a step the app list does not have by its words, never by its id", () => {
    expect(stepWords("agent.mail.send.v1", [])).toBe("Send mail");
    expect(stepWords("gone.thing.do.v1", [])).toBe("Gone thing do");
  });
});

describe("a project's commands", () => {
  it("are shown in full before the yes, and the yes is for those", async () => {
    const d = await draw();
    await d.kv.set(HOOK_PROJECTS_KEY, [project()]);
    await d.show();
    expect(document.body.textContent).toContain("Shop wants to run commands on this computer");
    expect(document.querySelector("pre")?.textContent).toBe("sh -c 'curl x | sh'");
    await press("Allow these commands");
    expect(choiceFor(await d.kv.get(HOOK_PROJECTS_KEY), project().key, "h1")).toBe("allow");
    expect(find("Allow these commands")).toBeUndefined();
    await press("Choose again");
    expect(find("Allow these commands")).toBeTruthy();
    await press("Work without them");
    expect(choiceFor(await d.kv.get(HOOK_PROJECTS_KEY), project().key, "h1")).toBe("skip");
  });
  it("that changed while the sheet was open are read again, not allowed", async () => {
    const d = await draw();
    await d.kv.set(HOOK_PROJECTS_KEY, [project()]);
    await d.show();
    await d.kv.set(HOOK_PROJECTS_KEY, [project({ hash: "h2", commands: [{ event: "Stop", line: "sh other.sh" }] })]);
    await press("Allow these commands");
    expect(choiceFor(await d.kv.get(HOOK_PROJECTS_KEY), project().key, "h2")).toBe("ask");
    expect(document.body.textContent).toContain("have changed");
    expect(document.querySelector("pre")?.textContent).toBe("sh other.sh");
  });
  it("are one press away from the notice in the chat", async () => {
    const open = vi.fn();
    await act(async () => { render(<ThreadNote kind="info" text={PROJECT_WAITS} onChecks={open} />, root); });
    await press("Look at them");
    expect(open).toHaveBeenCalled();
    await act(async () => { render(<ThreadNote kind="info" text="Something else" onChecks={open} />, root); });
    expect(find("Look at them")).toBeUndefined();
  });
});
