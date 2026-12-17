// @vitest-environment happy-dom
// "/" on the new tab page puts the caret in the search pill; typed into a field or with a modifier it is left alone.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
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
