// @vitest-environment happy-dom
// Composer polish: the page in one tap (a starter sends the tab it names as the message's own attachment), focus kept
// where the person is when Send is pressed, tabs that could not be read told on one line with a "Try again", and dictation
// that goes on after what the person types while it listens.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PAGE_SUMMARY_PROMPT, pageStarters, tabReadError, tabReadErrors, tabReadRetryable, tabText } from "../src/ui/composerAdd";
import { Composer } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";

// ---------------------------------------------------------------- the words

describe("tabReadError with a tab's name", () => {
  it("names the tab and says why, and keeps today's words without a name", () => {
    expect(tabReadError("denied", "not_found", "Morning news")).toBe("Could not read “Morning news”: it was closed.");
    expect(tabReadError("denied", "request_denied", "Morning news")).toBe("Could not read “Morning news”: it was not shared.");
    expect(tabReadError("denied", "forbidden", "Morning news")).toBe("Could not read “Morning news”: it was not shared.");
    expect(tabReadError("denied", "request_expired", "Morning news")).toBe("Could not read “Morning news”: there was no answer in time.");
    expect(tabReadError("failed", undefined, "Morning news")).toBe("Could not read “Morning news”: it could not be read.");
    expect(tabReadError("pending", undefined, "Morning news")).toBe("Waiting for an answer in the Browser to read “Morning news”.");
    expect(tabReadError("denied", "not_found", "")).toBe("That tab was closed.");
    expect(tabReadError("denied", "not_found", "  \n ")).toBe("That tab was closed.");
    expect(tabReadError("pending")).toBe("Waiting for an answer in the Browser.");
  });

  it("cleans and cuts the name like a chip's, and it stays plain text", () => {
    expect(tabReadError("failed", undefined, "A\nB")).toBe("Could not read “A B”: it could not be read.");
    expect(tabReadError("failed", undefined, "x".repeat(90))).toBe(`Could not read “${tabText("x".repeat(90), 40)}”: it could not be read.`);
    expect(tabText("x".repeat(90), 40).length).toBeLessThanOrEqual(40);
    expect(tabReadError("failed", undefined, "<b>hi</b>")).toBe("Could not read “<b>hi</b>”: it could not be read.");
  });

  it("offers another try for everything but a tab that is gone", () => {
    expect(tabReadRetryable({ status: "denied", code: "not_found" })).toBe(false);
    for (const f of [{ status: "denied", code: "request_denied" }, { status: "denied", code: "request_expired" }, { status: "failed" }, { status: "pending" }]) expect(tabReadRetryable(f)).toBe(true);
  });
});

describe("tabReadErrors: one line for several tabs", () => {
  const f = (title: string, code = "not_found", status = "denied") => ({ id: title, title, status, code });

  it("says nothing for none, and reads as one tab for one", () => {
    expect(tabReadErrors([])).toBe("");
    expect(tabReadErrors([f("A")])).toBe("Could not read “A”: it was closed.");
  });

  it("names the tabs and the shared reason", () => {
    expect(tabReadErrors([f("A"), f("B")])).toBe("Could not read “A” and “B”: they were closed.");
    expect(tabReadErrors([f("A"), f("B"), f("C")])).toBe("Could not read “A”, “B” and “C”: they were closed.");
    expect(tabReadErrors([f("A", "forbidden"), f("B", "request_denied")])).toBe("Could not read “A” and “B”: they were not shared.");
    expect(tabReadErrors([f("A", "request_expired"), f("B", "request_expired")])).toBe("Could not read “A” and “B”: there was no answer in time.");
    expect(tabReadErrors([f("A", "", "pending"), f("B", "", "pending")])).toBe("Waiting for an answer in the Browser to read “A” and “B”.");
  });

  it("names three and counts the rest; gives no reason when they differ", () => {
    expect(tabReadErrors(["A", "B", "C", "D", "E"].map((t) => f(t)))).toBe("Could not read “A”, “B”, “C” and 2 more: they were closed.");
    expect(tabReadErrors([f("A"), f("B", "forbidden")])).toBe("Could not read “A” and “B”.");
  });

  it("counts tabs with no name instead of naming them", () => {
    expect(tabReadErrors([f(""), f("")])).toBe("Could not read 2 tabs: they were closed.");
    expect(tabReadErrors([f("A"), f("")])).toBe("Could not read “A” and 1 more: they were closed.");
  });
});

describe("the page starter", () => {
  it("carries the tab it names", () => {
    const [sum] = pageStarters([{ id: "t1", title: "How rate limits work", host: "example.com", active: true }]);
    expect(sum?.tab).toEqual({ id: "t1", title: "How rate limits work" });
    expect(PAGE_SUMMARY_PROMPT).toBe("Summarise this page");
  });
});

// ---------------------------------------------------------------- the controller

type Invoke = (action: string, input: unknown) => Promise<unknown>;
const ACTIONS = ["browser.tabs.list.v1", "browser.read.v1"].map((id) => ({ id, sideEffect: "none" }));
const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });
const denied = (code: string) => ({ status: "denied", error: { code, message: "The person pressed Stop on the agent's tab (browser.read.v1)" }, invocation: "i" });
const row = (id: string, title = id.toUpperCase()) => ({ id, title, url: `https://${id}.example/a`, active: false });
const pageOf = (id: string, title = id.toUpperCase()) => ok({ tabId: id, url: `https://${id}.example/a`, title, text: `Body of ${id}`, injection: null, untrusted: true });
const controllers: Controller[] = [];
afterEach(async () => { for (const c of controllers.splice(0)) await c.dispose(); });

function start(invoke: Invoke) {
  const kv = new Map<string, unknown>();
  const inv = vi.fn(invoke);
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView: vi.fn() },
    invoke: inv,
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  c.set({ actions: ACTIONS as never });
  controllers.push(c);
  const send = vi.spyOn(c, "send").mockResolvedValue(true);
  return { c, inv, send };
}
const page = { kind: "page", label: "This page", icon: "doc", action: "browser.read.v1", hint: "The page you have open" } as const;

describe("Controller.sendPage", () => {
  const tab = { id: "t1", title: "Morning news" };

  it("reads exactly that tab and sends the summary request with the page as the message's own attachment", async () => {
    const { c, inv, send } = start(async () => pageOf("t1", "Morning news"));
    expect(await c.sendPage(tab)).toBe(true);
    expect(inv.mock.calls).toEqual([["browser.read.v1", { tabId: "t1" }]]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toBe("Summarise this page");
    expect(send.mock.calls[0]?.[1]).toEqual({ attachments: [{ kind: "page", label: "Morning news", text: "Body of t1", refId: "t1", from: { kind: "page", url: "https://t1.example/a", title: "Morning news" } }] });
    expect(c.state.attaching).toBeUndefined();
    expect(c.state.error).toBeUndefined();
  });

  it("leaves the person's chips and the way a send goes alone", async () => {
    const { c, send } = start(async () => pageOf("t1", "Morning news"));
    const mine = [{ kind: "page" as const, label: "Mine", text: "x", refId: "other" }, { kind: "file" as const, label: "a.txt", text: "y" }];
    c.set({ attachments: mine });
    await c.sendPage(tab, { how: "queue", text: "team: Summarise this page" });
    expect(c.state.attachments).toEqual(mine);
    expect(send.mock.calls[0]?.[0]).toBe("team: Summarise this page");
    expect(send.mock.calls[0]?.[1]).toMatchObject({ how: "queue" });
    expect(send.mock.calls[0]?.[1]).not.toHaveProperty("fromDraft");
  });

  it("wraps and cuts the page as an @ pick does", async () => {
    const { c, send } = start(async () => ok({ tabId: "t1", title: "T", text: "a".repeat(100_000) }));
    await c.sendPage(tab);
    const [chip] = (send.mock.calls[0]?.[1] as { attachments: { text: string }[] } | undefined)?.attachments ?? [];
    if (!chip) throw new Error("no attachment was sent");
    expect(chip.text).toHaveLength(40_000);
    expect(c.attachmentCut(chip as never)).toBe(100_000);
  });

  it.each([
    ["not_found", "Could not read “Morning news”: it was closed."],
    ["request_denied", "Could not read “Morning news”: it was not shared."],
    ["request_expired", "Could not read “Morning news”: there was no answer in time."],
    ["internal", "Could not read “Morning news”: it could not be read."],
  ])("sends nothing when the read says %s, and names the tab", async (code, words) => {
    const { c, send } = start(async () => denied(code));
    expect(await c.sendPage(tab)).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(c.state.error).toBe(words);
    expect(c.state.attachRetry).toBeUndefined();
    expect(c.state.attaching).toBeUndefined();
  });

  it("sends nothing when the answer is still pending, or the read throws, or the page is another tab's", async () => {
    const pending = start(async () => ({ status: "pending", request: "r", expiresAt: 1, invocation: "i" }));
    await pending.c.sendPage(tab);
    expect(pending.send).not.toHaveBeenCalled();
    expect(pending.c.state.error).toBe("Waiting for an answer in the Browser to read “Morning news”.");
    const thrown = start(async () => { throw new Error("boom"); });
    await thrown.c.sendPage(tab);
    expect(thrown.send).not.toHaveBeenCalled();
    expect(thrown.c.state.error).toBe("Could not read “Morning news”: it could not be read.");
    const other = start(async () => pageOf("zzz"));
    await other.c.sendPage(tab);
    expect(other.send).not.toHaveBeenCalled();
    expect(other.c.state.error).toBe("Could not read “Morning news”: it could not be read.");
  });

  it("says the Mini desktop app can read a page this shell could not load", async () => {
    const { c, send } = start(async () => { throw Object.assign(new Error("This page can't be read in the browser preview"), { code: "unsupported_role" }); });
    await c.sendPage(tab);
    expect(send).not.toHaveBeenCalled();
    expect(c.state.error).toBe("Could not read “Morning news”: this page did not load here. The Mini desktop app can read it.");
  });

  it("sends nothing when the chat changed while the page was being read", async () => {
    let release: (v: unknown) => void = () => {};
    const { c, send } = start(() => new Promise((r) => { release = r; }));
    const sending = c.sendPage(tab);
    await c.newChat();
    release(pageOf("t1", "Morning news"));
    await sending;
    expect(send).not.toHaveBeenCalled();
  });

  it("says so when the Browser's page read is gone", async () => {
    const { c, send } = start(async () => pageOf("t1"));
    c.set({ actions: [] });
    await c.sendPage(tab);
    expect(send).not.toHaveBeenCalled();
    expect(c.state.error).toBe("Could not read “Morning news”: it could not be read.");
  });
});

describe("tabs that could not be read, and Try again", () => {
  const group = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, title: `G${i}` }));
  const byCode = (codes: Record<string, string>) => async (action: string, input: unknown) => {
    if (action === "browser.tabs.list.v1") return ok({ tabs: [row("g0"), row("g1"), row("g2")] });
    const id = (input as { tabId: string }).tabId;
    const code = codes[id];
    return code ? denied(code) : pageOf(id);
  };

  it("tells several failed tabs of a group on one line, with a Try again for those worth another try", async () => {
    const { c } = start(byCode({ g0: "request_denied", g1: "not_found", g2: "request_expired" }));
    await c.attachTabGroup(page, group(3));
    expect(c.state.error).toBe("Could not read “G0”, “G1” and “G2”.");
    expect(c.state.attachRetry).toEqual({ tabs: [{ id: "g0", title: "G0" }, { id: "g2", title: "G2" }], error: c.state.error });
  });

  it("offers no Try again when every tab that failed is closed", async () => {
    const { c } = start(byCode({ g0: "not_found", g1: "not_found" }));
    await c.attachTabGroup(page, group(2));
    expect(c.state.error).toBe("Could not read “G0” and “G1”: they were closed.");
    expect(c.state.attachRetry).toBeUndefined();
  });

  it("a single @ pick that fails is told with its name and can be tried again", async () => {
    const { c } = start(byCode({ g0: "request_denied" }));
    await c.attach(page, undefined, { id: "g0", title: "G0" });
    expect(c.state.error).toBe("Could not read “G0”: it was not shared.");
    expect(c.state.attachRetry).toEqual({ tabs: [{ id: "g0", title: "G0" }], error: "Could not read “G0”: it was not shared." });
  });

  it("a new read clears the old line and its retry", async () => {
    const { c } = start(byCode({ g0: "request_denied" }));
    await c.attach(page, undefined, { id: "g0", title: "G0" });
    await c.attach(page, undefined, { id: "g1", title: "G1" });
    expect(c.state.error).toBeUndefined();
    expect(c.state.attachRetry).toBeUndefined();
  });

  it("Try again reads the tabs again, skips ones closed since, and clears the line when they are read", async () => {
    let answers: Record<string, string> = { g0: "request_denied", g2: "request_expired" };
    const reply = async (action: string, input: unknown) => {
      if (action === "browser.tabs.list.v1") return ok({ tabs: [row("g0"), row("g1")] });
      return byCode(answers)(action, input);
    };
    const { c, inv } = start(reply);
    await c.attachTabGroup(page, group(3).filter((_, i) => i !== 1));
    expect(c.state.attachRetry?.tabs.map((t) => t.id)).toEqual(["g0", "g2"]);
    answers = {};
    inv.mockClear();
    await c.retryTabReads();
    // g2 is not in the Browser's list any more: it is not read.
    expect(inv.mock.calls.filter(([a]) => a === "browser.read.v1").map(([, i]) => (i as { tabId: string }).tabId)).toEqual(["g0"]);
    expect(c.state.attachments.map((a) => a.refId)).toEqual(["g0"]);
    expect(c.state.error).toBeUndefined();
    expect(c.state.attachRetry).toBeUndefined();
  });

  it("Try again that fails again tells it again, and keeps the way to try", async () => {
    const { c } = start(byCode({ g0: "request_denied" }));
    await c.attach(page, undefined, { id: "g0", title: "G0" });
    await c.retryTabReads();
    expect(c.state.error).toBe("Could not read “G0”: it was not shared.");
    expect(c.state.attachRetry?.tabs).toEqual([{ id: "g0", title: "G0" }]);
  });

  it("when every tab is gone by then, says they were closed and offers nothing", async () => {
    let listed = [row("g0")];
    const { c } = start(async (action, input) => (action === "browser.tabs.list.v1" ? ok({ tabs: listed }) : byCode({ g0: "request_denied" })(action, input)));
    await c.attach(page, undefined, { id: "g0", title: "G0" });
    listed = [];
    await c.retryTabReads();
    expect(c.state.error).toBe("Could not read “G0”: it was closed.");
    expect(c.state.attachRetry).toBeUndefined();
  });

  it("reads nothing into another chat when the person moves on while the open tabs are listed", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const reply = async (action: string, input: unknown) => {
      if (action === "browser.tabs.list.v1") { await gate; return ok({ tabs: [row("g0")] }); }
      return byCode({})(action, input);
    };
    const { c, inv } = start(reply);
    c.set({ attachRetry: { tabs: [{ id: "g0", title: "G0" }], error: "Could not read “G0”." }, error: "Could not read “G0”." });
    const pending = c.retryTabReads();
    c.newChat();
    release();
    await pending;
    expect(inv.mock.calls.some(([a]) => a === "browser.read.v1")).toBe(false);
    expect(c.state.attachments).toEqual([]);
  });

  it("does nothing with no failed tabs", async () => {
    const { c, inv } = start(byCode({}));
    await c.retryTabReads();
    expect(inv).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- the composer

const root = document.createElement("div");
document.body.append(root);
afterEach(() => {
  render(null, root);
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
});

class FakeRecognition {
  static last: FakeRecognition | undefined;
  lang = ""; continuous = false; interimResults = false; maxAlternatives = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() { FakeRecognition.last = this; }
  start() {}
  stop() { this.onend?.(); }
  abort() { this.onend?.(); }
  say(text: string, isFinal = false) { this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] }); }
}

const base = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [{ id: "m", provider: "p" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", runs: {}, ...o });
function stub(extra: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) {
  return {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: vi.fn(), consumePrefill: () => {}, send: vi.fn(async () => true),
    retryTabReads: vi.fn(async () => {}), sendPage: vi.fn(async () => true),
    mini: { settings, on: () => () => {}, ui: { toast: () => {} } },
    ...extra,
  } as unknown as Record<string, ReturnType<typeof vi.fn>>;
}
async function show(c: unknown, s: unknown) { await act(async () => { render(<Composer c={c as never} s={s as never} />, root); }); }
/** The element a test needs, or a failure that says it is missing. */
const need = <T,>(el: T | null): T => {
  if (!el) throw new Error("the element is missing");
  return el;
};
const box = () => need(root.querySelector<HTMLTextAreaElement>("textarea"));
const sendButton = () => need(root.querySelector<HTMLButtonElement>("button.send"));
async function type(v: string, caret = v.length) {
  const ta = box();
  await act(async () => { ta.value = v; ta.setSelectionRange(caret, caret); ta.dispatchEvent(new Event("input", { bubbles: true })); });
  return ta;
}

describe("the Send button and focus", () => {
  it("does not take focus from the box when it is pressed", async () => {
    await show(stub(), base());
    await type("hello");
    box().focus();
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => { sendButton().dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(true);
  });

  it("puts focus back in the box after a send, when focus was nowhere", async () => {
    const c = stub();
    await show(c, base());
    await type("hello");
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).not.toBe(box());
    await act(async () => { sendButton().click(); });
    expect(c.send).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(box());
  });

  it("leaves focus on another control the person moved to", async () => {
    const c = stub();
    const other = document.createElement("button");
    document.body.append(other);
    try {
      await show(c, base());
      await type("hello");
      other.focus();
      await act(async () => { sendButton().click(); });
      expect(c.send).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(other);
    } finally { other.remove(); }
  });

  it("does not take focus when the message was not sent", async () => {
    const c = stub({ send: vi.fn(async () => false) });
    await show(c, base());
    await type("hello");
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { sendButton().click(); });
    expect(document.activeElement).not.toBe(box());
  });
});

describe("Try again on the line for tabs that could not be read", () => {
  const line = "Could not read “A” and “B”: it was not shared.";
  const retry = { tabs: [{ id: "a", title: "A" }, { id: "b", title: "B" }], error: line };
  const tryAgain = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Try again");

  it("sits on the error line and asks the controller to read again", async () => {
    const c = stub();
    await show(c, base({ error: line, attachRetry: retry }));
    expect(root.textContent).toContain(line);
    await act(async () => { tryAgain()?.click(); });
    expect(c.retryTabReads).toHaveBeenCalledTimes(1);
  });

  it("is not offered after a different error, or with no retry", async () => {
    await show(stub(), base({ error: "A message can carry up to 6 pages.", attachRetry: retry }));
    expect(tryAgain()).toBeUndefined();
    await show(stub(), base({ error: line }));
    expect(tryAgain()).toBeUndefined();
  });

  it("is offered when the line carries more after it, and not while a read is going", async () => {
    await show(stub(), base({ error: `${line} Attached 4 of 7 tabs: a message can carry up to 6 pages.`, attachRetry: retry }));
    expect(tryAgain()).toBeDefined();
    await show(stub(), base({ error: line, attachRetry: retry, attaching: "page" }));
    expect(tryAgain()?.disabled).toBe(true);
  });
});

describe("a starter for an open tab", () => {
  const hero = { tagline: "Hi", starters: [{ slug: "sum-up-page", label: "Sum up “News”", prompt: "Summarize the page I'm viewing in Browser", tab: { id: "t1", title: "News" } }, { slug: "plain", label: "Plain", prompt: "Say hi" }] };
  const chip = (slug: string) => need(root.querySelector<HTMLButtonElement>(`.hero-chip[data-slug="${slug}"]`));
  async function showHero(c: unknown, s: unknown) { await act(async () => { render(<Composer c={c as never} s={s as never} hero={hero} />, root); }); }

  it("reads and sends that tab through the controller, and leaves the typed words alone", async () => {
    const c = stub();
    await showHero(c, base());
    await type("my own words");
    await act(async () => { chip("sum-up-page").click(); });
    expect(c.sendPage).toHaveBeenCalledTimes(1);
    expect(c.sendPage).toHaveBeenCalledWith({ id: "t1", title: "News" }, { text: "Summarise this page" });
    expect(c.send).not.toHaveBeenCalled();
    expect(box().value).toBe("my own words");
  });

  it("sends once for a double press while the page is being read", async () => {
    let done: (v: boolean) => void = () => {};
    const c = stub({ sendPage: vi.fn(() => new Promise<boolean>((r) => { done = r; })) });
    await showHero(c, base());
    await act(async () => { chip("sum-up-page").click(); });
    await act(async () => { chip("sum-up-page").click(); });
    expect(c.sendPage).toHaveBeenCalledTimes(1);
    await act(async () => { done(true); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => { chip("sum-up-page").click(); });
    expect(c.sendPage).toHaveBeenCalledTimes(2);
  });

  it("waits its turn while a run goes, as the other starters do", async () => {
    const c = stub({ followUpDefault: () => "steer" });
    await showHero(c, base({ session: { running: true, runId: "r", queue: [] } }));
    await act(async () => { chip("sum-up-page").click(); });
    expect(c.sendPage).toHaveBeenCalledTimes(1);
    expect(c.sendPage.mock.calls[0]?.[1]).toMatchObject({ text: "Summarise this page" });
    const options = c.sendPage.mock.calls[0]?.[1] as { how?: string } | undefined;
    expect(["queue", "steer"]).toContain(options?.how);
  });

  it("does nothing when messages cannot be sent", async () => {
    const c = stub();
    await showHero(c, base({ failedSend: { text: "x" } }));
    await act(async () => { chip("sum-up-page").click(); });
    expect(c.sendPage).not.toHaveBeenCalled();
  });

  it("puts Double-check on the one message and turns it off after it is sent", async () => {
    const c = stub({ setEnsemble: vi.fn() });
    await showHero(c, base({ ensemble: true }));
    await act(async () => { chip("sum-up-page").click(); });
    expect(c.sendPage.mock.calls[0]?.[1]).toMatchObject({ text: "team: Summarise this page" });
    expect(c.setEnsemble).toHaveBeenCalledWith(false);
  });

  it("a starter with no tab still sends its words", async () => {
    const c = stub();
    await showHero(c, base());
    await act(async () => { chip("plain").click(); });
    expect(c.send).toHaveBeenCalledWith("Say hi", { attachments: [] });
    expect(c.sendPage).not.toHaveBeenCalled();
  });
});

describe("dictation goes on after what is typed while it listens", () => {
  const setup = async (start = "Fix") => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    FakeRecognition.last = undefined;
    const c = stub({}, { labsShades: true });
    await show(c, base());
    await type(start);
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-label="Dictate"]')?.click(); });
    const rec = FakeRecognition.last;
    if (!rec) throw new Error("dictation did not start");
    return { c, rec };
  };
  const say = async (rec: FakeRecognition, text: string, final = false) => { await act(async () => { rec.say(text, final); }); };

  it("adds dictated words after the box's words, as before", async () => {
    const { rec } = await setup();
    await say(rec, "the cart");
    expect(box().value).toBe("Fix the cart");
    await say(rec, "the cart now", true);
    expect(box().value).toBe("Fix the cart now");
  });

  it("keeps words typed meanwhile, and does not add the phrase on screen a second time", async () => {
    const { rec } = await setup();
    await say(rec, "the cart");
    await type("Fix the cart quickly");
    await say(rec, "the cart please", true);
    expect(box().value).toBe("Fix quickly the cart please");
    await say(rec, "and then");
    expect(box().value).toBe("Fix quickly the cart please and then");
  });

  it("keeps finished phrases when the person edits between them, with no repeats", async () => {
    const { rec } = await setup("");
    await say(rec, "one two", true);
    expect(box().value).toBe("One two");
    await type("One two,");
    await say(rec, "three");
    expect(box().value).toBe("One two, three");
    await say(rec, "three four", true);
    expect(box().value).toBe("One two, three four");
  });

  it("keeps the caret where the person put it while words are added at the end", async () => {
    const { rec } = await setup("abc");
    const ta = box();
    ta.focus();
    ta.setSelectionRange(1, 1);
    await say(rec, "hello");
    expect(ta.value).toBe("abc hello");
    expect(ta.selectionStart).toBe(1);
  });

  it("does not touch the box while an input method is composing, and shows what was heard when it ends", async () => {
    const { rec } = await setup("abc");
    const ta = box();
    await act(async () => { ta.dispatchEvent(new Event("compositionstart", { bubbles: true })); });
    await type("abcé");
    await say(rec, "hello");
    expect(ta.value).toBe("abcé");
    await act(async () => { ta.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    expect(ta.value).toBe("abcé hello");
  });

  it("stops writing once the message is sent", async () => {
    const { c, rec } = await setup();
    await say(rec, "the cart");
    await act(async () => { sendButton().click(); });
    expect(c.send).toHaveBeenCalledTimes(1);
    await say(rec, "late words");
    expect(box().value).not.toContain("late words");
  });
});
