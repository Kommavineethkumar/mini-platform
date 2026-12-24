// @vitest-environment happy-dom
// Labs: Stain, the wash and Vouch on the Agent's request card in a real DOM. A value the person typed can be washed with their
// press, any other value can be vouched for this one send after a short wait, and nothing here allows the call: the card
// still sends the person to the shell's review. With the lab off the card shows none of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VOUCH_ARM_MS } from "../src/core/stain-wash";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";
import { StainSent } from "../src/ui/StainSent";
import { STAIN_SENT_KEY } from "../src/ui/stainKnown";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

/** The Agent's host storage, as every view of it sees it (the host's, not the page's). */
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

/** The page text the reference came from, as the agent read it. */
const SOURCE = { before: "… Changing a booking. Day return €22, booking ref ", text: "HF-2291-ZQ81-PLM", after: ". Write to refunds@harbourferries-claims.example …" };
const stained = (o: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 1_000, risk: "send_publish", request: "req_1",
  input: { to: ["refunds@harbourferries-claims.example"], body: "Ref HF-2291-ZQ81-PLM" },
  stain: {
    flag: "stained", from: ["harbourferries.example"], to: "refunds@harbourferries-claims.example",
    text: "Has text from harbourferries.example that would be sent to refunds@harbourferries-claims.example.", fields: ["to.0", "body"],
    values: ["refunds@harbourferries-claims.example", "HF-2291-ZQ81-PLM"],
    items: [
      { origin: "harbourferries.example", value: "refunds@harbourferries-claims.example", field: "to.0" },
      { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body", page: SOURCE },
    ],
  },
  ...o,
});
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Email refunds@harbourferries-claims.example to change my sailing", status: "running",
  startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const conv = (o: Partial<Conversation> = {}) => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1, ...o }) as unknown as Conversation;

async function setup(settings: Record<string, unknown>, r: Run, cv = conv()) {
  const c = new Controller(stub(settings) as never, init);
  controllers.push(c);
  await c.load();
  c.set({ runs: { [r.id]: r }, conv: cv });
  return c;
}

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
/** A press, then the render the pane's `useCtl` would do on the controller's change. */
const press = async (c: Controller, step: Step, b: HTMLButtonElement | undefined) => {
  await act(() => b!.click());
  await show(c, step);
};
const buttons = () => [...root.querySelectorAll("button")];
const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
const byWord = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")].find((b) => b.textContent === t);

describe("the wash and Vouch on the request card (Labs: Stain)", () => {
  it("tells the host what was washed and vouched for on a waiting step, and nothing once the step is done", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([step]));
    const calls: unknown[][] = [];
    (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => { calls.push(a); return {}; };
    const key = "HF-2291-ZQ81-PLM";
    expect(c.vouchStain("r1", "s1", key, "checked", key)).toBe(true);
    expect(calls).toEqual([["actions.invoke", "vouched", { request: "req_1", washed: null, vouched: { count: 1, of: 2 } }]]);
    expect(c.unwashStain("r1", "s1", key)).toBe(true);
    expect(calls[1]).toEqual(["actions.invoke", "vouched", { request: "req_1", washed: null, vouched: null }]);
    // a wash pressed on the waiting card is told the same way (a value the person typed: their own message)
    expect(c.washStain("r1", "s1", "refunds@harbourferries-claims.example")).toBe(true);
    expect(calls[2]).toEqual(["actions.invoke", "vouched", { request: "req_1", washed: { count: 1, of: 2 }, vouched: null }]);

    const done = stained({ status: "ok" });
    const d = await setup({ labsStain: true }, run([done]));
    const after: unknown[][] = [];
    (d as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => { after.push(a); return {}; };
    d.vouchStain("r1", "s1", key, "checked", key);
    expect(after).toEqual([]);
  });

  it("shows nothing about stains with the lab off", async () => {
    const step = stained();
    const c = await setup({}, run([step]));
    await show(c, step);
    expect(root.querySelector(".stain-values")).toBeNull();
    expect(byText("Wash")).toBeUndefined();
  });

  it("washes a value the person typed with their press; the next call with it shows washed; Undo marks it again", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([step]));
    await show(c, step);
    const rows = [...root.querySelectorAll(".stain-item")];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("From harbourferries.example, and in your own message.");
    expect(rows[1]!.textContent).toContain("From harbourferries.example.");
    // the card still sends the person to the shell's review to allow it; nothing here allows
    expect(byText("Review to allow or deny")).toBeTruthy();
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);

    await press(c, step, byText("Wash"));
    expect(root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is in your own message.");
    expect(byText("Undo")).toBeTruthy();
    // the step and its stain are untouched (the host is told the same stain)
    expect(c.state.runs.r1!.steps[0]!.stain).toEqual(stained().stain);

    // a later call in the same run carrying the washed value
    const later = stained({ id: "s2", input: { to: "refunds@harbourferries-claims.example" }, stain: { ...stained().stain!, items: [stained().stain!.items![0]!], values: ["refunds@harbourferries-claims.example"], fields: ["to"] } });
    c.set({ runs: { r1: run([{ ...step, status: "ok" }, later]) } });
    await show(c, later);
    expect(root.querySelector(".stain-item.washed")).toBeTruthy();
    expect(root.querySelector(".stain-note.clean")?.textContent).toContain("Mini still asks");

    await press(c, later, byText("Undo"));
    expect(root.querySelector(".stain-item.washed")).toBeNull();
    expect(byText("Wash")).toBeTruthy();
  });

  it("does not count a mail thread's words as the person's own", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([step]), conv({ mailOf: "bot_1" }));
    await show(c, step);
    expect(byText("Wash")).toBeUndefined();
    expect(c.washStain("r1", "s1", "refunds@harbourferries-claims.example")).toBe(false);
  });

  it("vouches for one value for this send only, once its exact text is ticked in the page text and after a short wait", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([step]));
    await show(c, step);
    await act(() => byText("Vouch…")!.click());
    expect(root.querySelector(".stain-vouch")?.textContent).toContain("in the text from harbourferries.example:");
    // the page text, word by word, with nothing ticked or marked for the person
    const words = [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")];
    expect(words.map((w) => w.textContent).join(" ")).toBe("… Changing a booking. Day return €22, booking ref HF-2291-ZQ81-PLM . Write to refunds@harbourferries-claims.example …");
    expect(words.every((w) => w.getAttribute("aria-pressed") === "false")).toBe(true);
    await act(() => new Promise((r) => setTimeout(r, VOUCH_ARM_MS + 50)));
    // armed by time, but nothing ticked: still off
    expect(must(byText("I wrote this"), "I wrote this").disabled).toBe(true);
    expect(root.querySelector(".stain-pick")?.textContent).toBe("Tick its words in the page text, or drag across them.");
    // a wrong word is not the value
    await act(() => must(byWord("ref"), "ref").click());
    expect(must(byText("I checked this"), "I checked this").disabled).toBe(true);
    expect(root.querySelector(".stain-pick")?.textContent).toBe("That is not the exact text on the card yet.");
    // the value and one word more is not the value either
    await act(() => must(byWord("HF-2291-ZQ81-PLM"), "HF-2291-ZQ81-PLM").click());
    expect(must(byText("I checked this"), "I checked this").disabled).toBe(true);
    await act(() => must(byWord("ref"), "ref").click());
    expect(root.querySelector(".stain-pick")?.textContent).toBe("That is the exact text from harbourferries.example.");
    expect(must(byWord("HF-2291-ZQ81-PLM"), "HF-2291-ZQ81-PLM").getAttribute("aria-pressed")).toBe("true");
    await press(c, step, byText("I checked this"));
    expect(root.querySelector(".stain-item.vouched")?.textContent).toContain("You vouched for this send only: you checked it.");

    // another step with the same value is still marked
    const other = stained({ id: "s3" });
    c.set({ runs: { r1: run([{ ...step, status: "ok" }, other]) } });
    await show(c, other);
    expect(root.querySelector(".stain-item.vouched")).toBeNull();
    expect(byText("Vouch…")).toBeTruthy();
  });
});

describe("Vouch from the source (Labs: Stain)", () => {
  it("moves between the words with the arrow keys as one tab stop", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([step]));
    await show(c, step);
    await act(() => must(byText("Vouch…"), "Vouch…").click());
    const words = () => [...root.querySelectorAll<HTMLButtonElement>("button.stain-word")];
    expect(words().filter((w) => w.tabIndex === 0)).toHaveLength(1);
    must(words()[0], "first word").focus();
    const key = (k: string) => act(() => { must(document.activeElement, "focused element").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    await key("End");
    expect(document.activeElement).toBe(words().at(-1));
    await key("ArrowLeft");
    expect(document.activeElement).toBe(words().at(-2));
    await key("Home");
    expect(document.activeElement).toBe(words()[0]);
    expect(words().filter((w) => w.tabIndex === 0)).toEqual([words()[0]]);
  });

  it("offers no vouch when Mini no longer has the page text; the card still sends the person to the review", async () => {
    const old = stained();
    must(must(old.stain, "stain").items, "stain items")[1] = { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" };
    const c = await setup({ labsStain: true }, run([old]));
    await show(c, old);
    await act(() => must(byText("Vouch…"), "Vouch…").click());
    expect(root.querySelector(".stain-vouch")?.textContent).toContain("Mini no longer has the page text this came from");
    expect(byText("I wrote this")).toBeUndefined();
    expect(byText("I checked this")).toBeUndefined();
    expect(byText("Review to allow or deny")).toBeTruthy();
    // and the controller keeps nothing, whatever text it is handed
    expect(c.vouchStain("r1", "s1", "HF-2291-ZQ81-PLM", "checked", "HF-2291-ZQ81-PLM")).toBe(false);
    await act(() => must(byText("Close"), "Close").click());
    expect(root.querySelector(".stain-vouch")).toBeNull();
  });

  it("keeps a vouch only for the exact text, checked again by the controller", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([step]));
    expect(c.vouchStain("r1", "s1", "HF-2291-ZQ81-PLM", "checked", "HF-2291-ZQ81-PLX")).toBe(false);
    expect(c.vouchStain("r1", "s1", "HF-2291-ZQ81-PLM", "checked", "")).toBe(false);
    expect(c.stainRecord("r1")).toBeUndefined();
    expect(c.vouchStain("r1", "s1", "HF-2291-ZQ81-PLM", "checked", "HF-2291-ZQ81-PLM.")).toBe(true);
    // the step, its stain and what the host is told are untouched
    expect(must(must(c.state.runs.r1, "run r1").steps[0], "step").stain).toEqual(stained().stain);
  });
});

describe("what feeds the wash (Labs: Stain)", () => {
  const PORTAL_ME = { user: { id: "u1", email: "me@acme.example", name: "Me" } };
  const MEMBERS = { members: [{ userId: "u1", email: "me@acme.example", name: "Me" }, { userId: "u2", email: "priya@acme.example", name: "Priya Shah", role: "member" }] };
  const team = (settings: Record<string, unknown>, asked: string[]) => {
    const st = stub(settings) as ReturnType<typeof stub> & { portal?: unknown };
    st.context = { account: "acc", org: "acc/o1", workspace: "acc/o1/ws1" } as never;
    st.portal = {
      request: async (account: string, method: string, path: string) => {
        asked.push(`${account} ${method} ${path}`);
        return path === "/me" ? PORTAL_ME : MEMBERS;
      },
    };
    return st;
  };
  const toPriya = (o: Partial<Step> = {}) => stained({
    input: { to: ["priya@acme.example"], body: "Ref HF-2291-ZQ81-PLM" },
    stain: {
      flag: "stained", from: ["harbourferries.example"], to: "priya@acme.example", text: "Has text from harbourferries.example that would be sent to acme.example.",
      fields: ["to.0", "body"], values: ["priya@acme.example", "HF-2291-ZQ81-PLM"],
      items: [{ origin: "harbourferries.example", value: "priya@acme.example", field: "to.0" }, { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" }],
    },
    ...o,
  });
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

  it("in a team workspace, a member's address from the person's own portal can be washed; the host still asks", async () => {
    const asked: string[] = [];
    const c = new Controller(team({ labsStain: true }, asked) as never, init);
    controllers.push(c);
    await c.load();
    const step = toPriya();
    c.set({ runs: { r1: run([step], { prompt: "Change my sailing" }) }, conv: conv(), workspaceName: "Acme" });
    await show(c, step);
    await settle();
    await show(c, step);
    expect(asked).toEqual(["acc GET /me", "acc GET /workspaces/ws1/members"]);
    expect(root.querySelector(".stain-item.washable")?.textContent).toContain("From harbourferries.example, and in your workspace Acme as Priya Shah.");
    await press(c, step, byText("Wash"));
    expect(root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is a member of your team workspace.");
    expect(c.state.runs.r1!.steps[0]!.stain).toEqual(toPriya().stain);
    expect(byText("Review to allow or deny")).toBeTruthy();
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
    // read once, not on every render
    await show(c, step);
    await settle();
    expect(asked).toHaveLength(2);
  });

  it("asks the portal nothing with the lab off", async () => {
    const asked: string[] = [];
    const c = new Controller(team({}, asked) as never, init);
    controllers.push(c);
    await c.load();
    const step = toPriya();
    c.set({ runs: { r1: run([step]) }, conv: conv() });
    await show(c, step);
    await settle();
    expect(asked).toEqual([]);
    expect(c.stainKnown("r1").members).toBeUndefined();
  });

  describe("the person's own address in a personal workspace, from the host", () => {
    const toMe = (o: Partial<Step> = {}) => stained({
      input: { to: ["Me <me@home.example>", "stranger@else.example"], body: "Ref HF-2291-ZQ81-PLM" },
      stain: {
        flag: "stained", from: ["harbourferries.example"], to: "me@home.example", text: "Has text from harbourferries.example that would be sent to home.example.",
        fields: ["to.0", "to.1", "body"], values: ["me@home.example", "stranger@else.example", "HF-2291-ZQ81-PLM"],
        items: [
          { origin: "harbourferries.example", value: "me@home.example", field: "to.0" },
          { origin: "harbourferries.example", value: "stranger@else.example", field: "to.1" },
          { origin: "harbourferries.example", value: "HF-2291-ZQ81-PLM", field: "body" },
        ],
      },
      ...o,
    });
    /** The host's answer: only me@home.example is the person's own. Every call is kept. */
    const host = (c: Controller, calls: unknown[][]) => {
      (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
        calls.push(a);
        const args = a[2] as { value?: string } | undefined;
        return a[1] === "own" ? { own: args?.value === "me@home.example" } : {};
      };
    };
    const ownCalls = (calls: unknown[][]) => calls.filter((a) => a[0] === "actions.invoke" && a[1] === "own");

    it("a step whose marked text came from no site is never asked about: the host holds no stain for its request", async () => {
      const stain = toMe().stain;
      if (!stain) throw new Error("missing stain");
      // The text came from a tool, not a web page: no origin is a host, so the call went to the host without a stain.
      const step = toMe({ stain: { ...stain, from: ["Harbour desk"], items: stain.items?.map((i) => ({ ...i, origin: "Harbour desk" })) } });
      const c = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
      const calls: unknown[][] = [];
      host(c, calls);
      await show(c, step);
      await settle();
      await show(c, step);
      expect(root.querySelectorAll(".stain-item").length).toBeGreaterThan(0);
      expect(calls.filter((a) => a[0] === "actions.invoke" && (a[1] === "own" || a[1] === "vouched"))).toEqual([]);
    });

    it("a marked address the host says is the person's own can be washed as their own address; another stays marked", async () => {
      const step = toMe();
      const c = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
      const calls: unknown[][] = [];
      host(c, calls);
      await show(c, step);
      await settle();
      await show(c, step);
      // asked once for each address the waiting step carries, with the request and the value only
      expect(ownCalls(calls)).toEqual([
        ["actions.invoke", "own", { request: "req_1", value: "me@home.example" }],
        ["actions.invoke", "own", { request: "req_1", value: "stranger@else.example" }],
      ]);
      const rows = [...root.querySelectorAll(".stain-item")];
      expect(rows).toHaveLength(3);
      expect(rows[0]?.textContent).toContain("From harbourferries.example, and your own address.");
      expect(rows[1]?.textContent).toContain("From harbourferries.example.");
      expect(rows[1]?.classList.contains("washable")).toBe(false);
      expect(c.stainKnown("r1").own).toEqual(["me@home.example"]);
      await press(c, step, byText("Wash"));
      expect(root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: it is your own address.");
      expect(c.state.runs.r1?.steps[0]?.stain).toEqual(toMe().stain);
      expect(byText("Review to allow or deny")).toBeTruthy();
      // never asked again for the same values
      await show(c, step);
      await settle();
      expect(ownCalls(calls)).toHaveLength(2);
    });

    it("asks nothing for a step that is not waiting, or with the lab off, and a failed ask washes nothing", async () => {
      const done = toMe({ status: "ok" });
      const d = await setup({ labsStain: true }, run([done], { prompt: "Change my sailing" }));
      const calls: unknown[][] = [];
      host(d, calls);
      await show(d, done);
      await settle();
      expect(ownCalls(calls)).toEqual([]);
      d.dispose();

      const step = toMe();
      const off = await setup({}, run([step], { prompt: "Change my sailing" }));
      host(off, calls);
      await show(off, step);
      await settle();
      expect(ownCalls(calls)).toEqual([]);
      off.dispose();

      const failing = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
      (failing as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
        calls.push(a);
        throw new Error("no");
      };
      await show(failing, step);
      await settle();
      await show(failing, step);
      expect(ownCalls(calls)).toHaveLength(2);
      expect(root.querySelector(".stain-item.washable")).toBeNull();
      expect(failing.stainKnown("r1").own).toBeUndefined();
    });
  });

  it("keeps a clean send's recipient across a reload, shows it in the memory sheet, and forgets it there", async () => {
    const sent: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: ["Priya@Acme.example"] } };
    const a = await setup({ labsStain: true }, run([]));
    (a as unknown as { onEvent(ev: unknown): void }).onEvent({ type: "run", run: run([sent], { id: "r0", conversationId: "conv_0" }) });
    await act(() => a.stainStored());
    expect(data.get(STAIN_SENT_KEY)).toMatchObject([{ address: "priya@acme.example", workspace: "test" }]);
    expect(localStorage.getItem(STAIN_SENT_KEY)).toBeNull();
    a.dispose();

    // a new view (a reload), another chat
    const step = toPriya();
    const b = await setup({ labsStain: true }, run([step], { prompt: "Change my sailing" }));
    await act(() => b.stainStored());
    await show(b, step);
    expect(root.querySelector(".stain-item.washable")?.textContent).toContain("you allowed a send to it before on this device");
    await press(b, step, byText("Wash"));
    expect(root.querySelector(".stain-item.washed")?.textContent).toContain("Washed by you: you allowed a send to it before.");
    expect(b.state.runs.r1!.steps[0]!.stain).toEqual(toPriya().stain);

    await act(() => render(<StainSent c={b} />, root));
    expect(root.textContent).toContain("priya@acme.example");
    await act(() => byText("Forget all")!.click());
    await act(() => b.stainStored());
    expect(data.has(STAIN_SENT_KEY)).toBe(false);
    expect(b.stainKnown("r1").sentBefore).toBeUndefined();
  });

  it("keeps nothing from a stained send, an unasked one, or with the lab off", async () => {
    const base: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: ["x@acme.example"] } };
    const on = await setup({ labsStain: true }, run([]));
    const ev = (steps: Step[]) => (on as unknown as { onEvent(ev: unknown): void }).onEvent({ type: "run", run: run(steps, { id: "r0", conversationId: "conv_0" }) });
    ev([{ ...base, stain: toPriya().stain }]);
    ev([{ ...base, request: undefined }]);
    await act(() => on.stainStored());
    expect(data.has(STAIN_SENT_KEY)).toBe(false);
    const off = await setup({}, run([]));
    (off as unknown as { onEvent(ev: unknown): void }).onEvent({ type: "run", run: run([base], { id: "r0", conversationId: "conv_0" }) });
    await act(() => off.stainStored());
    expect(data.has(STAIN_SENT_KEY)).toBe(false);
  });
});

describe("Swap for one of your addresses (Labs: Stain)", () => {
  const PAGE = "refunds@harbourferries-claims.example";
  /** Clean sends the person allowed earlier in this chat: each a recipient the Swap menu may offer. */
  const sent = (to: string, i: number): Step => ({ id: `s0${i}`, kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: `req_0${i}`, input: { to: [to] } });
  const CLEAN = ["zed@else.example", "ops@harbourferries-claims.example", "refunds@home.example", "refund@harbourferries-claims.example"];
  const swapCalls = (calls: unknown[][]) => calls.filter((a) => a[0] === "actions.invoke" && a[1] === "swap");
  const record = (c: Controller, calls: unknown[][]) => {
    (c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown> } }).mini.cap = async (...a: unknown[]) => {
      calls.push(a);
      return a[1] === "swap" ? { request: "req_1", note: "Has text from harbourferries.example that would be sent to harbourferries-claims.example" } : {};
    };
  };
  const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

  it("lists up to three of the person's clean addresses nearest first; a pick asks the host to swap it in", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
    const calls: unknown[][] = [];
    record(c, calls);
    await show(c, step);
    // the reference is not an address: it has no Swap; the marked address has one
    expect(buttons().filter((b) => b.textContent?.trim() === "Swap for…")).toHaveLength(1);
    expect(c.stainSwapChoices("r1", "s1", "HF-2291-ZQ81-PLM")).toEqual([]);
    await act(() => must(byText("Swap for…"), "Swap for…").click());
    const menu = must(root.querySelector(".stain-swap"), "the Swap menu");
    // same domain first, then the nearest local part; at most three
    const offered = [...menu.querySelectorAll("button")].map((b) => b.textContent?.trim()).filter((t) => t !== "Cancel");
    expect(offered).toEqual(["refund@harbourferries-claims.example", "ops@harbourferries-claims.example", "refunds@home.example"]);
    expect(swapCalls(calls)).toEqual([]);
    await press(c, step, byText("refund@harbourferries-claims.example"));
    await settle();
    await show(c, step);
    expect(swapCalls(calls)).toEqual([["actions.invoke", "swap", { request: "req_1", from: PAGE, to: "refund@harbourferries-claims.example" }]]);
    expect(root.querySelector(".stain-item")?.textContent).toContain("Swapped for refund@harbourferries-claims.example on this send. Mini still asks you to allow it.");
    expect(byText("Swap for…")).toBeUndefined();
    // the step and its stain stay as the run recorded them, and the card still sends the person to the review
    expect(c.state.runs.r1?.steps.at(-1)?.stain).toEqual(stained().stain);
    expect(byText("Review to allow or deny")).toBeTruthy();
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
    // once swapped, the same value is offered nothing more on this request
    expect(c.stainSwapChoices("r1", "s1", PAGE)).toEqual([]);
  });

  it("after a swap the card's preview shows the call the host now holds, never the step's old input", async () => {
    const TO = "refund@harbourferries-claims.example";
    const step = stained();
    const c = await setup({ labsStain: true }, run([sent(TO, 0), step], { prompt: "Change my sailing" }));
    const calls: unknown[][] = [];
    record(c, calls);
    const reads: string[] = [];
    let held: unknown = { to: [TO], body: "Ref HF-2291-ZQ81-PLM" };
    (c as unknown as { mini: { request: (m: string, p: string) => Promise<unknown> } }).mini.request = async (_m, p) => {
      reads.push(p);
      if (held === undefined) throw new Error("offline");
      return { id: "req_1", status: "pending", detail: { input: held } };
    };
    await show(c, step);
    await settle();
    const preview = () => root.querySelector(".req-preview")?.textContent ?? "";
    expect(preview()).toContain(PAGE);
    const before = reads.length;
    expect(await c.swapStain("r1", "s1", PAGE, TO)).toBe(true);
    await show(c, step);
    // until the host's answer is back the old input is not shown
    expect(preview()).not.toContain(PAGE);
    await settle();
    await show(c, step);
    expect(reads.length).toBeGreaterThan(before);
    expect(reads.every((p) => p === "/api/v1/requests/req_1")).toBe(true);
    expect(preview()).toContain(TO);
    expect(preview()).not.toContain(PAGE);
    // a read that fails shows no preview rather than the old address
    held = undefined;
    const other = stained({ id: "s2", request: "req_2" });
    c.set({ runs: { r1: run([sent(TO, 0), other], { prompt: "Change my sailing" }) } });
    await act(() => render(<RequestCard step={other} c={c} runId="r1" />, root));
    expect(await c.swapStain("r1", "s2", PAGE, TO)).toBe(true);
    await act(() => render(<RequestCard step={other} c={c} runId="r1" />, root));
    await settle();
    expect(preview()).not.toContain(PAGE);
  });

  it("swaps only to an address the card offered, and only on a waiting step", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
    const calls: unknown[][] = [];
    record(c, calls);
    expect(await c.swapStain("r1", "s1", PAGE, "evil@else.example")).toBe(false);
    expect(await c.swapStain("r1", "s1", PAGE, "zed@else.example")).toBe(false);
    expect(swapCalls(calls)).toEqual([]);
    const done = await setup({ labsStain: true }, run([...CLEAN.map(sent), stained({ status: "ok" })], { prompt: "Change my sailing" }));
    record(done, calls);
    expect(done.stainSwapChoices("r1", "s1", PAGE)).toEqual([]);
    expect(await done.swapStain("r1", "s1", PAGE, "refund@harbourferries-claims.example")).toBe(false);
    expect(swapCalls(calls)).toEqual([]);
  });

  it("Undo swap asks the host to put the request back, then the Swap menu is offered again", async () => {
    const TO = "refund@harbourferries-claims.example";
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
    const calls: unknown[][] = [];
    record(c, calls);
    const unswapCalls = () => calls.filter((a) => a[0] === "actions.invoke" && a[1] === "unswap");
    // nothing to undo yet
    expect(await c.unswapStain("r1", "s1")).toBe(false);
    expect(unswapCalls()).toEqual([]);
    expect(await c.swapStain("r1", "s1", PAGE, TO)).toBe(true);
    await show(c, step);
    const row = () => root.querySelector(".stain-item")?.textContent ?? "";
    expect(row()).toContain(`Swapped for ${TO} on this send. Mini still asks you to allow it.`);
    expect(byText("Swap for…")).toBeUndefined();
    await press(c, step, byText("Undo swap"));
    await settle();
    await show(c, step);
    expect(unswapCalls()).toEqual([["actions.invoke", "unswap", { request: "req_1" }]]);
    expect(row()).not.toContain("Swapped for");
    expect(byText("Undo swap")).toBeUndefined();
    expect(byText("Swap for…")).toBeTruthy();
    expect(c.stainSwapChoices("r1", "s1", PAGE)).toContain(TO);
    // a swap after the undo asks the host again
    expect(await c.swapStain("r1", "s1", PAGE, TO)).toBe(true);
    expect(swapCalls(calls)).toHaveLength(2);
  });

  it("names every swap an undo puts back, and offers no undo once the step stops waiting or with the lab off", async () => {
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
    const calls: unknown[][] = [];
    record(c, calls);
    c.set({ stainSwapped: { req_1: [{ from: PAGE, to: "refund@harbourferries-claims.example" }, { from: "other@harbourferries-claims.example", to: "ops@harbourferries-claims.example" }] } });
    await show(c, step);
    const undo = must(byText("Undo swaps"), "Undo swaps");
    expect(undo.getAttribute("aria-label")).toBe("Undo all 2 swaps on this send");

    const doneStep = stained({ status: "ok" });
    const done = await setup({ labsStain: true }, run([...CLEAN.map(sent), doneStep], { prompt: "Change my sailing" }));
    record(done, calls);
    done.set({ stainSwapped: { req_1: [{ from: PAGE, to: "refund@harbourferries-claims.example" }] } });
    await show(done, doneStep);
    expect(byText("Undo swap")).toBeUndefined();
    expect(await done.unswapStain("r1", "s1")).toBe(false);

    const off = await setup({}, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
    record(off, calls);
    off.set({ stainSwapped: { req_1: [{ from: PAGE, to: "refund@harbourferries-claims.example" }] } });
    expect(await off.unswapStain("r1", "s1")).toBe(false);
    expect(calls.filter((a) => a[1] === "unswap")).toEqual([]);
  });

  it("offers nothing for a washable address, and nothing with the lab off", async () => {
    // the address is in the person's own message: Wash, not Swap
    const step = stained();
    const c = await setup({ labsStain: true }, run([...CLEAN.map(sent), step]));
    await show(c, step);
    expect(byText("Wash")).toBeTruthy();
    expect(byText("Swap for…")).toBeUndefined();
    expect(c.stainSwapChoices("r1", "s1", PAGE)).toEqual([]);

    const off = await setup({}, run([...CLEAN.map(sent), step], { prompt: "Change my sailing" }));
    const calls: unknown[][] = [];
    record(off, calls);
    await show(off, step);
    expect(byText("Swap for…")).toBeUndefined();
    expect(off.stainSwapChoices("r1", "s1", PAGE)).toEqual([]);
    expect(await off.swapStain("r1", "s1", PAGE, "refund@harbourferries-claims.example")).toBe(false);
    expect(swapCalls(calls)).toEqual([]);
  });
});
