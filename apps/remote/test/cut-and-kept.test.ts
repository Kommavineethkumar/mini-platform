// Words cut to a length, and the joiners inside words and emoji.
import { describe, expect, it } from "vitest";
import { keepCall } from "../src/keep";
import { SAY_TEXT_MAX, cleanLine, toCaptureWire } from "../src/sayland";
import { cleanText, oneLine } from "../src/tophone";
import { plain as status } from "../src/runcard";
import { app, snapshot } from "./fixtures";

/** Half an emoji: the computer refuses a command that holds one, and the phone would try for ever. */
const halved = (s: string) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);

describe("a long line is never cut inside an emoji", () => {
  it("a thought for the computer", () => {
    for (let n = 0; n < 4; n++) {
      const line = cleanLine(`${"a".repeat(SAY_TEXT_MAX - 4 + n)}😀😀😀😀`);
      expect(halved(line)).toBe(false);
      expect(line.length).toBeLessThanOrEqual(SAY_TEXT_MAX);
      expect(line.endsWith("…")).toBe(true);
      expect(halved(toCaptureWire({ id: "x", line, room: null, roomName: "", to: "notes", at: 1, state: "waiting" }).line)).toBe(false);
    }
  });

  it("an event's title", () => {
    const s = snapshot({ apps: [app({ id: "dev.mini.schedule", name: "Schedule", actions: [{ id: "schedule.event.create.v1", title: "Add", sideEffect: "local", handler: "worker" }] })] });
    for (let n = 0; n < 3; n++) {
      const call = keepCall("event", `${"a".repeat(117 + n)}😀😀😀😀`, Date.now(), s, { day: "2026-03-01", time: "10:00" });
      expect("input" in call && halved(String(call.input.title))).toBe(false);
    }
  });
});

describe("a joiner stays in the word or the emoji it holds together", () => {
  const family = "👩‍💻 fix the laptop", persian = "می‌خواهم";
  it("in a thought, a title and a text", () => {
    expect(cleanLine(family)).toBe(family);
    expect(oneLine(family, 120)).toBe(family);
    expect(cleanLine(persian)).toBe(persian);
    expect(oneLine(persian, 120)).toBe(persian);
    expect(cleanText(persian).text).toBe(persian);
    expect(status(family, 60)).toBe(family);
    expect(oneLine("\u200d \u200c", 120)).toBe("");
  });
  it("what hides or turns words still goes", () => {
    expect(cleanLine("a\u200bb\u202ec\u2066d")).toBe("a b c d");
    expect(oneLine("a\u200eb\ufeffc", 120)).toBe("a b c");
    expect(cleanText("a\u202eb\u200bc").text).toBe("abc");
  });
});
