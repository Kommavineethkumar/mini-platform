import { describe, expect, it } from "vitest";
import { TAB_LINK_PARAM, TAB_LINK_PATTERN, outsideTabOf } from "./outsideTab";

const tab = (id: string, o: Partial<{ private: boolean; agent: boolean; snoozedUntil: number | null }> = {}) =>
  ({ id, private: false, agent: false, snoozedUntil: null, ...o });
const TABS = [tab("t_open"), tab("t_private", { private: true }), tab("t_agent", { agent: true }), tab("t_snoozed", { snoozedUntil: 9_999_999_999_999 })];

describe("a tab named by a link from outside Mini", () => {
  it("without_a_tab_param_it_is_not_a_link_hand_off", () => {
    expect(outsideTabOf({}, TABS)).toBeNull();
    expect(outsideTabOf({ tabId: "t_open" }, TABS)).toBeNull();
    expect(outsideTabOf({ url: "https://example.com" }, TABS)).toBeNull();
  });

  it("an_open_personal_tab_becomes_a_plain_tabId_hand_off", () => {
    expect(outsideTabOf({ tab: "t_open" }, TABS)).toEqual({ ok: true, params: { tabId: "t_open" } });
  });

  it("every_other_param_is_dropped", () => {
    const r = outsideTabOf({ tab: "t_open", moveTab: true, adoptFrom: "t_x", routedTo: "w1", url: "https://example.com", popElement: "a", fresh: true }, TABS);
    expect(r).toEqual({ ok: true, params: { tabId: "t_open" } });
    expect(Object.keys((r as { params: object }).params)).toEqual(["tabId"]);
  });

  it("a_missing_tab_says_it_is_closed", () => {
    expect(outsideTabOf({ tab: "t_gone" }, TABS)).toEqual({ ok: false, note: "That tab is closed.", next: "recent" });
  });

  it("a_private_tab_gets_the_same_answer_as_a_missing_one", () => {
    expect(outsideTabOf({ tab: "t_private" }, TABS)).toEqual(outsideTabOf({ tab: "t_gone" }, TABS));
  });

  it("an_agent_tab_and_a_snoozed_tab_are_refused_in_their_own_words", () => {
    expect(outsideTabOf({ tab: "t_agent" }, TABS)).toEqual({ ok: false, note: "Mini can't open that tab from a link." });
    expect(outsideTabOf({ tab: "t_snoozed" }, TABS)).toEqual({ ok: false, note: "That tab is snoozed." });
  });

  it("a_value_that_is_not_a_plain_id_is_refused", () => {
    for (const bad of [5, ["t_open"], "", "a".repeat(65), "a/b", "a b", null, { toString: () => "t_open" }]) {
      expect(outsideTabOf({ [TAB_LINK_PARAM]: bad }, TABS)).toEqual({ ok: false, note: "That link's tab is not something the Browser can open." });
    }
    expect(TAB_LINK_PATTERN.test("a".repeat(64))).toBe(true);
  });

  it("a_tab_that_leaves_the_list_between_calls_is_refused_not_thrown", () => {
    const live = [tab("t_open")];
    expect(outsideTabOf({ tab: "t_open" }, live)).toEqual({ ok: true, params: { tabId: "t_open" } });
    live.length = 0;
    expect(() => outsideTabOf({ tab: "t_open" }, live)).not.toThrow();
    expect(outsideTabOf({ tab: "t_open" }, live)).toEqual({ ok: false, note: "That tab is closed.", next: "recent" });
  });
});
