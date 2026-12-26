// @vitest-environment happy-dom
// A field with `autoFocus` that a press brings on the page takes the keyboard (fieldFocus.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import kit from "../package.json";
import { focusNewFields } from "./fieldFocus";

let stop: () => void;
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const at = () => document.activeElement?.id || document.activeElement?.tagName;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const add = (id: string, rest = "autofocus") => document.body.insertAdjacentHTML("beforeend", `<input id="${id}" ${rest}>`);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  document.body.innerHTML = '<input id="old" autofocus><button id="add">Add</button><button id="other">Other</button>';
  $("add").focus();
  stop = focusNewFields(document, { scripted: true });
});
afterEach(() => { stop(); vi.restoreAllMocks(); vi.useRealTimers(); document.body.innerHTML = ""; });

describe("a field that opens in the page", () => {
  it("has the cursor once it is there", async () => {
    $("add").click(); add("name");
    await pass(60);
    expect(at()).toBe("name");
  });
  it("also when the button that opened it went away", async () => {
    $("add").click(); add("name"); $("add").remove();
    await pass(60);
    expect(at()).toBe("name");
  });
  it("also when what it is in was read first", async () => {
    $("add").click();
    await pass(300);
    add("name");
    await pass(300);
    expect(at()).toBe("name");
  });
  it("only a new one: a field that was there already stays as it is", async () => {
    $("add").click();
    await pass(600);
    expect(at()).toBe("add");
  });
  it("only one that asks for it", async () => {
    $("add").click(); add("name", "");
    await pass(600);
    expect(at()).toBe("add");
  });
  it("not when the keyboard has gone on to something else", async () => {
    $("add").click(); $("other").focus(); add("name");
    await pass(600);
    expect(at()).toBe("other");
  });
  it("opened with a key as well", async () => {
    $("add").dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })); add("name");
    await pass(60);
    expect(at()).toBe("name");
  });
  it("is in every app's own build", () => { expect(kit.sideEffects).toContain("src/fieldFocus.ts"); });
});
