// @vitest-environment happy-dom
// The composer's tool row at narrow widths and "Review context": Send (and Stop) are held at the right end of the last
// tool row in the chat and the panel alike (agent.css), and typing a draft in the compact composer adds no line.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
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
    expect(rule(agentCss, ".composer:not(.hero) .bar:has(> .send.stop)")).toContain("* 2");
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
  it("fades into the strip under a mask no taller than the thread's foot padding", () => {
    expect(rule(agentCss, ".ag-thread-pane > .ag-scroll")).toMatch(/--ag-foot-fade: var\(--sp-4\);[^}]*mask-image: linear-gradient\(to top, transparent, black var\(--ag-foot-fade\)\)/);
  });
});
