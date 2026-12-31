// @vitest-environment happy-dom
// A phone whose connection breaks off, comes back late or belongs to a Mini that is no longer there: nothing done twice, nothing said
// to be undone that may have been done, and a next step that works. The computer and the relay here answer as the real ones do
// (crates/mini-host/src/remote.rs, crates/mini-portal/src/relay_commands.rs).
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOST_MS, createLinkSource, type LinkEnv } from "../src/client";
import { pairProblem } from "../src/model";
import { snapshot } from "./fixtures";

afterEach(() => { vi.useRealTimers(); });
const cut = () => new TypeError("Load failed");
const refusal = (status: number, code: string, message: string) => new Response(JSON.stringify({ error: { code, message } }), { status });
interface Command { op: string; commandId: string; deadline: number }

/** What answers the phone. `slow`: how far its clock is ahead of the phone's. `on`: what happens to the next commands, in turn. */
function other(o: { via: "relay" | "direct"; ahead?: number; hash?: string; held?: boolean; pair?: () => Response }) {
  const done = new Map<string, unknown>(), ran: Command[] = [], on: ("answer lost" | "never came" | "off" | (() => Response))[] = [];
  let off = false;
  const now = () => Date.now() + (o.ahead ?? 0);
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { date: new Date(now()).toUTCString() } });
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (off) throw cut();
    if (url.endsWith("/pair")) return o.pair?.() ?? ok({ clientToken: "t2", deviceId: "d2" });
    if (!url.endsWith("/command")) return ok({ snapshot: snapshot() });
    const cmd = JSON.parse(String(init?.body)) as Command, next = on.shift();
    if (next === "never came") throw cut();
    if (next === "off") { off = true; throw cut(); }
    if (typeof next === "function") return next();
    if (cmd.deadline <= now()) return refusal(504, "request_expired", "Command deadline elapsed.");
    // Only the relay knows a command that it was told of before.
    const known = o.via === "relay" ? done.get(cmd.commandId) : undefined;
    if (known) return ok(known);
    ran.push(cmd);
    const result = { ok: true, status: "ok", output: { n: ran.length } };
    done.set(cmd.commandId, result);
    if (next === "answer lost") throw cut();
    return ok(result);
  });
  const heard: [string, string | undefined][] = [];
  let held = o.held === false ? null : JSON.stringify({ clientToken: "held", deviceId: "d1" });
  const env: LinkEnv = { fetch, location: { pathname: "/remote/rs_1", search: "", hash: o.hash ?? "" }, history: { replaceState: () => {} }, storage: [{ getItem: () => held, setItem: () => {}, removeItem: () => { held = null; } }] };
  const source = createLinkSource({ sessionId: "rs_1", apiBase: "/s/rs_1", via: o.via }, env, { backoffMs: 1000 });
  const stop = source.start({ snapshot: () => {}, state: (s, why) => { heard.push([s, why]); } });
  const press = () => source.send({ op: "set_dnd", enabled: true });
  return { fetch, on, ran, heard, source, stop, press, turn: (v: boolean) => { off = v; } };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("the connection breaks off in the middle of an answer", () => {
  it("over a relay what was done is said to be done, and it is done once", async () => {
    const t = other({ via: "relay" });
    await settle();
    t.on.push("answer lost");
    expect(await t.press()).toMatchObject({ ok: true, output: { n: 1 } });
    expect(t.ran).toHaveLength(1);
    t.stop();
  });

  it("over a relay one that never got there goes once more, by itself", async () => {
    const t = other({ via: "relay" });
    await settle();
    t.on.push("never came");
    expect((await t.press()).ok).toBe(true);
    expect(t.ran).toHaveLength(1);
    t.stop();
  });

  it("over a direct link the computer may have done it, so the phone does not say that it was not reached", async () => {
    const t = other({ via: "direct" });
    await settle();
    t.on.push("answer lost");
    expect((await t.press()).error).toEqual({ code: "timeout", message: "The connection broke off before your computer answered. It may have done it, so look there before you try again." });
    expect(t.ran).toHaveLength(1);
    t.on.push("off");
    expect((await t.press()).error?.message).toMatch(/^Can't reach your computer\./);
    t.stop();
  });

  it("one that a relay gave up on may have been done; one for a computer that is away was not", async () => {
    const t = other({ via: "relay" });
    await settle();
    const open = /did not answer in time\. It may still have done it/;
    t.on.push(() => refusal(504, "timeout", "Your desktop Mini did not respond in time."));
    expect((await t.press()).error?.message).toMatch(open);
    t.on.push("never came", () => new Response(JSON.stringify({ ok: false, lifecycle: "expired", error: { code: "timeout", message: "The caller disconnected or its deadline elapsed. This command may already have started." } })));
    expect((await t.press()).error?.message).toMatch(open);
    t.on.push("never came", () => new Response(JSON.stringify({ ok: true, commandId: "c", lifecycle: "accepted" })));
    expect(await t.press()).toMatchObject({ ok: false, error: { message: expect.stringMatching(open) } });
    t.on.push(() => refusal(504, "timeout", "Your desktop is offline. Reconnect Mini before sending commands."));
    expect((await t.press()).error?.message).toMatch(/^Can't reach your computer\./);
    t.on.push(() => refusal(504, "request_expired", "Command deadline elapsed."));
    expect((await t.press()).error?.message).toBe("It reached your computer too late, so nothing was done. Try again.");
    t.stop();
  });
});

it("a phone whose clock is some minutes behind or ahead can still press things", async () => {
  for (const minutes of [-7, 7]) {
    const t = other({ via: "direct", ahead: minutes * 60_000 });
    await settle();
    expect(await t.press()).toMatchObject({ ok: true });
    t.stop();
  }
});

describe("the way back in", () => {
  it("a code that ran out says so, not that the computer has a problem", async () => {
    const t = other({ via: "direct", held: false, hash: "#pair=OLD-CODE", pair: () => refusal(504, "request_expired", "This pairing code has expired. Rotate the code on your desktop.") });
    await settle();
    expect(t.heard.at(-1)).toEqual(["unpaired", "This code has run out. On your computer, choose Get a new code, then enter that one."]);
    t.stop();
  });

  it("a page from before sharing was started again says to scan, since no code works on it", async () => {
    const t = other({ via: "direct", held: false, hash: "#pair=NEW-CODE", pair: () => refusal(404, "not_found", "This remote session is not active.") });
    await settle();
    expect(t.heard.at(-1)?.[1]).toMatch(/scan the code there/);
    t.stop();
  });

  it("says what to do about wrong codes, and keeps what it does not know as it was said", () => {
    const why = (code: string, message: string, status = 409) => pairProblem(Object.assign(new Error(message), { status, code }));
    expect(why("forbidden", "That pairing code is not right.", 403)).toMatch(/^That code is not right\. Check it on your computer\./);
    expect(why("conflict", "Too many failed pairing attempts. Rotate the pairing code on your desktop.")).toMatch(/Get a new code/);
    expect(why("conflict", "Device limit reached. Disconnect a device first.")).toMatch(/^Too many phones are connected\./);
    expect(why("forbidden", "Your team allows no phones.", 403)).toBe("Your team allows no phones.");
  });

  it("a computer that stays away: after a minute the phone says what to do when Mini was restarted, and it goes on by itself when it is back", async () => {
    vi.useFakeTimers();
    const t = other({ via: "direct" });
    await vi.advanceTimersByTimeAsync(10);
    t.turn(true);
    void t.press();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.heard.at(-1)?.[0]).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(LOST_MS);
    expect(t.heard.at(-1)).toEqual(["offline", expect.stringMatching(/If Mini was closed or restarted there, choose Connect a phone and scan the new code/)]);
    t.turn(false);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(t.heard.at(-1)?.[0]).toBe("live");
    t.stop();
  });

  it("a session that ended while the phone slept says so in plain words", async () => {
    const t = other({ via: "direct" });
    await settle();
    t.fetch.mockImplementationOnce(async () => refusal(404, "not_found", "This remote session is not active."));
    await t.source.refresh();
    expect(t.heard.at(-1)).toEqual(["unpaired", expect.stringMatching(/^Sharing has ended on your computer\. .*scan the code/)]);
    t.stop();
    // Its own time was over, or it was taken off the list there, and a press is the first to find out.
    const p = other({ via: "direct" });
    await settle();
    p.on.push(() => refusal(401, "unauthenticated", "This paired device was disconnected or expired."));
    await p.press();
    expect(p.heard.at(-1)).toEqual(["unpaired", "This phone was disconnected from Mini, or its time was over. Enter a new code to connect again."]);
    p.stop();
  });
});
