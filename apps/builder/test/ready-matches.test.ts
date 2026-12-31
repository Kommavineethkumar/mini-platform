// @vitest-environment happy-dom
// Matches, a ready-made app: who plays, who drives and who brings the kit, used as its plan says under DONE WHEN.
import type { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { findReady } from "../src/core/ready";
import { composePage } from "../src/core/ready/made";
import matches from "../src/core/ready/pages/matches";
import { openApp } from "./smokeRun";

interface Table { add(v: object): { id: string }; all(): Record<string, unknown>[]; update(id: string, v: object): void; remove(id: string): void }
type Kept = Record<"matches" | "answers" | "picks" | "cars" | "rides" | "jobs", Table>;
const day = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv"); };
const drawn = () => new Promise((r) => setTimeout(r, 20));
const at = (n: number) => new Date(Date.now() - 100_000 + n * 1000).toISOString();
/** `people` are the teammates, the first is oneself. `can` says what may be done, as Mini does in a shared app. `club` is what another app keeps. */
async function use(as: (by: ReturnType<typeof hands>) => Promise<void>, { people = [] as string[], can = "() => true", club = [] as object[] } = {}) {
  const html = composePage(matches).html.replaceAll("mini.can?.(", "window.can?.(").replace("mini.people ? mini.people() : []", "window.people")
    .replace('mini.records("member")', `{ watch: (f) => setTimeout(() => f(${JSON.stringify(club)}, { state: "ready", sources: [] })), choose() {} }`)
    .replace("const PARTS =", "window.kept = TABLES;\nwindow.saved = load;\nconst PARTS =")
    .replace("<script>\n// ---- What", `<script>\nwindow.people = ${JSON.stringify(people.map((name, i) => ({ name, me: i === 0 })))};\nwindow.can = ${can};\n// ---- What`);
  const { win, close } = await openApp(html, {});
  try { await drawn(); await as(hands(win)); } finally { await close(); }
}
const hands = (win: Window) => {
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const every = (sel: string) => [...win.document.querySelectorAll(sel)] as unknown as HTMLInputElement[];
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  const text = (sel: string) => every(sel).filter(shown).map((el) => (el.textContent ?? "").trim()).join("|");
  const button = (words: string) => every("button").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
  const press = async (words: string) => {
    const el = button(words);
    if (!el) throw new Error(`Nothing to press: ${words}. There is: ${every("button").filter(shown).map((b) => b.getAttribute("aria-label") || b.textContent).join(", ")}`);
    el.click(); await drawn();
  };
  const tick = async (words: string) => { const el = every('input[type="checkbox"]').find((b) => b.getAttribute("aria-label") === words); if (!el) throw new Error(`No box: ${words}`); el.checked = !el.checked; tell(el, "change"); await drawn(); };
  const fill = async (values: Record<string, string>) => {
    for (const [k, v] of Object.entries(values)) { const el = every(`[name="${k}"]`).find(shown); if (!el) throw new Error(`Nothing to type in: ${k}`); el.value = v; tell(el, "input"); tell(el, "change"); }
    tell(every("dialog form").find(shown) as HTMLElement, "submit"); await drawn();
  };
  const part = (name: string) => every("#one > section").map((s) => (s.textContent ?? "").replace(/\s+/g, " ")).find((s) => s.includes(name)) ?? "";
  const kept = (win as unknown as { kept: Kept }).kept;
  const saved = (k: string) => (win as unknown as { saved(k: string, or: unknown): never }).saved(k, null) as { text: string }[];
  return { win, text, press, fill, tick, part, kept, button, saved };
};
const own = async (by: ReturnType<typeof hands>, more: Record<string, string> = {}) => {
  await by.press("New match");
  await by.fill({ title: "Blue v Red", at: `${day(7)}T10:00`, players: "2", where: "North pitch", ...more });
  return by.kept.matches.all().find((m) => !m.demo)?.id as string;
};

describe("Matches", () => {
  it("is found by the words people use for it", () => {
    for (const words of ["fixtures", "who can play", "car pool", "football team"]) expect(findReady(words)[0]?.id, words).toBe("matches");
    expect(findReady("sports club").map((r) => r.id)).toEqual(expect.arrayContaining(["matches", "members"]));
  });
  it("opens with examples: who can play, who has not answered, the lifts and the kit", async () => {
    await use(async (by) => {
      expect(by.text("#one h2")).toMatch(/^Harbour v Riverside\|7 of 9 can play\|Lifts\|Kit and other jobs$/);
      expect(by.part("can play")).toMatch(/2 more needed · 5 of 9 in the team · 2 without an answer/);
      expect(by.part("can play")).toContain("Leo Bergplayed 1 of the last 2");
      expect(by.part("Lifts")).toMatch(/4 seats free · 1 without a lift/);
      await by.press("Find a seat for Mina Park");
      expect(by.part("Lifts")).toMatch(/3 seats free · everybody who asked has a seat/);
      await by.press("Undo");
      expect(by.part("Lifts")).toContain("Without a lift (1)");
      await by.press("Played");
      expect(by.text("#tally")).toBe("1 won · 1 even · 0 lost");
      expect(by.text("#games")).toContain("Zoe Hart1 match");
    });
  });
  it("keeps a match of one's own and one's answer, and asks again when it moves", async () => {
    await use(async (by) => {
      await by.press("New match");
      await by.fill({ title: "Blue v Red", at: `${day(7)}T10:00`, meet: "11:00", players: "2" });
      expect(by.text("#editor .form-error")).toMatch(/meet after it starts/);
      await by.fill({ meet: "09:30" });
      expect(by.text("#examples")).toBe("");
      await by.press("You can play");
      expect(by.part("1 of 2 can play")).toContain("1 more needed");
      expect(by.button("You can play")?.getAttribute("aria-pressed")).toBe("true");
      await by.press("Change");
      await by.fill({ at: `${day(7)}T14:00` });
      expect(by.text(".changed")).toMatch(/has changed since you answered/);
      expect(by.part("0 of 2 can play")).toContain("To ask again, since it has changed (1)");
      await by.press("You can play");
      expect(by.text(".changed")).toBe("");
      expect(by.kept.answers.all().filter((a) => !a.demo)).toHaveLength(1);
      expect(by.saved("reminders").map((r) => r.text).join("\n")).toMatch(/Tomorrow: Blue v Red.*meet at/);
      await by.press("Call it off");
      expect(by.text("#one h2")).toBe("Blue v Red");
      expect(by.saved("reminders")).toEqual([]);
    }, { people: ["Asha Rao", "Ben Cole"] });
  });
  it("asks for a name once where the app is not shared", async () => {
    await use(async (by) => {
      await own(by);
      await by.press("I need a lift");
      expect(by.text("#editor-name")).toBe("What is your name?");
      await by.fill({ who: "Asha" });
      expect(by.part("Lifts")).toContain("Without a lift (1)");
      await by.press("You can play");
      expect(by.part("can play")).toContain("Can play (1)");
    });
  });
  it("lets a parent answer for a child from one match to the next", async () => {
    await use(async (by) => {
      await own(by);
      await by.press("Answer for your child");
      await by.fill({ who: "Leo", state: "Can play" });
      expect(by.text(".answer")).toContain("Leo");
      expect(by.text(".answer")).not.toContain("Can you play?");
      await own(by, { title: "Blue v Green", at: `${day(14)}T10:00` });
      await by.press("Leo can't play");
      expect(by.part("0 of 2 can play")).toContain("Can't play (1)");
      await by.press("Take Leo off your list");
      expect(by.text(".answer")).toBe("Can you play?Can playNot sureCan't play");
    }, { people: ["Asha Rao"] });
  });
  it("gives seats to whoever asked first, and says who is without a lift when a car is full or gone", async () => {
    await use(async (by) => {
      const match = await own(by);
      await by.press("I can drive");
      await by.fill({ who: "Ben Cole", seats: "0" });
      expect(by.text("#editor .form-error")).toMatch(/from 1 to 60/);
      await by.fill({ seats: "1" });
      const car = by.kept.cars.all().find((c) => !c.demo)?.id as string;
      // Two teammates took the last seat at the same moment.
      by.kept.rides.add({ match, who: "Mina", car, since: at(2) });
      by.kept.rides.add({ match, who: "Tom", car, since: at(1) });
      await drawn();
      expect(by.part("Lifts")).toMatch(/full.*TTom.*Without a lift \(1\)MMina/);
      by.kept.rides.add({ match, who: "tom", car: "", since: at(3) });
      await drawn();
      // The seat goes to whoever waited, by itself.
      expect(by.part("Lifts")).toMatch(/everybody who asked has a seat.*Ben Cole drivesfullMMina/);
      // The match moves: the driver's time was given for the old one, until the driver looks at it again.
      expect(by.part("Lifts")).not.toContain("has moved");
      by.kept.matches.update(match, { at: `${day(7)}T15:00` });
      await drawn();
      expect(by.part("Lifts")).toContain("The match has moved since Ben Cole said this");
      await by.press("Change Ben Cole drives");
      await by.fill({ leaves: "14:00" });
      expect(by.part("Lifts")).not.toContain("has moved");
      by.kept.cars.remove(car);
      await drawn();
      expect(by.part("Lifts")).toMatch(/No seat free · 1 without a lift/);
    }, { people: ["Asha Rao"] });
  });
  it("lets somebody who may only add say it anew beside a line of somebody else, and the last word counts", async () => {
    await use(async (by) => {
      const match = await own(by);
      by.kept.answers.add({ match, who: "Asha Rao", state: "Can play", since: at(1) });
      await drawn();
      await by.press("You can't play");
      expect(by.kept.answers.all().filter((a) => a.match === match)).toHaveLength(2);
      expect(by.part("0 of 2 can play")).toContain("Can't play (1)");
      await by.press("Undo");
      expect(by.part("1 of 2 can play")).toContain("Can play (1)");
    }, { people: ["Asha Rao"], can: '(what) => what === "add"' });
  });
  it("picks a team and says when somebody in it can't play, and starts the next match with the same jobs", async () => {
    await use(async (by) => {
      const match = await own(by, { team: "Under 12s" });
      by.kept.answers.add({ match, who: "Leo", state: "Can play", since: at(1) });
      await drawn();
      await by.tick("Leo is in the team");
      by.kept.answers.add({ match, who: "Leo", state: "Can't play", since: at(2) });
      await drawn();
      expect(by.text(".changed")).toBe("Leo can't play and is still in the team.");
      await by.press("Add the usual ones");
      await by.press("Take it: Wash the shirts after. Nobody has it yet");
      expect(by.part("Kit")).toContain("3 without a name");
      await own(by, { title: "Blue v Green" });
      expect(by.part("Kit")).toContain("4 without a name");
      expect(by.part("can play")).toContain("No answer yet (1)");
      await by.press("Copy a reminder");
      expect((by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toMatch(/^Leo: can you play\?\n\nUnder 12s · Blue v Green/);
    }, { people: ["Asha Rao"] });
  });
  it("knows the players from the members of another app, by the name of their group", async () => {
    const club = [["Leo", "Under 12s", "Member"], ["Mina", "under 12s", "Trying it out"], ["Old Tom", "Under 12s", "Left"], ["Priya", "Women", "Member"]].map(([name, group, state]) => ({ name, values: { group, state } }));
    await use(async (by) => {
      await own(by, { team: "Under 12s" });
      expect(by.part("can play")).toMatch(/No answer yet \(2\)LLeoMMina/);
      expect(by.part("can play")).not.toMatch(/Old Tom|Priya/);
    }, { people: ["Asha Rao"], club });
  });
  it("keeps a result, for one team or all of them", async () => {
    await use(async (by) => {
      by.kept.matches.add({ title: "Blue v Red", team: "Women", at: `${day(-1)}T10:00`, state: "On" });
      by.kept.matches.add({ title: "Blue v Green", team: "Men", at: `${day(-2)}T10:00`, state: "On", us: 1, them: 4 });
      await by.press("Played");
      expect(by.text("#tally")).toBe("0 won · 1 lost");
      await by.press("Write the result: Blue v Red");
      await by.fill({ us: "2" });
      expect(by.text("#editor .form-error")).toMatch(/both scores/);
      await by.fill({ them: "0" });
      expect(by.text("#tally")).toBe("1 won · 1 lost");
      expect(by.text("#results")).toContain("2 : 0");
    }, { people: ["Asha Rao"] });
  });
});

// The heading counted twelve months and the list below it every year, so the two did not agree and nothing said why.
it("says that what was won and lost is of the last twelve months, once there is more", { timeout: 60_000 }, () => use(async (by) => {
  by.kept.matches.add({ title: "Harbour v Quay", at: `${day(-20)}T10:00`, state: "On", us: 2, them: 1 });
  await by.press("Played");
  expect(by.text("#tally")).toBe("1 won · 0 lost");
  by.kept.matches.add({ title: "Harbour v Mill", at: `${day(-400)}T10:00`, state: "On", us: 0, them: 1 });
  await drawn();
  expect(by.text("#results li")).toContain("Harbour v Mill");
  expect(by.text("#tally")).toBe("1 won · 0 lost in the last twelve months");
}));
