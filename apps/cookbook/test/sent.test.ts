import { describe, expect, it } from "vitest";
import { listNote, weekNote, weekText } from "../src/note";
import { nameFromTitle, readSent } from "../src/sent";
import type { ListOut, WeekOut } from "../src/worker";

const words = (text: string, more = {}) => readSent({ intent: "share.text", data: { text, ...more } });

describe("a recipe handed over", () => {
  const PAGE = { title: "Palak paneer recipe | Good Kitchen", sourceTitle: "Palak paneer recipe | Good Kitchen", url: "https://example.com/palak?x=1" };
  it("is read into its parts, with the page as where it came from", () => {
    const s = words("Palak paneer\nServes 2\nIngredients\n200 g paneer, cubed\n1 onion\nMethod\n1. Fry the onion.\n2. Add the paneer.", PAGE);
    expect(s?.fields).toMatchObject({ name: "Palak paneer", serves: 2, ingredients: ["200 g paneer, cubed", "1 onion"], steps: ["Fry the onion.", "Add the paneer."], source: "https://example.com/palak?x=1" });
    expect(s?.text).toContain("Ingredients");
  });
  it("is named by the page when the selected part has no name of its own", () => {
    for (const text of ["Ingredients\n200 g paneer\n1 onion", "200 g paneer\n1 onion", "Serves 4\n- 200 g paneer\n- 1 onion"]) {
      const s = words(text, PAGE);
      expect(s?.fields.name, text).toBe("Palak paneer recipe"); expect(s?.fields.ingredients, text).toEqual(["200 g paneer", "1 onion"]);
    }
  });
  it("loses the marks of a quote, and keeps an address inside the text before the page's", () => {
    expect(words("> Toast\n> Ingredients\n> 2 slices bread\n> Source: https://example.org/toast", PAGE)?.fields).toMatchObject({ name: "Toast", ingredients: ["2 slices bread"], source: "https://example.org/toast" });
  });
  it("is only a name and an address when only a page came", () => {
    expect(readSent({ intent: "share.url", data: { url: "https://example.com/dal", title: "Dal – Good Kitchen", excerpt: "Grandmother made this" } })).toEqual({ fields: { name: "Dal", source: "https://example.com/dal" }, text: "" });
    expect(readSent({ intent: "share.url", data: { url: "https://example.com/dal", title: "example.com" } })).toEqual({ fields: { source: "https://example.com/dal" }, text: "" });
    expect(words("https://example.com/dal")).toEqual({ fields: { source: "https://example.com/dal" }, text: "" });
  });
  it("is nothing when it cannot be used", () => {
    for (const p of [undefined, null, {}, { intent: "share.text" }, { intent: "share.text", data: { text: " > " } }, { intent: "share.text", data: { text: 5 } }, { intent: "share.url", data: { url: "javascript:alert(1)" } }, { intent: "share.url", data: { url: "file:///etc" } }, { intent: "other", data: { text: "x", url: "https://example.com" } }]) expect(readSent(p), JSON.stringify(p)).toBeNull();
    expect(words("Dal", { url: "javascript:alert(1)" })?.fields.source).toBeUndefined();
    expect(words("x".repeat(200_000))?.text).toHaveLength(60_000);
    expect(nameFromTitle("x".repeat(500))).toHaveLength(120);
  });
});

describe("as a note", () => {
  it("writes the days that have something, and the things still to buy as boxes", () => {
    const day = (date: string, weekday: string, meals: object[]) => ({ date, weekday, when: "", meals });
    const week = { from: "2026-12-24", to: "2026-12-30", today: "2026-12-24", days: [day("2026-12-24", "Thursday", [{ name: "Dal", servings: 4 }, { name: "Leftovers", servings: null }]), day("2026-12-25", "Friday", []), day("2026-12-26", "Saturday", [{ name: "Toast", servings: 1 }])] };
    expect(weekNote(week as unknown as WeekOut)).toBe("Dinners, 24 to 30 December\n\n- Thursday 24 December: Dal (for 4), Leftovers\n- Saturday 26 December: Toast (for 1)");
    const shared = { ...week, days: week.days.map((d) => ({ ...d, meals: d.meals.map((m) => ({ ...m, cooks: { text: "You cook", people: [{ id: "u1", name: "Asha" }], mine: true, ready: "19:30" } })) })) };
    expect(weekNote(shared as unknown as WeekOut)).toMatch(/Dal \(for 4; Asha cooks, ready about 7:30\sPM\), /);
    // As a message it says whose week it is, and stays plain text.
    expect(weekText(week as unknown as WeekOut)).toBe("Dinners, 24 to 30 December\n\nThursday 24 December: Dal (for 4), Leftovers\nSaturday 26 December: Toast (for 1)");
    expect(weekText(shared as unknown as WeekOut, "Flat 4").split("\n")[0]).toBe("Dinners in Flat 4, 24 to 30 December");
    const list = { groups: [{ id: "veg", name: "Vegetables", items: [{ name: "Onions", amount: "2", ticked: false }, { name: "Leeks", amount: "", ticked: true }] }, { id: "x", name: "Dairy", items: [{ name: "Milk", amount: "", ticked: true }] }] };
    expect(listNote(list as unknown as ListOut, "2026-12-24")).toBe("Shopping list, 24 December\n\nVegetables\n\n- [ ] Onions, 2");
  });
});
