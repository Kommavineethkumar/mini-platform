// @vitest-environment happy-dom
// The date box in the person's own order (dateBox.tsx, dateBoxModel.ts).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { homeOf } from "@mini/types/region";
import { DateField, DateTimeField, Field, DateInput, halfDate, WidgetSummary } from "./index";
import { afterTyping, dateShape, readDate, stepDate, writeDate } from "./dateBoxModel";

const here = globalThis as { miniHome?: unknown };
const live = (country: string | null) => { if (country) here.miniHome = homeOf({ country }); else delete here.miniHome; };
const shape = (country: string) => { live(country); const s = dateShape(); if (!s) throw new Error("no order"); return s; };
let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); live(null); });

const box = () => { const el = root.querySelector<HTMLInputElement>(".mini-datebox-in"); if (!el) throw new Error("no box"); return el; };
/** Each key as a person presses it: the character lands where the selection is, and the page hears of it. */
function keys(text: string) {
  for (const ch of text) act(() => {
    const el = box(), from = el.selectionStart ?? el.value.length, to = el.selectionEnd ?? from;
    el.value = el.value.slice(0, from) + ch + el.value.slice(to);
    el.setSelectionRange(from + 1, from + 1);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: ch }));
  });
}
const press = (key: string) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }); act(() => { box().dispatchEvent(e); }); return e; };
const leave = () => act(() => { box().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
let kept: string[] = [];
function Form({ was = "", onEnter }: { was?: string; onEnter?: () => void }) {
  const [day, setDay] = useState(was);
  return <Field label="Day" type="date" value={day} onInput={(v) => { kept.push(v); setDay(v); }} onEnter={onEnter} />;
}
const mount = (vnode: preact.ComponentChild) => { kept = []; act(() => render(vnode, root)); };
const last = () => kept[kept.length - 1] ?? "";

describe("the order of a date", () => {
  it("is the country's, and the browser's own box stands where none is chosen", () => {
    expect(writeDate("2027-04-03", shape("IN"))).toBe("03/04/2027");
    expect(writeDate("2027-04-03", shape("US"))).toBe("04/03/2027");
    expect(writeDate("2027-04-03", shape("DE"))).toMatch(/^03.04.2027$/);
    expect(writeDate("2027-04-03", shape("SE"))).toBe("2027-04-03");
    live(null);
    expect(dateShape()).toBeNull();
    mount(<Form was="2027-04-03" />);
    expect(root.querySelector<HTMLInputElement>("input")?.type).toBe("date");
    expect(root.querySelector(".mini-datebox")).toBeNull();
  });
  it("reads the same figures as the day meant there", () => {
    expect(readDate("3/4/2027", shape("IN"))).toEqual({ is: "ok", day: "2027-04-03" });
    expect(readDate("3/4/2027", shape("US"))).toEqual({ is: "ok", day: "2027-03-04" });
    expect(readDate("03042027", shape("IN")).day).toBe("2027-04-03");
    expect(readDate("03042027", shape("US")).day).toBe("2027-03-04");
  });
  it("takes a year first and a month by its name for what they say, in either order", () => {
    for (const c of ["IN", "US"]) for (const t of ["2027-04-03", "3 Apr 2027", "April 3, 2027", "3rd april 2027"]) expect(readDate(t, shape(c)).day, `${t} in ${c}`).toBe("2027-04-03");
    expect(readDate("5 Sept 2027", shape("GB")).day).toBe("2027-09-05");
  });
  it("knows a day that is not there from one that is not finished", () => {
    const s = shape("IN"), now = Date.UTC(2026, 11, 26);
    expect([readDate("31/02/2027", s).is, readDate("04/13/2027", s).is, readDate("3/4", s).is, readDate("3/4/202", s).is, readDate("29/02/2028", s).day]).toEqual(["none", "none", "half", "half", "2028-02-29"]);
    expect(readDate("3/4/27", s, now)).toEqual({ is: "short", day: "2027-04-03" });
    expect(readDate("3/4/85", s, now).day).toBe("1985-04-03");
  });
  it("puts the mark between two parts, and takes a typed one for the same", () => {
    const s = shape("IN");
    expect(afterTyping("03", 2, s).text).toBe("03/");
    expect(afterTyping("3", 1, s).text).toBe("3");
    expect(afterTyping("3/4", 3, s).text).toBe("3/4/");
    expect(afterTyping("3/4//", 5, s).text).toBe("3/4/");
    expect(afterTyping("3 a", 3, s).text).toBe("3 a");
  });
  it("steps one part and keeps a day the month has", () => {
    expect([stepDate("2027-01-31", "month", 1), stepDate("2027-01-01", "day", -1), stepDate("2028-02-29", "year", 1)]).toEqual(["2027-02-28", "2026-12-31", "2029-02-28"]);
  });
});

describe("typing a day", () => {
  it("keeps the day meant in India and in the United States, typed with marks or without", () => {
    for (const [country, typed, day] of [["IN", "3/4/2027", "2027-04-03"], ["US", "3/4/2027", "2027-03-04"], ["IN", "03042027", "2027-04-03"], ["US", "03042027", "2027-03-04"], ["IN", "25122026", "2026-12-25"], ["US", "12252026", "2026-12-25"], ["SE", "2027-04-03", "2027-04-03"]] as const) {
      live(country); mount(<Form />);
      keys(typed);
      expect(last(), `${typed} in ${country}`).toBe(day);
      leave();
      expect(box().value).toBe(writeDate(day, shape(country)));
      act(() => render(null, root));
    }
  });
  it("says the order while it is empty", () => {
    live("IN"); mount(<Form />); expect(box().placeholder).toBe("DD/MM/YYYY");
    act(() => render(null, root)); live("US"); mount(<Form />); expect(box().placeholder).toBe("MM/DD/YYYY");
  });
  it("goes from part to part when a day is typed over", () => {
    live("IN"); mount(<Form was="2027-04-03" />);
    act(() => { box().setSelectionRange(1, 1); box().click(); });
    expect([box().selectionStart, box().selectionEnd]).toEqual([0, 2]);
    keys("25");
    expect([box().value, box().selectionStart, box().selectionEnd]).toEqual(["25/04/2027", 3, 5]);
    keys("9");
    expect([last(), box().value.slice(box().selectionStart ?? 0, box().selectionEnd ?? 0)]).toEqual(["2027-09-25", "2027"]);
  });
  it("sends no day for one that is not finished, says how to write it, and Return waits for it", () => {
    let sent = 0;
    live("IN"); mount(<Form was="2027-04-03" onEnter={() => sent++} />);
    act(() => { box().select(); });
    keys("3/4");
    expect([last(), halfDate(root)]).toEqual(["", true]);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect([press("Enter").defaultPrevented, sent]).toEqual([true, 0]);
    expect(root.querySelector('[role="alert"]')?.textContent).toMatch(/^Write it like \d\d\/\d\d\/\d{4}\.$/);
    expect(box().getAttribute("aria-invalid")).toBe("true");
    keys("2028");
    expect([last(), root.querySelector('[role="alert"]'), halfDate(root)]).toEqual(["2028-04-03", null, false]);
    press("Enter");
    expect(sent).toBe(1);
  });
  it("says at once that a day does not exist, and sends none", () => {
    live("IN"); mount(<Form />); keys("04/13/2027");
    expect([last(), root.querySelector('[role="alert"]')?.textContent?.startsWith("There is no such day.")]).toEqual(["", true]);
  });
  it("finishes a year of two figures on leaving", () => {
    live("IN"); mount(<Form />); keys("3/4/27"); leave();
    expect([last(), box().value]).toEqual(["2027-04-03", "03/04/2027"]);
  });
  it("steps the part the keyboard is in, and begins with today", () => {
    live("IN"); mount(<Form was="2027-04-03" />);
    box().setSelectionRange(4, 4); press("ArrowUp");
    expect([last(), box().value, box().selectionStart]).toEqual(["2027-05-03", "03/05/2027", 3]);
    act(() => render(null, root)); mount(<Form />); press("ArrowUp");
    expect(last()).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
  it("shows the kept day again when the form refuses the typed one", () => {
    live("IN"); mount(<Field label="Day" type="date" value="2027-04-03" onInput={() => {}} />);
    act(() => { box().select(); }); keys("5/6/2027"); leave();
    expect(box().value).toBe("03/04/2027");
  });
  it("tells a form that keeps the day at once only when the day is there", () => {
    const got: string[] = [];
    live("IN"); mount(<DateInput value="2027-04-03" onSettle={(d) => got.push(d)} />);
    act(() => { box().select(); }); keys("5/6/2027");
    expect(got).toEqual([]);
    press("ArrowUp"); expect(got).toEqual([]);
    leave(); expect(got).toHaveLength(1); expect(got[0]?.slice(5)).toBe("06-05");
  });
  it("follows a day changed from outside", () => {
    live("IN");
    let set = (_: string) => {};
    const Out = () => { const [d, s] = useState("2027-04-03"); set = s; return <DateField label="Day" value={d} onInput={s} />; };
    mount(<Out />); act(() => { box().select(); }); keys("5/6");
    act(() => set("2027-07-08"));
    expect(box().value).toBe("08/07/2027");
  });
});

describe("the calendar behind the box", () => {
  it("is the browser's, with the same day and limits, and gives the keyboard to the box", () => {
    live("IN"); mount(<DateField label="Due" value="2027-04-03" min="2027-01-01" max="2027-12-31" onInput={(v) => kept.push(v)} />);
    const cal = root.querySelector<HTMLInputElement>('input[type="date"]');
    if (!cal) throw new Error("no calendar");
    expect([cal.value, cal.min, cal.max, cal.tabIndex, cal.getAttribute("aria-hidden")]).toEqual(["2027-04-03", "2027-01-01", "2027-12-31", -1, "true"]);
    act(() => cal.focus());
    expect(document.activeElement).toBe(box());
    act(() => { cal.value = "2027-06-05"; cal.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(kept).toEqual(["2027-06-05"]);
    expect(root.querySelector("label")?.htmlFor).toBe(box().id);
  });
  it("cannot be used while the field is off", () => {
    live("IN"); mount(<DateField label="Due" value="2027-04-03" disabled />);
    expect([...root.querySelectorAll("input")].map((i) => i.disabled)).toEqual([true, true]);
  });
});

describe("a day with a time", () => {
  it("is one value of two boxes, and none until both are there", () => {
    live("IN");
    const Out = () => { const [d, s] = useState(""); return <DateTimeField label="When" value={d} onInput={(v) => { kept.push(v); s(v); }} />; };
    mount(<Out />); keys("3/4/2027");
    expect(last()).toBe("");
    const time = root.querySelector<HTMLInputElement>('input[type="time"]');
    act(() => { if (time) { time.value = "09:30"; time.dispatchEvent(new Event("input", { bubbles: true })); } });
    expect(last()).toBe("2027-04-03T09:30");
    act(() => { box().select(); }); keys("5");
    expect([last(), root.querySelector<HTMLInputElement>('input[type="time"]')?.value]).toEqual(["", "09:30"]);
  });
});

describe("the day at the top of a widget", () => {
  it("is in the country's order", () => {
    const now = new Date(2026, 11, 26, 9).getTime();
    const said = (country: string | null) => { live(country); mount(<WidgetSummary data={{ kind: "list", title: "Due soon", items: [{ title: "Rent" }] } as never} size="xl" now={now} />); return root.textContent ?? ""; };
    const day = [said("US"), said("IN"), said(null)].map((t) => /\w{3},? (?:\d+ \w{3}|\w{3} \d+)/.exec(t)?.[0]);
    expect(day).toEqual(["Sat, Dec 26", "Sat 26 Dec", "Sat 26 Dec"]);
  });
});
