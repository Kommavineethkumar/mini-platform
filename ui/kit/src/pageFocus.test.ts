// @vitest-environment happy-dom
// The keyboard's place in an app when the control under it goes away and nothing nearer looks after it (pageFocus.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import kit from "../package.json";
import { BUSY_WAIT_MS, keepPageFocus, PLACE_WAIT_MS } from "./pageFocus";

let stop: () => void;
const $ = (id: string) => document.getElementById(id) as HTMLButtonElement;
const at = () => document.activeElement?.id || document.activeElement?.tagName;
const key = (k: string, o: KeyboardEventInit = {}, up = true) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  (document.activeElement ?? document.body).dispatchEvent(e);
  if (up) document.body.dispatchEvent(new KeyboardEvent("keyup", { key: k, bubbles: true }));
  return e;
};
/** happy-dom leaves the keyboard on a button that is turned off; the engines Mini runs in do not. */
const turnOff = (id: string) => { const b = $(id); b.blur(); b.disabled = true; };
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  // Nothing is laid out here, so every element counts as showing.
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  document.body.innerHTML = '<button id="first">Team</button><div id="bar"><button id="undo">Undo</button><button id="redo">Redo</button></div><div id="view"><button id="back">Back</button><button id="add">Add</button></div><main><button id="open">Open</button></main>';
  stop = keepPageFocus(document);
});
afterEach(() => { stop(); vi.restoreAllMocks(); vi.useRealTimers(); document.body.innerHTML = ""; });

describe("the control the keyboard was on goes away", () => {
  it("goes on to what stands nearest, not to the top of the page", async () => {
    $("back").focus(); key("Enter");
    $("view").remove();
    await pass(PLACE_WAIT_MS + 60);
    expect(at()).toBe("open");
  });
  it("lets the app put it somewhere first", async () => {
    $("back").focus(); key("Enter");
    $("view").remove();
    await pass(PLACE_WAIT_MS / 2);
    $("undo").focus();
    await pass(PLACE_WAIT_MS * 2);
    expect(at()).toBe("undo");
  });
  it("waits for the key to come up, so it does not press the next control too", async () => {
    $("back").focus(); key("Enter", {}, false);
    $("back").remove();
    await pass(PLACE_WAIT_MS * 2);
    expect(at()).toBe("BODY");
    document.body.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    await pass(60);
    expect(at()).toBe("add");
  });
  it("Tab right away goes on from the place, once", async () => {
    $("back").focus(); key("Enter");
    $("back").remove();
    await pass(1);
    expect(key("Tab").defaultPrevented).toBe(true);
    expect(at()).toBe("add");
  });
  it("Shift+Tab right away leaves the step back to the browser", async () => {
    $("back").focus(); key("Enter");
    $("back").remove();
    await pass(1);
    expect(key("Tab", { shiftKey: true }).defaultPrevented).toBe(false);
    expect(at()).toBe("add");
  });
  it("stays on the same control when the view is drawn anew", async () => {
    $("add").focus(); key("Enter");
    $("view").outerHTML = '<div><button id="back2">Back</button><button id="add2">Add</button></div>';
    await pass(PLACE_WAIT_MS + 60);
    expect(at()).toBe("add2");
  });
  it("leaves a mouse alone", async () => {
    $("back").focus(); key("Enter");
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    $("back").focus(); $("view").remove();
    await pass(PLACE_WAIT_MS * 3);
    expect(at()).toBe("BODY");
  });
  it("leaves a field that was closed to the app", async () => {
    document.body.insertAdjacentHTML("beforeend", '<input id="name">');
    $("name").focus(); key("Enter");
    $("name").remove();
    await pass(PLACE_WAIT_MS * 3);
    expect(at()).toBe("BODY");
  });
  it("leaves a control alone that the person moved off", async () => {
    $("back").focus(); key("Escape");
    $("back").blur();
    await pass(1);
    $("view").remove();
    await pass(PLACE_WAIT_MS * 3);
    expect(at()).toBe("BODY");
  });
});

describe("the control turns itself off", () => {
  it("has the keyboard back when it was only busy", async () => {
    $("undo").focus(); key("Enter");
    turnOff("undo");
    await pass(PLACE_WAIT_MS * 2);
    expect(at()).toBe("BODY");
    $("undo").disabled = false;
    await pass(1);
    expect(at()).toBe("undo");
  });
  it("hands on when it stays off and the engine has not taken the keyboard from it yet", async () => {
    $("redo").disabled = true;
    $("undo").focus(); key("Enter");
    $("undo").disabled = true; $("redo").disabled = false;
    await pass(BUSY_WAIT_MS + 60);
    expect(at()).toBe("redo");
  });
  it("hands on when it stays off", async () => {
    $("undo").focus(); key("Enter");
    turnOff("undo");
    await pass(BUSY_WAIT_MS + 60);
    expect(at()).toBe("redo");
  });
});

describe("a row is moved by its own button", () => {
  const rows = '<ul id="rows"><li id="a"><button id="au" disabled>Move a up</button><button id="ad">Move a down</button></li><li id="b"><button id="bu">Move b up</button><button id="bd">Move b down</button></li></ul>';
  it("keeps the keyboard on that button", async () => {
    document.body.innerHTML = rows;
    $("bu").focus(); key("Enter");
    // The engines take the keyboard off what is moved; here that is done by hand.
    $("bu").blur(); $("rows").insertBefore($("b"), $("a"));
    await pass(1);
    expect(at()).toBe("bu");
  });
  it("goes to the other direction when the row has reached the end", async () => {
    document.body.innerHTML = rows;
    $("bu").focus(); key("Enter");
    turnOff("bu");
    await pass(PLACE_WAIT_MS + 60);
    expect(at()).toBe("bd");
  });
});

describe("an app's own build", () => {
  it("keeps the file, though nothing is imported from it by name", () => {
    expect(kit.sideEffects).toContain("src/pageFocus.ts");
  });
});

describe("a dialog", () => {
  const open = () => { $("add").focus(); key("Enter"); document.body.insertAdjacentHTML("beforeend", '<div role="dialog" id="d"><button id="one">One</button><button id="two">Two</button></div>'); $("one").focus(); key("Enter"); };
  it("keeps the keyboard inside while it is open", async () => {
    open(); $("one").remove();
    await pass(PLACE_WAIT_MS + 60);
    expect(at()).toBe("two");
  });
  it("gives it back to what opened it when it closes without doing so itself", async () => {
    open(); $("d").remove();
    await pass(PLACE_WAIT_MS + 60);
    expect(at()).toBe("add");
  });
});
