import { describe, expect, it } from "vitest";
import { crowds, planRows, type RowAsk } from "./widgetRoom";

const ask = (a: Partial<RowAsk> & { n?: number; title?: string; sub?: string; beside?: string }): RowAsk => {
  const { n = 3, title = "Read", sub, beside, ...rest } = a;
  return { size: "m", rows: n, total: n, counted: true, twoLine: !!sub, titles: Array.from({ length: n }, () => ({ text: title, sub, beside })), buttons: [], box: false, footer: false, ...rest };
};

describe("the room of a card's rows", () => {
  it("counts with the text size: larger words leave a medium card two rows, never a cut third", () => {
    expect(planRows(ask({ sub: "Due today" })).max).toBe(3);
    expect(planRows(ask({ sub: "Due today", scale: 1.3 })).max).toBe(2);
    expect(planRows(ask({ sub: "Due today", scale: 0.9 })).max).toBe(3);
    expect(planRows(ask({ size: "l", n: 4, sub: "Due today", scale: 1 })).form).toBe("two");
    expect(planRows(ask({ size: "l", n: 4, sub: "Due today", scale: 1.3 })).max * 28).toBeLessThanOrEqual(208);
  });

  it("uses the pane as it was measured when that is larger, and never less than the smallest card", () => {
    const nine = { size: "l" as const, n: 7, sub: "Due today", title: "Reply to the landlord about the broken boiler" };
    expect(planRows(ask({ ...nine, height: 320 }))).toMatchObject({ max: 7, form: "two" });
    expect(planRows(ask({ ...nine, height: 10, width: 10 }))).toEqual(planRows(ask(nine)));
  });

  it("leaves a whole row out when a state line stands under the rows", () => {
    const three = { sub: "Due today", title: "Send it" };
    expect(planRows(ask({ ...three, height: 128 })).max).toBe(3);
    expect(planRows(ask({ ...three, height: 92, below: 36 })).max).toBe(2);
    // With a button as well there is room for one.
    expect(planRows(ask({ ...three, height: 92, below: 36, buttons: [{ label: "Start" }] })).max).toBe(1);
    // A larger card has room for the line and for all three.
    expect(planRows(ask({ ...three, height: 190, below: 36 })).max).toBe(3);
  });

  it("gives a title its line when a badge, a time or a button would cut it", () => {
    expect(planRows(ask({ title: "Book the train to Vienna", beside: "Needs you", sub: "22 min" })).under).toBe(true);
    expect(planRows(ask({ title: "Onions", beside: "2" })).under).toBe(false);
    expect(crowds([{ text: "Book the train to Vienna", beside: "Needs you" }], 400)).toBe(false);
    expect(crowds([{ text: "Book the train to Vienna" }], 100)).toBe(false);
  });

  it("lets long titles take two lines on rows of one line when there is room for all of them", () => {
    const long = { text: "Reply to the landlord about the broken boiler", sub: "Due today" }, short = { text: "Read", sub: "Due today" };
    const five = ask({ size: "l", n: 5, sub: "Due today", titles: [long, long, short, short, short] });
    expect(planRows(five)).toMatchObject({ max: 5, form: "line", wraps: [0, 1] });
    // With less room the first of them does.
    expect(planRows({ ...five, box: true })).toMatchObject({ form: "line", wraps: [0] });
  });

  it("shows a row or two fewer before it cuts the titles", () => {
    const all = ask({ size: "l", n: 6, title: "An article about something useful, part 19", sub: "site19.example.com", beside: "16 min ago" });
    expect(planRows(all)).toMatchObject({ max: 4, under: true });
    expect(planRows(ask({ size: "l", n: 7, sub: "Due today" }))).toMatchObject({ max: 7, form: "line" });
    // Never fewer than half: two rows and "+6 more" would say less than five cut titles.
    expect(planRows(ask({ size: "l", n: 8, title: "Reply to the landlord about the heating", sub: "Due today", box: true, scale: 1.3 })).max).toBeGreaterThan(3);
  });
});
