// What an app may use of other apps, said by app and by what it does, never as a list of ids.
import { describe, expect, it } from "vitest";
import { actionWords, namedActions, plainWords, touchAreas } from "../common/touchMap";

describe("actions of other apps, in words", () => {
  it("names the app and what each action does", () => {
    expect(actionWords(["agent.ask.v1"])).toBe("Use only this action of other apps: Agent (ask)");
    expect(actionWords(["spending.add.v1", "spending.linked.update.v1", "teamboard.create.v1"])).toBe("Use only these actions of other apps: Spending (add, linked update) and Board (create)");
  });

  it("says any app for an action that is not held to one", () => {
    expect(actionWords(["*.kept.list.v1", "files.*"])).toBe("Use only these actions of other apps: any app (kept list) and Files (any)");
  });

  it("names every app even when the actions are many", () => {
    const ids = ["notes", "files", "teamboard", "people", "recipes", "agent", "browser", "notes"].map((a, i) => `${a}.do${i}.v1`);
    expect(actionWords(ids)).toBe("Use only 8 actions of other apps: Notes (2), Files (1), Board (1), People (1), Recipes (1), Agent (1) and Browser (1)");
  });

  it("is what the map says, with the exact ids kept for the tip; without a list it may use any action", () => {
    const areas = touchAreas([{ id: "actions.invoke", on: true, constraints: { actions: ["spending.add.v1"] } }]);
    expect(plainWords(areas, "review", "Bills").map((l) => l.text)).toEqual(["Bills could use only this action of other apps: Spending (add)."]);
    expect(areas.flatMap((a) => a.tiles).find((t) => t.id === "actions.invoke")?.actions).toEqual(["spending.add.v1"]);
    expect(namedActions({ id: "actions.invoke" })).toEqual([]);
    expect(plainWords(touchAreas([{ id: "actions.invoke", on: true }]), "review", "Bills")[0]?.text).toContain("actions that other apps offer");
  });
});
