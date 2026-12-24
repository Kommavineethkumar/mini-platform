// @vitest-environment happy-dom
// Stream with its companions in a real DOM: the rail lists them with what each is doing and Manage, Add a companion makes a
// Read mode bot through the Agent's own action, a post wakes them, and their replies show under the entry (summary in bold,
// the text folded past a few lines). Nothing of it runs while the lab is off.
import { botLook } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPLIES_KEY, STREAM_TOPIC, type StreamReply } from "../src/core/stream/companions";
import type { Conversation } from "../src/core/types";
import { StreamWithCompanions, type StreamCompanionsMini } from "../src/ui/stream/Companions";

const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();
const NOTES = [
  { id: "n_1", text: "Plan the launch for Friday", pinned: false, createdAt: at(9, 9), updatedAt: at(9, 9) },
  { id: "n_2", text: "Lunch with Sam", pinned: false, createdAt: at(9, 10), updatedAt: at(9, 10) },
];
const scout: Conversation = {
  id: "bot_scout", title: "Scout", createdAt: at(8, 9), updatedAt: at(8, 9), items: [], history: [], bot: true, titleSet: true, botMode: "read",
  botTriggers: [{ id: "stream-entry", kind: "event", label: "New Stream entry", enabled: true, eventTopic: STREAM_TOPIC }], botIdentity: { tagline: "spots risks" },
};
const other: Conversation = { id: "bot_other", title: "Helper", createdAt: at(8, 9), updatedAt: at(8, 9), items: [], history: [], bot: true };
const reply = (patch: Partial<StreamReply> = {}): StreamReply => ({ noteId: "n_1", botId: "bot_scout", botName: "Scout", summary: "Friday is a holiday", text: "The office is **closed** that day.", at: at(9, 9) + 60_000, runId: "run_1", ...patch });

function stub(o: { settings?: Record<string, unknown>; bots?: Conversation[]; replies?: StreamReply[]; runs?: Record<string, unknown> } = {}) {
  const kv = new Map<string, unknown>();
  const bots = o.bots ?? [scout, other];
  kv.set("conversations", bots.map((b) => ({ id: b.id, title: b.title, updatedAt: b.updatedAt, bot: true, ...(b.lastRunId ? { lastRunId: b.lastRunId, lastStatus: b.lastStatus } : {}) })));
  for (const b of bots) kv.set(`conv:${b.id}`, b);
  if (o.replies) kv.set(REPLIES_KEY, o.replies);
  for (const [id, run] of Object.entries(o.runs ?? {})) kv.set(`run:${id}`, run);
  const calls: { action: string; input: Record<string, unknown> }[] = [];
  const opened: unknown[] = [];
  const listeners = new Map<string, ((v: unknown) => void)[]>();
  const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const mini = {
    settings: o.settings ?? { labsStream: true },
    context: { workspace: "ws1" },
    on: (ev: string, cb: (v: unknown) => void) => { listeners.set(ev, [...(listeners.get(ev) ?? []), cb]); return () => {}; },
    invoke: vi.fn(async (action: string, input: Record<string, unknown>) => {
      calls.push({ action, input });
      if (action === "notes.list.v1") return { status: "ok", output: { notes: NOTES }, invocation: "i" };
      if (action === "notes.create.v1") return { status: "ok", output: { note: { id: "n_3", text: input.text, pinned: false, createdAt: at(9, 14), updatedAt: at(9, 14) } }, invocation: "i" };
      if (action === "agent.bot.create.v1") {
        const id = "bot_new";
        const conv = { ...scout, id, title: input.title as string, botIdentity: input.identity as never };
        kv.set(`conv:${id}`, conv);
        kv.set("conversations", [...(kv.get("conversations") as unknown[]), { id, title: conv.title, updatedAt: 1, bot: true }]);
        return { status: "ok", output: { conversationId: id, bot: true }, invocation: "i" };
      }
      return { status: "ok", output: {}, invocation: "i" };
    }),
    request: vi.fn(async () => ({ status: "pending" })),
    kv: {
      get: async (k: string) => copy(kv.get(k)),
      set: async (k: string, v: unknown) => void kv.set(k, copy(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    cap: vi.fn(async (cap: string, op: string, args: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, copy(args.replacement.value)); else kv.delete(args.key);
        return { swapped: true };
      }
      throw Object.assign(new Error("no"), { code: "not_found" });
    }),
    ui: { openView: (spec: unknown) => opened.push(spec) },
  } as unknown as StreamCompanionsMini;
  const emit = (ev: string, v: unknown) => { for (const cb of listeners.get(ev) ?? []) cb(v); };
  return { mini, kv, calls, opened, emit };
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 4; i++) { for (let j = 0; j < 10; j++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); } });
const now = () => at(9, 15);
function need<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing element");
  return v;
}
const companionsSection = () => need(root.querySelector<HTMLElement>("section.st-companions"));
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("stream companions", () => {
  it("lists the companions in the rail with what each is doing and a way to manage it", async () => {
    const { mini, opened } = stub();
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} />, root); });
    await settle();
    const section = companionsSection();
    expect(section.querySelector("h2")?.textContent).toBe("Companions");
    // only bots with a stream.entry trigger are companions
    expect([...section.querySelectorAll(".st-comp-name")].map((n) => n.textContent)).toEqual(["Scout"]);
    expect(section.querySelector(".st-comp-state")?.textContent).toBe("Idle");
    const manage = need(section.querySelector<HTMLButtonElement>("button[aria-label='Manage Scout']"));
    expect(manage.textContent).toBe("Manage");
    await act(() => { manage.click(); });
    expect(opened).toEqual([{ view: "main", slot: "full-page", params: { conversationId: "bot_scout", studio: true } }]);
  });

  it("shows a companion at work from its current run", async () => {
    const busy = { ...scout, lastRunId: "run_9", lastStatus: "running" as const };
    const { mini } = stub({ bots: [busy], runs: { run_9: { id: "run_9", status: "running", steps: [{ id: "s", kind: "tool", status: "running", title: "List notes", startedAt: 1 }], segments: [] } } });
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} />, root); });
    await settle();
    expect(companionsSection().querySelector(".st-comp-state")?.textContent).toBe("Reading");
  });

  it("shows each reply under its entry: who, the summary in bold, the text as markdown", async () => {
    const { mini } = stub({ replies: [reply()] });
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} />, root); });
    await settle();
    const entries = [...root.querySelectorAll(".st-entry")];
    expect(entries[1]!.querySelector(".st-replies")).toBeNull();
    const r = need(entries[0]!.querySelector(".st-reply"));
    expect(r.querySelector(".st-reply-who")?.textContent).toBe("Scout");
    expect(r.getAttribute("aria-labelledby")).toBe(r.querySelector(".st-reply-who")?.id);
    const summary = need(r.querySelector(".st-reply-summary"));
    expect(summary.textContent).toBe("Friday is a holiday");
    expect(r.querySelector(".st-reply-text strong")?.textContent).toBe("closed");
    expect(r.querySelector(".st-reply-more")).toBeNull();
    expect(entries[0]!.querySelector("ul.st-reply-list")?.getAttribute("aria-label")).toBe("1 reply");
  });

  it("folds a long reply and opens it from a real button", async () => {
    const long = Array.from({ length: 8 }, (_, i) => `Point ${i + 1}.`).join("\n\n");
    const { mini } = stub({ replies: [reply({ text: long })] });
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} />, root); });
    await settle();
    const text = need(root.querySelector<HTMLElement>(".st-reply-text"));
    const more = need(root.querySelector<HTMLButtonElement>("button.st-reply-more"));
    expect(text.dataset.folded).toBe("true");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(more.getAttribute("aria-controls")).toBe(text.id);
    expect(more.textContent).toBe("Show more");
    await act(() => { more.click(); });
    expect(text.dataset.folded).toBeUndefined();
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(more.textContent).toBe("Show less");
  });

  it("keeps a reply whose companion is gone, with its name", async () => {
    const { mini } = stub({ bots: [other], replies: [reply({ botId: "bot_gone", botName: "Old friend" })] });
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} />, root); });
    await settle();
    expect(root.querySelector(".st-reply-who")?.textContent).toBe("Old friend");
    expect(companionsSection().querySelector(".st-rail-hint")?.textContent).toContain("A companion reads what you write");
  });

  it("adds a companion as a Read mode bot that only reads notes", async () => {
    const { mini, calls } = stub({ bots: [other] });
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} />, root); });
    await settle();
    await act(() => { need(companionsSection().querySelector<HTMLButtonElement>("button.st-comp-add")).click(); });
    const form = need(companionsSection().querySelector<HTMLFormElement>("form"));
    const [name, focus] = [...form.querySelectorAll<HTMLInputElement>("input")];
    expect(form.querySelector(`label[for="${name!.id}"]`)?.textContent).toBe("Name");
    expect(form.querySelector(`label[for="${focus!.id}"]`)?.textContent).toBe("Focus (optional)");
    expect(document.activeElement).toBe(name);
    const add = need(form.querySelector<HTMLButtonElement>("button[type='submit']"));
    expect(add.disabled).toBe(true);
    await type(name!, "Critic");
    await type(focus!, "pushes back on plans");
    await act(() => { add.click(); });
    await settle();
    const made = calls.find((c) => c.action === "agent.bot.create.v1")?.input;
    expect(made).toMatchObject({ title: "Critic", mode: "read", allowedActions: ["notes.list.v1", "notes.search.v1"], maxRunsPerHour: 12, identity: { tagline: "pushes back on plans" } });
    expect((made!.triggers as { eventTopic: string }[])[0]!.eventTopic).toBe("stream.entry");
    expect(calls.some((c) => c.action === "agent.bot.work.v1" && c.input.op === "schedules")).toBe(true);
    expect(companionsSection().querySelector("form")).toBeNull();
    expect([...companionsSection().querySelectorAll(".st-comp-name")].map((n) => n.textContent)).toEqual(["Critic"]);
  });

  it("wakes the companions for what the composer posts", async () => {
    const { mini, calls } = stub();
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} />, root); });
    await settle();
    // opening the view looked once for what came while it was closed
    expect(calls.filter((c) => c.action === "agent.bot.trigger.v1").map((c) => c.input)).toEqual([{ event: "stream.sweep" }]);
    const box = need(root.querySelector<HTMLTextAreaElement>("textarea"));
    await type(box, "Hire two people");
    await act(() => { need(root.querySelector<HTMLButtonElement>("form.st-composer button[type='submit']")).click(); });
    await settle();
    expect(calls.filter((c) => c.action === "agent.bot.trigger.v1").at(-1)?.input).toEqual({ event: "stream.sweep", payload: { noteId: "n_3", text: "Hire two people", createdAt: at(9, 14) } });
  });

  it("does nothing with companions while the lab is off", async () => {
    const { mini, calls, emit } = stub({ settings: {} });
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} />, root); });
    await settle();
    expect(root.textContent).toBe("Stream is off. You can turn it on in Settings › Advanced › Labs › Notes as one timeline.");
    expect(calls).toHaveLength(0);
    await act(() => emit("settings", { labsStream: true }));
    await settle();
    expect(calls.some((c) => c.action === "agent.bot.work.v1")).toBe(true);
    expect(root.querySelector("section.st-companions")).not.toBeNull();
  });

  it("draws a companion as the Agent draws a bot: its orb, its chosen glyph kept, and a gone one's orb from its id", async () => {
    const glyphed: Conversation = { ...scout, id: "bot_glyph", title: "Owl", botIdentity: { look: { glyph: "🦉" } } };
    const { mini } = stub({ bots: [scout, glyphed], replies: [reply(), reply({ botId: "bot_gone", botName: "Ghost", runId: "run_2" })] });
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} />, root); });
    await settle();
    const faces = [...companionsSection().querySelectorAll<HTMLElement>(".mini-bot")];
    expect(faces).toHaveLength(2);
    const [plain, owl] = faces;
    expect(plain?.className).toBe("mini-bot ag-orb");
    expect(plain?.hasAttribute("data-solid")).toBe(true); // 20px: the small orb
    expect(plain?.style.getPropertyValue("--b1x")).not.toBe("");
    expect(plain?.textContent ?? "").toBe("");
    expect(owl?.hasAttribute("data-solid")).toBe(false);
    expect(owl?.textContent).toContain("🦉");
    const replies = [...root.querySelectorAll<HTMLElement>(".st-reply")];
    const gone = need(replies.find((r) => r.querySelector(".st-reply-who")?.textContent === "Ghost"));
    const face = need(gone.querySelector<HTMLElement>(".mini-bot"));
    expect(face.className).toBe("mini-bot ag-orb");
    expect(face.style.getPropertyValue("--bot-h")).toBe(String(botLook("bot_gone").hue));
    expect(face.textContent ?? "").toBe("");
  });

  it("drops the companions and stops reading and waking when the lab is turned off while it is open", async () => {
    const { mini, calls, emit } = stub();
    await act(() => { render(<StreamWithCompanions mini={mini} now={now} fastMs={15} slowMs={15} />, root); });
    await settle();
    expect(root.querySelector("section.st-companions")).not.toBeNull();
    await act(() => emit("settings", { labsStream: false }));
    await settle();
    expect(root.textContent).toBe("Stream is off. You can turn it on in Settings › Advanced › Labs › Notes as one timeline.");
    expect(root.querySelector("section.st-companions")).toBeNull();
    const after = calls.length;
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    expect(calls).toHaveLength(after);
  });
});
