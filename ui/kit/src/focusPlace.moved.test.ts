// @vitest-environment happy-dom
// The keyboard in a dialog's list when a row is moved by its own buttons (keepFocusIn, focusPlace.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepFocusIn } from "./focusPlace";

let stop: () => void;
const $ = (id: string) => document.getElementById(id) as HTMLButtonElement;
const at = () => document.activeElement?.id || document.activeElement?.tagName;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  document.body.innerHTML = '<div id="box" role="dialog"><ul id="rows"><li id="a"><button id="au" disabled>Move a up</button><button id="ad">Move a down</button></li><li id="b"><button id="bu">Move b up</button><button id="bd">Move b down</button><button id="bx">Remove b</button></li></ul><div class="df"><button id="cancel">Cancel</button><button id="save">Save</button></div></div>';
  stop = keepFocusIn($("box"), { wait: true });
});
afterEach(() => { stop(); vi.restoreAllMocks(); vi.useRealTimers(); document.body.innerHTML = ""; });

it("keeps the keyboard on the button whose row was moved", async () => {
  $("bu").focus();
  $("bu").blur(); $("rows").insertBefore($("b"), $("a"));
  await vi.advanceTimersByTimeAsync(1);
  expect(at()).toBe("bu");
});
it("goes to Move down when Move up has turned itself off, not to Remove", async () => {
  $("bu").focus();
  $("bu").disabled = true;
  await vi.advanceTimersByTimeAsync(600);
  expect(at()).toBe("bd");
});
it("does not go from Save to Cancel while it saves", async () => {
  $("save").focus();
  $("save").disabled = true;
  await vi.advanceTimersByTimeAsync(3000);
  expect(at()).not.toBe("cancel");
});
it("leaves the keyboard alone when it was taken off on purpose", async () => {
  $("bd").focus();
  $("bd").blur();
  await vi.advanceTimersByTimeAsync(600);
  expect(at()).toBe("BODY");
});
