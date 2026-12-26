// @vitest-environment happy-dom
// The composer's tool row at narrow widths and "Review context": Send (and Stop) are held at the right end of the last
// tool row in the chat and the panel alike (agent.css), and typing a draft in the compact composer adds no line.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { heroGrow } from "../src/ui/Composer";
import { Composer } from "../src/ui/parts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const agentCss = read("../src/ui/agent.css");
const panelCss = read("../src/ui/panel.css");
const rule = (css: string, selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, `no rule for ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
};

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); vi.restoreAllMocks(); });

function stub() {
  return {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {},
    reviewContext: vi.fn(async () => {}), set: vi.fn(), mini: { ui: { toast: () => {} } },
  };
}
const state = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", runs: {}, ...o });

async function show(compact: boolean, s = state()) {
  const c = stub();
  await act(async () => { render(<Composer c={c as never} s={s as never} compact={compact} />, root); });
  return c;
}
async function type(v: string) {
  const ta = root.querySelector("textarea");
  if (!ta) throw new Error("no textarea");
  await act(() => { ta.value = v; ta.dispatchEvent(new Event("input", { bubbles: true })); });
}
const review = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Review context");

describe("Review context", () => {
  it("sits at the right end of the compact composer's chips row, not in the tool row, and only once a draft is typed", async () => {
    const c = await show(true);
    expect(review()).toBeUndefined();
    await type("Sum up my notes");
    const btn = review();
    expect(btn?.parentElement?.classList.contains("chips")).toBe(true);
    expect(btn?.classList.contains("chips-end")).toBe(true);
    expect(btn?.title).toBe("See what this run will read, remove items, then launch");
    expect(root.querySelector(".bar .composer-review")).toBeNull();
    btn?.click();
    expect(c.reviewContext).toHaveBeenCalledWith("Sum up my notes");
    // Send stays the tool row's last button.
    const bar = root.querySelector(".bar");
    expect(bar?.lastElementChild?.getAttribute("aria-label")).toBe("Send");
  });

  it("keeps its place in the full composer's tool row, before Send, with its words as a label that gives way to its icon", async () => {
    await show(false);
    await type("Sum up my notes");
    const btn = review();
    expect(btn?.closest(".bar")).toBeTruthy();
    expect(btn?.querySelector(".pick-text")?.textContent).toBe("Review context");
    expect(btn?.nextElementSibling?.getAttribute("aria-label")).toBe("Send");
  });

  it("is not offered for a slash command or while a run goes", async () => {
    await show(true);
    await type("/help");
    expect(review()).toBeUndefined();
    await show(true, state({ session: { running: true, queue: [] } }));
    await type("More");
    expect(review()).toBeUndefined();
  });
});

describe("the composer's tool row (agent.css, shared by the chat and the panel)", () => {
  it("holds Send and Stop at the row's bottom right with their room reserved, so neither takes a row of its own", () => {
    const bar = rule(agentCss, ".composer:not(.hero) .bar");
    expect(bar).toContain("position: relative");
    expect(bar).toContain("padding-inline-end: calc(var(--ag-send) + var(--ag-send-gap))");
    expect(rule(agentCss, ".composer:not(.hero) .bar:has(> .send.stop:not(:where([data-exit])))")).toContain("* 2");
    const send = rule(agentCss, ".composer:not(.hero) .bar > .send");
    expect(send).toContain("position: absolute");
    expect(send).toContain("bottom: 0");
    expect(rule(agentCss, ".composer:not(.hero) .bar > .send.stop")).toContain("inset-inline-end: calc(var(--ag-send) + var(--ag-send-gap))");
  });

  it("lets the model chip give way first when the row wraps", () => {
    const narrow = agentCss.slice(agentCss.indexOf("@container ag-composer (max-width: 500px)"));
    expect(narrow.slice(0, narrow.indexOf("\n}"))).toMatch(/\.pick-model \{ flex: 999 1 0%; min-width: calc\(var\(--sp-12\) \* 2\); max-width: max-content; \}/);
  });

  it("leaves the panel only its dress: no second copy of the row and no rules that moved Review context", () => {
    expect(panelCss).not.toMatch(/\.bar > \.btn/);
    expect(panelCss).not.toMatch(/\.bar:has\(> \.btn\)::before/);
    expect(panelCss).not.toMatch(/--pn-send/);
    expect(panelCss).toMatch(/\.ag-panel \.composer:not\(\.hero\) \.send \{[^}]*var\(--ink-fill\)/);
  });
});

describe("the new-chat (hero) composer's tool row", () => {
  it("reserves exactly Send and the bar's gap at the row's end, so the modes, Mode and the model share one row at a wide card", () => {
    expect(rule(agentCss, ".composer.hero .bar")).toContain("padding-inline-end: calc(var(--ag-hero-send) + var(--ag-hero-gap))");
    expect(agentCss).toMatch(/\.composer\.hero \.bar \{ gap: var\(--ag-hero-gap\);/);
    expect(rule(agentCss, ".composer.hero")).toContain("--ag-hero-send: var(--sp-8)");
    expect(agentCss).toMatch(/\.composer\.hero \{ --ag-hero-gap: var\(--sp-1\); \}/);
    const send = rule(agentCss, ".composer.hero .bar .send");
    expect(send).toContain("position: absolute");
    expect(send).toContain("bottom: 0");
  });

  it("has its pickers on tokens, and lets the model shrink (its name ellipsized) before the row wraps", () => {
    expect(agentCss).toMatch(/\.composer\.hero \.bar \.pick \{[^}]*padding: 0 var\(--sp-2\); gap: var\(--sp-15\);/);
    expect(rule(agentCss, ".composer.hero .bar > span:first-child .pick")).toContain("margin-left: calc(-1 * var(--sp-2))");
    expect(rule(agentCss, ".composer.hero .bar > .pick-model")).toContain("flex: 999 1 0%; min-width: calc(var(--sp-12) * 2); max-width: max-content;");
    expect(rule(agentCss, ".pick-label")).toContain("text-overflow: ellipsis");
  });

  it("keeps the model whole on the last row with Send when narrow", () => {
    const narrow = agentCss.slice(agentCss.indexOf("@media (max-width: 719px) {\n  .composer-wrap.hero"));
    expect(narrow.slice(0, narrow.indexOf("\n}"))).toContain(".composer.hero .bar > .pick-model { flex: 0 1 auto; min-width: 0; }");
  });

  it("keeps Review context on the agent's line, not in the tool row, so typing adds no row", async () => {
    const c = stub();
    const hero = { tagline: "works through 2 apps", starters: [] };
    await act(async () => { render(<Composer c={c as never} s={state({ conv: undefined, models: [{ id: "m" }], modelsLoaded: true }) as never} compact={false} hero={hero} />, root); });
    const bar = root.querySelector(".composer.hero .bar");
    const before = bar?.children.length;
    await type("Sum up my notes");
    expect(root.querySelector(".composer.hero .bar .composer-review")).toBeNull();
    expect(root.querySelector(".composer.hero .bar")?.children.length).toBe(before);
    expect(root.querySelector(".composer.hero .bar")?.lastElementChild?.getAttribute("aria-label")).toBe("Send");
  });

  it("grows the card downwards as lines are typed, so typing never moves it up (it rose 15px at a second line)", async () => {
    // The stack is centred by two equal spacers; what the box grows past one line is taken from the lower one.
    expect(rule(agentCss, ".composer-wrap.hero::before, .composer-wrap.hero::after")).toContain("flex: 1 0 0");
    expect(rule(agentCss, "\n.composer-wrap.hero::after")).toContain("margin-top: calc(-1 * var(--hero-grow))");
    expect(rule(agentCss, ".composer-wrap.hero")).toContain("--hero-grow: 0px");
    expect(rule(agentCss, ".composer-wrap.hero .composer-inner")).toContain("margin: 0 auto");
    // The growth is the box's height less one line and its padding (what an empty box measures).
    const el = document.createElement("textarea");
    el.style.lineHeight = "30px";
    el.style.paddingTop = "8px";
    el.style.paddingBottom = "12px";
    document.body.append(el);
    expect(heroGrow(el, 50)).toBe(0);
    expect(heroGrow(el, 80)).toBe(30);
    expect(heroGrow(el, 40)).toBe(0);
    el.remove();
    // The hero composer writes it on its wrap; the chat's composer does not.
    const c = stub();
    await act(async () => { render(<Composer c={c as never} s={state({ conv: undefined, models: [{ id: "m" }], modelsLoaded: true }) as never} compact={false} hero={{ tagline: "works through 2 apps", starters: [] }} />, root); });
    await type("Sum up my notes");
    expect(root.querySelector<HTMLElement>(".composer-wrap.hero")?.style.getPropertyValue("--hero-grow")).toMatch(/^\d+px$/);
  });
});

describe("the new-chat (hero) header", () => {
  it("stands where the chat header does: no top offset or side inset of its own", () => {
    const head = rule(agentCss, ".ag-hero .ag-head");
    expect(head).toContain("top: 0; left: 0; right: 0");
    expect(head).not.toContain("padding: 0;");
  });
});

describe("the panel's live line and Jump to latest", () => {
  it("has no band sweeping across the live activity line: its spinner and its words' breathing stay", () => {
    expect(panelCss).not.toMatch(/pn-sweep/);
    expect(panelCss).not.toMatch(/\.pn-act-line::after/);
    expect(panelCss).toMatch(/@keyframes pn-breathe \{ from \{ opacity: 1; \} to \{ opacity: \.6; \} \}/);
  });

  it("lays a fade that is solid up to the pill's top edge, in the panel's ground", () => {
    expect(rule(panelCss, ".ag-panel .pn-jump")).toContain("--pn-jump-solid: calc(var(--sp-2) + var(--hit-sm))");
    const fade = rule(panelCss, ".ag-panel .pn-jump::before");
    expect(fade).toContain("linear-gradient(to top, var(--ground) var(--pn-jump-solid), transparent)");
    expect(fade).toContain("height: calc(var(--pn-jump-solid) + var(--sp-8))");
  });
});

describe("the chat thread's foot", () => {
  it("fades into the strip only while there is more of the thread below, so its last line is never faded", () => {
    const base = rule(agentCss, ".ag-thread-pane > .ag-scroll");
    expect(base).toContain("--ag-foot-fade: var(--sp-4)");
    expect(base).not.toContain("mask-image");
    expect(rule(agentCss, '.ag-thread-pane > .ag-scroll[data-more="below"]')).toMatch(/mask-image: linear-gradient\(to top, transparent, black var\(--ag-foot-fade\)\)/);
    expect(rule(agentCss, '.ag-thread-pane > .ag-scroll.mini-scroll-fade-top[data-more="both"]')).toMatch(/black calc\(100% - var\(--ag-foot-fade\)\), transparent\)/);
    expect(agentCss).not.toMatch(/\.ag-thread-pane > \.ag-scroll[^{,]*\[data-more="above"\][^{]*\{/);
  });

  it("holds what is placed inside the thread, so a hidden span never overflows the page below the composer", () => {
    expect(rule(agentCss, ".ag-thread-pane > .ag-scroll")).toContain("position: relative");
  });
});
