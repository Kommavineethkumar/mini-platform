// @vitest-environment happy-dom
// Flow TAB-05, "Make a stack…": which tabs it offers, what the menu says, and the name it starts with.
import { afterEach, describe, expect, it } from "vitest";
import { MAKE_STACK_MAX, askFor, cleanStackName, clearPicked, defaultStackName, madeStack, madeWords, pickedRows, pickedTabs, stackChoices, stackMenuLabel, togglePicked } from "./makeStack";
import { keyOf, type SbEntry } from "./sidebarModel";

const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/x`, ...extra });
const a = tab("a"), b = tab("b", { url: "https://www.a.example/y" }), c = tab("c");
const others: SbEntry[] = [
  tab("pin", { pinned: true }), tab("priv", { private: true }), tab("grp", { group: { id: "g1", title: "Mine" } }), tab("ag", { state: { agent: true } }),
  { appId: "notes", id: "n", kind: "item", title: "A note" },
];
const list: SbEntry[] = [a, b, c, ...others];
const keys = (es: readonly SbEntry[]) => es.map((e) => e.id);
afterEach(() => clearPicked());

describe("Make a stack", () => {
  it("offers only the Browser tabs a group may take", () => {
    expect(stackMenuLabel(a, list, new Set())).toBe("Make a stack…");
    for (const e of others) expect(stackMenuLabel(e, list, new Set())).toBeNull();
    expect(keys(stackChoices(list, { anchor: c, picked: [keyOf(c)] }))).toEqual(["c", "a", "b"]);
  });

  it("counts the picked tabs in the menu and starts the dialog with them, the pressed row first", () => {
    togglePicked(a); togglePicked(c); togglePicked(others[0] as SbEntry);
    const picked = pickedRows.value;
    expect(keys(pickedTabs(list, picked))).toEqual(["a", "c"]);
    expect(stackMenuLabel(c, list, picked)).toBe("Make a stack of 2 tabs…");
    // A row outside the picks stacks alone.
    expect(stackMenuLabel(b, list, picked)).toBe("Make a stack…");
    expect(askFor(b, list, picked).picked).toEqual([keyOf(b)]);
    const ask = askFor(c, list, picked);
    expect(ask.picked).toEqual([keyOf(a), keyOf(c)]);
    expect(keys(stackChoices(list, ask))).toEqual(["c", "a", "b"]);
    togglePicked(a);
    expect(pickedRows.value.has(keyOf(a))).toBe(false);
  });

  it("never starts with more tabs than a stack holds", () => {
    const many = Array.from({ length: MAKE_STACK_MAX + 4 }, (_, i) => tab(`t${i}`));
    for (const e of many) togglePicked(e);
    expect(askFor(many[0] as SbEntry, many, pickedRows.value).picked).toHaveLength(MAKE_STACK_MAX);
  });

  it("names it after the site its tabs share, else Stack N after the groups already there", () => {
    expect(defaultStackName([a, b], list)).toBe("a.example");
    expect(defaultStackName([a, c], list)).toBe("Stack 2");
    expect(defaultStackName([], [])).toBe("Stack 1");
    expect(cleanStackName("  Trip \n planning  ")).toBe("Trip planning");
    expect(cleanStackName("   ")).toBe("");
    expect(cleanStackName("x".repeat(80))).toHaveLength(60);
  });

  it("reads the Browser's answer strictly and says what it made", () => {
    expect(madeStack({ groupId: "g", ids: ["a", 3, "b"] })).toEqual({ groupId: "g", ids: ["a", "b"] });
    expect(madeStack({ groupId: "", ids: ["a"] })).toBeNull();
    expect(madeStack({ groupId: "g", ids: [] })).toBeNull();
    expect(madeStack(null)).toBeNull();
    expect(madeWords("Trip", 1)).toBe("Made the stack “Trip” with 1 tab.");
    expect(madeWords("Trip", 3)).toBe("Made the stack “Trip” with 3 tabs.");
  });
});
