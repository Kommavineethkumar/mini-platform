// The ways a column can be drawn: what a cell reads as, what is written back in the column's own way, what is offered, what is kept.
import { describe, expect, it } from "vitest";
import { changed, fitsAs, keptBy, linkOf, mailOf, optionsOf, phoneOf, progressOf, readKept, suggestAs, writeNumber, writeProgress } from "../src/cells/kinds";
import { giveHues, huesOf } from "../src/hues";
import { newTable } from "../src/parts";
import { ticksOf, tickOf, turned } from "../src/ticks";
import { renamed } from "../src/views/look";

const sheet = async (columns: string[], ...rows: string[][]) => (await newTable({ columns, rows }, { dayFirst: true })).sheet(0);
const one = (name: string, ...cells: string[]) => sheet([name, "n"], ...cells.map((c, i) => [c, `row ${i}`]));

describe("what opens outside", () => {
  it("is only a web address, an email address or a number", () => {
    expect([linkOf("https://example.com/a?b=1"), linkOf("www.example.com"), linkOf("example.com/menu")]).toEqual(["https://example.com/a?b=1", "https://www.example.com/", "https://example.com/menu"]);
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "https://", "see example.com", "https://a@evil.example/", "3.5", "mini://x", "java\nscript:1", ""]) expect(linkOf(bad), bad).toBeNull();
    expect([mailOf("lin@example.com"), mailOf(" mailto:lin@example.com ")]).toEqual(["mailto:lin@example.com", "mailto:lin@example.com"]);
    for (const bad of ["lin@example", "-a@example.com", "a b@example.com", "a@example.com?attach=/etc/passwd", "a@b.com,c@d.com"]) expect(mailOf(bad), bad).toBeNull();
    expect([phoneOf("+44 (0)20 7946 0958"), phoneOf("020 7946-0958")]).toEqual(["tel:+442079460958", "tel:02079460958"]);
    for (const bad of ["*21*5551234", "#31#5551234", "12", "call me", "+1555;ext=2"]) expect(phoneOf(bad), bad).toBeNull();
  });
});

describe("written as the column writes", () => {
  it("ticks", async () => {
    const said = async (...cells: string[]) => { const s = await one("Paid", ...cells); return [ticksOf(s, 0).yes, ticksOf(s, 0).no]; };
    expect([await said("Yes", "No"), await said("TRUE", ""), await said("no", "no"), await said("x", ""), await said("Y"), await said("", "")]).toEqual([["Yes", "No"], ["TRUE", "FALSE"], ["yes", "no"], ["x", ""], ["Y", "N"], ["Yes", "No"]]);
    const s = await one("Paid", "TRUE", "FALSE", "", "maybe");
    expect([turned(s, 0, "TRUE"), turned(s, 0, ""), tickOf("maybe"), tickOf("")]).toEqual(["FALSE", "TRUE", undefined, null]);
  });
  it("numbers", async () => {
    const percent = await one("Done", "60%", "5%", "100%"), shares = await one("Done", "0.6", "0.25", "1"), whole = await one("Done", "60", "5", "100"), half = await one("Score", "4.0", "3.5", "5.0");
    expect([progressOf(percent, 0, 0), progressOf(shares, 0, 0), progressOf(whole, 0, 0)]).toEqual([60, 60, 60]);
    expect([writeProgress(percent, 0, 35), Number(writeProgress(shares, 0, 35)), writeProgress(whole, 0, 35), writeNumber(half, 0, 4)]).toEqual(["35%", 0.35, "35", "4.0"]);
  });
});

describe("what is offered and kept", () => {
  it("names what a column plainly holds, and nothing where it is not plain", async () => {
    const s = await sheet(["Status", "Mail", "Site", "Rating", "Done", "Paid", "Phone", "Amount", "Name"],
      ...["Open", "Done", "Open", "Late", "Done", "Open"].map((x, i) => [x, `a${i}@example.com`, `https://example.com/${i}`, String((i % 5) + 1), `${i * 20}%`, i % 2 ? "Yes" : "No", `020 7946 095${i}`, String(i * 37), `Person ${i}`]));
    expect(s.columns.map((_, c) => suggestAs(s, c))).toEqual(["choice", "email", "link", "rating", "progress", "tick", "phone", undefined, undefined]);
    expect([fitsAs(s, 5, 7, "rating"), fitsAs(s, 1, 7, "progress")]).toEqual([false, true]);
  });
  it("follows a column that gets another name, and keeps only what it can read", async () => {
    const s = await one("Status", "Open", "Done"), set = changed(s, undefined, 0, { as: "choice", hues: [["open", 3]], spare: ["Late"] });
    expect(keptBy(s, set)[0]).toEqual({ at: { col: "Status" }, as: "choice", hues: [["open", 3]], spare: ["Late"] });
    const now = await one("State", "Open", "Done"), look = renamed({ kind: "table", sets: { cells: set } }, s, now, (c) => c);
    expect(keptBy(now, look.sets.cells)[0]?.as).toBe("choice");
    expect(optionsOf(s, 0, keptBy(s, set)[0]).map((o) => [o.label, o.count])).toEqual([["Done", 1], ["Late", 0], ["Open", 1]]);
    expect(readKept({ cols: [null, { at: 3 }, { at: { col: "A" }, as: "video", hues: [["x", 9], ["y", 2], 4], spare: [1, " "] }] })).toEqual([{ at: { col: "A" }, hues: [["y", 2]] }]);
    expect(changed(s, changed(s, undefined, 0, { as: "tick" }), 0, { as: undefined })).toEqual({ cols: undefined });
  });
  it("gives a value the colour the person chose, in every view", async () => {
    const s = await one("Status", "Open", "Done"), hue = huesOf(s, 0), was = hue("Done");
    giveHues(s, (col, fold) => (col === 0 && fold === "open" ? 6 : undefined));
    expect([hue(" OPEN "), hue("Done"), hue("")]).toEqual([6, was, null]);
  });
});
