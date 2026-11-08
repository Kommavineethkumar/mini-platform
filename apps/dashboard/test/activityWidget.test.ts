import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import { activityWidget } from "../src/core/activityWidget";

const row = (id: string, summary: string, result = "ok") => ({ id, at: 1000, kind: "action", summary, result, actor: { kind: "user" } });

describe("the Recent activity widget (AK8)", () => {
  it("shows the latest rows of the log, newest first as the host sent them, and marks them private", () => {
    const w = activityWidget({ items: [row("a", "dev.mini.notes: Created a note"), row("b", "Agent finished", "error")] }, 5, 9);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => [i.id, i.title, i.icon])).toEqual([["a", "Created a note", "history"], ["b", "Agent finished", "warn"]]);
    expect(w.items!.every((i) => i.private === true)).toBe(true);
  });
  it("says so when nothing has happened, and honours the limit", () => {
    expect(activityWidget([], 5).kind).toBe("empty");
    expect(activityWidget(Array.from({ length: 9 }, (_, i) => row(String(i), "x")), 3).items).toHaveLength(3);
  });
  it("is declared for the sidebar only and ships a valid preview", () => {
    const w = manifest.widgets[0]!;
    expect(w.placements).toEqual(["sidebar"]);
    expect(checkWidgetData(w.preview)).toBeNull();
  });
});
