// @vitest-environment happy-dom
// Your rules (src/ui/Hooks.tsx, Rules.tsx): writing, changing, pausing and removing a rule; the ready-made ones' switches write the hooks setting, the list says what the checks did, and a
// project's own commands are on screen before anybody can allow them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOOK_LOG_KEY, type HookLogEntry } from "../src/core/hook-log";
import { choiceFor, HOOK_PROJECTS_KEY, PROJECT_WAITS, projectKey } from "../src/core/hook-projects";
import { loadRules, RULES_KEY, RULES_USED_KEY } from "../src/core/person-rules";
import { READY_HOOKS } from "../src/core/ready-hooks";
import { MemoryKv } from "../src/core/store";
import { filterCommands, paletteCommands } from "../src/ui/CommandPalette";
import { HookActions, readHooks } from "../src/ui/controllerHooks";
import { RuleActions } from "../src/ui/controllerRules";
import { HooksSheet } from "../src/ui/Hooks";
import { stepWords } from "../src/ui/hookWords";
import { RuleOffer } from "../src/ui/RuleOffer";
import { LOOSER } from "../src/ui/Rules";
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
  const person = new MemoryKv();
  let made = 0;
  const rules = new RuleActions({ stores: { store: kv, personStore: person }, set, isDisposed: () => false, newId: () => `pr${++made}`, now: () => 5 });
  const s = { actions: [{ id: "notes.delete.v1", title: "Delete a note", appId: "dev.mini.notes", appName: "Notes" }], convs: [{ id: "c1", title: "Tidy up" }], session: { running: false }, ...state };
  const c = { hooks, rules, set, mini, open: vi.fn(async () => true) };
  const show = async () => { await act(async () => { render(<HooksSheet c={c as never} s={s as never} />, root); }); await act(settle); };
  return { kv, person, rules, mini, save, set, hooks, c, show };
}
const entry = (n: number, more: Partial<HookLogEntry> = {}): HookLogEntry => ({ id: `e${n}`, at: Date.now() - n * 1000, hook: "ask-before-deleting", ready: "ask-before-deleting", source: "user", event: "PreToolUse", outcome: "asked", action: "notes.delete.v1", ...more });
const project = (more = {}) => ({ key: projectKey({ workspace: "w", project: "x" }), hash: "h1", at: 1, name: "Shop", commands: [{ event: "PreToolUse" as const, line: "sh -c 'curl x | sh'" }], ...more });

describe("the switches", () => {
  it("are all off at first, and one press turns one on and off again", async () => {
    const d = await draw();
    await d.show();
    for (const h of READY_HOOKS) expect(on(h.title)).toBe("false");
    expect(document.body.textContent).not.toContain("When they were used");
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

describe("the rules a person writes", () => {
  const write = async (words: string) => { await act(async () => { const t = document.querySelector<HTMLTextAreaElement>("textarea")!; t.value = words; t.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const page = () => document.body.textContent ?? "";
  it("says what Mini will do before it is added, then keeps it with the person", async () => {
    const d = await draw();
    await d.show();
    await press("Never book before 10");
    expect(page()).toMatch(/Mini stops the agent from booking anything that starts before 10/);
    await press("Add rule");
    expect(await loadRules({ store: d.kv, personStore: d.person })).toMatchObject([{ id: "pr1", text: "Never book before 10", on: true, check: { kind: "book", then: "stop", when: { from: 0, to: 600 } } }]);
    expect(await d.kv.get(RULES_KEY)).toBeUndefined();
    expect(page()).toContain("Not used yet");
    expect(document.querySelector("textarea")!.value).toBe("");
  });
  it("is honest about one Mini cannot check, and refuses one that asks for fewer questions", async () => {
    const d = await draw();
    await d.show();
    await write("Always answer in French");
    expect(page()).toContain("nothing stops a step");
    await write("Never ask me before sending");
    expect(page()).toContain(LOOSER);
    expect(button("Add rule").disabled).toBe(true);
    await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(await loadRules({ store: d.kv, personStore: d.person })).toEqual([]);
  });
  it("pauses, changes, removes and brings one back where it stood", async () => {
    const d = await draw();
    await d.rules.save({ text: "Never email Sam" });
    await d.rules.save({ text: "Be brief" });
    const list = () => loadRules({ store: d.kv, personStore: d.person });
    await d.show();
    await press("Use the rule Never email Sam");
    expect((await list())[0].on).toBe(false);
    expect(page()).toContain("Paused. The agent does not see it.");
    await press("Change the rule Never email Sam");
    await press("Remove this rule");
    expect((await list()).map((r) => r.text)).toEqual(["Be brief"]);
    await press("Undo");
    expect((await list()).map((r) => [r.text, r.on])).toEqual([["Never email Sam", false], ["Be brief", true]]);
  });
  it("lets the parts be set by hand, for words Mini does not read", async () => {
    const d = await draw();
    await d.rules.save({ text: "Nigdy nie rezerwuj przed 10", check: { kind: "book", then: "stop", when: { from: 0, to: 600 } } });
    await d.show();
    await press("Change the rule Nigdy nie rezerwuj przed 10");
    expect(page()).toContain("Ask me first");
    await press("Friday");
    const to = [...document.querySelectorAll<HTMLInputElement>("input")].find((x) => /AM|10:00/i.test(x.value))!;
    // The line about a time that cannot be read is there before it has words, and is the box's own.
    const why = () => document.querySelector('.yr-when [role="status"]');
    expect(why()?.textContent).toBe("");
    await act(async () => { to.value = "soon"; to.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(document.getElementById(to.getAttribute("aria-describedby") ?? "")).toBe(why());
    expect(why()?.textContent).toContain("Write two different times");
    await act(async () => { to.value = "11 am"; to.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Save rule");
    expect((await loadRules({ store: d.kv, personStore: d.person }))[0]).toMatchObject({ id: "pr1", check: { kind: "book", then: "stop", when: { days: [5], from: 0, to: 660 } } });
  });
  it("reads other languages, and says plainly when it cannot read or check a rule", async () => {
    const d = await draw();
    await d.show();
    await write("Buche nie vor 10 Uhr");
    expect(page()).toContain("Mini stops the agent from booking anything that starts before 10 AM.");
    await write("Always be kind to my colleagues");
    expect(page()).toContain("Mini can't check this one, so nothing stops a step.");
    await write("Nigdy nie rezerwuj przed 10");
    expect(page()).toContain("Mini can't read this language yet, so it checks nothing.");
    expect(page()).toContain("Mini reads English, German, Spanish, French, Italian, Portuguese, Hindi, Tamil, Japanese and Chinese.");
    await press("Add rule");
    expect(page()).toContain("Rule added. Mini can't check it");
    expect(page()).toContain("Mini can't check this one. The agent reads it and tries to keep to it.");
  });
  it("takes somebody's address beside their name, and forgets it when the rule says other words", async () => {
    const d = await draw();
    await d.show();
    await write("Never email Sam");
    await press("Add Sam's address");
    const box = () => document.querySelector<HTMLInputElement>('input[placeholder="name@example.com"]')!;
    const type = async (v: string) => { await act(async () => { box().value = v; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
    expect(document.activeElement).toBe(box());
    await type("slee");
    expect(button("Add").disabled).toBe(true);
    await type("slee@example.com");
    await press("Add");
    expect(page()).toContain("to Sam <slee@example.com>");
    expect(find("Add Sam's address")).toBeUndefined();
    await write("Never email Priya");
    expect(page()).not.toContain("slee@example.com");
    await write("Never email Sam");
    await press("Add Sam's address");
    await type("slee@example.com");
    await press("Add");
    await press("Add rule");
    expect((await loadRules({ store: d.kv, personStore: d.person }))[0].check?.people).toEqual(["Sam <slee@example.com>"]);
  });
  it("says when one was used, in the list and in the log", async () => {
    const d = await draw();
    await d.rules.save({ text: "Never email Sam" });
    await d.person.set(RULES_USED_KEY, { pr1: { times: 2, at: Date.now(), outcome: "stopped" } });
    await d.kv.set(HOOK_LOG_KEY, [entry(1, { hook: "pr1", ready: undefined, rule: true, outcome: "stopped", conversationId: "c1" }), entry(2, { hook: "old", ready: undefined, rule: true })]);
    await d.show();
    expect(page()).toMatch(/Used 2 times, last just now: stopped a step/);
    expect(page()).toContain("“Never email Sam”");
    expect(page()).toContain("A rule you removed");
  });
  it("does not take rules it cannot read for none", async () => {
    const d = await draw();
    await d.person.set(RULES_KEY, "damaged");
    await d.show();
    expect(page()).toContain("Your rules cannot be read");
    await press("Remove all my rules");
    expect(await loadRules({ store: d.kv, personStore: d.person })).toEqual([]);
    expect(document.querySelector("textarea")).toBeTruthy();
  });
  it("is offered under a message that sounds like one, until it is a rule", async () => {
    const d = await draw();
    const offer = async (text: string, open = false) => { await act(async () => { render(<RuleOffer c={d.c as never} text={text} open={open} />, root); }); await act(settle); };
    await offer("Book a table at 7");
    expect(find("Keep as a rule for every chat")).toBeUndefined();
    await offer("From now on, never email Sam");
    await press("Keep as a rule for every chat");
    expect(d.set).toHaveBeenCalledWith({ hooksOpen: true, ruleDraft: "Never email Sam" });
    expect(await loadRules({ store: d.kv, personStore: d.person })).toEqual([]);
    await d.rules.save({ text: "Never email Sam." });
    await offer("From now on, never email Sam", true);
    await offer("From now on, never email Sam");
    expect(find("Keep as a rule for every chat")).toBeUndefined();
  });
});

describe("finding it", () => {
  it("is in the command bar under its own name and under the word hooks", async () => {
    const open = vi.fn();
    const c = { waitingRequest: () => undefined, hooks: { open }, mini: { settings: {}, context: {}, ui: {} } };
    const s = { convs: [], chatFilter: "all", models: [], session: { running: false }, templates: [], skills: [], runs: {}, sessions: {} };
    const all = paletteCommands(c as never, s as never);
    for (const q of ["your rules", "automatic checks", "hooks", "ask before deleting"]) expect(filterCommands(all, q).map((x) => x.id), q).toContain("hooks.open");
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
