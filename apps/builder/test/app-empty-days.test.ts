// @vitest-environment happy-dom
// An empty day in a made app says "Day" on WebKit, which would show today's date in grey there (core/app/emptyDays.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootEmptyDays, EMPTY_DAYS_CSS } from "../src/core/app/emptyDays";
import { textRoomSource } from "../src/core/preview";

const KEPT = ["value", "valueAsDate", "valueAsNumber"].map((k) => [k, Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, k)] as const);
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const says = (id: string) => field(id).getAttribute("data-mini-empty");
const seen = () => new Promise((r) => setTimeout(r, 5));
const boot = (webkit = true) => {
  vi.stubGlobal("CSS", { ...globalThis.CSS, supports: () => webkit });
  bootEmptyDays(window as never, EMPTY_DAYS_CSS);
};

beforeEach(() => { document.head.innerHTML = ""; document.body.innerHTML = ""; document.documentElement.lang = "en"; });
afterEach(() => {
  vi.unstubAllGlobals();
  for (const [k, had] of KEPT) if (had) Object.defineProperty(HTMLInputElement.prototype, k, had);
});

describe("an empty day in a made app", () => {
  // First: a page boots once, and what an earlier test booted goes on watching.
  it("is left alone where the browser shows no date of its own", async () => {
    boot(false);
    document.body.innerHTML = '<input id="a" type="date">';
    await seen();
    expect(says("a")).toBeNull();
    expect(document.getElementById("mini-empty-days")).toBeNull();
  });

  it("is named, and one with a day in it is not, also when the page fills or empties it", async () => {
    boot();
    document.body.innerHTML = '<input id="a" type="date"><input id="b" type="date" value="2026-12-28"><input id="c" type="datetime-local"><input id="d" type="time"><input id="t">';
    await seen();
    expect([says("a"), says("b"), says("c"), says("d"), says("t")]).toEqual(["Day", null, "Day, --:--", "--:--", null]);
    field("a").value = "2026-12-30";
    expect(field("a").value).toBe("2026-12-30");
    expect(says("a")).toBeNull();
    field("a").value = "";
    field("b").value = "";
    expect([says("a"), says("b")]).toEqual(["Day", "Day"]);
  });

  it("follows what the person picks, and a form put back", async () => {
    boot();
    document.body.innerHTML = '<form><input id="a" type="date"></form>';
    await seen();
    // What a person picks reaches the field without the page writing to it.
    KEPT[0]?.[1]?.set?.call(field("a"), "2026-12-30");
    field("a").dispatchEvent(new Event("input", { bubbles: true }));
    expect(says("a")).toBeNull();
    document.querySelector("form")?.reset();
    await seen();
    expect(says("a")).toBe("Day");
  });

  it("is named in the page's language", async () => {
    document.documentElement.lang = "de";
    boot();
    document.body.innerHTML = '<input id="a" type="date">';
    await seen();
    expect(says("a")).toBe("Tag");
  });

  it("shows its parts again with the keyboard in it, and is part of every made app", () => {
    expect(EMPTY_DAYS_CSS.match(/:not\(:focus\)/g)).toHaveLength(2);
    expect(textRoomSource()).toContain("-webkit-nbsp-mode");
  });
});
