// Copy as call from the Terminal's output (src/callOpen.ts): a selection that is one plain `mini call` line can be opened in
// Mini's bar, with a prompt before it left out and values that read as secrets sent as placeholders. Anything else offers nothing.
import { describe, expect, it, vi } from "vitest";
import { plainCallLine } from "../src/callType";
import { CALLS_OPEN, callLineIn, copyCallOn, hideSecrets, openInBar, openedNote, setCopyCall, watchCopyCall, wordsOf } from "../src/callOpen";

const LINE = `mini call notes.create.v1 '{"title":"Plan"}'`;

describe("the line in a selection", () => {
  it("takes one plain call line, with blank lines and a prompt around it left out", () => {
    expect(callLineIn(LINE)).toEqual({ line: LINE, hidden: 0 });
    expect(callLineIn(`\n  ${LINE}  \n\n`)).toEqual({ line: LINE, hidden: 0 });
    expect(callLineIn(`$ ${LINE}`)?.line).toBe(LINE);
    expect(callLineIn(`vinny@mac ~/code % ${LINE}`)?.line).toBe(LINE);
    expect(callLineIn(`~/code ❯ ${LINE}`)?.line).toBe(LINE);
    expect(callLineIn("mini call notes.list.v1")?.line).toBe("mini call notes.list.v1");
  });

  it("offers nothing for several lines, other commands, chains or text a shell would read as more", () => {
    expect(callLineIn(`${LINE}\n${LINE}`)).toBeNull();
    expect(callLineIn(`${LINE}\nrm -rf ~`)).toBeNull();
    expect(callLineIn(`${LINE}; rm -rf ~`)).toBeNull();
    expect(callLineIn(`${LINE} && curl x`)).toBeNull();
    expect(callLineIn(`mini call notes.create.v1 "$(cat key)"`)).toBeNull();
    expect(callLineIn("echo mini call notes.list.v1")).toBeNull();
    expect(callLineIn("git status")).toBeNull();
    expect(callLineIn("")).toBeNull();
    expect(callLineIn(`mini call x '${"a".repeat(17_000)}'`)).toBeNull();
  });

  it("reads quoted words the way a shell does", () => {
    expect(wordsOf(`mini call a.b.v1 '{"t":"it'\\''s"}' --no-wait`)).toEqual(["mini", "call", "a.b.v1", `{"t":"it's"}`, "--no-wait"]);
  });
});

describe("secrets never go to the bar", () => {
  it("turns a value that reads as a secret by its key or its shape into a placeholder, at any depth", () => {
    const o = callLineIn(`$ mini call mail.send.v1 '{"to":"a@b.c","password":"hunter2","auth":{"apiKey":"k"},"note":"ghp_abcdefghijklmnopqrstuvwxyz0123"}'`);
    expect(o?.hidden).toBe(3);
    expect(o?.line).toBe(`mini call mail.send.v1 '{"to":"a@b.c","password":"<password>","auth":"<auth>","note":"<note>"}'`);
    expect(o?.line).not.toMatch(/hunter2|ghp_/);
    expect(plainCallLine(o?.line)).toBe(o?.line);
    expect(openedNote(o ?? { line: "", hidden: 0 })).toBe("3 values looked like secrets, so Mini left them out of the line. Fill them in in the bar.");
  });

  it("keeps a line with nothing to hide exactly as selected, placeholders and options included", () => {
    const line = `mini call --as-agent ci notes.create.v1 '{"title":"<title>","password":"<password>"}' --no-wait`;
    expect(hideSecrets(line)).toEqual({ line, hidden: 0 });
    expect(openedNote({ line, hidden: 0 })).toBeNull();
    expect(openedNote({ line, hidden: 1 })).toBe("One value looked like a secret, so Mini left it out of the line. Fill it in in the bar.");
  });

  it("finds the input after options that take a value", () => {
    const o = hideSecrets(`mini call --profile work a.b.v1 '{"token":"abc"}'`);
    expect(o).toEqual({ line: `mini call --profile work a.b.v1 '{"token":"<token>"}'`, hidden: 1 });
  });
});

describe("opening it", () => {
  it("posts the one line to the shell as calls.open, and nothing for text that is not a plain line", () => {
    const target = { postMessage: vi.fn() };
    expect(openInBar({ line: LINE, hidden: 0 }, target)).toBe(true);
    expect(target.postMessage).toHaveBeenCalledExactlyOnceWith({ mini: 1, type: CALLS_OPEN, line: LINE }, "*");
    expect(openInBar({ line: `${LINE}; rm -rf ~`, hidden: 0 }, target)).toBe(false);
    expect(openInBar({ line: LINE, hidden: 0 }, null)).toBe(false);
    expect(target.postMessage).toHaveBeenCalledTimes(1);
  });

  it("hears the lab's state from the shell only", () => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const off = watchCopyCall({ on: (_ev, f) => { fn = f; return () => {}; } });
    fn?.({ name: "labs.copycall", args: { on: true } });
    expect(copyCallOn()).toBe(true);
    fn?.({ name: "labs.other", args: { on: false } });
    expect(copyCallOn()).toBe(true);
    fn?.({ name: "labs.copycall", args: { on: "yes" } });
    expect(copyCallOn()).toBe(false);
    off();
    setCopyCall(false);
  });
});
