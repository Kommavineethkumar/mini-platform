// @vitest-environment happy-dom
// Batch 49, touch QA with real touch emulation: what a finger found that a mouse did not. Every target Creative draws is
// 44 px on touch (the header, the stage, People, the Recap, notices, Home's rows and kind choice, the card and session
// menus); the title takes a finger-high target without moving the header; a narrow lane keeps the vote and menu inside
// the card; a tapped card does not stay lifted; a phone on its side scrolls as one page; the Undo stays in sight on a
// long page; and a card's edit form (with Save and Cancel) comes into sight above the on-screen keyboard.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardField, KEYBOARD_SETTLE } from "../src/CardField";

const fx = vi.hoisted(() => ({ coarse: false }));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), pointerKind: () => (fx.coarse ? "coarse" : "fine") }));

const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
/** The block that starts on the first line beginning with `head` (up to its matching brace). */
function block(head: string): string {
  const start = css.indexOf(`\n${head}`);
  expect(start, head).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1);
  }
  return "";
}

describe("touch targets", () => {
  const coarse = block("@media (pointer: coarse) {");
  it("gives every button and icon button of Creative's own, and the card and session menu rows, 44 px", () => {
    expect(coarse).toContain('.creative-app :is(.btn, .ib), .mini-menu:is([aria-label="Card options"], [aria-label="Session options"]) .mi { min-height: 44px; }');
    expect(coarse).toContain(".creative-app .ib, .creative-app .live-bar .btn { min-width: 44px; }");
    // The chips beside both searches (Home's kinds, a session's labels) are pressed with a finger too.
    expect(coarse).toContain(".creative-app .filter-chip { min-height: 44px; }");
    expect(coarse).toContain(".creative-app .kind-seg > button { min-height: max(44px, var(--seg-h)); }");
  });

  it("lets the title reach a finger-high target over its own clipping, without moving the header", () => {
    expect(coarse).toContain(".creative-app .title-line h1:has(.title-button) { overflow: visible; }");
    expect(coarse).toMatch(/\.creative-app \.title-button \{[^}]*padding-block: var\(--sp-3\); margin-block: calc\(-1 \* var\(--sp-3\)\);/);
  });

  it("moves the vote and the menu together to their own line in a narrow lane, rather than out of the card", () => {
    expect(coarse).toContain(".creative-app .card-foot { flex-wrap: wrap; row-gap: var(--sp-1); }");
    expect(coarse).toContain(".creative-app .card-acts { margin-inline-start: auto; }");
    expect(css).toContain(".creative-app .card-acts { flex: none; display: inline-flex;");
    // No target size below 44 px in the touch block.
    expect(coarse).not.toMatch(/min-(height|width): (?:[0-3]?\d|4[0-3])px/);
  });
});

describe("hover, short windows, notices and placeholders", () => {
  it("lifts a card or a row under a pointer that can hover only, so a tapped card does not stay lifted", () => {
    // Every "@media (hover: hover)" block, each up to its matching brace.
    const hovers: string[] = [];
    for (let at = css.indexOf("@media (hover: hover) {"); at > -1; at = css.indexOf("@media (hover: hover) {", at + 1)) {
      let depth = 0;
      for (let k = css.indexOf("{", at); k < css.length; k++) {
        if (css[k] === "{") depth++;
        else if (css[k] === "}" && --depth === 0) { hovers.push(css.slice(at, k + 1)); break; }
      }
    }
    const hover = hovers.join("\n");
    expect(hover).toContain(".creative-app .session-row:hover { transform: translateY(-1px); box-shadow: var(--card-lift); }");
    expect(hover).toContain(".creative-app .card:hover { transform: translateY(-1px); box-shadow: var(--hover-shadow); }");
    expect(hover).toContain(".creative-app .card.on:hover:not(.dragging)");
    // Nowhere else does a hover lift them.
    let outside = css;
    for (const b of hovers) outside = outside.replace(b, "");
    expect(outside).not.toMatch(/\.(card|session-row):hover \{ transform: translateY/);
  });

  it("scrolls a short window (a phone on its side) as one page, the lanes keeping their columns", () => {
    const short = block("@media (max-height: 560px) {");
    expect(short).toContain(".creative-app.session { overflow-y: auto; }");
    expect(short).toContain(".creative-app .work { flex: none; }");
    expect(short).toContain(".creative-app .lane > ul, .creative-app .people { overflow: visible; }");
    expect(short).not.toContain("grid-template-columns");
  });

  it("keeps the Undo at the top of a long page, on an opaque ground", () => {
    expect(css).toMatch(/\.creative-app > \.creative-undo-slot \{ position: sticky; top: 0; z-index: \d; \/\* style-ok:[^*]*\*\/ background: var\(--cover\); \}/);
  });

  it("lays a session's Undo over the foot of the board without room of its own, in sight where the page scrolls as one", () => {
    const place = css.match(/\.creative-undo-float \{[^}]*\}/)?.[0] ?? "";
    for (const rule of ["position: sticky", "bottom: var(--safe-bottom, 0px)", "height: 0;", "flex: none", "pointer-events: none"]) expect(place).toContain(rule);
    expect(css).toContain(".creative-undo-float > .creative-undo-slot { pointer-events: auto; }");
  });

  it("leaves the session's name to the header, and not to the live bar under it as well", () => {
    expect(css).toContain(".creative-app.session > .live-bar .live-bar-title { display: none; }");
  });

  it("keeps a lane's hint on the field's one line", () => {
    expect(css).toContain(".creative-app .card-input::placeholder { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }");
  });

  it("keeps a card's edit form clear of the on-screen keyboard, as the add field", () => {
    expect(css).toContain(".creative-app .lane-add { scroll-margin-bottom: var(--bottom-inset, 0px); }");
    expect(css).toContain(".creative-app .card-edit { scroll-margin-bottom: var(--bottom-inset, 0px); }");
  });
});

describe("the field's form comes into sight with the keyboard", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); vi.useFakeTimers(); });
  afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); fx.coarse = false; });

  it("scrolls the whole edit form (its Save and Cancel too), not only the field, on touch", async () => {
    fx.coarse = true;
    await act(() => { render(<form class="card-edit"><CardField ariaLabel="Card text" value="Hack week" onInput={() => {}} onEnter={() => {}} /><button type="submit">Save</button></form>, root); });
    const form = root.querySelector("form") as HTMLFormElement;
    const el = root.querySelector("textarea") as HTMLTextAreaElement;
    const onForm = vi.fn(), onField = vi.fn();
    form.scrollIntoView = onForm;
    el.scrollIntoView = onField;
    await act(() => { el.focus(); });
    await act(() => { vi.advanceTimersByTime(KEYBOARD_SETTLE); });
    expect(onForm).toHaveBeenCalledWith(expect.objectContaining({ block: "nearest" }));
    expect(onField).not.toHaveBeenCalled();
  });

  it("leaves a mouse's page where it is", async () => {
    await act(() => { render(<form><CardField ariaLabel="Card text" value="" onInput={() => {}} onEnter={() => {}} /></form>, root); });
    const form = root.querySelector("form") as HTMLFormElement;
    const onForm = vi.fn();
    form.scrollIntoView = onForm;
    await act(() => { (root.querySelector("textarea") as HTMLTextAreaElement).focus(); });
    await act(() => { vi.advanceTimersByTime(KEYBOARD_SETTLE); });
    expect(onForm).not.toHaveBeenCalled();
  });
});
