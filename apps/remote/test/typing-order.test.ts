// Typing into a terminal from the phone: every key is a request of its own, and requests may overtake each other on the way.
import { expect, it } from "vitest";
import { INPUT_MAX, TerminalError, createTerminalView, viewMessage, type TerminalLink, type ViewState } from "../src/terminalview";

function shell(typed: (data: string, n: number) => Promise<void>) {
  const got: string[] = [], states: ViewState[] = [];
  let end = () => {};
  const link: TerminalLink = {
    ask: async () => ({ attachId: "a1", write: true }),
    open: async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: hello\ndata: {"write":true}\n\n')); end = () => c.close(); } })),
    input: async (_id, data) => {
      if (new TextEncoder().encode(data).length > INPUT_MAX) throw new TerminalError("error", "That is too much at once.", 400);
      const n = got.length;
      await typed(data, n);
      got.push(data);
    },
    resize: async () => {}, cancel: async () => {},
  };
  const view = createTerminalView(link, { state: (s) => states.push(s), output: () => {} });
  const over = view.run("t1", true);
  return { got, states, view, over: () => { end(); return over; } };
}
const live = () => new Promise((r) => setTimeout(r, 10));

it("keys arrive in the order they were pressed, however long one of them takes", async () => {
  // The first is held up on the way.
  const s = shell((data) => new Promise((r) => setTimeout(r, data === "l" ? 30 : 0)));
  await live();
  await Promise.all(["l", "s", " ", "-", "a", "\r"].map((k) => s.view.send(k)));
  expect(s.got.join("")).toBe("ls -a\r");
  await s.over();
});

it("a long paste goes in parts the computer takes, whole and in order", async () => {
  const s = shell(async () => {}), text = `${"echo नमस्ते 😀; ".repeat(900)}\r`;
  await live();
  expect(await s.view.send(text)).toBe(true);
  expect(s.got.length).toBeGreaterThan(1);
  expect(s.got.join("")).toBe(text);
  await s.over();
});

it("a key that did not get through is said, and what was typed behind it does not run without it", async () => {
  let broken = true;
  const s = shell(async () => { if (broken) throw new TypeError("Failed to fetch"); });
  await live();
  const first = s.view.send("rm notes.txt"), second = s.view.send("\r");
  expect([await first, await second]).toEqual([false, false]);
  expect(viewMessage(s.states.at(-1)!)).toMatch(/did not reach your computer/);
  broken = false;
  expect(await s.view.send("x")).toBe(true);
  expect(s.got).toEqual(["x"]);
  expect(viewMessage(s.states.at(-1)!)).toBe("");
  await s.over();
});
