import { describe, expect, it } from "vitest";
import { copyFor, tailStart, tailWords } from "../src/core/copy";
import { face, initial, isOpen, reduce, type Event } from "../src/core/session";
import type { Session } from "../src/core/types";

const run = (events: Event[], from: Session = initial()) => events.reduce(reduce, from);
const err = { kind: "other" as const, message: "boom" };

describe("session reducer", () => {
  it("starts off, closed", () => {
    expect(initial().phase).toBe("off");
    expect(isOpen(initial())).toBe(false);
    expect(face(initial())).toBe("off");
  });

  it("opens once: a second open is not a second session", () => {
    const a = reduce(initial(), { type: "open", source: "shortcut" });
    expect(a).toMatchObject({ phase: "starting", source: "shortcut", n: 1 });
    expect(reduce(a, { type: "open", source: "button" })).toBe(a);
  });

  it("walks listening -> thinking -> answering -> off", () => {
    let s = run([{ type: "open", source: "button" }, { type: "listening", engine: "server", mode: "toggle" }]);
    expect(face(s)).toBe("listening");
    s = run([{ type: "interim", text: "open the" }, { type: "stopped" }], s);
    expect(face(s)).toBe("thinking");
    s = run([{ type: "heard", text: "open the inventory" }, { type: "agent", status: "running" }, { type: "answer", text: "Okay.", kind: "confirm" }], s);
    expect(s).toMatchObject({ phase: "answering", heard: "open the inventory", reply: "Okay.", agent: "running" });
    expect(run([{ type: "close" }], s)).toMatchObject({ phase: "off", n: 1, heard: "" });
  });

  it("a quick press switches hold to toggle", () => {
    const s = run([{ type: "open", source: "shortcut" }, { type: "listening", engine: "server", mode: "hold" }, { type: "toggle" }]);
    expect(s.mode).toBe("toggle");
  });

  it("ignores late events from a session that is over", () => {
    const off = initial();
    for (const e of [{ type: "listening", engine: "server", mode: "hold" }, { type: "interim", text: "x" }, { type: "stopped" }, { type: "heard", text: "x" }, { type: "answer", text: "x", kind: "reply" }, { type: "fail", error: err }, { type: "mute" }, { type: "agent", status: "done" }] as Event[]) {
      expect(reduce(off, e)).toBe(off);
    }
  });

  it("muted is a face, not a phase: the session stays open", () => {
    let s = run([{ type: "open", source: "button" }, { type: "listening", engine: "server", mode: "toggle" }, { type: "mute" }]);
    expect(s).toMatchObject({ phase: "ready", muted: true });
    expect(face(s)).toBe("muted");
    expect(isOpen(s)).toBe(true);
    expect(reduce(s, { type: "listening", engine: "server", mode: "toggle" })).toBe(s); // muted: no recording
    s = reduce(s, { type: "unmute" });
    expect(face(s)).toBe("ready");
  });

  it("an error can be left by listening again, and a new open replaces it", () => {
    const e = run([{ type: "open", source: "button" }, { type: "fail", error: err }]);
    expect(face(e)).toBe("error");
    expect(run([{ type: "ready" }, { type: "listening", engine: "browser", mode: "toggle" }], e).phase).toBe("listening");
    expect(reduce(e, { type: "open", source: "shortcut" })).toMatchObject({ phase: "starting", n: 2, error: null });
  });

  it("talking over Mini starts a fresh turn", () => {
    const s = run([{ type: "open", source: "button" }, { type: "answer", text: "Hello", kind: "reply" }, { type: "listening", engine: "server", mode: "hold" }]);
    expect(s).toMatchObject({ phase: "listening", reply: "", heard: "" });
  });
});

describe("what the island says", () => {
  const sess = (e: Event[]) => run([{ type: "open", source: "x" }, ...e]);
  it("has words for every face", () => {
    const cases: [Event[], string][] = [
      [[], "Starting"],
      [[{ type: "ready" }], "Ready"],
      [[{ type: "ready" }, { type: "mute" }], "Muted"],
      [[{ type: "listening", engine: "server", mode: "toggle" }], "Listening"],
      [[{ type: "listening", engine: "server", mode: "toggle" }, { type: "stopped" }], "Thinking"],
      [[{ type: "answer", text: "Hi", kind: "confirm" }], "Sent"],
      [[{ type: "fail", error: err }], "Needs attention"],
    ];
    for (const [ev, status] of cases) { const s = sess(ev); expect(copyFor(s, face(s), "listen").status).toBe(status); }
  });
  it("shows live words, then what was heard", () => {
    let s = sess([{ type: "listening", engine: "browser", mode: "toggle" }, { type: "interim", text: "open the notes" }]);
    expect(copyFor(s, face(s), "listen")).toMatchObject({ text: "open the notes", soft: false });
    s = run([{ type: "stopped" }, { type: "heard", text: "Open the notes." }], s);
    expect(copyFor(s, face(s), "listen")).toMatchObject({ status: "Sending", text: "Open the notes." });
  });
  it("offers Try again, or Settings when the voice model is missing", () => {
    const a = sess([{ type: "fail", error: { kind: "no_speech", message: "x" } }]);
    expect(copyFor(a, face(a), "listen").action).toEqual({ id: "retry", label: "Try again" });
    const b = sess([{ type: "fail", error: { kind: "setup", message: "x" } }]);
    expect(copyFor(b, face(b), "listen").action?.id).toBe("settings");
  });
  it("mute button says Unmute while muted", () => {
    const s = sess([{ type: "ready" }, { type: "mute" }]);
    expect(copyFor(s, face(s), "listen").muteLabel).toBe("Unmute");
  });
  it("keeps the tail of long words whole", () => {
    expect(tailWords("one two three four five", 12)).toBe("four five");
    expect(tailWords("short", 12)).toBe("short");
    const words = "one two three four five".split(" ");
    expect(words.slice(tailStart(words, 12))).toEqual(["four", "five"]);
    expect(tailStart(["extraordinarily"], 5)).toBe(0);
  });
});
