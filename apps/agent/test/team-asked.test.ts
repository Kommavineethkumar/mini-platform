import { describe, expect, it } from "vitest";
import { askedBefore, topicOf, worthLooking } from "../src/core/team/asked";
import type { SharedChat } from "../src/core/team/shared";

const chat = (id: string, title: string, o: { by?: string; note?: string; at?: number } = {}) =>
  ({ v: 1, id, title, by: { id: o.by ?? "usr_amy", name: "Amy" }, at: o.at ?? 1, updatedAt: o.at ?? 1, ...(o.note ? { note: o.note } : {}) }) as SharedChat;
const LATE = chat("late", "Why the March invoice was late");
const find = (text: string, ...chats: SharedChat[]) => askedBefore(text, chats, "usr_ben")?.id;

describe("a teammate already shared a chat about it", () => {
  it("finds it in other words of the same kind", () => {
    for (const text of ["why was the march invoice late?", "Can you find out why March's invoices are so late", "Invoice for March: late again. What happened"]) expect(find(text, LATE)).toBe("late");
  });

  it("says nothing when only a word or two happen to be the same", () => {
    for (const text of ["", "March", "Write an invoice for Acme", "Was she early in March?", "why was the", "/invoice march late", "!ls march invoice late"]) expect(find(text, LATE)).toBeUndefined();
    expect(find("Plan the launch", chat("a", "Plan"))).toBeUndefined();
    expect(find("Plan our spring launch party", chat("a", "Launch plan for the Berlin office move"))).toBeUndefined();
  });

  it("never offers the person their own", () => {
    expect(find("why was the march invoice late", chat("mine", LATE.title, { by: "usr_ben" }))).toBeUndefined();
  });

  it("takes the closest, then the one whose note fits too, then the newest", () => {
    const text = "launch plan for berlin, with the budget";
    expect(find(text, chat("a", "Launch plan", { at: 9 }), chat("b", "Berlin launch plan"))).toBe("b");
    expect(find(text, chat("a", "Launch plan", { at: 9 }), chat("b", "Launch plan", { note: "Has the budget" }))).toBe("b");
    expect(find(text, chat("a", "Launch plan", { at: 1 }), chat("b", "Launch plan", { at: 2 }))).toBe("b");
  });

  it("leaves out words that a third of the team's chats hold", () => {
    const orbit = ["login page", "billing export", "search index", "sign-up mail", "dark theme"].map((t, i) => chat(`o${i}`, `Orbit release ${t}`));
    expect(find("Orbit release notes for customers", ...orbit, chat("x", "Orbit release"))).toBeUndefined();
    expect(find("the orbit release broke the billing export", ...orbit, chat("x", "Orbit release"))).toBe("o1");
  });

  it("reads other scripts, and does not mind a very long text", () => {
    expect(find("почему счёт за март опоздал", chat("ru", "Счёт за март опоздал"))).toBe("ru");
    expect(topicOf("Q3 2026: the plan's done")).toEqual(new Set(["q3", "2026", "plan"]));
    expect(worthLooking("x ".repeat(50_000))).toBe(false);
  });
});
