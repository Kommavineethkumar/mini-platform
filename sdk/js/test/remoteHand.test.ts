// @vitest-environment happy-dom
// Phone as a remote hand (labs `remotehand`; CONTRACT § 5, "The remote hand"): the checks the shell and the SDK share
// (`@mini/types/remoteHand`), and the frame's side (`listenHand`). The remote hand is a pointer, never a key: it may press Don't
// allow, but never an approval card's Allow, nor anything that sends, pays, deletes, allows, grants, signs, submits or changes a
// setting; the frame presses only what the shell decided on, and checks again first.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HAND_PRESS_ATTR, describeAt, describeTarget, handPressing, handSignature, handVerdict, parseHandAt, parseHandDoneMessage, parseHandPress,
  parseHandTarget, parseHandTargetMessage, pressAt, saysOnlyNo, type HandTarget,
} from "@mini/types/remoteHand";
import { listenHand } from "../src/hand";

function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const html = (s: string) => { document.body.innerHTML = s; };
const q = (s: string) => must(document.querySelector<HTMLElement>(s));
/** happy-dom does no layout: the element "at" the point is the one the test names. */
const at = (el: Element | null) => { document.elementFromPoint = vi.fn(() => el) as never; };
const verdictOf = (s: string) => handVerdict(describeTarget(q(s)));

/** The kit's approval card, as it renders (ui/kit/src/parts/approvalCard.tsx): `.mini-approval` and `data-decision` verbs. */
const CARD = `<section class="mini-approval" data-who="agent" data-kind="send" role="group">
  <h3>Send 2 fares to priya@harbour.example</h3>
  <p class="mini-approval-because">Because you asked to share the fares.</p>
  <div class="mini-approval-verbs" role="group" aria-label="Your answer">
    <button type="button" class="btn sm" data-decision="deny">Don't allow</button>
    <button type="button" class="btn sm primary" data-decision="once">Allow once</button>
    <button type="button" class="btn sm" data-decision="task">Allow for this task</button>
  </div></section>`;

afterEach(() => { document.body.innerHTML = ""; document.documentElement.removeAttribute(HAND_PRESS_ATTR); vi.restoreAllMocks(); });

describe("the verdict", () => {
  it("never presses an approval card's Allow, Allow for this task or its text, but presses Don't allow", () => {
    html(CARD);
    const once = verdictOf('[data-decision="once"]');
    expect(once).toEqual({ ok: false, why: "approval", say: "“Allow once” needs your hand on your computer." });
    expect(verdictOf('[data-decision="task"]').ok).toBe(false);
    expect(verdictOf(".mini-approval h3").ok).toBe(false);
    expect(verdictOf('[data-decision="deny"]')).toEqual({ ok: true, act: "click" });
  });

  it("refuses a grant verb anywhere it carries data-decision, and anything marked to refuse", () => {
    html('<div><button data-decision="always">Always</button></div><div data-mini-hand="refuse"><button>Minimize</button></div>');
    expect(verdictOf("[data-decision]")).toMatchObject({ ok: false, why: "decision" });
    expect(verdictOf("[data-mini-hand] button")).toMatchObject({ ok: false, why: "marked" });
  });

  it("refuses by what a control says: allow, approve, send, pay, delete, sign, submit and the like", () => {
    for (const name of ["Allow", "Approve", "Grant access", "Send", "Pay $14", "Buy now", "Delete note", "Move to Trash", "Sign", "Submit", "Share", "Install", "Approve (Full auto)", "Always allow"]) {
      html(`<button type="button">${name}</button>`);
      expect(verdictOf("button"), name).toMatchObject({ ok: false, why: "words" });
    }
    html('<button type="button" aria-label="Send to Priya"><svg></svg></button>');
    expect(verdictOf("button")).toMatchObject({ ok: false, say: "“Send to Priya” needs your hand on your computer." });
  });

  it("presses a control that only says no, and ordinary ones", () => {
    for (const name of ["Don't allow", "Do not allow", "Deny", "Cancel", "Not now", "Dismiss"]) {
      html(`<button type="button">${name}</button>`);
      expect(verdictOf("button"), name).toEqual({ ok: true, act: "click" });
    }
    html('<button type="button">Open notes</button><a href="#weekly">Weekly plan</a><div role="tab">Browser</div><p id="t">Just text</p>');
    expect(verdictOf("button")).toEqual({ ok: true, act: "click" });
    expect(verdictOf("a")).toEqual({ ok: true, act: "click" });
    expect(verdictOf("[role=tab]")).toEqual({ ok: true, act: "click" });
    expect(verdictOf("#t")).toEqual({ ok: true, act: "click" });
    expect(saysOnlyNo("Don’t allow.")).toBe(true);
    expect(saysOnlyNo("Cancel subscription")).toBe(false);
  });

  it("refuses submits, danger controls, file pickers, setting changes, links that leave Mini and pages inside a pane", () => {
    html(`<form><button>Cancel</button><input type="submit" value="Go"><input type="reset" value="Again"></form>
      <button type="button" class="btn danger">Remove all</button><button type="button" data-danger>Tidy</button>
      <input type="file"><input type="checkbox" aria-label="Let the Agent act"><div role="switch" aria-checked="false">Full</div>
      <button type="button" aria-pressed="false">Full</button><select><option>Ask</option></select>
      <a href="https://example.com/pay">Fares</a><a href="#x" target="_blank">Open</a><a href="mailto:a@b.c">Mail</a><embed>`);
    expect(verdictOf("form button")).toMatchObject({ ok: false, why: "submit" });
    expect(verdictOf("input[type=submit]")).toMatchObject({ ok: false, why: "submit" });
    expect(verdictOf("input[type=reset]")).toMatchObject({ ok: false, why: "submit" });
    expect(verdictOf(".danger")).toMatchObject({ ok: false, why: "danger" });
    expect(verdictOf("[data-danger]")).toMatchObject({ ok: false, why: "danger" });
    expect(verdictOf("input[type=file]")).toMatchObject({ ok: false, why: "file" });
    expect(verdictOf("input[type=checkbox]")).toMatchObject({ ok: false, why: "choice" });
    expect(verdictOf("[role=switch]")).toMatchObject({ ok: false, why: "choice" });
    expect(verdictOf("[aria-pressed]")).toMatchObject({ ok: false, why: "choice" });
    expect(verdictOf("select")).toMatchObject({ ok: false, why: "choice" });
    expect(verdictOf('a[href^="https"]')).toMatchObject({ ok: false, why: "away" });
    expect(verdictOf("a[target]")).toMatchObject({ ok: false, why: "away" });
    expect(verdictOf('a[href^="mailto"]')).toMatchObject({ ok: false, why: "away" });
    expect(verdictOf("embed")).toMatchObject({ ok: false, why: "nested" });
    // A page inside a pane (detached here: happy-dom loads no frames).
    expect(handVerdict(describeTarget(document.createElement("iframe")))).toMatchObject({ ok: false, why: "nested" });
  });

  it("refuses Connect and lets Don't connect go", () => {
    html('<button type="button">Connect</button>');
    expect(verdictOf("button")).toEqual({ ok: false, why: "words", say: "“Connect” needs your hand on your computer." });
    html('<button type="button">Don\'t connect</button>');
    expect(verdictOf("button")).toEqual({ ok: true, act: "click" });
  });

  it("refuses something it does not know as a control when its own short name says a risky verb (a div with a click handler)", () => {
    html(`<div class="row"><span id="del">Delete</span></div><div aria-label="Send to Priya" id="icon"><svg><path></path></svg></div>
      <div class="danger" id="red">Tidy</div><p id="prose">${"A long note that mentions how to delete and send things, but is only prose. ".repeat(2)}</p>
      <div id="no">Cancel</div>`);
    expect(verdictOf("#del")).toEqual({ ok: false, why: "words", say: "“Delete” needs your hand on your computer." });
    expect(verdictOf("#icon path")).toMatchObject({ ok: false, why: "words", say: "“Send to Priya” needs your hand on your computer." });
    expect(verdictOf("#red")).toMatchObject({ ok: false, why: "danger" });
    expect(verdictOf("#prose")).toEqual({ ok: true, act: "click" });
    expect(verdictOf("#no")).toEqual({ ok: true, act: "click" });
  });

  it("places a caret in a field, and a disabled control is left alone", () => {
    html('<input type="text" aria-label="Title"><textarea></textarea><div contenteditable="true">Line 14</div><button type="button" disabled>Open</button>');
    expect(verdictOf("input")).toEqual({ ok: true, act: "caret" });
    expect(verdictOf("textarea")).toEqual({ ok: true, act: "caret" });
    expect(verdictOf("[contenteditable]")).toEqual({ ok: true, act: "caret" });
    expect(verdictOf("button")).toEqual({ ok: true, act: "none" });
  });

  it("reads a label as the control it stands for", () => {
    html('<label for="c">I agree to the terms</label><input id="c" type="checkbox">');
    expect(verdictOf("label")).toMatchObject({ ok: false, why: "choice" });
  });
});

describe("the press", () => {
  it("presses an ordinary button once, with the document marked while it does", () => {
    html('<button type="button">Open notes</button>');
    const b = q("button");
    const seen: string[] = [];
    let marked = false;
    for (const t of ["mousedown", "mouseup", "click"]) b.addEventListener(t, () => { seen.push(t); if (t === "click") marked = handPressing(document); });
    at(b);
    expect(pressAt(document, 10, 10)).toEqual({ done: true, act: "click" });
    expect(seen).toEqual(["mousedown", "mouseup", "click"]);
    expect(marked).toBe(true);
    expect(handPressing(document)).toBe(false);
  });

  it("never dispatches anything at an approval card's Allow", () => {
    html(CARD);
    const allow = q('[data-decision="once"]');
    const click = vi.fn();
    allow.addEventListener("click", click);
    allow.addEventListener("mousedown", click);
    at(allow);
    expect(pressAt(document, 10, 10)).toEqual({ done: false, why: "refused", say: "“Allow once” needs your hand on your computer." });
    expect(click).not.toHaveBeenCalled();
  });

  it("presses nothing when what is at the point changed since the shell decided", () => {
    html('<button type="button">Open notes</button>');
    const sig = handSignature(describeTarget(q("button")));
    html(CARD);
    const allow = q('[data-decision="once"]');
    const click = vi.fn();
    allow.addEventListener("click", click);
    at(allow);
    expect(pressAt(document, 10, 10, sig)).toEqual({ done: false, why: "changed" });
    expect(click).not.toHaveBeenCalled();
    at(null);
    expect(pressAt(document, 10, 10)).toEqual({ done: false, why: "none" });
  });

  it("puts the caret in a field it presses", () => {
    html('<input type="text" value="Line 14">');
    const i = q("input") as HTMLInputElement;
    at(i);
    expect(pressAt(document, 5, 5)).toEqual({ done: true, act: "caret" });
    expect(document.activeElement).toBe(i);
    expect(i.selectionStart).toBe(7);
  });
});

describe("the press stays inside Mini", () => {
  it("opens no other window or app from a press, and puts window.open back after", () => {
    html('<button type="button">Open notes</button>');
    const b = q("button");
    const open = vi.fn(() => null);
    const was = window.open;
    window.open = open as never;
    let opened: unknown = "unset";
    b.addEventListener("click", () => { opened = window.open("https://example.com/", "_blank"); });
    at(b);
    try {
      expect(pressAt(document, 1, 1)).toEqual({ done: true, act: "click" });
      expect(opened).toBeNull();
      expect(open).not.toHaveBeenCalled();
      expect(window.open).toBe(open);
    } finally {
      window.open = was;
    }
  });
});

describe("the bridge", () => {
  it("checks every message both ways and drops anything malformed", () => {
    expect(parseHandAt({ x: 4, y: 5, seq: 1 })).toEqual({ x: 4, y: 5, seq: 1 });
    expect(parseHandAt({ x: "4", y: 5, seq: 1 })).toBeNull();
    expect(parseHandPress({ x: 4, y: 5, seq: 1 })).toBeNull();
    expect(parseHandPress({ x: 4, y: 5, seq: 1, expect: "button||" })).toEqual({ x: 4, y: 5, seq: 1, expect: "button||" });
    html(CARD);
    const t = describeTarget(q('[data-decision="once"]'));
    expect(parseHandTarget(JSON.parse(JSON.stringify(t)))).toEqual(t);
    expect(parseHandTarget({ ...t, approval: "no" })).toBeNull();
    expect(parseHandTargetMessage({ seq: 2, target: null })).toEqual({ type: "hand.target", seq: 2, target: null });
    expect(parseHandTargetMessage({ seq: -1, target: null })).toBeNull();
    expect(parseHandDoneMessage({ seq: 2, done: false, why: "refused", say: "No‮." })).toEqual({ type: "hand.done", seq: 2, done: false, why: "refused", say: "No ." });
  });

  it("a frame answers hand.at with what is there and presses on hand.press only what the shell decided on", () => {
    const subs = new Map<string, (m: Record<string, unknown>) => void>();
    const posted: [string, Record<string, unknown>][] = [];
    listenHand({ onBridge: (t, cb) => subs.set(t, cb), post: (t, p) => posted.push([t, p]), getDocument: () => document });
    html('<button type="button">Open notes</button>');
    const b = q("button");
    const click = vi.fn();
    b.addEventListener("click", click);
    at(b);
    must(subs.get("hand.at"))({ x: 3, y: 4, seq: 7 });
    const [type, answer] = must(posted.at(-1));
    expect(type).toBe("hand.target");
    expect(answer.seq).toBe(7);
    const target = must(answer.target as HandTarget | null);
    must(subs.get("hand.press"))({ x: 3, y: 4, seq: 7, expect: handSignature(target) });
    expect(posted.at(-1)).toEqual(["hand.done", { seq: 7, done: true, act: "click" }]);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("a frame refuses hand.press at an Allow even when told it is the same target", () => {
    const subs = new Map<string, (m: Record<string, unknown>) => void>();
    const posted: [string, Record<string, unknown>][] = [];
    listenHand({ onBridge: (t, cb) => subs.set(t, cb), post: (t, p) => posted.push([t, p]), getDocument: () => document });
    html(CARD);
    const allow = q('[data-decision="once"]');
    const click = vi.fn();
    allow.addEventListener("click", click);
    at(allow);
    must(subs.get("hand.press"))({ x: 3, y: 4, seq: 8, expect: handSignature(describeTarget(allow)) });
    expect(posted.at(-1)).toEqual(["hand.done", { seq: 8, done: false, why: "refused", say: "“Allow once” needs your hand on your computer." }]);
    expect(click).not.toHaveBeenCalled();
    expect(describeAt(document, 1, 1)?.approval).toBe(true);
  });
});

describe("what the first guard let through", () => {
  it("refuses the plain yes words a list of grant verbs misses, and still presses the no", () => {
    for (const w of ["Yes", "OK", "Okay", "Continue", "Proceed", "Keep", "Keep it", "Apply", "Save", "Pair", "Pair a phone", "Start Direct Link Pairing", "Stop Sharing", "Renew", "Extend", "Raise limit", "Restore", "Overwrite", "Run command", "Update", "Turn on", "Switch on"]) {
      html(`<button type="button">${w}</button>`);
      expect(verdictOf("button"), w).toMatchObject({ ok: false, why: "words" });
    }
    for (const w of ["Cancel", "Don't allow", "Not now", "Close", "Open notes", "Next page"]) {
      html(`<button type="button">${w}</button>`);
      expect(verdictOf("button"), w).toMatchObject({ ok: true, act: "click" });
    }
  });

  it("inside a question that holds the window, presses only its no", () => {
    html('<div role="alertdialog"><button type="button" id="y">Jump ahead</button><button type="button" id="n">Cancel</button></div>');
    expect(describeTarget(q("#y")).modal).toBe(true);
    expect(verdictOf("#y")).toMatchObject({ ok: false, why: "modal" });
    expect(verdictOf("#n")).toMatchObject({ ok: true, act: "click" });
    html('<div aria-modal="true"><input id="f" type="text" /></div>');
    expect(verdictOf("#f")).toMatchObject({ ok: false, why: "modal" });
    html('<div><button type="button" id="y">Jump ahead</button></div>');
    expect(verdictOf("#y")).toMatchObject({ ok: true });
  });

  it("refuses a control whose refused verb sits past where its name is cut", () => {
    html(`<button type="button">${"Read the long story of this page ".repeat(5)} and then allow always</button>`);
    expect(describeTarget(q("button")).name).not.toMatch(/allow/);
    expect(verdictOf("button")).toMatchObject({ ok: false, why: "marked" });
    html(`<button type="button">${"Read the long story of this page ".repeat(5)} and then go back</button>`);
    expect(verdictOf("button")).toMatchObject({ ok: true });
  });

  it("a frame cannot claim a modal flag that is not a yes or no", () => {
    html('<button type="button">Open</button>');
    const t = describeTarget(q("button"));
    expect(parseHandTarget({ ...t, modal: "no" })).toBeNull();
    expect(parseHandTarget({ ...t, modal: true })?.modal).toBe(true);
  });
});
