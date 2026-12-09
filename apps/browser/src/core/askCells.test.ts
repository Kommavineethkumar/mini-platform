// Labs, Ask from where it asked, round twenty: the words of the card's four cells (core/askCells.ts).
import { describe, expect, it } from "vitest";
import { ASK_WHERE_UNKNOWN, askCostCell, askUndoCell, askWhatCell } from "./askCells";

describe("What", () => {
  it("names the permission and the asking host", () => {
    expect(askWhatCell({ permission: "geolocation" }, "maps.example.com")).toBe("Location for maps.example.com");
    expect(askWhatCell({ permission: "notifications" }, "huddle.example")).toBe("Notifications for huddle.example");
  });
  it("names every permission one request covers, once each", () => {
    expect(askWhatCell({ permission: "camera", includes: ["camera", "microphone"] }, "ads.example")).toBe("Camera and microphone for ads.example");
    expect(askWhatCell({ permission: "screen", includes: ["screen", "display-capture", "microphone"] }, "a.example")).toBe("Screen sharing and microphone for a.example");
  });
  it("quotes a permission it has no words for, readable and short", () => {
    expect(askWhatCell({ permission: "idle-detection" }, "a.example")).toBe("“idle detection” for a.example");
    expect(askWhatCell({ permission: "x".repeat(90) }, "a.example")).toBe(`“${"x".repeat(40)}” for a.example`);
  });
});

describe("Cost", () => {
  it("says what the asking site gets, naming it", () => {
    expect(askCostCell({ permission: "camera" }, "meet.example.com")).toBe("meet.example.com sees live video from your camera while the page uses it.");
    expect(askCostCell({ permission: "notifications" }, "huddle.example")).toBe("huddle.example can show you alerts, also while this tab is in the background.");
  });
  it("gives one sentence per permission, without repeats", () => {
    expect(askCostCell({ permission: "camera", includes: ["camera", "microphone"] }, "ads.example"))
      .toBe("ads.example sees live video from your camera while the page uses it. ads.example hears your microphone while the page uses it.");
    expect(askCostCell({ permission: "screen", includes: ["screen", "display-capture"] }, "a.example")).toBe("a.example sees the screen or window you pick next.");
  });
  it("says plainly when it can't describe the permission", () => {
    expect(askCostCell({ permission: "idle_detection" }, "a.example")).toBe("a.example gets access to “idle detection”.");
  });
});

describe("Where and Undo", () => {
  it("says so when the page could not tell which part asked", () => {
    expect(ASK_WHERE_UNKNOWN).toBe("This tab. Mini couldn't tell which part of the page asked.");
  });
  it("is honest about each yes: once can't be taken back, a task's yes ends with the site or the run", () => {
    expect(askUndoCell("example.com", false)).toBe("Allow once can't be taken back, and the site asks again next time. “For this task” lasts while this tab stays on example.com; Stop in site information ends it sooner.");
    expect(askUndoCell("example.com", true)).toContain("stays on example.com and this task runs;");
  });
  it("uses no em dash", () => {
    const all = [askWhatCell({ permission: "camera" }, "a"), askCostCell({ permission: "camera" }, "a"), ASK_WHERE_UNKNOWN, askUndoCell("a", true)].join(" ");
    expect(all).not.toMatch(/—/);
  });
});
