// @vitest-environment happy-dom
// FailureCard in a DOM: the three facts in order, every tone and the Pre-mended variant, the agent's offer present or hidden,
// the recovery actions, the Details disclosure and its keyboard, and a stylesheet that takes every value from the tokens.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FailureCard, type FailureCardProps } from "./failureCard";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const mount = (vnode: any) => act(() => { render(vnode, root); });
const key = (el: Element, k: string) => { const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); act(() => { el.dispatchEvent(ev); }); return ev; };
const click = (el: Element) => act(() => { (el as HTMLElement).click(); });
const card = () => root.querySelector<HTMLElement>(".mini-fail-card")!;
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const byText = (t: string) => buttons().find(b => b.textContent?.trim() === t)!;

const base: FailureCardProps = {
  title: "Can't reach the server",
  happened: "Your connection dropped at 3:12 PM.",
  safe: "Your edits are kept here and will sync.",
  todo: "Check the Wi-Fi, then press Retry.",
};

describe("FailureCard rendering", () => {
  it("draws the title and the three facts in order, numbered, in a description list", () => {
    mount(<FailureCard {...base} />);
    expect(root.querySelector(".mini-fail-title")!.textContent).toBe("Error: Can't reach the server");
    const facts = [...root.querySelectorAll(".mini-fail-facts > .mini-fail-fact")];
    expect(facts.map(f => f.getAttribute("data-step"))).toEqual(["1", "2", "3"]);
    expect(facts.map(f => f.querySelector("dt")!.textContent)).toEqual(["1What happened", "2What is safe", "3One thing to do"]);
    expect(facts.map(f => f.querySelector("dd")!.textContent)).toEqual([base.happened, base.safe, base.todo]);
    expect(root.querySelector("dl.mini-fail-facts")).not.toBeNull();
    root.querySelectorAll(".mini-fail-n").forEach(n => expect(n.getAttribute("aria-hidden")).toBe("true"));
  });

  it("leaves out the third fact, the offer and the action row when they are not given", () => {
    mount(<FailureCard title="Lost" happened="It broke." safe="Nothing was changed." />);
    expect(root.querySelectorAll(".mini-fail-fact")).toHaveLength(2);
    expect(root.querySelector(".mini-fail-offer")).toBeNull();
    expect(root.querySelector(".mini-fail-acts")).toBeNull();
    expect(buttons()).toHaveLength(0);
  });

  it("takes translated labels", () => {
    mount(<FailureCard {...base} labels={{ happened: "Was passiert ist", details: "Einzelheiten" }} details="E_NET" />);
    expect(root.querySelector('.mini-fail-fact[data-step="1"] dt')!.textContent).toBe("1Was passiert ist");
    expect(root.querySelector('.mini-fail-fact[data-step="2"] dt')!.textContent).toBe("2What is safe");
    expect(byText("Einzelheiten")).toBeTruthy();
  });

  it("forwards class and id", () => {
    mount(<FailureCard {...base} class="in-pane" id="notes-fail" />);
    expect(card().className).toBe("mini-fail-card in-pane");
    expect(card().id).toBe("notes-fail");
  });

  it("forwards extra attributes to the root, under the kit's own class, role and name", () => {
    const onFocus = vi.fn();
    mount(<FailureCard {...base} class="in-pane" attrs={{ "data-testid": "notes-fail", "data-pane": "notes", "aria-describedby": "hint", onFocusIn: onFocus, class: "lost" }} />);
    expect(card().getAttribute("data-testid")).toBe("notes-fail");
    expect(card().getAttribute("data-pane")).toBe("notes");
    expect(card().getAttribute("aria-describedby")).toBe("hint");
    expect(card().className).toBe("mini-fail-card in-pane");
    expect(card().getAttribute("role")).toBe("group");
    act(() => { card().dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect(onFocus).toHaveBeenCalledTimes(1);
  });

  it("the title is a heading at `level` when given, and a plain block otherwise", () => {
    mount(<FailureCard {...base} level={3} />);
    const t = root.querySelector(".mini-fail-title")!;
    expect(t.getAttribute("role")).toBe("heading");
    expect(t.getAttribute("aria-level")).toBe("3");
    mount(<FailureCard {...base} />);
    expect(root.querySelector(".mini-fail-title")!.hasAttribute("role")).toBe(false);
    expect(root.querySelector(".mini-fail-title")!.hasAttribute("aria-level")).toBe(false);
  });
});

describe("FailureCard tones and variants", () => {
  // Each tone: its role, its glyph's drawing and the word a screen reader hears before the title.
  const glyphOf = () => root.querySelector(".mini-fail-glyph")!.innerHTML;
  it.each([["error", "alert", "Error"], ["warn", "status", "Warning"], ["info", "status", ""], ["ok", "status", ""], ["blocked", "alert", "Blocked"]] as const)(
    "tone %s is a %s with its own glyph and the word %j", (tone, role, word) => {
      mount(<FailureCard {...base} tone={tone} />);
      expect(card().getAttribute("data-tone")).toBe(tone);
      expect(root.querySelector(".mini-fail-say")!.getAttribute("role")).toBe(role);
      expect(root.querySelector(".mini-fail-glyph")!.getAttribute("aria-hidden")).toBe("true");
      expect(root.querySelector(".mini-fail-glyph svg")).not.toBeNull();
      const sr = root.querySelector(".mini-fail-title .sr-only");
      expect(sr?.textContent ?? "").toBe(word ? `${word}: ` : "");
    });

  it("every tone draws a different glyph shape, so tone is never colour alone (error is not warn's triangle)", () => {
    const shapes = (["error", "warn", "info", "ok", "blocked"] as const).map(tone => { mount(<FailureCard {...base} tone={tone} />); return glyphOf(); });
    expect(new Set(shapes).size).toBe(5);
    mount(<FailureCard {...base} tone="error" />);
    expect(glyphOf()).toContain("M15.312 2a2 2 0 0 1 1.414.586"); // the octagon
  });

  it("a warning is not an alert: it never interrupts like an error", () => {
    mount(<FailureCard {...base} tone="warn" />);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelector(".mini-fail-say")!.getAttribute("role")).toBe("status");
  });

  it("icon replaces the tone's glyph; toneLabel replaces or removes its word", () => {
    mount(<FailureCard {...base} tone="blocked" />);
    const lock = glyphOf();
    mount(<FailureCard {...base} tone="blocked" icon="shield" toneLabel="Blocked by policy" />);
    expect(glyphOf()).not.toBe(lock);
    expect(root.querySelector(".mini-fail-title .sr-only")!.textContent).toBe("Blocked by policy: ");
    mount(<FailureCard {...base} toneLabel="" />);
    expect(root.querySelector(".mini-fail-title .sr-only")).toBeNull();
  });

  it("defaults to an error alert", () => {
    mount(<FailureCard {...base} />);
    expect(card().getAttribute("data-tone")).toBe("error");
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("Pre-mended: the staged fix replaces the third fact, with its diff and Apply / Undo", () => {
    const apply = vi.fn(), undo = vi.fn();
    mount(
      <FailureCard {...base} title="Notes could not save" staged={{ change: "Move 3 old downloads (2.4 GB) to the Bin.", diff: ["− Downloads/old-a.zip", "+ Bin/old-a.zip", "  unchanged"] }}
        action={{ label: "Apply the fix", onClick: apply }} undo={{ label: "Undo for 10 minutes", onClick: undo }} />,
    );
    expect(card().getAttribute("data-staged")).toBe("true");
    const third = root.querySelector('.mini-fail-fact[data-step="3"]')!;
    expect(third.querySelector("dt")!.textContent).toBe("3Already staged");
    expect(third.querySelector("dd")!.textContent).toContain("Move 3 old downloads");
    expect(root.textContent).not.toContain("One thing to do");
    const diff = root.querySelector<HTMLElement>(".mini-fail-diff")!;
    expect(diff.getAttribute("aria-label")).toBe("Staged change");
    expect([...diff.querySelectorAll("li")].map(l => l.getAttribute("data-sign"))).toEqual(["del", "ins", null]);
    // The sign stays in the text: the change is never told by colour alone.
    expect(diff.querySelector("li code")!.textContent).toBe("− Downloads/old-a.zip");
    const applyBtn = byText("Apply the fix");
    expect(applyBtn.className).toContain("primary");
    expect(applyBtn.querySelector("svg")).toBeNull();
    click(applyBtn); click(byText("Undo for 10 minutes"));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("a staged fix without a diff draws no diff list", () => {
    mount(<FailureCard {...base} staged={{ change: "Restart the host." }} />);
    expect(root.querySelector(".mini-fail-diff")).toBeNull();
  });

  it("Pre-mended with onToggleLine: every line is a labelled tick (on by default) that cuts the fix down", () => {
    const toggle = vi.fn();
    mount(<FailureCard {...base} staged={{ change: "Two changes.", diff: [{ text: "− timeout 10" }, { text: "+ timeout 30", checked: false }], onToggleLine: toggle }} />);
    const boxes = [...root.querySelectorAll<HTMLInputElement>('.mini-fail-diff li input[type="checkbox"]')];
    expect(boxes).toHaveLength(2);
    expect(boxes.map(b => b.checked)).toEqual([true, false]);
    expect(boxes[0].closest("label")!.textContent).toBe("− timeout 10");
    expect([...root.querySelectorAll(".mini-fail-diff li")].map(l => l.getAttribute("data-sign"))).toEqual(["del", "ins"]);
    act(() => { boxes[0].checked = false; boxes[0].dispatchEvent(new Event("change", { bubbles: true })); });
    expect(toggle).toHaveBeenCalledWith(0, false);
    // Without onToggleLine the same lines are plain text, no ticks.
    mount(<FailureCard {...base} staged={{ change: "Two changes.", diff: [{ text: "− timeout 10" }] }} />);
    expect(root.querySelector(".mini-fail-diff input")).toBeNull();
    expect(root.querySelector(".mini-fail-diff li code")!.textContent).toBe("− timeout 10");
  });

  it("each diff line can show its result on a copy, by shape and in words, not by colour alone", () => {
    mount(<FailureCard {...base} staged={{ change: "Two changes.", diff: [{ text: "+ a", result: "pass" }, { text: "+ b", result: "fail" }, "+ c"] }} labels={{ fail: "Failed on the copy" }} />);
    const lis = [...root.querySelectorAll(".mini-fail-diff li")];
    expect(lis.map(l => l.getAttribute("data-result"))).toEqual(["pass", "fail", null]);
    expect(lis[0].querySelector(".mini-fail-result .sr-only")!.textContent).toBe("Passed");
    expect(lis[1].querySelector(".mini-fail-result .sr-only")!.textContent).toBe("Failed on the copy");
    expect(lis[0].querySelector(".mini-fail-result svg")!.innerHTML).not.toBe(lis[1].querySelector(".mini-fail-result svg")!.innerHTML);
    expect(lis[2].querySelector(".mini-fail-result")).toBeNull();
  });

  it("a change as a pair: its − and + lines under one tick, a note on its result, a left-out change marked, and a polite status", () => {
    const toggle = vi.fn();
    mount(<FailureCard {...base} staged={{
      change: "Two changes.",
      diff: [{ text: "− A: old", to: "+ A: new", result: "pass", note: "A works." }, { text: "− B: old", to: "+ B: new", checked: false }],
      onToggleLine: toggle, status: "Tried on a copy.",
    }} />);
    const lis = [...root.querySelectorAll(".mini-fail-diff li")];
    expect(lis.map(l => l.getAttribute("data-sign"))).toEqual(["change", "change"]);
    expect([...lis[0].querySelectorAll("code")].map(c => [c.textContent, c.getAttribute("data-sign")])).toEqual([["− A: old", "del"], ["+ A: new", "ins"]]);
    expect(lis[0].querySelector("label")!.textContent).toBe("− A: old+ A: new" + "A works.");
    expect(lis.map(l => l.getAttribute("data-off"))).toEqual([null, "true"]);
    expect(root.querySelectorAll('.mini-fail-diff input[type="checkbox"]')).toHaveLength(2);
    const status = root.querySelector(".mini-fail-status")!;
    expect(status.getAttribute("role")).toBe("status");
    expect(status.textContent).toBe("Tried on a copy.");
    // The status sits outside the card's alert, so a changing try is not read as a new error.
    expect(status.closest(".mini-fail-say")).toBeNull();
  });

  it("the agent's offer is its own line with its own button, and is absent with no model (not greyed)", () => {
    const retryForMe = vi.fn();
    mount(<FailureCard {...base} offer="I can retry for you every 30 seconds." offerAction={{ label: "Retry for me", onClick: retryForMe }} />);
    const offer = root.querySelector(".mini-fail-offer")!;
    expect(offer.querySelector(".mini-fail-offer-text")!.textContent).toBe("I can retry for you every 30 seconds.");
    expect(offer.querySelector(".mini-fail-offer-mark")!.getAttribute("aria-hidden")).toBe("true");
    click(offer.querySelector("button")!);
    expect(retryForMe).toHaveBeenCalledTimes(1);
    mount(<FailureCard {...base} />);
    expect(root.querySelector(".mini-fail-offer")).toBeNull();
    expect(root.querySelector("[disabled]")).toBeNull();
  });

  it("the primary action draws only the icon it names: no retry arrow is assumed", () => {
    const retry = vi.fn();
    mount(<FailureCard {...base} action={{ label: "Retry", onClick: retry, icon: "refresh" }} />);
    const b = byText("Retry");
    expect(b.className).toBe("btn primary");
    expect(b.getAttribute("type")).toBe("button");
    expect(b.querySelector("svg")).not.toBeNull();
    click(b);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(root.querySelectorAll(".mini-fail-acts .primary")).toHaveLength(1);
    mount(<FailureCard {...base} action={{ label: "Open in a new tab", onClick: () => {} }} />);
    expect(byText("Open in a new tab").querySelector("svg")).toBeNull();
  });

  it("a second action and the caller's extras sit after the primary and before Undo and Details", () => {
    const logs = vi.fn();
    mount(<FailureCard {...base} action={{ label: "Retry", onClick: () => {} }} secondary={{ label: "Open logs", onClick: logs, icon: "doc" }}
      actions={<button id="seg" type="button">DNS</button>} undo={{ label: "Undo", onClick: () => {} }} details="x" />);
    const acts = [...root.querySelectorAll<HTMLButtonElement>(".mini-fail-acts button")];
    expect(acts.map(b => b.textContent?.trim())).toEqual(["Retry", "Open logs", "DNS", "Undo", "Details"]);
    expect(byText("Open logs").className).toBe("btn");
    expect(byText("Open logs").querySelector("svg")).not.toBeNull();
    click(byText("Open logs"));
    expect(logs).toHaveBeenCalledTimes(1);
    mount(<FailureCard {...base} secondary={{ label: "Not now", onClick: () => {} }} />);
    expect(root.querySelector(".mini-fail-acts")).not.toBeNull();
    expect(root.querySelector(".mini-fail-acts .primary")).toBeNull();
  });

  it("every action can be disabled or say it opens a popup; focusAction skips a disabled primary", () => {
    const apply = vi.fn();
    mount(<FailureCard {...base} staged={{ change: "Raise the timeout." }} action={{ label: "Apply", onClick: apply, disabled: true }}
      secondary={{ label: "Try it on a copy", onClick: () => {}, haspopup: "dialog" }} undo={{ label: "Undo", onClick: () => {}, disabled: true }}
      offer="I can try it." offerAction={{ label: "Try for me", onClick: () => {}, disabled: true }} focusAction />);
    expect(byText("Apply").disabled).toBe(true);
    expect(byText("Undo").disabled).toBe(true);
    expect(byText("Try for me").disabled).toBe(true);
    expect(byText("Try it on a copy").getAttribute("aria-haspopup")).toBe("dialog");
    click(byText("Apply"));
    expect(apply).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(byText("Try it on a copy"));
  });
});

describe("FailureCard aria and keyboard", () => {
  it("is a group named by its title; the sentences are the live part, the actions and details are not", () => {
    mount(<FailureCard {...base} action={{ label: "Retry", onClick: () => {} }} details="ECONNRESET at 15:12:04" />);
    const titleId = root.querySelector(".mini-fail-title")!.id;
    expect(titleId).toMatch(/^fail-t\d+$/);
    expect(card().getAttribute("role")).toBe("group");
    expect(card().getAttribute("aria-labelledby")).toBe(titleId);
    const live = root.querySelector('[role="alert"]')!;
    expect(live.contains(root.querySelector(".mini-fail-facts"))).toBe(true);
    expect(live.contains(root.querySelector(".mini-fail-acts"))).toBe(false);
    click(byText("Details"));
    expect(live.contains(root.querySelector(".mini-fail-details"))).toBe(false);
  });

  it("the live part holds only the head and the facts: no button, no offer, no diff (a changed offer is not re-announced)", () => {
    mount(<FailureCard {...base} staged={{ change: "Move 3 files.", diff: ["− a", "+ b"] }} offer="I can retry for you every 30 seconds."
      offerAction={{ label: "Retry for me", onClick: () => {} }} action={{ label: "Apply", onClick: () => {} }} />);
    const live = root.querySelector('[role="alert"]')!;
    expect(live.querySelector("button")).toBeNull();
    expect(live.querySelector(".mini-fail-offer")).toBeNull();
    expect(live.querySelector(".mini-fail-diff")).toBeNull();
    expect(live.textContent).not.toContain("Retry for me");
    expect(live.textContent).toContain("Move 3 files.");
    // Visual order is kept: facts, then the diff, the offer, the actions.
    const order = [...card().children].map(c => c.className);
    expect(order).toEqual(["mini-fail-say", "mini-fail-diff", "mini-fail-offer", "mini-fail-acts"]);
  });

  it("two cards get different title ids", () => {
    mount(<div><FailureCard {...base} /><FailureCard {...base} /></div>);
    const ids = [...root.querySelectorAll(".mini-fail-title")].map(t => t.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("Details is a disclosure: aria-expanded follows it and the technical text appears in a labelled region", () => {
    mount(<FailureCard {...base} details="ECONNRESET at 15:12:04" />);
    const more = byText("Details");
    expect(more.classList.contains("mini-fail-more")).toBe(true);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(more.getAttribute("aria-describedby")).toBe(root.querySelector(".mini-fail-title")!.id);
    expect(root.querySelector(".mini-fail-details")).toBeNull();
    click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const region = root.querySelector(".mini-fail-details")!;
    expect(region.localName).toBe("section");
    expect(region.getAttribute("aria-label")).toBe("Details");
    expect(region.querySelector("pre.mono")!.textContent).toBe("ECONNRESET at 15:12:04");
    click(more);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector(".mini-fail-details")).toBeNull();
  });

  it("details given as markup are drawn as they are", () => {
    mount(<FailureCard {...base} details={<a href="#log" id="log-link">Open the log</a>} />);
    click(byText("Details"));
    expect(root.querySelector(".mini-fail-details #log-link")).not.toBeNull();
    expect(root.querySelector(".mini-fail-details pre")).toBeNull();
  });

  it("Escape closes open details, gives focus back to their button and does not reach the pane", () => {
    const paneEscape = vi.fn();
    root.addEventListener("keydown", paneEscape);
    mount(<FailureCard {...base} details={<button type="button" id="copy">Copy</button>} />);
    click(byText("Details"));
    const inner = root.querySelector<HTMLButtonElement>("#copy")!;
    inner.focus();
    const ev = key(inner, "Escape");
    expect(ev.defaultPrevented).toBe(true);
    expect(paneEscape).not.toHaveBeenCalled();
    expect(root.querySelector(".mini-fail-details")).toBeNull();
    expect(document.activeElement).toBe(byText("Details"));
    expect(byText("Details").getAttribute("aria-expanded")).toBe("false");
  });

  it("Escape with details closed is left to the pane", () => {
    const paneEscape = vi.fn();
    root.addEventListener("keydown", paneEscape);
    mount(<FailureCard {...base} details="x" action={{ label: "Retry", onClick: () => {} }} />);
    const ev = key(byText("Retry"), "Escape");
    expect(ev.defaultPrevented).toBe(false);
    expect(paneEscape).toHaveBeenCalledTimes(1);
  });

  it("other keys pass through untouched", () => {
    mount(<FailureCard {...base} details="x" />);
    click(byText("Details"));
    const ev = key(byText("Details"), "Enter");
    expect(ev.defaultPrevented).toBe(false);
    expect(root.querySelector(".mini-fail-details")).not.toBeNull();
  });

  it("focusAction moves focus to the primary action, else to the first button; without it focus stays put", () => {
    mount(<FailureCard {...base} offer="I can retry." offerAction={{ label: "Retry for me", onClick: () => {} }} action={{ label: "Retry", onClick: () => {} }} focusAction />);
    expect(document.activeElement).toBe(byText("Retry"));
    act(() => { render(null, root); });
    mount(<FailureCard {...base} offer="I can retry." offerAction={{ label: "Retry for me", onClick: () => {} }} focusAction />);
    expect(document.activeElement).toBe(byText("Retry for me"));
    act(() => { render(null, root); });
    (document.activeElement as HTMLElement | null)?.blur?.();
    mount(<FailureCard {...base} action={{ label: "Retry", onClick: () => {} }} />);
    expect(document.activeElement).not.toBe(byText("Retry"));
  });

  it("focusAction leaves the keyboard with someone who is typing", () => {
    for (const html of ["<textarea></textarea>", "<input>", '<div contenteditable="true" tabindex="0"></div>']) {
      const holder = document.createElement("div"); holder.innerHTML = html; document.body.append(holder);
      const field = holder.firstElementChild as HTMLElement;
      field.focus();
      mount(<FailureCard {...base} action={{ label: "Try again", onClick: () => {} }} focusAction />);
      expect(document.activeElement, html).toBe(field);
      act(() => { render(null, root); });
      holder.remove();
    }
  });

  it("every action is a native button in Tab order, in the order primary, Undo, Details", () => {
    mount(<FailureCard {...base} action={{ label: "Retry", onClick: () => {} }} undo={{ label: "Undo", onClick: () => {} }} details="x" />);
    const acts = [...root.querySelectorAll<HTMLButtonElement>(".mini-fail-acts button")];
    expect(acts.map(b => b.textContent?.trim())).toEqual(["Retry", "Undo", "Details"]);
    acts.forEach(b => { expect(b.tagName).toBe("BUTTON"); expect(b.tabIndex).toBe(0); expect(b.getAttribute("type")).toBe("button"); });
  });
});

describe("failureCard.css", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "failureCard.css"), "utf8");
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "tokens.css"), "utf8");
  const declared = new Set([...tokens.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(m => m[1]));
  const decls = [...code.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map(m => ({ prop: m[1], value: m[2].trim() }));

  it("has no colour literals outside forced colours' system colours", () => {
    expect(code).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(code).not.toMatch(/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i);
    const named = /\b(white|black|red|green|blue|gray|grey|orange|yellow|purple)\b/i;
    const colourProp = /^(color|background.*|border.*|outline.*|fill|stroke|box-shadow|caret-color|accent-color)$/;
    decls.filter(d => colourProp.test(d.prop)).forEach(d => expect(`${d.prop}: ${d.value}`).not.toMatch(named));
    // In forced colours only system colours appear.
    decls.filter(d => d.prop === "border").forEach(d => expect(d.value).toBe("1px solid CanvasText"));
  });

  it("takes every size, weight, radius, spacing, shadow, opacity and duration from a var()", () => {
    const tokenProps = /^(color|background|font-size|font-weight|line-height|letter-spacing|border-radius|padding.*|margin.*|gap|box-shadow|opacity|width|height|animation.*|transition.*)$/;
    // After removing var(...) and the plain zero, keywords and the hairline the only things left must be words, not numbers.
    const literal = /(^|[\s(,])-?\d*\.?\d+(px|rem|em|ms|s|%)?(?=$|[\s),])/;
    const allowed = new Set(["0", "100%", "1px"]);
    for (const { prop, value } of decls) {
      if (!tokenProps.test(prop)) continue;
      const rest = value.replace(/var\(--[a-z0-9-]+\)/g, "").replace(/calc\(\s*\+\s*\)/g, "");
      for (const m of rest.matchAll(new RegExp(literal, "g"))) {
        const n = m[0].trim();
        expect(allowed.has(n) || /^-?0(px)?$/.test(n), `${prop}: ${value}`).toBe(true);
      }
    }
  });

  it("only uses tokens that tokens.css declares", () => {
    const used = new Set([...code.matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1]));
    expect(used.size).toBeGreaterThan(20);
    for (const t of used) expect(declared.has(t), t).toBe(true);
  });

  it("has compact density, reduced motion and forced colours rules", () => {
    expect(code).toMatch(/:root\[data-density="compact"\] \.mini-fail-card/);
    expect(code).toMatch(/:root\[data-motion="reduced"\] \.mini-fail-card \{ animation-name: mini-fade; \}/);
    expect(code).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) \.mini-fail-card/);
    expect(code).toMatch(/@media \(forced-colors: active\) \{[\s\S]*CanvasText/);
  });

  it("is a kit card, so light, dark and the liquid material come from the same tokens", () => {
    expect(code).toMatch(/\.mini-fail-card \{[^}]*background: var\(--raised\)[^}]*box-shadow: var\(--card-shadow\)/);
  });
});
