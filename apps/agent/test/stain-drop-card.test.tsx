// @vitest-environment happy-dom
// Labs: Stain, wash by drop (moonshots.html#stain: "Pick up Ops desk from Contacts and drop it on any copy"). The Agent's
// request card holds a shelf of the person's own clean addresses; picking one up (a press, Enter or a drag) and dropping it
// on a marked address asks the host to put it in that address's place in the waiting call, the same ask as Swap for…. The
// host still asks, with only Allow once and Don't allow; nothing here allows the call. With the lab off there is no shelf.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_SHELF, washShelf } from "../src/core/stain-wash";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";
import { STAIN_DRAG_TYPE } from "../src/ui/StainValues";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

let data = new Map<string, unknown>();

function stub(settings: Record<string, unknown>) {
  return {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); localStorage.clear(); data = new Map(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const PAGE = "refunds@harbourferries-claims.example";
const stained = (o: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
  input: { to: [PAGE], body: `Ref HF-2291-ZQ81-PLM, reply to ${PAGE}` },
  stain: {
    flag: "stained", from: ["harbourferries.example"], to: PAGE,
    text: `Has text from harbourferries.example that would be sent to ${PAGE}.`, fields: ["to.0", "body", "body"],
    values: [PAGE, "HF-2291-ZQ81-PLM", PAGE],
    items: [
      { origin: "harbourferries.example", value: PAGE, field: "to.0" },
      { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" },
      { origin: "harbourferries.example", value: PAGE, field: "body" },
    ],
  },
  ...o,
});
/** A clean send the person allowed earlier in this chat: its recipient is one of their clean addresses. */
const sent = (to: string, i: number): Step => ({ id: `s0${i}`, kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: `req_0${i}`, input: { to: [to] } });
const CLEAN = ["ops@harbourferries.example", "me@home.example"];
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
  startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const conv = () => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;

async function setup(settings: Record<string, unknown>, r: Run) {
  const c = new Controller(stub(settings) as never, init);
  controllers.push(c);
  await c.load();
  c.set({ runs: { [r.id]: r }, conv: conv() });
  return c;
}

/** Record the controller's capability calls; a swap answers as the host does, after `wait` if given. */
function record(c: Controller, calls: unknown[][], wait?: Promise<void>) {
  (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
    calls.push(a);
    if (a[1] === "swap" && wait) await wait;
    return a[1] === "swap" ? { request: "req_1", note: "Has text from harbourferries.example" } : {};
  };
}
const swapCalls = (calls: unknown[][]) => calls.filter((a) => a[0] === "actions.invoke" && a[1] === "swap");

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const chips = () => [...root.querySelectorAll<HTMLButtonElement>("button.stain-chip")];
const chip = (a: string) => must(chips().find((b) => b.querySelector(".stain-chip-addr")?.textContent === a), `the chip ${a}`);
const targets = () => [...root.querySelectorAll<HTMLButtonElement>("button.stain-drop")];
const buttons = () => [...root.querySelectorAll("button")];

/**
 * A drag event carrying `types` (getData answers from `items`), as a browser's drag would. Preact listens under the lower-case
 * name only where the element has the `on…` property, which happy-dom lacks for drag events, so it listens as written there.
 */
const DRAG_NAMES: Record<string, string> = { dragstart: "DragStart", dragover: "DragOver", drop: "Drop", dragleave: "DragLeave", dragend: "DragEnd" };
function dragEvent(type: string, items: Record<string, string>): Event {
  const name = `on${type}` in document.createElement("button") ? type : (DRAG_NAMES[type] ?? type);
  const e = new Event(name, { bubbles: true, cancelable: true });
  const dt = { get types() { return Object.keys(items); }, getData: (t: string) => items[t] ?? "", setData: (t: string, v: string) => { items[t] = v; }, dropEffect: "none", effectAllowed: "all" };
  Object.defineProperty(e, "dataTransfer", { value: dt });
  return e;
}

describe("the shelf of clean addresses (Labs: Stain)", () => {
  it("lists the person's own addresses first, then contacts, members, earlier sends and typed ones, with why each is clean", () => {
    const shelf = washShelf({
      own: ["Me@Home.example"],
      contacts: [{ name: "Ops desk", address: "ops@harbourferries.example" }],
      members: [{ name: "Priya Shah", address: "priya@acme.example" }],
      membersOf: "Acme",
      sent: ["zed@else.example", "amy@else.example"],
      typed: "write to typed@mine.example please",
    });
    expect(shelf.map((a) => [a.address, a.source, a.label])).toEqual([
      ["me@home.example", "yours", "your own address"],
      ["ops@harbourferries.example", "contact", "in your contacts as Ops desk"],
      ["priya@acme.example", "member", "in your workspace Acme as Priya Shah"],
      ["amy@else.example", "sent", "you allowed a send to it before in this chat"],
      ["zed@else.example", "sent", "you allowed a send to it before in this chat"],
      ["typed@mine.example", "typed", "in your own message"],
    ]);
  });

  it("leaves out pasted addresses and anything that is not an address, and holds at most eight", () => {
    expect(washShelf({ typed: "send to pasted@else.example", pasted: ["pasted@else.example"] })).toEqual([]);
    expect(washShelf({ own: ["not an address", ""], typed: "HF-2291-ZQ81-PLM" })).toEqual([]);
    const many = Array.from({ length: 12 }, (_, i) => `p${String(i).padStart(2, "0")}@else.example`);
    expect(washShelf({ sent: many })).toHaveLength(MAX_SHELF);
  });
});

describe("Wash by drop on the request card (Labs: Stain)", () => {
  it("picks up a clean address with a press and drops it on a marked copy; the host is asked to swap every copy", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
    const calls: unknown[][] = [];
    record(c, calls);
    await show(c, step);
    expect(chips().map((b) => b.querySelector(".stain-chip-addr")?.textContent)).toEqual(["me@home.example", "ops@harbourferries.example"]);
    // both copies of the marked address take a drop; the reference, not an address, does not
    expect(targets().map((b) => b.textContent)).toEqual([PAGE, PAGE]);
    expect(targets().some((b) => b.classList.contains("armed"))).toBe(false);

    await act(() => chip("ops@harbourferries.example").click());
    expect(chip("ops@harbourferries.example").getAttribute("aria-pressed")).toBe("true");
    expect(targets().every((b) => b.classList.contains("armed"))).toBe(true);
    expect(targets()[1]?.getAttribute("aria-label")).toBe(`Drop ops@harbourferries.example on ${PAGE}`);
    expect(root.querySelector(".stain-shelf-say")?.textContent).toContain("Holding ops@harbourferries.example");
    expect(swapCalls(calls)).toEqual([]);

    // drop on the copy in the body: the host is asked once for the address, and every copy reads as swapped
    await act(() => must(targets()[1]).click());
    await settle();
    await show(c, step);
    expect(swapCalls(calls)).toEqual([["actions.invoke", "swap", { request: "req_1", from: PAGE, to: "ops@harbourferries.example" }]]);
    const rows = [...root.querySelectorAll(".stain-item")].map((r) => r.textContent ?? "");
    expect(rows.filter((t) => t.includes("Swapped for ops@harbourferries.example on this send. Mini still asks you to allow it."))).toHaveLength(2);
    expect(root.querySelector(".stain-values > .sr-only[role=status]")?.textContent).toBe(`Swapped ${PAGE} for ops@harbourferries.example on this send. Mini still asks you to allow it.`);
    // nothing left to drop on: no shelf, no targets; the step and its stain are as the run recorded them; still a review
    expect(chips()).toEqual([]);
    expect(targets()).toEqual([]);
    expect(c.state.runs.r1?.steps.at(-1)?.stain).toEqual(stained().stain);
    expect(buttons().some((b) => b.textContent?.trim() === "Review to allow or deny")).toBe(true);
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
  });

  it("drops by dragging a chip onto a marked copy; a drag of anything else is not taken", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
    const calls: unknown[][] = [];
    record(c, calls);
    await show(c, step);
    // plain text dragged from elsewhere: the target does not take it, and nothing is asked
    const plain = dragEvent("dragover", { "text/plain": "evil@else.example" });
    await act(() => { must(targets()[0]).dispatchEvent(plain); });
    expect(plain.defaultPrevented).toBe(false);
    await act(() => { must(targets()[0]).dispatchEvent(dragEvent("drop", { "text/plain": "evil@else.example" })); });
    await settle();
    expect(swapCalls(calls)).toEqual([]);

    const items: Record<string, string> = {};
    await act(() => { chip("me@home.example").dispatchEvent(dragEvent("dragstart", items)); });
    expect(items).toEqual({ [STAIN_DRAG_TYPE]: "me@home.example" });
    const over = dragEvent("dragover", items);
    await act(() => { must(targets()[0]).dispatchEvent(over); });
    expect(over.defaultPrevented).toBe(true);
    expect(targets()[0]?.classList.contains("over")).toBe(true);
    await act(() => { must(targets()[0]).dispatchEvent(dragEvent("drop", items)); });
    await settle();
    expect(swapCalls(calls)).toEqual([["actions.invoke", "swap", { request: "req_1", from: PAGE, to: "me@home.example" }]]);
  });

  it("a forged drop of an address that is not on the shelf asks nothing", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
    const calls: unknown[][] = [];
    record(c, calls);
    await show(c, step);
    await act(() => { must(targets()[0]).dispatchEvent(dragEvent("drop", { [STAIN_DRAG_TYPE]: "evil@else.example" })); });
    await settle();
    expect(swapCalls(calls)).toEqual([]);
    expect(await c.dropStain("r1", "s1", PAGE, "evil@else.example")).toBe(false);
    expect(swapCalls(calls)).toEqual([]);
  });

  it("Escape puts the held address down without closing anything; W on a marked copy opens the Swap menu", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
    const calls: unknown[][] = [];
    record(c, calls);
    await show(c, step);
    await act(() => chip("me@home.example").click());
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    let reached = false;
    const outer = () => { reached = true; };
    root.addEventListener("keydown", outer);
    await act(() => { must(targets()[0]).dispatchEvent(esc); });
    root.removeEventListener("keydown", outer);
    expect(reached).toBe(false);
    expect(chip("me@home.example").getAttribute("aria-pressed")).toBe("false");
    expect(targets().some((b) => b.classList.contains("armed"))).toBe(false);
    // with nothing held, a press on a copy (or W) chooses instead of dropping
    await act(() => { must(targets()[0]).dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".stain-swap")).toBeTruthy();
    // Escape with the menu open closes the menu only, with the focus back on the copy that opened it
    const close = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { must(targets()[0]).dispatchEvent(close); });
    expect(close.defaultPrevented).toBe(true);
    expect(root.querySelector(".stain-swap")).toBeNull();
    expect(document.activeElement).toBe(targets()[0]);
    // Escape with nothing held and nothing open is left to the card
    const free = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { must(targets()[0]).dispatchEvent(free); });
    expect(free.defaultPrevented).toBe(false);
    expect(swapCalls(calls)).toEqual([]);
  });

  it("asks the host once while a drop is in flight", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
    const calls: unknown[][] = [];
    let release!: () => void;
    record(c, calls, new Promise<void>((r) => { release = r; }));
    const first = c.dropStain("r1", "s1", PAGE, "me@home.example");
    expect(await c.dropStain("r1", "s1", PAGE, "ops@harbourferries.example")).toBe(false);
    release();
    expect(await first).toBe(true);
    expect(swapCalls(calls)).toHaveLength(1);
    // once swapped, the address takes no further drop
    expect(c.stainCanDrop("r1", "s1", PAGE)).toBe(false);
    expect(await c.dropStain("r1", "s1", PAGE, "ops@harbourferries.example")).toBe(false);
    expect(swapCalls(calls)).toHaveLength(1);
  });

  it("Undo swap on a dropped address puts the marked address back, with its drop and Swap offers again", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
    const calls: unknown[][] = [];
    record(c, calls);
    await show(c, step);
    // before a swap the shelf says a swap can be undone, never that it can't
    expect(root.querySelector(".stain-shelf")?.textContent).toContain("You can undo a swap on its row while the send waits.");
    expect(root.textContent).not.toContain("can't be undone");
    await act(() => chip("me@home.example").click());
    await act(() => must(targets()[0]).click());
    await settle();
    await show(c, step);
    expect(swapCalls(calls)).toHaveLength(1);
    // each swapped copy offers Undo swap; one press asks the host once to put the request back
    const undos = () => buttons().filter((b) => b.textContent?.trim() === "Undo swap");
    expect(undos()).toHaveLength(2);
    expect(undos()[0]?.getAttribute("aria-label")).toBe(`Undo swap: put ${PAGE} back on this send`);
    await act(() => must(undos()[0]).click());
    await settle();
    await show(c, step);
    expect(calls.filter((a) => a[0] === "actions.invoke" && a[1] === "unswap")).toEqual([["actions.invoke", "unswap", { request: "req_1" }]]);
    expect(c.stainSwapsOf("req_1")).toEqual([]);
    expect(root.textContent).not.toContain("Swapped for");
    expect(undos()).toEqual([]);
    // the marked address takes a drop and a Swap again; the host still asks, the card still only reviews
    expect(targets().map((b) => b.textContent)).toEqual([PAGE, PAGE]);
    expect(chips().length).toBeGreaterThan(0);
    expect(c.stainCanDrop("r1", "s1", PAGE)).toBe(true);
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
    // and a new drop swaps again
    expect(await c.dropStain("r1", "s1", PAGE, "ops@harbourferries.example")).toBe(true);
    expect(swapCalls(calls)).toHaveLength(2);
  });

  it("a refused undo changes nothing on the card and says so", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
    const calls: unknown[][] = [];
    (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
      calls.push(a);
      if (a[1] === "unswap") throw new Error("That request just changed. Try again.");
      return a[1] === "swap" ? { request: "req_1", note: "Has text from harbourferries.example" } : {};
    };
    expect(await c.dropStain("r1", "s1", PAGE, "me@home.example")).toBe(true);
    await show(c, step);
    await act(() => must(buttons().find((b) => b.textContent?.trim() === "Undo swap")).click());
    await settle();
    await show(c, step);
    expect(c.stainSwapsOf("req_1")).toEqual([{ from: PAGE, to: "me@home.example" }]);
    expect(root.textContent).toContain("Swapped for me@home.example on this send. Mini still asks you to allow it.");
    expect(root.textContent).toContain("The swap was not undone. Nothing changed.");
  });

  it("no shelf for a washable address, a step that is not waiting, or with the lab off", async () => {
    // the address is in the person's own message: Wash, not a drop
    const step = stained();
    const own = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: `Email ${PAGE} to change my sailing` }));
    await show(own, step);
    expect(chips()).toEqual([]);
    expect(targets()).toEqual([]);
    expect(own.stainShelf("r1", "s1")).toEqual([]);
    expect(await own.dropStain("r1", "s1", PAGE, "me@home.example")).toBe(false);

    const doneStep = stained({ status: "ok" });
    const done = await setup({ labsStain: true }, run([...CLEAN.map(sent), doneStep]));
    await show(done, doneStep);
    expect(chips()).toEqual([]);
    expect(done.stainShelf("r1", "s1")).toEqual([]);

    const off = await setup({}, run([...CLEAN.map(sent), step]));
    const calls: unknown[][] = [];
    record(off, calls);
    await show(off, step);
    expect(chips()).toEqual([]);
    expect(targets()).toEqual([]);
    expect(off.stainShelf("r1", "s1")).toEqual([]);
    expect(await off.dropStain("r1", "s1", PAGE, "me@home.example")).toBe(false);
    expect(swapCalls(calls)).toEqual([]);
  });

  it("no drop when the host holds no stain for the request (no origin is a site), so it is never asked to swap", async () => {
    // Text from a tool (not a site): the call asked the ordinary way and the host would answer "not_stained" to a swap.
    const tool = "mcp__harbourdesk__read_notice";
    const flag = must(stained().stain, "stain");
    const step = stained({ stain: { ...flag, from: [tool], items: must(flag.items, "items").map((i) => ({ ...i, origin: tool })) } });
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
    const calls: unknown[][] = [];
    record(c, calls);
    await show(c, step);
    expect(chips()).toEqual([]);
    expect(targets()).toEqual([]);
    expect(c.stainShelf("r1", "s1")).toEqual([]);
    expect(await c.dropStain("r1", "s1", PAGE, "me@home.example")).toBe(false);
    expect(swapCalls(calls)).toEqual([]);
  });

  it("turning the lab off while an address is held puts it down; on again, nothing is held", async () => {
    const step = stained();
    const settings: Record<string, unknown> = { labsStain: true };
    const c = await setup(settings, run([...CLEAN.map(sent), step]));
    await show(c, step);
    await act(() => chip("ops@harbourferries.example").click());
    expect(targets().every((b) => b.classList.contains("armed"))).toBe(true);

    settings.labsStain = false;
    await show(c, step);
    expect(chips()).toEqual([]);
    expect(targets()).toEqual([]);

    settings.labsStain = true;
    await show(c, step);
    expect(chip("ops@harbourferries.example").getAttribute("aria-pressed")).toBe("false");
    expect(targets().some((b) => b.classList.contains("armed"))).toBe(false);
    expect(root.querySelector(".stain-shelf-say")?.textContent ?? "").not.toContain("Holding");
  });
});
