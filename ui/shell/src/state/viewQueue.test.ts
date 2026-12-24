// What is sent to a view reaches it in order and none is lost, whether its page is still starting or slow to take them.
import { beforeEach, describe, expect, it } from "vitest";
import { isSent, MOST_WAITING, notTaken, ViewQueue } from "./viewQueue";

const sent = (n: number) => ({ intent: "share.text", data: { n } });
const flush = () => new Promise((r) => setTimeout(r, 0));
let ready: boolean, got: unknown[], given: unknown[], answers: ((r: "taken" | "silent" | "closed") => void)[], q: ViewQueue;
beforeEach(() => {
  ready = false; got = []; given = []; answers = [];
  q = new ViewQueue({
    ready: () => ready, tell: (_id, p) => { got.push(p); }, given: (_id, p) => { given.push(p); },
    give: (_id, p) => { got.push(p); return new Promise((done) => { answers.push(done); }); },
  });
});
const answer = async (r: "taken" | "silent" | "closed" = "taken") => { answers.shift()?.(r); await flush(); };
/** The page says hello, gets its first params, and what waits follows. */
const starts = (latest: unknown = undefined) => { got.push(q.start("v", latest)); ready = true; q.next("v"); };

describe("what is sent to one view", () => {
  it("is given in order, each when the one before it was taken, when the page was still starting", async () => {
    q.opened("v", sent(1), true); q.hand("v", sent(2), true); q.hand("v", sent(3), true);
    starts(sent(3));
    expect(got).toEqual([sent(1), sent(2)]);
    await answer(); expect(got).toEqual([sent(1), sent(2), sent(3)]);
    await answer();
    expect(q.gone("v")).toBe(0);
  });
  it("waits its turn on a page that runs, and a place to go to stays behind it", async () => {
    ready = true;
    q.hand("v", sent(1), true); q.hand("v", sent(2), true); q.hand("v", { noteId: "a" }, false); q.hand("v", { noteId: "b" }, false);
    expect(got).toEqual([sent(1)]);
    await answer(); await answer(); await answer();
    expect(got).toEqual([sent(1), sent(2), { noteId: "b" }]); // of two places only the latest
    q.hand("v", { noteId: "c" }, false);
    expect(got.at(-1)).toEqual({ noteId: "c" });
    expect(answers).toEqual([]); // nothing waits for the answer to that one
  });
  it("starts a page nothing was sent to with the latest place", () => {
    q.opened("v", { noteId: "a" }, false); q.hand("v", { noteId: "b" }, false);
    starts({ noteId: "b" });
    expect(got).toEqual([{ noteId: "b" }]);
  });
  it("goes on when a view does not answer, and gives one again to the page after the one that went away with it", async () => {
    ready = true;
    q.hand("v", sent(1), true); q.hand("v", sent(2), true); q.hand("v", sent(3), true);
    await answer("silent"); expect(got).toEqual([sent(1), sent(2)]);
    ready = false; // a reload: the page that had the second one is gone
    starts(sent(3));
    expect(got).toEqual([sent(1), sent(2), sent(2), sent(3)]);
    await answer(); expect(got).toHaveLength(4); // the old page's answer moves nothing on
  });
  it("keeps at most so many, refuses the next, and says how many a closed view never took", () => {
    q.opened("v", sent(0), true);
    for (let n = 1; n < MOST_WAITING; n++) expect(q.hand("v", sent(n), true)).toBe(true);
    expect(q.hand("v", sent(99), true)).toBe(false);
    expect(q.gone("v")).toBe(MOST_WAITING);
    expect(q.gone("v")).toBe(0);
    expect([notTaken("Voice", 1), notTaken("Voice", 3)]).toEqual(["Voice was closed before it took what you sent. Send it again.", "Voice was closed before it took 3 things you sent. Send them again."]);
  });
  it("tells something sent from a place to show", () => {
    expect([isSent("dev.mini.voice", sent(1)), isSent("dev.mini.notes", { capture: { url: "https://a.example" } }), isSent("dev.mini.agent", { prompt: "Why?" })]).toEqual([true, true, true]);
    expect([isSent("dev.mini.notes", { noteId: "n" }), isSent("dev.mini.agent", { conversationId: "c" }), isSent("dev.mini.notes", undefined)]).toEqual([false, false, false]);
  });
});
