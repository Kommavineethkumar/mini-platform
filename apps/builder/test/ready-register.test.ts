// @vitest-environment happy-dom
// The class register, a group kept by several leaders: what each marks is a line in the month of one person, so nobody writes over somebody else.
import type { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { SEEDED_KEY } from "../src/core/app/records";
import { composePage } from "../src/core/ready/made";
import register from "../src/core/ready/pages/register";
import { openApp } from "./smokeRun";

type Kept = Record<"groups" | "people" | "months" | "days", { add(v: object): { id: string }; all(): Array<Record<string, string>> }>;
const day = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv"); };
const drawn = () => new Promise((r) => setTimeout(r, 20));

async function open(as: (at: ReturnType<typeof hands>, kept: Kept) => Promise<void>, seed: Record<string, string> = {}, may = "true") {
  const html = composePage(register).html.replace("const may = (what, table, id) => mini.can(what, table, id);", `const may = (what, table, id) => ${may};\nwindow.kept = TABLES;`).replace("mini.print(", "window.print_(");
  const { win, close } = await openApp(html, seed);
  try { await as(hands(win), (win as unknown as { kept: Kept }).kept); } finally { await close(); }
}
function hands(win: Window) {
  const every = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLInputElement[];
  const shown = (el: Element) => !el.closest("[hidden]");
  const tell = (el: Element, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  const all = (at: string) => every(at).filter(shown).map((el) => (el.textContent ?? "").trim());
  return {
    away: (on: boolean) => { win.document.documentElement.toggleAttribute("data-frame-hidden", on); return drawn(); },
    all, text: (at: string) => all(at).join("|"), one: (at: string) => every(at).find(shown),
    async press(words: string) {
      const el = every("button").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
      if (!el) throw new Error(`Nothing to press: ${words}`);
      el.click();
      await drawn();
    },
    async type(at: string, value: string) { const el = every(at).find(shown); if (!el) throw new Error(`Not there: ${at}`); el.value = value; tell(el, "input"); tell(el, "change"); await drawn(); },
    /** Presses both ways to hand the shown days on, and says what went out. */
    async handOn() {
      let copied = "", printed: { text: string; name: string } | undefined;
      Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied = t; } } });
      (win as unknown as { print_(el: Element, name: string): Promise<string> }).print_ = async (el, name) => { printed = { text: el.textContent ?? "", name }; return "printed"; };
      for (const id of ["#copy-weeks", "#print"]) every(id)[0]?.click();
      await drawn();
      return { copied, printed: printed as { text: string; name: string } | undefined };
    },
    async send(at: string) { tell(every(at)[0] as Element, "submit"); await drawn(); },
  };
}
const own = async (at: ReturnType<typeof hands>, names: string) => { await at.press("Start my own"); await at.type("#add-names", names); await at.send("#add-form"); await at.press("Register"); };

describe("the class register", () => {
  it("does what its plan says: names, marks, the others with one press, the text and the count", { timeout: 60_000 }, async () => {
    await open(async (at, kept) => {
      expect(at.all("#lines .line")).toHaveLength(9);
      await own(at, "Ana\nBo\n Cem ");
      expect(at.text("#group")).toBe("My class");
      expect(at.all(".line .who strong")).toEqual(["Ana", "Bo", "Cem"]);
      expect(at.text(".big-count")).toBe("0of 3 here");
      await at.press("Bo: Away");
      await at.press("The other 2 are here");
      expect(at.text(".big-count")).toBe("2of 3 here");
      expect(kept.months.all().map((r) => r.marks)).toEqual([`${Number(day(0).slice(8))} Away`, `${Number(day(0).slice(8))} Here`, `${Number(day(0).slice(8))} Here`]);
      await at.press("Undo");
      expect(at.text(".big-count")).toBe("0of 3 here, 2 not marked yet");
      await at.press("Bo: Away");
      expect(kept.months.all()[0]?.marks).toBe("");
    });
  });
  it("takes the names out of rows copied from a spreadsheet, and leaves out who is here already", { timeout: 60_000 }, async () => {
    const names = async (text: string, more = "") => {
      let out: string[] = [];
      await open(async (at, kept) => {
        await own(at, text);
        if (more) { await at.press("People"); await at.type("#add-names", more); await at.send("#add-form"); }
        out = kept.people.all().map((r) => String(r.name));
      });
      return out;
    };
    expect(await names("Section\tFirst name\tSurname\tMobile\nJuniors\tDina\tHolm\t07700 900123\nSeniors\tEmre\tKaya\t")).toEqual(["Dina Holm", "Emre Kaya"]);
    expect(await names("Pupil\tClass\nDina Holm\t4B\nEmre Kaya\t4B")).toEqual(["Dina Holm", "Emre Kaya"]);
    expect(await names("1\tDina\tHolm\n2\tEmre\tKaya\n3\tFinn\tO'Hara")).toEqual(["Dina Holm", "Emre Kaya", "Finn O'Hara"]);
    expect(await names("Dina\tJuniors\nEmre\tJuniors\nFinn\tSeniors\nGil\tSeniors")).toEqual(["Dina", "Emre", "Finn", "Gil"]);
    expect(await names("1. Dina Holm\n2. Emre Kaya")).toEqual(["Dina Holm", "Emre Kaya"]);
    expect(await names("Dina Holm\nEmre Kaya", "dina holm\nEmre Kaya\nZoya Rahman")).toEqual(["Dina Holm", "Emre Kaya", "Zoya Rahman"]);
  });
  it("keeps a note beside a mark and a note for the day, and clears the day with one press", { timeout: 60_000 }, async () => {
    await open(async (at, kept) => {
      await own(at, "Ana\nBo");
      await at.press("Ana: Late");
      await at.press("Add a note for Ana");
      const field = at.one(".line input") as HTMLInputElement;
      field.focus();
      field.value = "Bus: ten minutes";
      field.blur();
      await drawn();
      await at.type("#day-note", "A trip to the museum");
      expect(kept.months.all().map((r) => r.marks)).toEqual([`${Number(day(0).slice(8))} Late: Bus: ten minutes`]);
      expect(kept.days.all()).toMatchObject([{ day: day(0), note: "A trip to the museum" }]);
      expect(at.text(".line .remark")).toBe("Bus: ten minutes|Add a note");
      await at.press("Clear the day");
      expect(at.text(".big-count")).toBe("0of 2 here");
      expect(kept.days.all()).toEqual([]);
      await at.press("Undo");
      expect(at.text(".line .remark")).toBe("Bus: ten minutes|Add a note");
      expect(kept.days.all()).toHaveLength(1);
    });
  });
  it("puts together what two leaders wrote about one month, and shows somebody else's mark at once", { timeout: 60_000 }, async () => {
    await open(async (at, kept) => {
      await own(at, "Ana\nBo");
      const [ana, bo] = kept.people.all(), month = day(0).slice(0, 7), n = Number(day(0).slice(8));
      kept.months.add({ person: bo?.id, month, marks: `${n} Excused` });
      await drawn();
      expect(at.text(".line [aria-pressed=true]")).toBe("Excused");
      // Both began the month of the same person, each without the other's word.
      const other = n === 1 ? 2 : 1;
      kept.months.add({ person: ana?.id, month, marks: `${other} Away` });
      kept.months.add({ person: ana?.id, month, marks: `${n} Here` });
      await drawn();
      await at.press("Ana: Late");
      const said = kept.months.all().filter((r) => r.person === ana?.id).map((r) => r.marks);
      expect(said.filter(Boolean)).toHaveLength(1);
      expect(said.join("").split("\n").sort()).toEqual([`${other} Away`, `${n} Late`].sort());
    });
  });
  // In the same millisecond the first one counts, and else the later one: whichever it is, nothing of either is lost.
  it.each([0, 5])("shows both marks and both notes of a day that two leaders wrote with no connection (%s ms apart), until one of them chooses", { timeout: 60_000 }, async (apart) => {
    await open(async (at, kept) => {
      await own(at, "Ana\nBo");
      const [ana] = kept.people.all(), group = ana?.group, month = day(0).slice(0, 7), n = Number(day(0).slice(8)), other = n === 1 ? 2 : 1;
      const marks = () => kept.months.all().filter((r) => r.person === ana?.id).map((r) => r.marks);
      kept.months.add({ person: ana?.id, month, marks: `${other} Here\n${n} Late` });
      if (apart) await new Promise((r) => setTimeout(r, apart));
      kept.months.add({ person: ana?.id, month, marks: `${other} Away\n${n} Away` });
      kept.days.add({ group, day: day(0), note: "Trip to the lake" });
      kept.days.add({ group, day: day(0), note: "Substitute" });
      await drawn();
      const [shown, beside] = at.text(".line [aria-pressed=true]") === "Away" ? ["Away", "Late"] : ["Late", "Away"];
      expect(at.text("[data-two]")).toBe(`Somebody else marked ${beside}. Press the one that is right.`);
      expect(at.one("#day-note")?.value).toBe("Trip to the lake; Substitute");
      // The mark that shows is right: a press keeps it and does not take it away. The other day is not settled by it.
      await at.press(`Ana: ${shown}`);
      expect(at.text(".line [aria-pressed=true]")).toBe(shown);
      expect(at.all("[data-two]")).toEqual([]);
      expect(marks().join("\n").split("\n").sort()).toEqual([`${other} Away`, `${other} Here`, `${n} ${shown}`].sort());
      await at.type("#day-note", "Trip to the lake, with a substitute");
      expect(kept.days.all()).toMatchObject([{ note: "Trip to the lake, with a substitute" }]);
      await at.press("Clear the day");
      await at.press("Undo");
      expect(at.text(".line [aria-pressed=true]")).toBe(shown);
      expect(at.one("#day-note")?.value).toBe("Trip to the lake, with a substitute");
    });
  });
  it("settles a day without turning the mark that counts on another day into the other one", { timeout: 60_000 }, async () => {
    const month = day(0).slice(0, 7), n = Number(day(0).slice(8)), other = n === 1 ? 2 : 1;
    const rec = (id: string, at: number, v: object) => JSON.stringify({ ...v, id, createdAt: at, updatedAt: at });
    for (const pick of ["Here", "Away"]) await open(async (at, kept) => {
      const counts = () => { const last = kept.months.all().sort((a, b) => Number(a.updatedAt) - Number(b.updatedAt) || Number(b.createdAt) - Number(a.createdAt)).filter((r) => new RegExp(`^${other} `, "m").test(r.marks)).at(-1); return last?.marks.split("\n")[0]; };
      expect(counts()).toBe(`${other} Away`);
      // A quick computer writes both records in one millisecond.
      let clock = Date.now();
      const still = vi.spyOn(Date, "now").mockImplementation(() => { clock += 0.001; return Math.floor(clock); });
      try { await at.press(`Ana: ${pick}`); } finally { still.mockRestore(); }
      expect([pick, counts()]).toEqual([pick, `${other} Away`]);
      await at.press("Clear the day");
      await at.press("Undo");
      expect([pick, counts()]).toEqual([pick, `${other} Away`]);
    }, { [SEEDED_KEY]: "1", "tb:groups:g": rec("g", 5, { name: "Class 4" }), "tb:people:a": rec("a", 5, { name: "Ana", group: "g", place: 1 }),
      "tb:months:1": rec("1", 6, { person: "a", month, marks: `${other} Here\n${n} Here` }), "tb:months:2": rec("2", 7, { person: "a", month, marks: `${other} Away\n${n} Away` }) });
  });
  it("takes a person or a group away with everything about them, and Undo brings all of it back", { timeout: 60_000 }, async () => {
    await open(async (at, kept) => {
      await own(at, "Bo\nAna");
      await at.press("Everyone is here");
      await at.press("People");
      await at.press("Sort A to Z");
      expect((at.one("#names input") as HTMLInputElement).value).toBe("Ana");
      await at.press("Remove Ana");
      expect([kept.people.all().length, kept.months.all().length]).toEqual([1, 1]);
      await at.press("Undo");
      expect([kept.people.all().length, kept.months.all().length]).toEqual([2, 2]);
      await at.press("Remove group");
      expect(at.text("#no-group h2")).toBe("No group yet");
      await at.press("Undo");
      await at.press("Register");
      expect(at.text(".big-count")).toBe("2of 2 here");
    });
  });
  it("shows somebody who may only look what is marked, with nothing to press", { timeout: 60_000 }, async () => {
    await open(async (at) => {
      expect(at.all("#lines .pick, #lines .remark")).toEqual([]);
      expect(at.text("#lines .line .key")).toMatch(/^Not marked/);
      expect((at.one("#day-note") as HTMLInputElement).readOnly).toBe(true);
      expect(at.all("#all-here, #wipe")).toEqual([]);
    }, {}, "false");
  });
  it("left open overnight, it takes the marks of the new day", { timeout: 60_000 }, async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 16, 0) });
    try {
      await open(async (at, kept) => {
        await own(at, "Ana");
        await at.press("Ana: Here");
        await at.away(true);
        vi.setSystemTime(new Date(2027, 0, 1, 8, 0));
        await at.away(false);
        await at.press("Ana: Late");
        expect(kept.months.all().map((m) => [m.month, m.marks]).sort()).toEqual([["2026-12", "31 Here"], ["2027-01", "1 Late"]]);
      });
    } finally { vi.useRealTimers(); }
  });
});

// The register of a month had to be written out by hand for the school office: only one day could be copied, and the records themselves
// are a line of marks for each person.
it("prints and copies one month, with how often each was here", { timeout: 60_000 }, async () => {
  const rec = (id: string, v: object) => JSON.stringify({ ...v, id, createdAt: 5, updatedAt: 5 });
  await open(async (at) => {
    await at.press("Past weeks");
    expect(at.all("#span option")).toEqual(["Last 4 weeks", "Last 12 weeks", "All days", "March 2024", "February 2024"]);
    // Nothing in the last four weeks, so nothing to hand on.
    expect(at.one("#print")).toBeUndefined();
    await at.type("#span", "2024-02");
    expect(at.text("#grid-title")).toBe("2 days");
    const { copied, printed } = await at.handOn();
    expect(copied).toBe("Name\t2024-02-06\t2024-02-13\tHere\tLate\tAway\tExcused\nAna\tHere\tAway\t1\t0\t1\t0\n'=Bo\tLate\tExcused\t0\t1\t0\t1");
    expect(printed?.name).toBe("Class 4, February 2024");
    expect(printed?.text).toContain("Class 4February 2024, 2 days");
    expect(printed?.text).toContain("Ana10101 of 2");
    expect(printed?.text).toContain("AnaHA");
    // All days: a list for each month.
    await at.type("#span", "0");
    expect((await at.handOn()).printed?.text).toMatch(/February 2024Name613.*March 2024Name5/);
  }, {
    [SEEDED_KEY]: "1", "tb:groups:g": rec("g", { name: "Class 4" }), "tb:people:a": rec("a", { name: "Ana", group: "g", place: 1 }), "tb:people:b": rec("b", { name: "=Bo", group: "g", place: 2 }),
    "tb:months:1": rec("1", { person: "a", month: "2024-02", marks: "6 Here\n13 Away: Ill" }), "tb:months:2": rec("2", { person: "b", month: "2024-02", marks: "6 Late\n13 Excused" }), "tb:months:3": rec("3", { person: "a", month: "2024-03", marks: "5 Here" }),
  });
});

// Over the year end a class of Tuesdays had five of them in its last four weeks, and two holidays said in advance counted as days missed.
it("counts four weeks as four, and no day that is still to come", { timeout: 60_000 }, async () => {
  const rec = (id: string, v: object) => JSON.stringify({ ...v, id, createdAt: 5, updatedAt: 5 });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 5, 10, 0) });
  try {
    await open(async (at) => {
      await at.press("Past weeks");
      expect(at.text("#grid-title")).toBe("4 days");
      expect(at.text("#grid .often")).toBe("Here|4 of 4");
      // The holiday shows where its month is looked at, and counts once it is over.
      await at.type("#span", "2027-01");
      expect(at.text("#grid-title")).toBe("3 days");
      expect(at.text("#grid .often")).toBe("Here|1 of 1");
      await at.type("#span", "0");
      expect(at.text("#grid .often")).toBe("Here|4 of 5");
      expect((await at.handOn()).printed?.text).toContain("Ana40104 of 5");
    }, {
      [SEEDED_KEY]: "1", "tb:groups:g": rec("g", { name: "Class 4" }), "tb:people:a": rec("a", { name: "Ana", group: "g", place: 1 }),
      "tb:months:1": rec("1", { person: "a", month: "2026-12", marks: "8 Away\n15 Here\n22 Here\n29 Here" }), "tb:months:2": rec("2", { person: "a", month: "2027-01", marks: "5 Here\n12 Away: Holiday\n19 Away: Holiday" }),
    });
  } finally { vi.useRealTimers(); }
});
