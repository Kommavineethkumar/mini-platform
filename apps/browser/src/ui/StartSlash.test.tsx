// @vitest-environment happy-dom
// "/" on the new tab page puts the caret in the search pill; typed into a field or with a modifier it is left alone.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Popover } from "@mini/kit";
import { StartSlash } from "./StartSlash";

let root: HTMLElement;
const field = () => root.querySelector<HTMLInputElement>("input[name='q']");
const press = (target: EventTarget, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};

beforeEach(() => {
  root = document.createElement("div");
  root.className = "start";
  document.body.append(root);
  act(() => {
    render(<><form class="start-search"><input name="q" aria-label="Search or enter address" /></form><textarea aria-label="Note" /><StartSlash /></>, root);
  });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

describe("StartSlash", () => {
  it("shows the hint with the key", () => {
    expect(root.querySelector(".start-hint")?.textContent).toBe("/ to search");
    expect(root.querySelector(".start-hint .kbd")?.textContent).toBe("/");
  });

  it("puts the caret in the search pill on a plain /", () => {
    const e = press(document.body);
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(field());
  });

  it("leaves / typed into a field alone", () => {
    const note = root.querySelector("textarea");
    if (!note) throw new Error("no textarea");
    note.focus();
    const e = press(note);
    expect(e.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(note);
  });

  it("does not take slash from a foreground popup, and resumes after it closes", () => {
    const layer = document.body.appendChild(document.createElement("div"));
    try {
      act(() => render(<Popover label="Foreground actions" x={8} y={8} onClose={() => {}}>
        <button type="button">Review</button>
      </Popover>, layer));
      const button = document.querySelector<HTMLButtonElement>('[aria-label="Foreground actions"] button');
      if (!button) throw new Error("missing foreground action");
      button.focus();
      expect(press(button).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(button);
    } finally { act(() => render(null, layer)); layer.remove(); }
    expect(press(document.body).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(field());
  });

  it("leaves / with a modifier alone", () => {
    const e = press(document.body, { metaKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(document.activeElement).not.toBe(field());
  });

  it("stops listening once the page is gone", () => {
    act(() => { render(null, root); });
    const e = press(document.body);
    expect(e.defaultPrevented).toBe(false);
  });
});
