import { parseProjectDesk } from "@mini/kit/src/projectDesk";
import { describe, expect, it } from "vitest";
import { Desk, doing, moveShown, newsOf, openWords, readFronts, type Doing } from "../src/desk/model";
import { pane, panes, readTabs, reopenTab, split, type Tab } from "../src/layout";
import { toView, type SessionView } from "../src/sessions";

const tab = (key: string, o: { ids?: string[]; project?: string } = {}): Tab => {
  const [first = `${key}1`, second] = o.ids ?? [];
  return { key, name: "", layout: second ? split(pane(first), first, second, "row") : pane(first), focus: first, ...(o.project ? { project: o.project } : {}) };
};
const word = (here: string | null, ids: Record<string, string[]> = {}, o: { gone?: string; workspace?: string } = {}) => parseProjectDesk({
  workspace: o.workspace ?? "w", here, projects: [{ id: "shop", name: "Shop", color: "#0a84ff", folder: "shop", ids: ids.shop ?? [] }, { id: "trip", name: "Trip", color: "#ff9f0a", ids: ids.trip ?? [] }].filter((p) => p.id !== o.gone),
});
const keys = (tabs: Tab[]) => tabs.map((t) => t.key).join("");
const a = tab("a"), b = tab("b", { project: "shop" }), c = tab("c", { ids: ["c1", "c2"] }), d = tab("d", { project: "trip" }), e = tab("e", { project: "shop" });
const all = [a, b, c, d, e];

describe("which tabs a project shows", () => {
  it("those that carry it and those with a session put there by hand, and all of them outside projects", () => {
    const desk = new Desk(word("shop", { shop: ["c2", "d1"] }));
    expect(keys(desk.shown(all))).toBe("bcde"); // d is Trip's and was put in Shop too
    expect(keys(desk.elsewhere(all))).toBe("a");
    expect(desk.homes(d).map((p) => p.id)).toEqual(["shop", "trip"]);
    desk.hear(word("trip", { shop: ["d1"] }));
    expect(keys(desk.shown(all))).toBe("d");
    desk.hear(word(null));
    expect(desk.shown(all)).toBe(all);
    expect(desk.elsewhere(all)).toEqual([]);
    desk.hear(null);
    expect(desk.shown(all)).toBe(all);
    expect(desk.homes(b)).toEqual([]);
  });
  it("a project that is gone shows its tabs with the others, and has them again when it comes back", () => {
    const desk = new Desk(word(null, {}, { gone: "shop" }));
    expect(desk.home(b)).toBeNull();
    expect(desk.stay([{ ...b, focus: "x" }], [b])[0]?.project).toBe("shop");
    desk.hear(word("shop"));
    expect(keys(desk.shown(all))).toBe("be");
  });
  it("does not listen to another workspace's word", () => {
    const desk = new Desk(word("shop"), () => "w");
    expect(desk.hear(word("trip", {}, { workspace: "other" }))).toBe(false);
    expect(desk.here?.id).toBe("shop");
    expect(desk.hear(null)).toBe(true);
    expect(new Desk(word("shop", {}, { workspace: "other" }), () => "w").here).toBeNull();
  });
});

describe("the tab in front on each desk", () => {
  it("is kept for each, and one asked for that does not show waits in front where it does", () => {
    const desk = new Desk(word(null));
    let front = desk.front(all, "a", null);
    desk.hear(word("shop"));
    front = desk.turn(all, front);
    expect(front).toBe("b"); // nothing was in front there yet: its first
    front = desk.front(all, "e", front);
    expect(desk.front(all, "d", front)).toBe("e");
    desk.hear(word("trip"));
    front = desk.front(all, desk.turn(all, front), front);
    expect(front).toBe("d");
    desk.hear(word("shop"));
    expect(desk.turn(all, front)).toBe("e");
    desk.hear(word(null));
    expect(desk.turn(all, "e")).toBe("a");
  });
  it("is nothing in a project without tabs, and the next of its own when one goes", () => {
    const desk = new Desk(word("trip"));
    expect(desk.front([a, b], "a", "a")).toBeNull();
    expect(desk.turn([a, b], "a")).toBeNull();
    desk.hear(word("shop"));
    expect(desk.after(all, all.filter((t) => t !== b), "b")).toBe("e");
    expect(desk.after(all, all.filter((t) => t !== e), "e")).toBe("b");
    expect(desk.after([a, b], [a], "b")).toBeNull();
  });
  it("with the switch off, is what it always was: the one asked for, else the first", () => {
    const desk = new Desk();
    expect([desk.front(all, "c", "a"), desk.front(all, "gone", "a"), desk.front(all, null, "a"), desk.front([], "a", "a")]).toEqual(["c", "a", "a", null]);
  });
});

describe("the row of tabs in a project", () => {
  it("is put in order among itself, and the hidden ones stay where they are", () => {
    const desk = new Desk(word("shop", { shop: ["c1"] })), shown = desk.shown(all); // b c e
    expect(keys(moveShown(all, shown, 0, 2))).toBe("acedb");
    expect(keys(moveShown(all, shown, 2, 0))).toBe("aebdc");
    expect(moveShown(all, all, 0, 4)).toHaveLength(5);
    expect(keys(moveShown(all, all, 0, 4))).toBe("bcdea");
  });
  it("a new tab is of the project it was asked for in, also when the person has gone elsewhere since", () => {
    const desk = new Desk(word(null)), fresh = tab("n");
    expect(desk.took([...all, fresh], "n1", word("shop")?.here ?? null, all).at(-1)?.project).toBe("shop");
    expect(desk.took([...all, fresh], "n1", null, all).at(-1)).toBe(fresh);
  });
  it("a tab that is there by one session stays when that one is replaced or closed", () => {
    const desk = new Desk(word("shop", { shop: ["c1"] }));
    expect(desk.stay([{ ...c, layout: pane("c2"), focus: "c2" }], all)[0]?.project).toBe("shop");
    expect(desk.took([{ ...c, layout: split(pane("n1"), "n1", "c2", "row") }], "n1", null, all)[0]?.project).toBe("shop");
    expect(desk.signed(c).project).toBe("shop");
    expect(desk.signed(a)).toBe(a);
  });
});

describe("what is stored", () => {
  it("is every tab, with the front outside projects where an older version looks for it", () => {
    const desk = new Desk(word(null));
    desk.front(all, "a", null);
    expect(desk.kept(all, "a")).toEqual({ active: "a" });
    desk.hear(word("shop"));
    desk.front(all, desk.turn(all, "a"), "a");
    const kept = JSON.parse(JSON.stringify({ tabs: all, ...desk.kept(all, "b") }));
    expect(kept).toMatchObject({ active: "a", fronts: { shop: "b" } });
    expect(readTabs(kept.tabs)).toEqual(all);
    // As a version without projects reads it: the same tabs, and the one in front there.
    const older = readTabs(kept.tabs.map(({ project: _, ...t }: Tab) => t));
    expect(older.map((t) => [t.key, panes(t.layout)])).toEqual(all.map((t) => [t.key, panes(t.layout)]));
    // Opened again in the project, and outside it.
    expect(new Desk(word("shop")).load(all, kept.active, kept.fronts)).toBe("b");
    expect(new Desk(null).load(all, kept.active, kept.fronts)).toBe("a");
  });
  it("leaves out what does not read", () => {
    expect(readTabs([{ ...a, project: 3 }, { ...b, project: "x".repeat(201) }, e]).map((t) => t.project)).toEqual([undefined, undefined, "shop"]);
    for (const bad of [null, [], "x", 3]) expect(readFronts(bad)).toEqual([]);
    expect(readFronts({ shop: "b", trip: 4, "": "z" })).toEqual([["shop", "b"]]);
  });
  it("a closed tab comes back to its project", () => {
    expect(reopenTab({ tab: b, at: 0, places: {} }).tab.project).toBe("shop");
    expect(reopenTab({ tab: a, at: 0, places: {} }).tab).not.toHaveProperty("project");
  });
});

describe("what the terminals elsewhere are doing", () => {
  const v = (id: string, o: Record<string, unknown> = {}): SessionView => toView({ id, status: "running", cwd: "/w", ...o } as never);
  const agent = (status: string) => ({ agent: { id: "claude", label: "Claude Code", status, since: 1 } });
  it("is the most urgent of a tab's sessions, in the words the list of sessions has", () => {
    const say = (...s: SessionView[]) => doing(c, s);
    expect(say(v("c1"), v("c2", { commandRunning: true }))).toEqual({ state: "busy", words: "Pane 2 · Running a command" });
    expect(say(v("c1", agent("waiting")), v("c2", { lastExitCode: 1 })).state).toBe("waiting");
    expect(doing(a, [v("a1", { foreground: { name: "vim" } })])).toEqual({ state: "busy", words: "Running vim" });
    expect(doing(a, [v("a1", { lastExitCode: 2 })])).toEqual({ state: "failed", words: "Last command failed" });
    expect(doing(a, [])).toEqual({ state: "ended", words: "Session ended" });
  });
  it("is said the most urgent first, and quiet ones are only counted", () => {
    const states: Doing[] = ["idle", "busy", "failed", "waiting", "busy", "ended"];
    expect(newsOf(states).map((n) => n.text)).toEqual(["1 needs you", "1 failed", "2 running"]);
    expect(newsOf(["idle", "ended"])).toEqual([]);
    expect([openWords([]), openWords(["idle"]), openWords(["idle", "busy"])]).toEqual(["", "1 terminal", "2 terminals, 1 running"]);
  });
});
