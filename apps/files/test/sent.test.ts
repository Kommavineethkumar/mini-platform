// Words another app sent with "Send to…", as a file: its name, what is seen of it first, and that it is offered once.
import { describe, expect, it } from "vitest";
import { parseIntentBack } from "../../../sdk/js/src/intents";
import manifest from "../manifest.json";
import { shareProblem } from "../src/shelf/shelf";
import { bytesOf, CAN_OPEN_APPS, lookAtWords, nameFor, readDone, readWords, type SentWords, withDone } from "../src/shelf/sent";

const send = (data: unknown, from: unknown = "dev.mini.notes") => readWords({ intent: "share.text", data, from }, "pane", parseIntentBack);
const ok = (data: unknown, from?: unknown) => send(data, from) as SentWords;

it("is offered as Share with your team, and shows a way back exactly when Files may open other apps", () => {
  expect(manifest.intents).toContainEqual({ intent: "share.text", title: "Share with your team", view: "main" });
  expect(CAN_OPEN_APPS).toBe(manifest.capabilities.some((c) => c.id === "shell.views"));
});

describe("the name", () => {
  it.each([
    ["Launch plan", "Launch plan.md"], ["10:30 a/b?", "10-30 a-b.md"], ["Notes for v1.2", "Notes for v1.2.md"], ["data.CSV", "data.CSV"], ["  .env", "env.md"],
    ["../../etc/passwd", "etc-passwd.md"], ["invoice\u202efdp.exe", "invoice fdp.exe.md"], ["a\nb", "a b.md"], ["漢字の計画", "漢字の計画.md"], ["Done...", "Done.md"], ["", ""], ["...", ""], [" / ", ""],
  ])("makes %j into %j", (typed, name) => {
    expect(nameFor(typed)).toBe(name);
    if (name) { expect(nameFor(name)).toBe(name); expect(shareProblem(name)).toBeUndefined(); }
  });
  it("is never too long, and never ends in half an emoji", () => {
    const name = nameFor("😀".repeat(500));
    expect(name.length).toBeLessThanOrEqual(84);
    expect(new TextDecoder().decode(new TextEncoder().encode(name))).toBe(name);
  });
  it("comes from the title, else from the first words, without Markdown's marks", () => {
    expect(ok({ text: "x", title: "Plan" }).name).toBe("Plan.md");
    expect(ok({ text: "\n---\n## **Why** we moved\nbody" }).name).toBe("Why we moved.md");
    expect(ok({ text: "- [ ] call my_friend" }).name).toBe("call my_friend.md");
    expect(ok({ text: "!!!" }).name).toBe("Shared words.md");
    expect(ok({ text: "word ".repeat(30) }).name).toBe(`${"word ".repeat(12).trim()}.md`);
  });
});

describe("what was sent", () => {
  it("is read field by field, whoever sent it", () => {
    expect(ok({ text: "a\r\nb\u0000\u2028c\n", title: "T", back: { view: "main", params: { noteId: "1" }, app: "evil" } })).toEqual({
      id: expect.stringMatching(/^s[0-9a-z]+$/), from: "dev.mini.notes", app: "Notes", name: "T.md", text: "a\nb\nc", back: { view: "main", params: { noteId: "1" } },
    });
    expect(ok({ text: "a", back: { view: 3 } }).back).toBeUndefined();
    // Without a sender the host named, there is no app to go back to.
    expect(readWords({ intent: "share.text", data: { text: "a", back: { view: "main", params: {} } } }, "p", parseIntentBack)).not.toHaveProperty("back");
    expect(ok({ text: "a" }, "com.other.app").app).toBeUndefined();
  });
  it("is nothing for anything else, and says when it holds no words", () => {
    expect(readWords({ intent: "show.file", data: { path: "a" } }, "p", parseIntentBack)).toBeNull();
    expect(readWords(null, "p", parseIntentBack)).toBeNull();
    expect(send({ text: " \n" })).toEqual({ empty: true, app: "Notes" });
    expect(send("x")).toEqual({ empty: true, app: "Notes" });
    expect(send({ text: { length: 5 } })).toEqual({ empty: true, app: "Notes" });
  });
  it("goes whole into the file, however long", () => {
    const text = `${"long line ".repeat(60_000)}end`;
    expect(new TextDecoder().decode(bytesOf(ok({ text }).text))).toBe(`${text}\n`);
  });
});

it("shows the first lines, then all, and says what is left out", () => {
  const text = Array.from({ length: 30 }, (_, i) => `${i}`).join("\n");
  expect(lookAtWords("one", false)).toEqual({ text: "one", lines: 1, more: false, cut: false });
  expect(lookAtWords(text, false)).toMatchObject({ lines: 30, more: true, cut: false });
  expect(lookAtWords(text, true)).toEqual({ text, lines: 30, more: false, cut: false });
  expect(lookAtWords("x".repeat(200_000), true)).toMatchObject({ more: false, cut: true });
});

it("remembers the last ones the person dealt with", () => {
  let kept: unknown = "broken";
  for (let i = 0; i < 40; i++) kept = withDone(kept, `s${i}`);
  expect(readDone(kept)).toHaveLength(30);
  expect(withDone(["a", "b"], "a")).toEqual(["b", "a"]);
  expect(readDone([1, null, "x".repeat(50), "ok"])).toEqual(["ok"]);
});
