// @vitest-environment happy-dom
// The v2 workspace in a real DOM: Act / Plan / Review in the composer, the full `/` menu and `@` mentions, the queue tray,
// plan and review card actions, the command palette and its shortcuts, the inspector's tabs, and the navigator's
// filters, branch bar and fork indicator.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run } from "../src/core/types";
import { Chat, matchesFilter } from "../src/ui/Chat";
import { SHORTCUTS, filterCommands, installShortcuts, keyLabel, paletteCommands, shortcutFor } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import { Inspector } from "../src/ui/Inspector";
import { Panel } from "../src/ui/Panel";
import { Queue, chatMarkdown, mentionItems } from "../src/ui/parts";
import { Tasks } from "../src/ui/Tasks";
// The header keeps Inspector under More (SIMPLE_FIRST's toolbar budget), a row under the same name.
import { headerAction } from "./headerMore";

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const views: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: (v: unknown) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      must(listeners.get(ev), "the listener set").add(cb);
      return () => must(listeners.get(ev), "the listener set").delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }, { id: "deep", name: "Deep", provider: "test" }] },
    cap: async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, views, listeners };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
const cleanups: (() => void)[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  cleanups.splice(0).forEach((f) => { f(); });
  controllers.splice(0).forEach((c) => { c.dispose(); });
  vi.restoreAllMocks();
});

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const settle = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { await act(() => { el.value = v; el.setSelectionRange?.(v.length, v.length); el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element | Document, k: string, o: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); await Promise.resolve(); }); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const btn = (text: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const byLabel = <T extends Element = HTMLElement>(label: string, within: ParentNode = document) => within.querySelector<T>(`[aria-label="${label}"]`);
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const input = () => must(root.querySelector<HTMLTextAreaElement>("#ag-input"), "the message box");
const options = (label: string) => [...root.querySelectorAll(`[role="listbox"][aria-label="${label}"] [role="option"]`)].map((o) => must(must(o.querySelector(".l"), "the option label").textContent, "the option text").trim());

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "Tidy my notes", prompt: "Tidy my notes and tag them", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const history: ModelMessage[] = [{ role: "user", content: "Tidy my notes" }, { role: "assistant", content: [{ type: "text", text: "Done." }] }];
const chat = (o: Partial<Conversation> = {}): Conversation => ({ id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5, items: [user("m1", "Tidy my notes"), runItem("i1", "r1")], history, lastRunId: "r1", lastStatus: "done", ...o });

async function seed(c: Controller, conv: Conversation, runs: Run[] = [], open = true) {
  for (const r of runs) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  if (open) await act(async () => { await c.open(conv.id); });
}

const plan = { id: "plan_1", title: "Tag the notes", summary: "Add tags in two passes.", steps: [{ id: "s1", text: "List the notes", status: "pending" as const }, { id: "s2", text: "Tag each one", status: "pending" as const }], status: "draft" as const, createdAt: 1 };
const review = { summary: "One thing to fix.", verdict: "changes_requested" as const, createdAt: 1, findings: [{ id: "f1", severity: "warning" as const, title: "Missing null check", body: "`tags` may be undefined.", file: "src/a.ts", line: 3, fixPrompt: "Add the null check in src/a.ts" }] };

// ===========================================================================================================================

describe("1 · Composer: Act / Plan / Review", () => {
  it("switches the interaction mode from the one Mode menu, and says so in the top bar", async () => {
    const { c } = await setup();
    await show(c);
    expect(byLabel("Interaction mode", root)).toBeNull();
    const button = () => root.querySelector<HTMLButtonElement>('button[aria-label^="Mode:"]')!;
    const menu = () => root.querySelector('[role="menu"][aria-label="Mode"]');
    const radios = () => [...menu()!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    const more = () => [...menu()!.querySelectorAll<HTMLButtonElement>(".mrow")].find((b) => b.textContent?.includes("More ways to work"));
    const doing = () => radios().slice(3, 6);
    expect(button().textContent?.trim()).toBe("Mode:Work");
    expect(root.querySelector(".ag-topbar-badges")).toBeNull();
    await click(button());
    await click(more());
    expect([...menu()!.querySelectorAll(".menu-head")].map((h) => h.textContent)).toEqual(["What it does", "How much it asks"]);
    expect(doing().map((r) => r.querySelector(".l")?.textContent?.trim())).toEqual(["Do it", "Plan", "Review"]);
    // The preset above is the only row called Work.
    expect(radios().filter((r) => r.querySelector(".l")?.textContent?.trim() === "Work")).toHaveLength(1);
    expect(doing().map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    await click(doing()[1]);
    expect(c.state.interactionMode).toBe("plan");
    expect(menu()).toBeNull();
    expect(button().textContent?.trim()).toBe("Mode:Plan");
    expect(root.querySelector(".ag-topbar-badges")!.textContent).toContain("Plan mode");
    expect(input().placeholder).toContain("plan");
    await click(button());
    expect(doing().map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    await click(doing()[2]);
    expect(c.state.interactionMode).toBe("review");
    expect(input().placeholder).toContain("review");
    await click(button());
    await click(doing()[0]);
    expect(c.state.interactionMode).toBe("act");
    expect(root.querySelector(".ag-topbar-badges")).toBeNull();
  });

  it("names how much it asks on the Mode button only when that is not the usual", async () => {
    const { c } = await setup();
    await show(c);
    const button = () => root.querySelector<HTMLButtonElement>('button[aria-label^="Mode:"]')!;
    expect(button().textContent?.trim()).toBe("Mode:Work");
    expect(button().getAttribute("aria-label")).toBe("Mode: Work, Ask first");
    await click(button());
    await click([...root.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Mode"] .mrow')].find((b) => b.textContent?.includes("More ways to work")));
    const asks = [...root.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Mode"] [role="menuitemradio"]')].slice(6);
    expect(asks.map((r) => r.querySelector(".l")?.textContent?.trim())).toEqual(["Ask first", "Make changes in Mini", "Look only"]);
    await click(asks[2]);
    expect(c.state.mode).toBe("read");
    // Act and Look only together are Chat; with Plan there is no such name, so the permission is said.
    expect(button().getAttribute("aria-label")).toBe("Mode: Chat, Look only");
    await act(() => c.setInteractionMode("plan"));
    expect(button().textContent?.trim()).toBe("Mode:Plan · Look only");
  });

  it("keeps the composer's existing controls and names every button", async () => {
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".send")!.getAttribute("aria-label")).toBe("Send");
    expect(btn("Add", root)).toBeTruthy();
    expect(root.querySelector('label[for="ag-input"]')!.textContent).toBe("Message the agent");
    const unnamed = [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()));
    expect(unnamed).toEqual([]);
  });
});

describe("2 · Composer: slash commands and templates", () => {
  it("groups commands, templates and skills, and moves through them with the arrow keys", async () => {
    const { c } = await setup();
    await show(c);
    c.loadSkills = async () => {};
    await act(() => c.set({ skills: [{ id: "profile:triage", name: "triage", description: "Triage the inbox", source: "profile" }] }));
    await type(input(), "/");
    const box = byLabel("Skills and commands", root)!;
    expect([...box.querySelectorAll('[role="group"]')].map((g) => g.getAttribute("aria-label"))).toEqual(["Commands", "Templates", "Skills"]);
    expect(options("Skills and commands")).toEqual(expect.arrayContaining(["/plan[what to plan]", "/compact[focus]", "/triage"]));
    expect(options("Skills and commands").some((o) => o.startsWith("/review-changes"))).toBe(true);
    await type(input(), "/pl");
    expect(options("Skills and commands").map((o) => o.replace(/[[<].*$/, ""))).toEqual(["/plan", "/plan-feature", "Plan my day/plan-my-day", "Plan a trip/plan-a-trip"]);
    const selected = () => root.querySelector('[role="option"][aria-selected="true"] .l')!.textContent;
    expect(selected()).toContain("/plan");
    await key(input(), "ArrowDown");
    expect(selected()).toContain("/plan-feature");
    await key(input(), "Tab");
    expect(input().value).toBe("/plan-feature ");
  });

  it("/plan switches to Plan (and sends what follows); /mode, /model and /clear act without sending", async () => {
    const { c } = await setup();
    await show(c);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await type(input(), "/plan");
    await key(input(), "Enter");
    await settle();
    expect(c.state.interactionMode).toBe("plan");
    expect(send).not.toHaveBeenCalled();
    expect(input().value).toBe("");
    await type(input(), "/act ship the release notes");
    await key(input(), "Enter");
    await settle();
    expect(c.state.interactionMode).toBe("act");
    expect(send).toHaveBeenCalledWith("ship the release notes", {});
    await type(input(), "/mode read");
    await key(input(), "Enter");
    await settle();
    expect(c.state.mode).toBe("read");
    await type(input(), "/model deep");
    await key(input(), "Enter");
    await settle();
    expect(c.state.model).toContain("deep");
    await type(input(), "/mode sideways");
    await key(input(), "Enter");
    await settle();
    expect(c.state.error).toContain("read, ask or full");
    expect(input().value).toBe("/mode sideways"); // kept so it can be corrected
    const memory = vi.spyOn(c, "openMemory").mockResolvedValue();
    await type(input(), "/memory staging server");
    await key(input(), "Enter");
    await settle();
    expect(memory).toHaveBeenCalledWith(undefined, "staging server");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("/compact still summarizes, and a template is expanded with its arguments and sent as plain text", async () => {
    const { c } = await setup();
    await show(c);
    const compact = vi.spyOn(c, "compact").mockResolvedValue();
    await type(input(), "/compact the dates");
    await key(input(), "Enter");
    await settle();
    expect(compact).toHaveBeenCalledWith("the dates");
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await act(async () => { await c.saveTemplate({ name: "standup", description: "Daily standup", body: "Write a standup for $1. Notes: $@" }); });
    await type(input(), "/stand");
    expect(options("Skills and commands")).toEqual(["/standup"]);
    await type(input(), "/standup Friday shipped search");
    await key(input(), "Enter");
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    const [text, opts] = send.mock.calls[0];
    expect(text).toContain("Write a standup for Friday.");
    expect(text).toContain("shipped search");
    expect(opts).toEqual({ literal: true });
    expect(input().value).toBe("");
    // A built-in template with its own mode switches the composer to it.
    await type(input(), "/plan-feature dark mode");
    await key(input(), "Enter");
    await settle();
    expect(c.state.interactionMode).toBe("plan");
    expect(send.mock.calls[1][0]).toContain("dark mode");
  });

  it("/fill typed in the box is sent as the full fill prompt with the typed details, in the current mode and not as a command", async () => {
    const { c } = await setup();
    await show(c);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    const modeBefore = c.state.interactionMode;
    await type(input(), "/fill my company is Acme");
    await key(input(), "Enter");
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    const [text, opts] = send.mock.calls[0] ?? [];
    expect(opts).toEqual({ literal: true });
    expect(text.startsWith("Fill in the empty boxes of the web page")).toBe(true);
    expect(text).toContain("Also use the details I typed at the end");
    expect(text.trimEnd().endsWith("my company is Acme")).toBe(true);
    expect(text).toContain("Never press Submit");
    expect(text).not.toMatch(/\$[@0-9{]|undefined/);
    expect(c.state.interactionMode).toBe(modeBefore);
    expect(input().value).toBe("");
  });

  it("/pin pins text to the chat and /export copies the chat as Markdown", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1")]);
    await show(c);
    await type(input(), "/pin Ship date is 12 March");
    await key(input(), "Enter");
    await settle(30);
    expect(c.state.conv?.pinnedContext?.map((p) => p.content)).toEqual(["Ship date is 12 March"]);
    expect(chatMarkdown(c.state)).toBe("# Notes\n\n## You\n\nTidy my notes\n\n## Agent\n\nReply of r1.\n");
  });
});

describe("3 · Composer: @ mentions", () => {
  it("@bot hands the next message to a bot; Escape puts the menu away", async () => {
    const { c } = await setup();
    await act(async () => { await c.createBot("Orion"); });
    const orion = c.state.convs.find((x) => x.title === "Orion")!;
    await act(() => c.newChat());
    await show(c);
    await type(input(), "ask @Or");
    expect(options("Mentions")).toEqual(["@Orion"]);
    await key(input(), "Escape");
    expect(byLabel("Mentions", root)).toBeNull();
    await type(input(), "ask @Ori");
    expect(options("Mentions")).toEqual(["@Orion"]);
    await key(input(), "Enter");
    expect(c.state.attachments).toEqual([{ kind: "bot", label: "Orion", refId: orion.id, text: "" }]);
    expect(input().value).toBe("ask ");
    expect(byLabel("Mentions", root)).toBeNull();
    expect(byLabel("Remove Orion", root)).not.toBeNull();
    // An email address is not a mention.
    await type(input(), "mail me@Orion");
    expect(byLabel("Mentions", root)).toBeNull();
  });

  it("@skill: turns the message into that skill's command", async () => {
    const { c } = await setup();
    await show(c);
    await act(() => c.set({ skills: [{ id: "profile:triage", name: "triage", description: "Triage the inbox", source: "profile" }] }));
    await type(input(), "the inbox @skill:tri");
    expect(options("Mentions")).toEqual(["@triage"]);
    await act(() => { root.querySelector('[aria-label="Mentions"] [role="option"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); });
    expect(input().value).toBe("/triage the inbox ");
  });

  it("offers what fits the mention: bots and skills by name, a file only when a source can read one", async () => {
    const s = { convs: [{ id: "b1", title: "Orion", bot: true, updatedAt: 1 }, { id: "b2", title: "Old bot", bot: true, archived: true, updatedAt: 1 }, { id: "c1", title: "Orchard", updatedAt: 1 }], skills: [{ id: "p:or", name: "organize", description: "", source: "profile" }], memory: { items: [{ id: "m1", text: "Prefers Orkney oats" }] }, conv: undefined } as never;
    const at = (text: string) => ({ kind: text.includes("memory:") ? "memory" : text.includes("/") ? "file" : "bot", query: text.replace(/^@(memory:)?/, ""), start: 0, end: text.length }) as never;
    expect(mentionItems(s, "@or", at("@or")).map((x) => `${x.kind}:${x.label}`)).toEqual(["bot:Orion", "skill:organize", "chat:Orchard"]);
    expect(mentionItems(s, "@memory:ork", at("@memory:ork")).map((x) => x.kind)).toEqual(["memory"]);
    expect(mentionItems(s, "@src/a.ts", at("@src/a.ts"))).toEqual([]);
    expect(mentionItems(s, "@src/a.ts", at("@src/a.ts"), [{ kind: "file", label: "File", icon: "file", action: "files.read.v1", needsPath: true, hint: "A file by name or path" }]).map((x) => x.kind)).toEqual(["file"]);
  });
});

describe("4 · Queue tray, and plan and review cards", () => {
  const state = (o: Record<string, unknown> = {}, how: "queue" | "steer" = "queue") => ({ conv: { id: "x" }, runs: {}, slots: { limit: 2, running: 1, queued: 0 }, session: { running: true, queue: [{ id: "q1", text: "then tag them", how }] }, ...o });

  it("each queued message can be switched between queueing and steering, or removed", async () => {
    const c = { updateQueuedMessage: vi.fn(), removeQueuedMessage: vi.fn(), stop: vi.fn(), session: { resume: vi.fn() } };
    await act(() => render(<Queue c={c as never} s={state() as never} />, root));
    const tray = root.querySelector(".ag-queue-tray")!;
    expect(tray.getAttribute("aria-label")).toBe("1 queued message");
    const chip = tray.querySelector(".ag-queue-chip")!;
    expect(chip.textContent).toContain("Queued:");
    const how = must(chip.querySelector<HTMLButtonElement>(".ag-queue-how"), "the how button");
    expect(how.textContent).toBe("Queue");
    expect(how.getAttribute("aria-pressed")).toBe("false");
    await click(how);
    expect(c.updateQueuedMessage).toHaveBeenCalledWith("q1", { how: "steer" });
    await act(() => render(<Queue c={c as never} s={state({}, "steer") as never} />, root));
    const steer = root.querySelector<HTMLButtonElement>(".ag-queue-how")!;
    expect(steer.textContent).toBe("Steer");
    expect(steer.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".ag-queue-chip")!.textContent).toContain("Steers next:");
    await click(steer);
    expect(c.updateQueuedMessage).toHaveBeenLastCalledWith("q1", { how: "queue" });
    await click(byLabel("Remove queued message: then tag them", root));
    expect(c.removeQueuedMessage).toHaveBeenCalledWith("q1");
  });

  it("a bot's queue is shown but cannot be changed, and an idle chat offers Send now", async () => {
    const c = { updateQueuedMessage: vi.fn(), removeQueuedMessage: vi.fn(), stop: vi.fn(), session: { resume: vi.fn() } };
    await act(() => render(<Queue c={c as never} s={state({ conv: { id: "x", bot: true } }) as never} />, root));
    expect(root.querySelector(".ag-queue-how")).toBeNull();
    expect(byLabel("Remove queued message: then tag them", root)).toBeNull();
    await act(() => render(<Queue c={c as never} s={state({ session: { running: false, queue: [{ id: "q1", text: "then tag them" }] } }) as never} />, root));
    expect(root.querySelector(".ag-queue-how")).toBeNull();
    await click(btn("Send now", root));
    expect(c.session.resume).toHaveBeenCalled();
  });

  it("Start approves the plan of the chat's last run", async () => {
    const { c } = await setup();
    await seed(c, chat({ activePlan: plan, interactionMode: "plan" }), [run("r1", { plan, interactionMode: "plan" })]);
    const approve = vi.spyOn(c, "approvePlan").mockResolvedValue(true);
    await show(c);
    expect(root.querySelector('[aria-label="Plan: Tag the notes"]')).not.toBeNull();
    await click(btn("Start", root));
    expect(approve).toHaveBeenCalledWith("conv_1", plan, undefined);
  });

  it("approving for real marks the plan approved, returns to Act and sends the go-ahead", async () => {
    const { c } = await setup();
    await seed(c, chat({ activePlan: plan }), [run("r1", { plan })]);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await show(c);
    await act(() => c.setInteractionMode("plan"));
    await click(byLabel("More for this plan", root));
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("don’t ask at each step")));
    await settle(30);
    expect(c.state.conv?.activePlan?.status).toBe("approved");
    expect(c.state.interactionMode).toBe("act");
    expect(c.state.mode).toBe("full");
    expect(send).toHaveBeenCalledWith("Start the plan.", { literal: true });
  });

  it("approving a plan-mode chat's plan carries it out in Act, not Plan, and says which steps were not done", async () => {
    const { c } = await setup();
    await seed(c, chat({ activePlan: plan, interactionMode: "plan" }), [run("r1", { plan, interactionMode: "plan" })]);
    expect(c.state.interactionMode).toBe("plan");
    await act(async () => { await c.approvePlan("conv_1", plan); });
    expect(c.state.interactionMode).toBe("act");
    await vi.waitFor(() => { expect(c.state.conv?.activePlan?.status).toBe("completed"); }, { timeout: 2000 });
    await settle();
    const stored = (await c.store.getConversation("conv_1"))!;
    expect(stored.interactionMode).toBe("act");
    expect(stored.activePlan?.check?.by).toBe("mini");
    expect(stored.lastRunId).not.toBe("r1");
    const turn = (await c.store.getRun(stored.lastRunId!))!;
    expect(turn.prompt).toBe("Start the plan.");
    expect(turn.interactionMode).toBe("act");
    expect(turn.status).toBe("done");
    expect(turn.plan?.status).toBe("completed");
    expect(turn.plan?.steps.map((x) => x.outcome)).toEqual(["not_done", "not_done"]);
  });

  it("does not approve a different draft that replaced the one shown in the chat", async () => {
    const { c } = await setup();
    await seed(c, chat({ activePlan: plan, interactionMode: "plan" }), [run("r1", { plan })]);
    await show(c);
    expect(root.textContent).toContain("Add tags in two passes.");
    const replacement = { ...plan, id: "plan_2", title: "Review the note titles" };
    await c.store.modifyConversation("conv_1", latest => { latest.activePlan = replacement; });
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await click(btn("Start", root));
    await vi.waitFor(async () => {
      expect((await c.store.getConversation("conv_1"))?.activePlan).toEqual(replacement);
      expect(send).not.toHaveBeenCalled();
      expect(c.state.error).toMatch(/plan changed.*review/i);
      expect(root.textContent).not.toMatch(/approved\. (?:running|starting) the plan/i);
    });
    expect(c.state.interactionMode).toBe("plan");
  });

  it("keeps Inspector feedback unsent if another pane changes the steps under the same draft ID", async () => {
    const { c } = await setup();
    await seed(c, chat({ activePlan: plan, interactionMode: "plan" }), [run("r1", { plan })]);
    await act(() => c.toggleInspector(true, "plan"));
    await act(() => render(<Inspector c={c} s={c.state} />, root));
    await click(byLabel("More for this plan", root));
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Ask for a different plan")));
    const field = byLabel<HTMLInputElement>("What should change in the plan", root);
    assert(field);
    await type(field, "Keep only the first pass");
    const replacement = { ...plan, steps: plan.steps.slice(0, 1).map(step => ({ ...step, text: "Check titles instead" })) };
    await c.store.modifyConversation("conv_1", latest => { latest.activePlan = replacement; });
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await click(btn("Send", root));
    await vi.waitFor(async () => {
      expect((await c.store.getConversation("conv_1"))?.activePlan).toEqual(replacement);
      expect(send).not.toHaveBeenCalled();
      expect(c.state.error).toMatch(/plan changed.*review/i);
      expect(field.isConnected).toBe(true);
      expect(field.value).toBe("Keep only the first pass");
      expect(root.textContent).not.toContain("A new plan is on its way");
    });
  });

  it.each(["before", "after"] as const)("does not continue in a different chat when navigating %s the plan save", async (when) => {
    const { c } = await setup();
    await seed(c, chat({ activePlan: plan, interactionMode: "plan" }), [run("r1", { plan })]);
    await seed(c, chat({ id: "conv_2", title: "Different notes", interactionMode: "review", items: [], lastRunId: undefined }), [], false);
    await show(c);
    let begin!: () => void;
    let release!: () => void;
    const started = new Promise<void>(r => { begin = r; });
    const held = new Promise<void>(r => { release = r; });
    const modify = c.store.modifyConversation.bind(c.store);
    vi.spyOn(c.store, "modifyConversation").mockImplementationOnce(async (...args) => {
      const saved = when === "after" ? await modify(...args) : undefined;
      begin();
      await held;
      return when === "before" ? modify(...args) : saved;
    });
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await click(btn("Start", root));
    await started;
    try {
      await act(async () => { await c.open("conv_2"); });
    } finally {
      release();
    }
    await vi.waitFor(async () => {
      expect((await c.store.getConversation("conv_1"))?.activePlan?.status).toBe(when === "before" ? "draft" : "approved");
      expect(send).not.toHaveBeenCalled();
      expect(c.state.error).toMatch(when === "before" ? /chat changed.*not sent/i : /saved in the original chat.*not sent/i);
      expect(c.state.interactionMode).toBe("review");
    });
    expect(c.state.conv?.id).toBe("conv_2");
  });

  const wording = {
    summary: "One copy edit.", verdict: "changes_requested" as const, createdAt: 1,
    findings: [{ id: "wording", severity: "suggestion" as const, title: "Clarify the label", body: "Use plain wording.",
      fixPrompt: "Change the sample button label to Save draft." }],
  };
  const askWording = () => byLabel<HTMLButtonElement>("Ask for the fix: Clarify the label", root);

  it("Review wording fix stays retryable if the request definitely did not send", async () => {
    const { c, mini } = await setup();
    await seed(c, chat({ interactionMode: "review" }), [run("r1", { review: wording, interactionMode: "review" })]);
    const available = c.state.models;
    const starts = vi.spyOn(mini, "capStream");
    const send = vi.spyOn(c, "send");
    await act(() => c.set({ modelsLoaded: true, models: [] }));
    await show(c);
    await click(askWording());
    await settle();
    expect(btn("Asked for the fix", root)).toBeUndefined();
    expect(askWording()?.disabled).toBe(false);
    expect(root.textContent).toContain("The fix request was not sent.");
    expect(send).not.toHaveBeenCalled();
    expect(c.state.interactionMode).toBe("review");

    send.mockResolvedValue(true);
    await act(() => c.set({ models: available }));
    const retry = askWording();
    await act(async () => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(btn("Asked for the fix", root)).toBeTruthy());
    expect(send.mock.calls).toEqual([["Change the sample button label to Save draft.", { literal: true }]]);
    expect(starts).not.toHaveBeenCalled();
  });

  it.each(["absent acknowledgement", "rejected response"] as const)("Review wording fix does not replay an unconfirmed %s", async failure => {
    const { c, mini } = await setup();
    await seed(c, chat({ interactionMode: "review" }), [run("r1", { review: wording, interactionMode: "review" })]);
    const starts = vi.spyOn(mini, "capStream");
    const send = vi.spyOn(c, "send");
    if (failure === "rejected response") send.mockRejectedValue(new Error("Fixture reply unavailable"));
    else send.mockResolvedValue(undefined);
    await show(c);
    const first = askWording();
    assert(first, "Missing copy-edit action");
    await act(async () => { first.click(); first.click(); });
    await settle();
    expect(btn("Asked for the fix", root)).toBeUndefined();
    expect(root.textContent).toContain("Could not confirm the fix request.");
    expect(btn("Fix request unconfirmed", root)?.disabled).toBe(true);
    expect(askWording()).toBeNull();
    expect(send.mock.calls).toEqual([["Change the sample button label to Save draft.", { literal: true }]]);
    expect(starts).not.toHaveBeenCalled();
  });

  it("Ask for the fix sends the finding's own prompt, in Act", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1", { review, interactionMode: "review" })]);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await show(c);
    await act(() => c.setInteractionMode("review"));
    await click(byLabel("Ask for the fix: Missing null check", root));
    await settle();
    expect(c.state.interactionMode).toBe("act");
    expect(send).toHaveBeenCalledWith("Add the null check in src/a.ts", { literal: true });
    expect(btn("Asked for the fix", root)).toBeTruthy();
  });
});

describe("5 · Command palette and shortcuts", () => {
  it("⌘K opens it, typing filters, Enter runs the command and closes it", async () => {
    const { c } = await setup();
    cleanups.push(installShortcuts(c));
    await show(c);
    expect(root.querySelector(".ag-palette")).toBeNull();
    await key(document, "k", { metaKey: true });
    expect(c.state.paletteOpen).toBe(true);
    const dlg = root.querySelector<HTMLElement>('[role="dialog"][aria-label="Command bar"]')!;
    const box = dlg.querySelector<HTMLInputElement>("input")!;
    expect(document.activeElement).toBe(box);
    // Below the commands stands one row that looks for the words in every chat (said-search.ui.test.tsx).
    const labels = () => [...dlg.querySelectorAll('[role="option"]')].map((o) => o.querySelector(".t")!.textContent).filter((l) => !l?.startsWith("Search all chats for"));
    expect(labels()).toEqual(expect.arrayContaining(["New chat", "Open Tasks", "Switch to Plan", "Keyboard shortcuts", "Use model: Deep", "Template: /bug-hunt", "Template: /fill"]));
    await type(box, "switch plan");
    expect(labels()).toEqual(["Switch to Plan"]);
    expect(box.getAttribute("aria-activedescendant")).toBe(dlg.querySelector('[role="option"]')!.id);
    await type(box, "zzzz");
    expect(labels()).toEqual([]);
    expect(dlg.textContent).toContain("Nothing matches “zzzz”.");
    await type(box, "switch");
    expect(labels().slice(0, 5)).toEqual(["Switch to Chat", "Switch to Work", "Switch to Vibe", "Switch to Plan", "Switch to Review"]);
    await type(box, "interaction");
    expect(labels()).toEqual(["Switch to Plan", "Switch to Review"]);
    await key(box, "ArrowDown");
    expect(dlg.querySelector('[aria-selected="true"] .t')!.textContent).toBe("Switch to Review");
    await key(box, "Enter");
    expect(c.state.interactionMode).toBe("review");
    expect(c.state.paletteOpen).toBe(false);
    expect(root.querySelector(".ag-palette")).toBeNull();
  });

  it("runs only the latest reviewed command after rapid palette input", async () => {
    const { c } = await setup();
    await show(c);
    const chooseMode = vi.spyOn(c, "setInteractionMode");
    await act(() => c.togglePalette(true));
    const box = root.querySelector(".ag-palette-input") as HTMLInputElement;
    const fire = (key: string, repeat = false) => box.dispatchEvent(new KeyboardEvent("keydown",
      { key, bubbles: true, cancelable: true, repeat }));
    await type(box, "switch");
    const old = root.querySelector(".ag-palette-item") as HTMLButtonElement;
    await act(() => {
      box.value = "switch review";
      box.dispatchEvent(new Event("input", { bubbles: true }));
      fire("Enter");
      old.click();
    });
    expect(chooseMode).not.toHaveBeenCalled();
    expect(c.state.paletteOpen).toBe(true);
    await type(box, "interaction");
    const review = [...root.querySelectorAll<HTMLButtonElement>(".ag-palette-item")].find(b => b.textContent?.includes("Switch to Review")) as HTMLButtonElement;
    await act(() => {
      fire("ArrowDown", true);
      fire("Enter", true);
      fire("Enter");
      review.click();
    });
    expect(chooseMode).toHaveBeenCalledExactlyOnceWith("review");
    expect(c.state.paletteOpen).toBe(false);
  });

  it.each(["reordered", "removed"] as const)("does not open a different chat when the selected palette row is %s", async (change) => {
    const { c } = await setup();
    const alpha = { id: "alpha", title: "Sketchbook Alpha", updatedAt: 20 };
    const beta = { id: "beta", title: "Sketchbook Beta", updatedAt: 10 };
    const open = vi.spyOn(c, "open").mockResolvedValue(true);
    await show(c);
    await act(() => { c.set({ convs: [alpha, beta] }); c.togglePalette(true); });
    const box = root.querySelector<HTMLInputElement>(".ag-palette-input")!;
    const selected = () => root.querySelector('[role="option"][aria-selected="true"]');
    await type(box, "sketchbook");
    await key(box, "ArrowDown");
    expect(selected()?.querySelector(".t")?.textContent).toBe("Sketchbook Beta");

    await act(() => c.set({ convs: change === "reordered" ? [alpha, { ...beta, updatedAt: 30 }] : [alpha] }));
    const active = selected(), announced = box.getAttribute("aria-activedescendant");
    await key(box, "Enter");

    if (change === "reordered") {
      expect(open).toHaveBeenCalledExactlyOnceWith(beta.id);
      expect(active?.querySelector(".t")?.textContent).toBe("Sketchbook Beta");
      expect(announced).toBe(active?.id);
    } else {
      expect(open).not.toHaveBeenCalled();
      expect(active).toBeNull();
      expect(announced).toBeNull();
      expect(c.state.paletteOpen).toBe(true);
      await key(box, "ArrowDown");
      expect(selected()?.querySelector(".t")?.textContent).toBe("Sketchbook Alpha");
      await key(box, "Enter");
      expect(open).toHaveBeenCalledExactlyOnceWith(alpha.id);
    }
  });

  it("closes on Escape and on a click outside; a click runs a command; chats and templates are a keystroke away", async () => {
    const { c } = await setup();
    await seed(c, chat({ id: "conv_2", title: "Launch plan" }), [], false);
    await show(c);
    await click(byLabel("Search", root.querySelector(".ag-head")!));
    expect(root.querySelector(".ag-palette")).not.toBeNull();
    await key(document, "Escape");
    expect(c.state.paletteOpen).toBe(false);
    await act(() => c.togglePalette(true));
    await act(() => { root.querySelector(".ag-palette-backdrop")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(c.state.paletteOpen).toBe(false);
    await act(() => c.togglePalette(true));
    await type(root.querySelector<HTMLInputElement>(".ag-palette-input")!, "launch");
    await click(root.querySelector(".ag-palette-item"));
    await settle(20);
    expect(c.state.conv?.id).toBe("conv_2");
    await act(() => c.togglePalette(true));
    await type(root.querySelector<HTMLInputElement>(".ag-palette-input")!, "bug-hunt");
    await click(root.querySelector(".ag-palette-item"));
    await settle();
    expect(input().value).toBe("/bug-hunt ");
    await act(() => c.togglePalette(true));
    await type(root.querySelector<HTMLInputElement>(".ag-palette-input") as HTMLInputElement, "/fill");
    await click(root.querySelector(".ag-palette-item"));
    await settle();
    expect(input().value.trimEnd().endsWith("/fill")).toBe(true);
  });

  it("lists what applies now: Stop only while a run is going, chat commands only in a chat", async () => {
    const { c } = await setup();
    const ids = () => paletteCommands(c, c.state).map((x) => x.id);
    expect(ids()).not.toContain("run.stop");
    expect(ids()).not.toContain("chat.fork");
    expect(ids()).not.toContain("filter.all");
    expect(ids()).toContain("filter.bots");
    await seed(c, chat({ branches: [{ id: "main", label: "Main", createdAt: 1, updatedAt: 1, items: [], history: [] }, { id: "b2", label: "Shorter", createdAt: 2, updatedAt: 2, items: [], history: [] }], activeBranchId: "main" }), [run("r1")]);
    expect(ids()).toEqual(expect.arrayContaining(["chat.fork", "chat.compact", "branch.b2"]));
    expect(ids()).not.toContain("branch.main");
    const cmds = paletteCommands(c, { ...c.state, session: { ...c.state.session, running: true } });
    expect(cmds.map((x) => x.id)).toContain("run.stop");
    expect(cmds.map((x) => x.id)).not.toContain("chat.compact");
    expect(filterCommands(cmds, "  ")).toBe(cmds);
    expect(filterCommands(cmds, "new").slice(0, 2).map((x) => x.label)).toEqual(["New chat", "New bot…"]);
    // A command that throws shows the reason instead of breaking the palette.
    vi.spyOn(c, "forkChat").mockRejectedValue(new Error("No room"));
    paletteCommands(c, c.state).find((x) => x.id === "chat.fork")!.run();
    await settle();
    expect(c.state.error).toBe("No room");
  });

  it("the shortcuts: ⌘/ ⌘I ⌘⇧B ⌘⇧M ⌘. — and plain typing is never taken", async () => {
    const { c } = await setup();
    cleanups.push(installShortcuts(c));
    await show(c);
    const memory = vi.spyOn(c, "openMemory").mockResolvedValue();
    const stop = vi.spyOn(c, "stop").mockImplementation(() => {});
    await key(document, "/", { ctrlKey: true });
    expect(c.state.shortcutsOpen).toBe(true);
    const sheet = root.querySelector<HTMLElement>('[role="dialog"][aria-label="Keyboard shortcuts"]')!;
    expect(sheet.querySelectorAll(".ag-shortcuts-grid dt").length).toBe(SHORTCUTS.length);
    await click(byLabel("Close keyboard shortcuts", sheet));
    expect(c.state.shortcutsOpen).toBe(false);
    await key(document, "i", { metaKey: true });
    expect(c.state.inspectorOpen).toBe(true);
    expect(root.querySelector(".ag-inspector")).not.toBeNull();
    await key(document, "i", { metaKey: true });
    expect(root.querySelector(".ag-inspector")).toBeNull();
    await key(document, "B", { metaKey: true, shiftKey: true });
    expect(c.state.studioOpen).toBe(true);
    await act(() => c.closeBotStudio());
    await key(document, "M", { ctrlKey: true, shiftKey: true });
    expect(memory).toHaveBeenCalled();
    await key(document, ".", { metaKey: true });
    expect(stop).not.toHaveBeenCalled(); // nothing is running
    await act(() => c.set({ session: { ...c.state.session, running: true } }));
    await key(document, ".", { metaKey: true });
    expect(stop).toHaveBeenCalledTimes(1);
    // Typing in the composer, or composing text, is left alone.
    await key(input(), "k");
    await key(input(), "/");
    await key(input(), "k", { metaKey: true, isComposing: true });
    expect(c.state.paletteOpen).toBe(false);
    expect(c.state.shortcutsOpen).toBe(false);
    expect(shortcutFor({ key: "k", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false })).toBeUndefined();
    expect(shortcutFor({ key: "k", metaKey: true, ctrlKey: false, shiftKey: false, altKey: true, isComposing: false })).toBeUndefined();
    expect(shortcutFor({ key: "K", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, isComposing: false })).toBe("palette");
    expect(keyLabel("mod+shift+b", true)).toBe("⌘⇧B");
    expect(keyLabel("mod+shift+b", false)).toBe("Ctrl+Shift+B");
  });
});

describe("6 · Inspector", () => {
  const diffStep = { id: "st1", kind: "tool" as const, action: "editor.write.v1", title: "Edit a.ts", status: "ok" as const, startedAt: 1, endedAt: 2, diff: { path: "src/a.ts", additions: 1, deletions: 0, unified: "@@ -1 +1,2 @@\n a\n+b\n" } };
  const full = () => chat({
    activePlan: plan,
    pinnedContext: [{ id: "pin_1", kind: "text", label: "Ship date", content: "12 March", addedAt: 1 }],
    permissionRules: [{ id: "rule_1", actionPattern: "mail.send.v1", decision: "deny", scope: "chat", createdAt: 1 }],
    checkpoints: [{ id: "cp_1", runId: "r1", label: "Before the edit", itemCount: 2, historyLength: 2, createdAt: 1, files: [{ action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "a", afterContent: "a\nb", at: 1 }] }],
  });
  const openOn = async () => {
    const r = await setup();
    await seed(r.c, full(), [run("r1", { steps: [diffStep], segments: [{ type: "step", stepId: "st1" }, { type: "text", text: "Edited." }], model: "fake", files: [{ action: "notes.create.v1", app: "dev.mini.notes", title: "Summary note", existed: false, at: 1 }] })]);
    vi.spyOn(r.c, "contextMeter").mockReturnValue({ used: 1000, window: 10000, ratio: 0.1, estimated: false, near: false, breakdown: { system: 100, tools: 200, memory: 50, pinned: 50, history: 500, toolResults: 100 } });
    await show(r.c);
    await click(await headerAction("Details"));
    return r;
  };
  const pane = () => root.querySelector<HTMLElement>("aside.ag-inspector")!;
  /** Undo beside a change in "Changes you can undo". */
  const undoOf = (el: ParentNode) => byLabel("Undo this reply's changes to 1 file: Before the edit", el as HTMLElement);
  const undoes = (c: Controller) => vi.spyOn(c, "restoreCheckpointFiles").mockImplementation(async (_id, o) => (o?.dryRun
    ? { restored: 0, errors: [], steps: [{ path: "src/a.ts", action: "editor.write.v1", op: "restore" as const }] } : { restored: 1, errors: [] }));
  const tab = (name: string) => must([...pane().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((t) => t.textContent === name), `the ${name} tab`);
  // The sections that are not tabs are rows of the Inspector's "More sections" menu.
  const sectionRows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More sections"] [role="menuitem"]')];
  const sections = async () => {
    if (!sectionRows().length) await click(must(pane().querySelector<HTMLButtonElement>('button[aria-label="More sections"]'), "More sections"));
    return sectionRows().map((r) => r.textContent?.trim());
  };
  const section = async (name: string) => { await sections(); await click(must(sectionRows().find((r) => r.textContent?.trim() === name), `the ${name} row`)); };

  it("Run: the run's facts, its trace and its checkpoints", async () => {
    const { c, views } = await openOn();
    expect(c.state.inspectorOpen).toBe(true);
    expect([...pane().querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(["Run", "Agents", "Changes", "Files", "Context"]);
    expect(await sections()).toEqual(["Plan", "Timeline", "Issues", "Rules", "Health"]);
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(tab("Run").getAttribute("aria-selected")).toBe("true");
    const body = must(pane().querySelector(".ag-inspector-body"), "the inspector body");
    expect(body.getAttribute("aria-label")).toBe("Run");
    expect(body.textContent).toContain("Tidy my notes");
    expect(body.textContent).toContain("1 action of 25 allowed");
    expect(body.textContent).toContain("Mode" + "Work");
    await click(btn("See steps", body));
    expect(views[views.length - 1]).toMatchObject({ view: "run", params: { runId: "r1" } });
    expect(must(body.querySelector(".ag-checkpoint-list"), "the changes you can undo").textContent).toContain("Before the edit");
    const restore = undoes(c);
    // As under the reply: the press only checks, and asks once.
    await click(undoOf(body));
    await settle();
    expect(restore.mock.calls).toEqual([["cp_1", { dryRun: true }]]);
    await click(btn("Yes, undo", body));
    await settle();
    expect(restore).toHaveBeenLastCalledWith("cp_1", { targets: [{ path: "src/a.ts", action: "editor.write.v1" }] });
    expect(body.textContent).toContain("Put back 1 file.");
    await click(byLabel("Close inspector", pane()));
    expect(root.querySelector(".ag-inspector")).toBeNull();
  });

  it("Run: claims one undo before repaint", async () => {
    const { c } = await openOn();
    const restore = undoes(c);
    await click(undoOf(pane()));
    await settle();
    const yes = must(btn("Yes, undo", pane()), "the confirmation");
    await act(() => { yes.click(); yes.click(); });
    await settle();
    expect(restore.mock.calls.filter(([, o]) => !o?.dryRun)).toHaveLength(1);
    expect(pane().textContent).toContain("Put back 1 file.");
  });

  it("Run: an undo waiting for its answer is retired as soon as Inspector closes", async () => {
    const { c } = await openOn();
    const restore = undoes(c);
    const writes = () => restore.mock.calls.filter(([, o]) => !o?.dryRun);
    await click(undoOf(pane()));
    await settle();
    const stale = must(btn("Yes, undo", pane()), "the confirmation");
    await click(byLabel("Close inspector", pane()));
    await act(() => { stale.click(); });
    expect(writes()).toEqual([]);
    await click(await headerAction("Details"));
    await click(undoOf(pane()));
    await settle();
    await click(btn("Yes, undo", pane()));
    expect(writes()).toHaveLength(1);
  });

  it("Plan and Files: the chat's plan with its actions, and what the run changed", async () => {
    const { c } = await openOn();
    await section("Plan");
    expect(c.state.inspectorTab).toBe("plan");
    // An open section is a tab while it is open.
    expect(tab("Plan").getAttribute("aria-selected")).toBe("true");
    const approve = vi.spyOn(c, "approvePlan").mockResolvedValue(true);
    expect(must(pane().querySelector('[aria-label="Plan: Tag the notes"]'), "the plan").textContent).toContain("List the notes");
    await click(btn("Start", pane()));
    expect(approve).toHaveBeenCalled();
    await click(tab("Changes"));
    expect(must(pane().querySelector(".ag-inspector-body"), "the inspector body").getAttribute("aria-label")).toBe("Changes");
    expect(pane().textContent).toContain("src/a.ts");
    const made = must(byLabel("Files this run made or replaced", pane()), "the made files list");
    expect(made.textContent).toContain("Summary note");
    expect(made.textContent).toContain("New");
  });

  it("Context pin: submits the visible wording once while an acknowledgement is pending", async () => {
    const { c } = await openOn();
    await click(tab("Context"));
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const save = vi.spyOn(c, "pinContext").mockReturnValueOnce(held).mockResolvedValue(undefined);
    const pin = must(byLabel<HTMLInputElement>("Context to pin", pane()), "the pin field");
    const submit = () => must(pin.form, "the pin form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    try {
      await type(pin, "Old wording");
      await act(() => {
        pin.value = "Final review wording";
        pin.dispatchEvent(new Event("input", { bubbles: true }));
        submit();
        submit();
      });
      expect(save).toHaveBeenCalledExactlyOnceWith({ kind: "text", label: "Final review wording", content: "Final review wording" });
      expect(btn("Pinning…", pane())?.disabled).toBe(true);
      await type(pin, "A separate context note");
      await act(() => { submit(); });
      expect(save).toHaveBeenCalledTimes(1);
      await act(async () => { finish(); await held; });
      await vi.waitFor(() => expect(btn("Pin", pane())?.disabled).toBe(false));
      expect(pin.value).toBe("A separate context note");
      await act(async () => { submit(); });
      expect(save).toHaveBeenCalledTimes(2);
      expect(save).toHaveBeenLastCalledWith({ kind: "text", label: "A separate context note", content: "A separate context note" });
    } finally { finish(); }
  });

  async function startContextPin() {
    const { c } = await openOn();
    await click(tab("Context"));
    let confirm!: () => void;
    const save = vi.spyOn(c, "pinContext").mockImplementationOnce(() => new Promise<void>((resolve) => { confirm = resolve; }));
    save.mockResolvedValue(undefined);
    const pin = () => {
      const el = byLabel<HTMLInputElement>("Context to pin", pane());
      assert(el, "Missing the Inspector's context pin field");
      return el;
    };
    const submit = () => act(async () => {
      must(pin().form, "the pin form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    const first = "Keep the diagrams editable";
    await type(pin(), first);
    await submit();
    expect(save).toHaveBeenCalledExactlyOnceWith({ kind: "text", label: first, content: first });
    return { c, pin, first, submit, save, finish: () => act(async () => { confirm(); await Promise.resolve(); }) };
  }

  it.each(["edited", "retyped the same words"] as const)("Context pin: a late confirmation preserves text the person %s", async (edit) => {
    const { pin, first, save, finish, submit } = await startContextPin();
    const newer = edit === "edited" ? "Review the figures with the team" : first;
    const field = pin();
    field.focus();
    await type(field, "");
    await type(field, newer);
    await finish();
    expect(field.value).toBe(newer);
    expect(document.activeElement).toBe(field);
    expect(save).toHaveBeenCalledTimes(1);

    await submit();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith({ kind: "text", label: newer, content: newer });
    expect(field.value).toBe("");
  });

  it("Context pin: a late confirmation does not clear the draft in a different chat", async () => {
    const { c, pin, save, finish } = await startContextPin();
    await seed(c, chat({ id: "conv_2", title: "Other project", lastRunId: undefined }));
    expect(c.state.conv?.id).toBe("conv_2");
    const field = pin();
    const newer = "Keep the schedule in the brief";
    await type(field, newer);
    await finish();
    expect(field.value).toBe(newer);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("Context pin: an earlier visit cannot clear the field after closing and reopening Inspector", async () => {
    const { pin, save, finish } = await startContextPin();
    await click(byLabel("Close inspector", pane()));
    await click(byLabel("Details", root.querySelector(".ag-head")!));
    await click(tab("Context"));
    const field = pin();
    const newer = "Remember the visual examples";
    await type(field, newer);
    await finish();
    expect(field.value).toBe(newer);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("Context pin: a confirmed save clears the unchanged draft from its own opening only", async () => {
    const { pin, first, save, finish } = await startContextPin();
    expect(pin().value).toBe(first);
    await finish();
    expect(pin().value).toBe("");
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("Context: where the tokens go, pinned context and permission rules, each editable", async () => {
    const { c } = await openOn();
    await click(tab("Context"));
    const body = (pane().querySelector(".ag-inspector-body") as HTMLElement);
    expect(body.querySelector(".ag-ctx-breakdown")!.textContent).toContain("10% full. Plenty of room left.1k of 10k tokens");
    expect(body.querySelector(".mem-bar")!.getAttribute("aria-label")).toBe("Your conversation 50%, What tools brought back 10%, Tools it can use 20%, Mini's instructions 10%, Saved notes 5%, Pinned 5%");
    expect([...body.querySelectorAll(".mem-parts li")].map((li) => li.getAttribute("data-part"))).toEqual(["history", "toolResults", "tools", "system", "memory", "pinned"]);
    expect(body.querySelector(".ag-pin-list")!.textContent).toContain("Ship date");
    const pin = byLabel<HTMLInputElement>("Context to pin", body)!;
    expect(btn("Pin", body)!.disabled).toBe(true);
    await type(pin, "Budget is 40k");
    await act(async () => { pin.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 30)); });
    expect(c.state.conv?.pinnedContext?.map((p) => p.content)).toEqual(["12 March", "Budget is 40k"]);
    expect(pin.value).toBe("");
    await click(byLabel("Unpin Ship date", body));
    await settle(30);
    expect(c.state.conv?.pinnedContext?.map((p) => p.label)).toEqual(["Budget is 40k"]);
    expect(body.querySelector(".ag-rule-list")!.textContent).toContain("mail.send.v1");
    const decision = byLabel<HTMLSelectElement>("Decision", body) as HTMLSelectElement;
    await act(() => { decision.value = "allow"; decision.dispatchEvent(new Event("change", { bubbles: true })); });
    const pattern = byLabel<HTMLInputElement>("Action pattern", body) as HTMLInputElement;
    await type(pattern, "notes.*");
    await act(async () => { pattern.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 30)); });
    expect(c.state.conv?.permissionRules?.map((r) => `${r.decision} ${r.actionPattern} ${r.scope}`)).toEqual(["deny mail.send.v1 chat", "allow notes.* chat"]);
    await click(byLabel("Remove rule deny mail.send.v1", body));
    await settle(30);
    expect(c.state.conv?.permissionRules?.map((r) => r.actionPattern)).toEqual(["notes.*"]);
  });

  it("Context: a rule for every chat in the workspace is kept apart from the chat's own, saved, and removable", async () => {
    const { c } = await openOn();
    await click(tab("Context"));
    const body = (pane().querySelector(".ag-inspector-body") as HTMLElement);
    expect(body.querySelector('[aria-label="Workspace permission rules"]')).toBeNull();
    const where = byLabel<HTMLSelectElement>("Applies to", body) as HTMLSelectElement;
    expect([...where.options].map((o) => o.textContent)).toEqual(["This chat", "Every chat"]);
    await act(() => { where.value = "workspace"; where.dispatchEvent(new Event("change", { bubbles: true })); });
    const decision = byLabel<HTMLSelectElement>("Decision", body) as HTMLSelectElement;
    await act(() => { decision.value = "deny"; decision.dispatchEvent(new Event("change", { bubbles: true })); });
    const pattern = byLabel<HTMLInputElement>("Action pattern", body) as HTMLInputElement;
    await type(pattern, "files.delete.*");
    await act(async () => { pattern.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 30)); });
    expect(c.state.workspaceRules?.map((r) => `${r.decision} ${r.actionPattern} ${r.scope}`)).toEqual(["deny files.delete.* workspace"]);
    expect(c.state.conv?.permissionRules?.map((r) => r.actionPattern)).toEqual(["mail.send.v1"]);
    expect((body.querySelector('[aria-label="Workspace permission rules"]') as HTMLElement).textContent).toContain("files.delete.*");
    c.set({ workspaceRules: undefined });
    await act(async () => { await c.refreshWorkspaceRules(); });
    expect(c.state.workspaceRules?.map((r) => r.actionPattern)).toEqual(["files.delete.*"]);
    await click(byLabel("Remove workspace rule deny files.delete.*", body));
    await settle(30);
    expect(c.state.workspaceRules).toEqual([]);
    expect(body.querySelector('[aria-label="Workspace permission rules"]')).toBeNull();
  });

  it("says so when there is nothing to show, and gives a bot its own tab", async () => {
    const { c } = await setup();
    await act(() => c.toggleInspector(true, "plan"));
    await act(() => render(<Inspector c={c} s={c.state} />, root));
    expect(root.textContent).toContain("No plan in this chat");
    await click(btn("Switch to Plan", root));
    expect(c.state.interactionMode).toBe("plan");
    await act(() => { c.toggleInspector(true, "files"); render(<Inspector c={c} s={c.state} />, root); });
    expect(root.textContent).toContain("This run changed no files.");
    await act(() => { c.toggleInspector(true, "context"); render(<Inspector c={c} s={c.state} />, root); });
    expect(root.textContent).toContain("Nothing is in the memory yet.");
    expect(root.textContent).toContain("Send a first message to pin context to this chat.");
    await act(async () => { await c.createBot("Orion"); });
    await act(() => { c.toggleInspector(true, "bot"); render(<Inspector c={c} s={c.state} sheet />, root); });
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(["Run", "Agents", "Changes", "Files", "Context", "Bot"]);
    expect(root.querySelector(".ag-inspector-sheet")!.textContent).toContain("Orion");
    await click(btn("Open bot settings", root));
    expect(c.state.studioOpen).toBe(true);
    expect(c.state.studioBotId).toBe(c.state.conv!.id);
    await act(() => { c.toggleInspector(false); render(<Inspector c={c} s={c.state} />, root); });
    expect(root.innerHTML).toBe("");
  });
});

describe("7 · Navigator: filters, branches and forks", () => {
  it.each(["saved chats", "confirmed empty"] as const)("recovers %s after an unreadable chat list at startup", async content => {
    const { mini } = stub();
    mini.model.models = async () => [];
    const stream = vi.fn(mini.capStream);
    mini.capStream = stream;
    const c = new Controller(mini as never, init);
    controllers.push(c);
    if (content === "saved chats") {
      await c.store.saveConversation(chat({ id: "conv_recovered", title: "Recovered fixture chat", items: [], history: [] }));
    }
    const listed = await c.store.listConversations();
    const read = vi.spyOn(c.store, "listConversations").mockRejectedValue(new Error("Fixture chat list unavailable"));
    const opened = vi.spyOn(c, "open");
    await c.load({ openLast: true });
    await show(c);
    const list = byLabel("Chats", root)!;
    expect(list.textContent).toContain("Could not read saved chats.");
    expect(list.textContent).not.toContain("No chats yet");
    expect(opened).not.toHaveBeenCalled();

    let finish!: (value: typeof listed) => void;
    const held = new Promise<typeof listed>(resolve => { finish = resolve; });
    read.mockReturnValueOnce(held);
    const count = read.mock.calls.length;
    const retry = btn("Retry chat list", list)!;
    expect(retry).toBeDefined();
    await act(() => { retry.click(); retry.click(); });
    expect(read).toHaveBeenCalledTimes(count + 1);
    expect(list.textContent).toContain("Reading saved chats…");
    expect(list.textContent).not.toContain("No chats yet");
    await act(async () => { finish(listed); await held; });
    expect(list.textContent).toContain(content === "saved chats" ? "Recovered fixture chat" : "No chats yet");
    expect(btn("Retry chat list", list)).toBeUndefined();
    expect(opened).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });

  it("does not reveal a delayed startup chat list in the next workspace", async () => {
    const { mini, listeners } = stub();
    mini.model.models = async () => [];
    const c = new Controller(mini as never, init);
    controllers.push(c);
    await c.store.saveConversation(chat({ id: "previous", title: "Previous workspace fixture", items: [], history: [] }));
    const older = await c.store.listConversations();
    const read = vi.spyOn(c.store, "listConversations").mockRejectedValue(new Error("Fixture list unavailable"));
    await c.load({ openLast: false });
    await show(c);
    const list = byLabel("Chats", root)!;
    const retry = btn("Retry chat list", list)!;
    expect(retry).toBeDefined();

    let finish!: (value: typeof older) => void;
    const held = new Promise<typeof older>(resolve => { finish = resolve; });
    read.mockImplementation(() => mini.context.workspace === "test" ? held : Promise.resolve([]));
    await act(() => {
      retry.click();
      mini.context = { workspace: "next-fixture-workspace" };
      for (const listener of listeners.get("context") ?? []) listener({ context: mini.context });
    });
    await vi.waitFor(() => expect(list.textContent).toContain("No chats yet"));
    await act(async () => { finish(older); await held; });
    expect(list.textContent).toContain("No chats yet");
    expect(list.textContent).not.toContain("Previous workspace fixture");
  });

  it("offers one scoped chat search retry instead of saying there are no matches after a failed read", async () => {
    const { c } = await setup();
    await seed(c, chat({ id: "conv_report", title: "Fixture report", project: "Work" }), [], false);
    await seed(c, chat({ id: "conv_personal", title: "Fixture journal", project: "Personal" }), [], false);
    const search = vi.spyOn(c.store, "searchConversations").mockRejectedValueOnce(new Error("Fixture storage unavailable"));
    await show(c);
    const list = byLabel("Chats", root)!;
    const field = byLabel<HTMLInputElement>("Search chats", list)!;
    const project = byLabel<HTMLSelectElement>("Project", list)!;
    await act(() => { project.value = "Work"; project.dispatchEvent(new Event("change", { bubbles: true })); });
    await type(field, "Fixture");
    await vi.waitFor(() => expect(search).toHaveBeenCalledExactlyOnceWith("Fixture", 30, ["conv_report"]));
    await vi.waitFor(() => expect(list.textContent).toContain("Could not search chats."));
    expect(list.textContent).not.toContain("No chat matches");
    const retry = btn("Retry search", list)!;
    expect(retry).toBeDefined();
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(list.querySelector("button.hit")?.textContent).toContain("Fixture report"));
    expect(search.mock.calls).toEqual([["Fixture", 30, ["conv_report"]], ["Fixture", 30, ["conv_report"]]]);
    expect(list.textContent).not.toContain("Fixture journal");
    expect(btn("Retry search", list)).toBeUndefined();
    expect(field.value).toBe("Fixture");

    await type(field, "No matching report words");
    await vi.waitFor(() => expect(list.textContent).toContain("No chat matches “No matching report words”."));
    expect(btn("Retry search", list)).toBeUndefined();
  });

  it("does not show an older chat search failure over newer matches", async () => {
    const { c } = await setup();
    await seed(c, chat({ id: "conv_report", title: "Current report" }), [], false);
    let rejectOld!: (error: Error) => void;
    const oldRead = new Promise<never>((_, reject) => { rejectOld = reject; });
    const search = vi.spyOn(c.store, "searchConversations").mockReturnValueOnce(oldRead);
    await show(c);
    const list = byLabel("Chats", root)!;
    const field = byLabel<HTMLInputElement>("Search chats", list)!;
    await type(field, "Old words");
    await vi.waitFor(() => expect(search).toHaveBeenCalledExactlyOnceWith("Old words", 30, ["conv_report"]));
    await type(field, "Current report");
    await vi.waitFor(() => expect(list.querySelector("button.hit")?.textContent).toContain("Current report"));
    await act(async () => { rejectOld(new Error("Late storage error")); });
    expect(list.querySelector("button.hit")?.textContent).toContain("Current report");
    expect(list.textContent).not.toContain("Could not search chats.");
    expect(btn("Retry search", list)).toBeUndefined();
  });

  it("All / Bots / Running / Unread narrow the list, and an empty filter says so", async () => {
    const { c } = await setup();
    await act(async () => { await c.createBot("Orion"); });
    await seed(c, chat({ id: "conv_run", title: "Long task", lastStatus: "running" }), [], false);
    await seed(c, chat({ id: "conv_plain", title: "Quiet chat" }), [], false);
    await show(c);
    const bar = byLabel("Filter chats", root)!;
    const titles = () => [...root.querySelectorAll(".ag-list .row .t")].map((t) => t.textContent).sort();
    const pressed = () => [...bar.querySelectorAll("button")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
    expect([...bar.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["All", "Bots", "Running"]); // nothing needs you and nothing is unread
    expect(pressed()).toEqual(["All"]);
    expect(titles()).toEqual(["Long task", "Orion", "Quiet chat"]);
    await click(btn("Bots", bar));
    expect(c.state.chatFilter).toBe("bots");
    expect(pressed()).toEqual(["Bots"]);
    expect(titles()).toEqual(["Orion"]);
    await click(btn("Running", bar));
    expect(titles()).toEqual(["Long task"]);
    expect(root.querySelector(".ag-list .row .conv-spin")).not.toBeNull();
    // One chosen earlier stays while it is chosen, though nothing passes it any more.
    await act(async () => { c.setChatFilter("unread"); });
    expect(pressed()).toEqual(["Unread"]);
    expect(titles()).toEqual([]);
    expect(root.querySelector(".ag-list")!.textContent).toContain("Nothing unread.");
    await click(btn("Show all chats", root));
    expect(c.state.chatFilter).toBe("all");
    expect(titles().length).toBe(3);
    // The existing navigator is intact.
    expect(root.querySelector('nav.ag-list[aria-label="Chats"]')).not.toBeNull();
    expect(byLabel("Search chats", root)).not.toBeNull();
    expect(root.querySelectorAll(".ag-list .del").length).toBe(3);
  });

  it("the filter reads live sessions and unread marks, not only what was stored", () => {
    const s = { sessions: { a: { running: true } }, conv: { id: "open" } } as never;
    expect(matchesFilter(s, { id: "a", title: "A", updatedAt: 1 }, "running")).toBe(true);
    expect(matchesFilter(s, { id: "b", title: "B", updatedAt: 1, lastStatus: "waiting" }, "running")).toBe(true);
    expect(matchesFilter(s, { id: "b", title: "B", updatedAt: 1, lastStatus: "done" }, "running")).toBe(false);
    expect(matchesFilter(s, { id: "b", title: "B", updatedAt: 1, unread: true }, "unread")).toBe(true);
    expect(matchesFilter(s, { id: "open", title: "Open", updatedAt: 1, unread: true }, "unread")).toBe(false);
    expect(matchesFilter(s, { id: "b", title: "B", updatedAt: 1 }, "bots")).toBe(false);
    expect(matchesFilter(s, { id: "b", title: "B", updatedAt: 1 }, "all")).toBe(true);
  });

  it("the branch bar shows the branches and switches between them", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1")]);
    await show(c);
    expect(root.querySelector(".ag-branch-bar")).toBeNull(); // one thread: no bar
    await click(byLabel("Try another direction from this message", root));
    await settle(40);
    await settle(); // The composer restores its draft before applying the branch prompt.
    const bar = () => root.querySelector<HTMLElement>(".ag-branch-bar")!;
    const tabs = () => [...bar().querySelectorAll<HTMLButtonElement>("button[aria-pressed]")];
    expect(c.state.conv?.branches?.length).toBe(2);
    expect(tabs().length).toBe(2);
    const active = c.state.conv!.activeBranchId!;
    expect(tabs().filter((b) => b.getAttribute("aria-pressed") === "true").length).toBe(1);
    expect(input().value).toBe("Tidy my notes"); // the message came back to the composer to be changed
    expect(c.state.conv!.items.length).toBe(0);
    expect(root.querySelector(".ag-topbar-badges")!.textContent).toContain("New direction");
    const other = tabs().find((b) => b.getAttribute("aria-pressed") === "false")!;
    const sw = vi.spyOn(c, "switchChatBranch");
    await click(other);
    await settle(40);
    expect(sw).toHaveBeenCalledTimes(1);
    expect(c.state.conv!.activeBranchId).not.toBe(active);
    expect(c.state.conv!.items.map((i) => i.id)).toEqual(["m1", "i1"]); // the first thread, as it was
    expect(root.querySelector(".ag-list .row .ag-fork-badge")!.getAttribute("aria-label")).toBe("2 branches");
  });

  it("a fork says where it came from, in the list and above the thread, and leads back there", async () => {
    const { c } = await setup();
    await seed(c, chat(), [run("r1")]);
    await show(c);
    await click(byLabel("More actions for this message", root));
    await click(btn("Fork from hereNew chat with the history up to this message"));
    await click(btn("Fork"));
    await settle(40);
    const fork = c.state.conv!;
    expect(fork.id).not.toBe("conv_1");
    expect(fork.forkOf).toMatchObject({ conversationId: "conv_1", title: "Notes" });
    expect(byLabel("Forked from Notes", root.querySelector(".ag-list")!)).not.toBeNull();
    expect(root.querySelector(".ag-topbar-badges")!.textContent).toContain("Fork");
    const back = btn("Forked from Notes", root.querySelector(".ag-branch-bar")!)!;
    expect(back.disabled).toBe(false);
    await click(back);
    await settle(30);
    expect(c.state.conv?.id).toBe("conv_1");
    expect(root.querySelector(".ag-branch-bar")).toBeNull();
    // A finished run offers the same from the ⋯ menu in its footer.
    const forkChat = vi.spyOn(c, "forkChat").mockResolvedValue(undefined);
    await click(byLabel("More actions for this answer", root));
    await click(btn("Fork from hereNew chat with the history up to this answer"));
    await click(btn("Fork"));
    expect(forkChat).toHaveBeenCalledWith("i1");
  });
});

describe("8 · Tasks and the side panel", () => {
  it("a bot's run links to the bot and shows its mode", async () => {
    const { c } = await setup();
    await act(async () => { await c.createBot("Orion"); });
    const bot = c.state.convs.find((x) => x.title === "Orion")!;
    await c.store.saveRun(run("r_bot", { conversationId: bot.id, title: "Morning check", interactionMode: "review", status: "error", error: "The model refused." }));
    const open = vi.spyOn(c, "open");
    const onOpenChat = vi.fn();
    await act(() => render(<Tasks c={c} onOpenChat={onOpenChat} />, root));
    await settle(30);
    const row = [...root.querySelectorAll<HTMLElement>(".trow")].find((r) => r.textContent?.includes("Morning check"))!;
    expect(row.textContent).toContain("Review");
    expect(row.textContent).toContain("The model refused.");
    await click(byLabel("Open bot Orion", row));
    await settle(20);
    expect(open).toHaveBeenCalledExactlyOnceWith(bot.id, expect.any(Function));
    expect(onOpenChat).toHaveBeenCalled();
    expect(btn("See steps", row)).toBeTruthy();
  });

  it("the panel's switcher shows the mode, moves with Home and End, and opens the full view", async () => {
    const { c, views } = await setup();
    await seed(c, chat(), [run("r1")]);
    await act(() => render(<Panel c={c} />, root));
    expect(root.querySelector(".ag-switch")!.textContent).not.toContain("Plan");
    await act(() => c.setInteractionMode("plan"));
    expect(root.querySelector(".ag-switch")!.textContent).toContain("Plan");
    const trigger = root.querySelector<HTMLButtonElement>(".ag-switch-btn")!;
    await click(trigger);
    const menu = root.querySelector<HTMLElement>('[role="menu"][aria-label="Chats and bots"]')!;
    const items = [...menu.querySelectorAll<HTMLButtonElement>("button")];
    await key(document, "End");
    expect(document.activeElement).toBe(items[items.length - 1]);
    expect(items[items.length - 1].textContent).toContain("Open in full view");
    await key(document, "Home");
    expect(document.activeElement).toBe(items[0]);
    await key(document, "Escape");
    expect(root.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    await click(trigger);
    await click([...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Open in full view")));
    expect(views[views.length - 1]).toMatchObject({ view: "main", slot: "full-page", params: { conversationId: "conv_1" } });
    expect(root.querySelector('[role="menu"]')).toBeNull();
  });
});

describe("persistent goal controls", () => {
  it("starts a goal from the composer and shows it in the inspector", async () => {
    const { c } = await setup();
    await show(c);
    await type(input(), "/goal Ship the feature");
    await key(input(), "Enter");
    await vi.waitFor(() => expect(c.state.conv?.goal?.objective).toBe("Ship the feature"));
    await c.session.idle();
    expect((await c.store.getConversation(c.state.conv!.id))?.goal).toMatchObject({ objective: "Ship the feature", status: "active" });
    expect(c.state.inspectorTab).toBe("plan");
    await act(() => render(<Inspector c={c} s={c.state} />, root));
    expect(byLabel("Goal", root)?.textContent).toContain("Ship the feature");
    expect(byLabel("Goal", root)?.textContent).toContain("Continuations:");
  });

  it("shows evidence and does not resume when the model cannot be verified", async () => {
    const { c } = await setup();
    await seed(c, chat({ goal: {
      id: "goal_1", objective: "Ship the feature", status: "active", createdAt: 1, updatedAt: 1,
      successCriteria: [{ id: "c1", text: "Tests pass", met: true, evidence: "18 tests passed" }, { id: "c2", text: "Review complete", met: false }],
      limits: { maxContinuations: 20, maxTokens: 1000, maxMinutes: 10 }, usage: { tokens: 40, ms: 1000, continuations: 2 },
    } }));
    c.set({ models: [] });
    c.toggleInspector(true, "plan");
    const draw = async () => { await act(() => render(<Inspector c={c} s={c.state} />, root)); };
    await draw();
    const card = byLabel("Goal", root)!;
    expect(card.textContent).toContain("Tests pass");
    // On a press, and not only for a pointer that rests on the word.
    expect([...card.querySelectorAll("details")].find((d) => d.querySelector("summary")?.textContent === "Evidence")?.textContent).toContain("18 tests passed");
    expect(card.textContent).toContain("2 / 20");
    await click(btn("Pause", card));
    await vi.waitFor(async () => expect((await c.store.getConversation("conv_1"))?.goal?.status).toBe("paused"));
    await draw();
    expect(btn("Resume", root)).toBeTruthy();
    await click(btn("Resume", root));
    await vi.waitFor(() => expect(c.state.error).toContain("Could not verify the model"));
    expect((await c.store.getConversation("conv_1"))?.goal?.status).toBe("paused");
    await draw();
    await click(btn("Clear", root));
    await vi.waitFor(async () => expect((await c.store.getConversation("conv_1"))?.goal).toBeUndefined());
  });

  it("routes goal slash commands through the controller", async () => {
    const { c } = await setup();
    await c.send("/goal Build a report");
    await c.session.idle();
    expect(c.state.conv?.goal?.objective).toBe("Build a report");
    expect(await c.send("/goal pause")).toBe(true);
    expect(c.state.conv?.goal?.status).toBe("paused");
    expect(await c.send("/goal")).toBe(true);
    expect(c.state.info).toContain("Build a report");
    expect(await c.send("/goal clear")).toBe(true);
    expect(c.state.conv?.goal).toBeUndefined();
  });

  it("pauses a goal while its model call is running", async () => {
    const { c, mini } = await setup();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const calling = new Promise<void>((resolve) => { started = resolve; });
    let calls = 0;
    mini.capStream = async function* () {
      calls++;
      started();
      await gate;
      yield { type: "text", text: "Current work finished." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    };
    await c.send("/goal Complete the report");
    await calling;
    expect(await c.goalCommand("pause")).toBe(true);
    release();
    await c.session.idle();
    const stored = await c.store.getConversation(c.state.conv!.id);
    expect(calls).toBe(1);
    expect(stored?.goal).toMatchObject({ status: "paused", stopReason: "paused", usage: { continuations: 0 } });
    expect(c.state.conv?.goal?.status).toBe("paused");
  });
});

describe("AGT-25 · Done in the worktree", () => {
  const wt = { path: "/repo/.mini/worktrees/fix", branch: "mini/fix", base: "main", baseCommit: "abc", repo: "/repo", createdAt: 1 };
  const git = (files: string[]) => ({
    status: async () => ({ repo: wt.path, branch: wt.branch, head: "d", upstream: null, ahead: 0, behind: 0, files: [], clean: true }),
    diff: async () => ({ files: files.map((path) => ({ path, additions: 1, deletions: 0, binary: false })), patch: null, truncated: false, additions: files.length, deletions: 0, staged: false, base: "abc" }),
  });

  it("ends a worktree thread's finished run with the card naming its branch and files", async () => {
    const { c, mini } = await setup();
    (mini as Record<string, unknown>).git = git(["src/a.ts", "src/b.ts"]);
    await seed(c, chat({ worktree: wt }), [run("r1")]);
    await show(c);
    await settle();
    const card = root.querySelector("section.ag-wt-done");
    expect(card?.getAttribute("aria-label")).toBe("Done in the worktree · 2 files changed");
    expect(card?.textContent).toContain("mini/fix");
    expect(card && btn("Create PR", card)).toBeTruthy();
    expect(card && btn("Remove worktree…", card)).toBeTruthy();
  });

  it("shows no card in a chat without a worktree, or when the worktree has no changes", async () => {
    const { c, mini } = await setup();
    (mini as Record<string, unknown>).git = git(["src/a.ts"]);
    await seed(c, chat(), [run("r1")]);
    await show(c);
    await settle();
    expect(root.querySelector(".ag-wt-done")).toBeNull();
    (mini as Record<string, unknown>).git = git([]);
    await seed(c, chat({ id: "conv_2", worktree: wt }), [run("r1", { conversationId: "conv_2" })]);
    await settle();
    expect(root.querySelector(".ag-wt-done")).toBeNull();
  });
});
