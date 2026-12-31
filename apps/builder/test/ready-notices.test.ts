// @vitest-environment happy-dom
// Notices, a ready-made app: what everybody should know and who has read it, used as its plan says under DONE WHEN.
import type { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { findReady } from "../src/core/ready";
import { composePage } from "../src/core/ready/made";
import notices from "../src/core/ready/pages/notices";
import { openApp } from "./smokeRun";

interface Table { add(v: object): { id: string }; all(): Record<string, unknown>[]; examples(v: object[]): void }
const day = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv"); };
const drawn = () => new Promise((r) => setTimeout(r, 20));
/** `people` are the teammates, and `mine` whose records are one's own, as Mini says it once an app is shared. */
async function use(as: (by: ReturnType<typeof hands>) => Promise<void>, { people = [] as string[], can = true } = {}) {
  const html = composePage(notices).html.replaceAll("mini.can?.(", "window.can?.(").replace("mini.people ? mini.people() : []", "window.people")
    .replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =").replaceAll("r.mine !== false", "[undefined, '', 'Me', window.people[0]?.name].includes(r.by ?? r.who)")
    .replace("<script>\n// ---- What", `<script>\nwindow.people = ${JSON.stringify(people.map((name, i) => ({ name, me: i === 0 })))};\nwindow.can = () => ${can};\n// ---- What`);
  const { win, close } = await openApp(html, {});
  try { await as(hands(win)); } finally { await close(); }
}
const hands = (win: Window) => {
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const every = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLInputElement[];
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  const text = (at: string) => every(at).filter(shown).map((el) => (el.textContent ?? "").trim()).join("|");
  const press = async (words: string) => {
    const el = every("button").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
    if (!el) throw new Error(`Nothing to press: ${words}`);
    el.click(); await drawn();
  };
  const fill = async (values: Record<string, string | boolean>) => {
    for (const [k, v] of Object.entries(values)) { const el = every(`[name="${k}"]`).find(shown); if (!el) throw new Error(`Nothing to type in: ${k}`); if (typeof v === "boolean") el.checked = v; else el.value = v; tell(el, "input"); tell(el, "change"); }
    tell(every("dialog form").find(shown) as HTMLElement, "submit"); await drawn();
  };
  return { win, text, press, fill, kept: (win as unknown as { kept: { notices: Table; readers: Table } }).kept };
};

describe("Notices", () => {
  it("is found by the words people use for it", () => {
    for (const words of ["announcements", "notice board", "read receipt", "tell everybody"]) expect(findReady(words)[0]?.id, words).toBe("notices");
  });
  it("shows a notice with its headings and lists, as its form offers them", async () => {
    await use(async (by) => {
      await by.press("New notice");
      await by.fill({ title: "Closing up", words: "# Friday\n- Lock the door\n- See https://example.com/alarm" });
      const shown = [...by.win.document.querySelectorAll(".mini-long")].find((el) => el.textContent?.includes("Friday"));
      expect(shown?.querySelector("h3")?.textContent).toBe("Friday");
      expect([...(shown?.querySelectorAll("li") ?? [])].map((el) => el.textContent)).toEqual(["Lock the door", "See https://example.com/alarm"]);
    });
  });
  it("opens with examples to try: read one, answer another, and take it back", async () => {
    await use(async (by) => {
      expect(by.text("#fresh-name")).toBe("3 notices for you to read");
      await by.press("I have read it: The hall is closed on Thursday");
      expect(by.text("#fresh-name")).toBe("2 notices for you to read");
      await by.press("Yes: Can you come to the summer party?. 2 answers");
      expect(by.text("#fresh-name")).toBe("1 notice for you to read");
      expect(by.text('[data-notice="n2"] .acts')).toContain("Yes3");
      await by.press("No: Can you come to the summer party?. 1 answer");
      expect(by.text('[data-notice="n2"] .acts')).toMatch(/Yes2No2/);
      await by.press("Undo");
      expect(by.text('[data-notice="n2"] .acts')).toMatch(/Yes3No1/);
      await by.press("Taken down");
      expect(by.text("#over")).toMatch(/New keys are at the desk.*read by 2/);
    });
  });
  it("keeps a notice of one's own, says who has read it and who has not, and asks everybody again after a change", async () => {
    await use(async (by) => {
      await by.press("New notice");
      expect(by.text("#editor-fields .label")).not.toContain("read it again");
      await by.fill({ title: "Who brings a cake?", answers: "Yes" });
      expect(by.text("#editor .form-error")).toMatch(/two answers or more/);
      await by.fill({ answers: "Yes, No", until: day(-1) });
      expect(by.text("#editor .form-error")).toMatch(/over already/);
      await by.fill({ until: day(9) });
      expect(by.text("#examples")).toBe("");
      // One's own is nothing new to oneself.
      expect(by.text("#fresh-name")).toBe("");
      expect(by.text(".who")).toContain("Not yetB");
      const id = by.kept.notices.all()[0]?.id as string;
      by.kept.readers.add({ who: "Ben", notes: `${id} 1 Yes` });
      by.kept.readers.add({ who: "Mina", notes: `${id} 1` });
      await by.press("Taken down"); await by.press("Up now");
      expect(by.text(".foot")).toMatch(/^2 of 3 have read it/);
      expect(by.text(".who")).toMatch(/Yes.*Ben.*Read, and no answer yet.*Mina.*Not yet.*Tom/);
      expect(by.text(".who")).toContain("never opened these notices");
      await by.press("Copy a reminder");
      expect((by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toBe("Tom, please look at this in Notices and answer it:\n\nWho brings a cake?\n\nPlease answer: Yes, No");
      await by.press("Close");
      await by.press("Change Who brings a cake?");
      await by.fill({ words: "On Sunday", again: true });
      expect(by.text(".foot")).toMatch(/^0 of 3 have read it/);
      await by.press("Take it down");
      expect(by.text("#none-name")).toBe("Nothing is up now");
      await by.press("Taken down");
      await by.press("Put it up again: Who brings a cake?");
      await by.press("Up now");
      expect(by.text("#rest h3")).toBe("Who brings a cake?");
    }, { people: ["Asha", "Ben", "Mina", "Tom"] });
  });
  it("an answer is to the round it was given in: read again, it is asked again", async () => {
    await use(async (by) => {
      const lunch = by.kept.notices.add({ title: "Lunch on Friday", answers: "Yes, No", by: "Asha", round: 1 });
      await drawn();
      await by.press("Yes: Lunch on Friday");
      expect(by.text(".foot")).not.toContain("not answered");
      // Asha moves it to Saturday, and asks everybody to read it again.
      (by.kept.notices as unknown as { update(id: string, v: object): void }).update(lunch.id, { title: "Lunch on Saturday", round: 2 });
      await drawn();
      await by.press("I have read it: Lunch on Saturday");
      expect(by.text(".foot")).toContain("You have not answered yet");
      expect(by.kept.readers.all().at(-1)?.notes).toBe(`${lunch.id} 2`);
    }, { people: ["Tom", "Asha"] });
  });
  it("shows somebody who comes back what is new, all of it read with one press, and one record for each person", async () => {
    await use(async (by) => {
      for (const title of ["One", "Two", "Three"]) by.kept.notices.add({ title, by: "Asha", round: 1 });
      by.kept.notices.add({ title: "Long over", by: "Asha", until: day(-2), round: 1 });
      await by.press("Taken down"); await by.press("Up now");
      expect(by.text("#fresh-name")).toBe("3 notices for you to read");
      await by.press("I have read it: Two");
      await by.press("I have read it: One");
      expect(by.text("#fresh-name")).toBe("1 notice for you to read");
      await by.press("I have read it: Three");
      expect(by.text("#rest-name")).toBe("You have read everything");
      expect(by.kept.readers.all().filter((r) => !r.demo)).toHaveLength(1);
      expect(by.text(".foot")).toContain("1 of 2 have read it");
    }, { people: ["Tom", "Asha", "Ben"] });
  });
  it("lets somebody who may only look put a notice away, and offers nothing to change", async () => {
    await use(async (by) => {
      expect(by.text("#fresh-name")).toBe("3 notices for you to read");
      await by.press("I have read all of these");
      expect(by.text("#fresh-name")).toBe("");
      expect(by.kept.readers.all().some((r) => r.who === "Vic")).toBe(false);
      const left = [...by.win.document.querySelectorAll("main button:not([role=tab])")].filter((el) => !el.closest("[hidden], [data-mini-needs]")).map((el) => el.getAttribute("aria-label") ?? el.textContent);
      expect(left.filter((x) => /^(Change|Take|Put|Yes|No|New)/.test(x ?? ""))).toEqual([]);
    }, { people: ["Vic"], can: false });
  });

  it("asks for an answer again when the answers were written anew", () => use(async (by) => {
    const n = by.kept.notices.add({ title: "Party", answers: "Yes, No", by: "Tom Reed", round: 1 });
    await drawn();
    await by.press("Yes: Party");
    expect(by.text(".foot")).not.toContain("You have not answered yet");
    (by.kept.notices as unknown as { update(id: string, v: object): void }).update(n.id, { answers: "On Friday, On Saturday" });
    await drawn();
    expect(by.text(".foot")).toContain("You have not answered yet");
  }, { people: ["Ana Costa", "Tom Reed"] }));
});
