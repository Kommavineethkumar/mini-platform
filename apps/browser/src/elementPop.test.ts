import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { tabs } from "./state";
import { pages } from "./pages";
import type { WebviewEvent } from "./webview";

const h = vi.hoisted(() => ({
  evals: [] as { tabId: string; script: string }[],
  answer: (_s: string): unknown => true,
  opened: [] as unknown[],
  listeners: [] as ((e: unknown) => void)[],
}));
vi.mock("./state", async () => ({
  tabs: signal({ tabs: [
    { id: "t1", url: "https://example.com/a", private: false, agent: false },
    { id: "p1", url: "https://example.com/p", private: true, agent: false },
    { id: "n1", url: "mini://newtab", private: false, agent: false },
  ], activeId: "t1" }),
}));
vi.mock("./pages", async () => ({
  pages: signal({ t1: { wvId: "w1" }, t2: { wvId: "w2" } }),
  evalIn: async (tabId: string, script: string) => { h.evals.push({ tabId, script }); return h.answer(script); },
}));
vi.mock("./webview", () => ({ wv: { onEvent: (fn: (e: unknown) => void) => { h.listeners.push(fn); return () => {}; } } }));
vi.mock("./mini", () => ({ openBrowserView: (o: unknown) => { h.opened.push(o); } }));

const pop = await import("./elementPop");
// The scripts are expressions, as `host.webview` eval takes them.
const run = (script: string): unknown => new Function(`return ${script}`)();
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const emit = (e: Partial<WebviewEvent>) => { for (const fn of h.listeners) fn({ type: "webview.event", ...e }); };

beforeEach(() => {
  pop.resetElementPopForTests();
  h.evals.length = 0; h.opened.length = 0;
  h.answer = () => true;
  document.documentElement.removeAttribute("data-mini-pop-on");
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  delete (window as unknown as Record<string, unknown>).__miniPopPick;
  delete (window as unknown as Record<string, unknown>).__miniPopIso;
});

describe("validSelector", () => {
  it("accepts the paths the picker writes", () => {
    for (const s of ["#player", "body:nth-of-type(1) > div:nth-of-type(2) > video:nth-of-type(1)", "#a\\.b > my-card:nth-of-type(3)"]) expect(pop.validSelector(s)).toBe(true);
  });
  it("refuses anything else", () => {
    for (const s of ["", "div", "div, script", "#a{}", "*", "#a > ", "a:nth-of-type(1));alert(1", 5, null, `#${"a".repeat(pop.MAX_SELECTOR)}`]) expect(pop.validSelector(s)).toBe(false);
  });
});

describe("parsePickReply", () => {
  it("reads picking, picked and cancelled", () => {
    expect(pop.parsePickReply({ done: false })).toEqual({ state: "picking" });
    expect(pop.parsePickReply({ done: true, selector: "#x" })).toEqual({ state: "picked", selector: "#x" });
    expect(pop.parsePickReply({ done: true, selector: null })).toEqual({ state: "cancelled" });
  });
  it("treats a page with no pick state, or a path it would not have written, as cancelled", () => {
    expect(pop.parsePickReply(null)).toEqual({ state: "cancelled" });
    expect(pop.parsePickReply({ done: true, selector: "div, body" })).toEqual({ state: "cancelled" });
  });
});

describe("the pick script", () => {
  const key = (k: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const mouse = (type: string) => window.dispatchEvent(new MouseEvent(type, { clientX: 5, clientY: 5, bubbles: true, cancelable: true }));
  const under = (el: Element | null) => { (document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => el; };

  it("a click chooses the element under the pointer, by a path that finds it again", () => {
    document.body.innerHTML = `<main><p>one</p><p>two</p><section><p id="dup">a</p><p id="dup">b</p></section></main>`;
    const target = document.querySelectorAll("section p")[1];
    if (!target) throw new Error("no target");
    under(target);
    expect(run(pop.PICK_SCRIPT)).toBe(true);
    expect(pop.parsePickReply(run(pop.PICK_POLL_SCRIPT))).toEqual({ state: "picking" });
    mouse("mousemove"); mouse("click");
    const reply = pop.parsePickReply(run(pop.PICK_POLL_SCRIPT));
    expect(reply.state).toBe("picked");
    expect(document.querySelector((reply as { selector: string }).selector)).toBe(target);
    expect(run(pop.PICK_POLL_SCRIPT)).toBeNull(); // read once, then forgotten
  });

  it("picks elements with a numeric ID via the supported positional path", () => {
    document.body.innerHTML = `<main id="report"><p>summary</p><p id="2026">totals</p></main>`;
    const target = document.getElementById("2026");
    if (!target) throw new Error("no target");
    under(target);
    const selector = `#${CSS.escape("2026")}`;
    expect(pop.validSelector(selector)).toBe(false);
    // The test DOM doesn't resolve CSS hex escapes; real querySelectorAll supports them.
    const query = document.querySelectorAll.bind(document);
    const matching = query('p[id="2026"]');
    const spy = vi.spyOn(document, "querySelectorAll").mockImplementation(s => s === selector ? matching : query(s));
    let reply: ReturnType<typeof pop.parsePickReply>;
    try {
      run(pop.PICK_SCRIPT);
      mouse("mousemove"); mouse("click");
      reply = pop.parsePickReply(run(pop.PICK_POLL_SCRIPT));
    } finally { spy.mockRestore(); }
    expect(reply).toEqual({ state: "picked", selector: "#report > p:nth-of-type(2)" });
    if (reply.state === "picked") expect(document.querySelector(reply.selector)).toBe(target);
  });

  it("a unique id is the whole path; Up widens to the parent; the page never sees the click", () => {
    document.body.innerHTML = `<div id="card"><button>go</button></div>`;
    const button = document.querySelector("button");
    if (!button) throw new Error("no button");
    let clicked = 0;
    button.addEventListener("click", () => { clicked++; });
    under(button);
    run(pop.PICK_SCRIPT);
    mouse("mousemove"); key("ArrowUp"); mouse("click");
    expect(pop.parsePickReply(run(pop.PICK_POLL_SCRIPT))).toEqual({ state: "picked", selector: "#card" });
    expect(clicked).toBe(0);
  });

  it("the arrow keys and Enter choose a part without a pointer, and nothing is outlined before", () => {
    document.body.innerHTML = `<header id="top"></header><main id="page"><p id="one">1</p><p id="gone">2</p><p id="three">3</p></main>`;
    for (const el of document.body.querySelectorAll("*")) el.getBoundingClientRect = () => ({ top: 10, bottom: 50, left: 0, right: 100, width: 100, height: el.id === "gone" ? 0 : 40, x: 0, y: 10, toJSON: () => ({}) });
    under(document.getElementById("one"));
    run(pop.PICK_SCRIPT);
    const box = document.documentElement.children[document.documentElement.children.length - 2] as HTMLElement;
    expect(box.style.display).toBe("none");
    key("ArrowDown"); expect(box.style.display).toBe("block");
    key("ArrowRight"); key("ArrowRight"); // over the one that is not drawn, and there is nothing after the last
    key("Enter");
    expect(pop.parsePickReply(run(pop.PICK_POLL_SCRIPT))).toEqual({ state: "picked", selector: "#three" });
    run(pop.PICK_SCRIPT);
    key("ArrowLeft"); key("ArrowLeft"); key("ArrowDown"); key("ArrowUp"); key("Enter");
    expect(pop.parsePickReply(run(pop.PICK_POLL_SCRIPT))).toMatchObject({ state: "picked" });
  });

  it("Escape cancels and takes the highlight away", () => {
    document.body.innerHTML = `<p>x</p>`;
    under(document.querySelector("p"));
    run(pop.PICK_SCRIPT);
    const before = document.documentElement.children.length;
    key("Escape");
    expect(document.documentElement.children.length).toBe(before - 2);
    expect(pop.parsePickReply(run(pop.PICK_POLL_SCRIPT))).toEqual({ state: "cancelled" });
  });

  it("the Browser can stop a pick that is still running", () => {
    run(pop.PICK_SCRIPT);
    expect(run(pop.PICK_CANCEL_SCRIPT)).toBe(true);
    expect(run(pop.PICK_POLL_SCRIPT)).toBeNull();
  });

  const tipShown = () => document.documentElement.lastElementChild?.textContent;

  it("shows the pop-out hint, with its separators", () => {
    run(pop.PICK_SCRIPT);
    expect(tipShown()).toBe("Click the part to pop out · or use the arrow keys and Enter · Esc to cancel");
    key("Escape"); // take the picker's listeners down again
  });

  it("shows the hint it is given, as text", () => {
    run(pop.pickScript(`X "quoted" <b>bold</b>`));
    expect(tipShown()).toBe(`X "quoted" <b>bold</b>`);
    expect(document.querySelector("b")).toBeNull();
    key("Escape");
    expect(pop.parsePickReply(run(pop.PICK_POLL_SCRIPT))).toEqual({ state: "cancelled" });
  });
});

describe("the isolate script", () => {
  it("pins the element over the page and marks the ancestors that would trap it", () => {
    document.body.innerHTML = `<div class="wrap"><aside>menu</aside><div id="chat">hello</div></div>`;
    expect(run(pop.isolateScript("#chat"))).toBe("shown");
    const chat = document.getElementById("chat");
    if (!chat) throw new Error("no chat");
    expect(chat.hasAttribute("data-mini-pop-target")).toBe(true);
    expect(document.querySelector(".wrap")?.hasAttribute("data-mini-pop-path")).toBe(true);
    expect(document.querySelector("aside")?.hasAttribute("data-mini-pop-path")).toBe(false);
    expect(document.documentElement.hasAttribute("data-mini-pop-on")).toBe(true);
    expect(run(pop.isolateScript("#chat"))).toBe("shown"); // a second run on the same document changes nothing
    expect(document.querySelectorAll("style").length).toBe(1);
  });

  it("hides nothing while the element is not in the page", () => {
    document.body.innerHTML = `<p>other page</p>`;
    expect(run(pop.isolateScript("#chat"))).toBe("waiting");
    expect(document.documentElement.hasAttribute("data-mini-pop-on")).toBe(false);
    expect(document.querySelectorAll("style").length).toBe(0);
  });
});

describe("popOutElement", () => {
  it("opens a window for the picked element at the tab's address", async () => {
    const replies: unknown[] = [{ done: false }, { done: true, selector: "#chat" }];
    h.answer = (s) => (s === pop.PICK_POLL_SCRIPT ? replies.shift() : true);
    expect(await pop.popOutElement("t1", { pollMs: 1 })).toBe("opened");
    expect(h.opened).toEqual([{ view: "main", slot: "window", newInstance: true, params: { url: "https://example.com/a", popElement: "#chat" } }]);
  });

  it("opens nothing when the pick is cancelled, the page goes away, or time runs out", async () => {
    h.answer = (s) => (s === pop.PICK_POLL_SCRIPT ? { done: true, selector: null } : true);
    expect(await pop.popOutElement("t1", { pollMs: 1 })).toBe("cancelled");
    h.answer = (s) => { if (s === pop.PICK_POLL_SCRIPT) throw new Error("gone"); return true; };
    expect(await pop.popOutElement("t1", { pollMs: 1 })).toBe("cancelled");
    h.answer = (s) => (s === pop.PICK_POLL_SCRIPT ? { done: false } : true);
    expect(await pop.popOutElement("t1", { pollMs: 1, timeoutMs: 10 })).toBe("cancelled");
    expect(h.evals.at(-1)?.script).toBe(pop.PICK_CANCEL_SCRIPT);
    expect(h.opened).toEqual([]);
  });

  it.each(["closed", "new address", "same-address reload"] as const)(
    "opens no pop-out when the selected document was %s before the pick reply", async change => {
      let reply!: (value: unknown) => void;
      h.answer = (s) => s === pop.PICK_POLL_SCRIPT ? new Promise(resolve => { reply = resolve; }) : true;
      const before = tabs.value, beforePages = pages.value;
      const picked = pop.popOutElement("t1", { pollMs: 1 });
      try {
        await vi.waitFor(() => expect(reply).toBeTypeOf("function"));
        if (change === "closed") tabs.value = { ...before, tabs: before.tabs.filter(t => t.id !== "t1") };
        else if (change === "new address") {
          tabs.value = { ...before, tabs: before.tabs.map(t => t.id === "t1" ? { ...t, url: "https://example.com/replacement" } : t) };
        } else pages.value = { ...beforePages, t1: { ...beforePages.t1, loading: false, loadStart: 10, loadCompletion: 11 } };
        const beforeReply = h.evals.length;
        reply({ done: true, selector: "#chat" });
        expect(await picked).toBe("cancelled");
        expect(h.opened).toEqual([]);
        expect(h.evals).toHaveLength(beforeReply);

        // A deliberate fresh selection can still use the current page.
        if (change !== "closed") {
          h.answer = (s) => s === pop.PICK_POLL_SCRIPT ? { done: true, selector: "#chat" } : true;
          expect(await pop.popOutElement("t1", { pollMs: 1 })).toBe("opened");
          expect(h.opened).toHaveLength(1);
        }
      } finally {
        reply?.({ done: true, selector: null });
        tabs.value = before; pages.value = beforePages;
      }
    },
  );

  it.each([["the page changed its own address", (): void => { tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.map((t) => (t.id === "t1" ? { ...t, url: "https://example.com/a#next" } : t)) }; }],
    ["the page finished loading", (): void => { pages.value = { ...pages.peek(), t1: { ...pages.peek().t1, loading: false, loadCompletion: 7 } }; }]])(
    "takes the picker off the page when %s, so the page can be used again", async (_what, move) => {
      const before = tabs.value, beforePages = pages.value;
      // The page's own scripts run for real: the picker listens on this window until something stops it.
      document.body.innerHTML = `<button id="buy">Buy</button>`;
      const pressed = vi.fn(), buy = document.getElementById("buy") as HTMLElement;
      buy.addEventListener("click", pressed);
      h.answer = run;
      try {
        const pick = pop.pickElement("t1", { pollMs: 1 });
        await settle();
        move();
        expect(await pick).toEqual({ state: "cancelled" });
        await settle();
        buy.click();
        expect(pressed).toHaveBeenCalledTimes(1);
      } finally { run(pop.PICK_CANCEL_SCRIPT); tabs.value = before; pages.value = beforePages; }
    });

  it("is unavailable for private tabs, non-web pages, unknown tabs and pages that cannot be scripted", async () => {
    for (const id of ["p1", "n1", "nope"]) expect(await pop.popOutElement(id, { pollMs: 1 })).toBe("unavailable");
    expect(h.evals).toEqual([]);
    h.answer = () => { throw new Error("unsupported_role"); };
    expect(await pop.popOutElement("t1", { pollMs: 1 })).toBe("unavailable");
  });
});

describe("pickElement", () => {
  it("answers the picked element's path and the tab's address, and opens nothing", async () => {
    const replies: unknown[] = [{ done: false }, { done: true, selector: "#chat" }];
    h.answer = (s) => (s === pop.PICK_POLL_SCRIPT ? replies.shift() : true);
    expect(await pop.pickElement("t1", { pollMs: 1 })).toEqual({ state: "picked", selector: "#chat", url: "https://example.com/a" });
    expect(h.evals[0]).toEqual({ tabId: "t1", script: pop.PICK_SCRIPT });
    expect(h.opened).toEqual([]);
  });

  it("starts the picker with the hint it is given", async () => {
    h.answer = (s) => (s === pop.PICK_POLL_SCRIPT ? { done: true, selector: null } : true);
    expect(await pop.pickElement("t1", { pollMs: 1, tip: "Pick one" })).toEqual({ state: "cancelled" });
    expect(h.evals[0]?.script).toBe(pop.pickScript("Pick one"));
  });

  it("is unavailable for private tabs, non-web pages and unknown tabs, and never asks a path the picker would not write", async () => {
    for (const id of ["p1", "n1", "nope"]) expect(await pop.pickElement(id, { pollMs: 1 })).toEqual({ state: "unavailable" });
    expect(h.evals).toEqual([]);
    h.answer = (s) => (s === pop.PICK_POLL_SCRIPT ? { done: true, selector: `#a"]</script>` } : true);
    expect(await pop.pickElement("t1", { pollMs: 1 })).toEqual({ state: "cancelled" });
  });

  it("only one pick runs at a time: popping out is unavailable while another pick is running", async () => {
    let reply: unknown = { done: false };
    h.answer = (s) => (s === pop.PICK_POLL_SCRIPT ? reply : true);
    const first = pop.pickElement("t1", { pollMs: 1 });
    await settle();
    expect(await pop.popOutElement("t1", { pollMs: 1 })).toBe("unavailable");
    expect(await pop.pickElement("t1", { pollMs: 1 })).toEqual({ state: "unavailable" });
    reply = { done: true, selector: "#chat" };
    expect((await first).state).toBe("picked");
    expect(h.opened).toEqual([]);
    reply = { done: true, selector: "#chat" };
    expect(await pop.popOutElement("t1", { pollMs: 1 })).toBe("opened"); // free again once the first pick ended
  });
});

describe("showElementOnly", () => {
  it("isolates the element now and again after each load of that tab's page only", async () => {
    pop.showElementOnly("t2", "#chat");
    expect(pop.elementView.value).toBe(true);
    await settle();
    expect(h.evals).toEqual([{ tabId: "t2", script: pop.isolateScript("#chat") }]);
    emit({ id: "w2", event: "loading", loading: false });
    emit({ id: "w2", event: "title", title: "x" });
    emit({ id: "w1", event: "loaded" });
    await settle();
    expect(h.evals.length).toBe(2);
    emit({ id: "w2", event: "closed" });
    emit({ id: "w2", event: "loaded" });
    await settle();
    expect(h.evals.length).toBe(2);
  });

  it("ignores a path it would not have written", () => {
    pop.showElementOnly("t2", "body, script");
    expect(pop.elementView.value).toBe(false);
  });
});
