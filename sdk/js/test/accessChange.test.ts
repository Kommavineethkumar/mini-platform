// What it can touch (labs; CONTRACT § 5 "Told when its access changes"): when the person revokes one of an app's areas on the
// map, or puts one back, the shell sends `command access.changed {lost, back}`. The SDK answers it by itself for every app
// (`{told: true}`) and fires `mini.on("access")` with capability ids only; malformed args answer `{told: false}`, and an
// app's own handler wins.
import { describe, expect, it } from "vitest";
import { ACCESS_MAX, accessChange, parseAccessAnswer, parseAccessChange } from "@mini/types/accessChange";
import { ACCESS_CHANGED, hearAccess, type AccessChange } from "../src";
import { readyMini, tick } from "./harness";

describe("the change's check (shared with the shell)", () => {
  it("keeps well-formed ids once each and drops an id named on both sides", () => {
    expect(parseAccessChange({ lost: ["host.pty", "host.pty", "net.fetch", "", "two words", 4], back: ["net.fetch", "vault"] }))
      .toEqual({ lost: ["host.pty"], back: ["vault"] });
    expect(parseAccessChange({ lost: ["host.pty"], back: ["host.pty"] })).toBeUndefined();
    expect(parseAccessChange({ lost: [] })).toBeUndefined();
    expect(parseAccessChange(["host.pty"])).toBeUndefined();
    expect(parseAccessChange(null)).toBeUndefined();
    const many = Array.from({ length: ACCESS_MAX + 10 }, (_, i) => `cap.n${i}`);
    expect(accessChange(many, [])?.lost).toHaveLength(ACCESS_MAX);
    expect(parseAccessAnswer({ told: true })).toEqual({ told: true });
    expect(parseAccessAnswer({ error: { code: "not_found" } })).toEqual({ told: false });
    expect(parseAccessAnswer(undefined)).toEqual({ told: false });
  });

  it("hears only a change that checks out", () => {
    const heard: AccessChange[] = [];
    expect(hearAccess({ lost: ["host.pty"] }, (c) => heard.push(c))).toEqual({ told: true });
    expect(hearAccess({ lost: "host.pty" }, (c) => heard.push(c))).toEqual({ told: false });
    expect(heard).toEqual([{ lost: ["host.pty"], back: [] }]);
  });
});

describe("the SDK answers access.changed by itself", () => {
  const results = (fromApp: { type?: string; re?: string; output?: unknown; error?: { code?: string } }[]) =>
    fromApp.filter((m) => m.type === "commandResult").map((m) => [m.re, m.output ?? null, m.error?.code ?? null]);

  it("tells the app's listeners and answers told", async () => {
    const { mini, shell } = await readyMini();
    const heard: AccessChange[] = [];
    mini.on("access", (c) => { heard.push(c); });
    shell.send({ type: "command", name: ACCESS_CHANGED, args: { lost: ["host.pty"], back: ["net.fetch"] }, id: "a1" });
    shell.send({ type: "command", name: ACCESS_CHANGED, args: { lost: 3 }, id: "a2" });
    for (let i = 0; i < 20 && results(shell.fromApp).length < 2; i++) await new Promise((r) => setTimeout(r, 20));
    expect(heard).toEqual([{ lost: ["host.pty"], back: ["net.fetch"] }]);
    expect(results(shell.fromApp)).toEqual([["a1", { told: true }, null], ["a2", { told: false }, null]]);
  });

  it("an app's own handler answers instead", async () => {
    const { mini, shell } = await readyMini();
    const heard: unknown[] = [];
    mini.on("access", (c) => { heard.push(c); });
    mini.handle(ACCESS_CHANGED, () => ({ told: true, mine: true }));
    shell.send({ type: "command", name: ACCESS_CHANGED, args: { lost: ["host.pty"] }, id: "b1" });
    for (let i = 0; i < 20 && !results(shell.fromApp).length; i++) await tick();
    expect(results(shell.fromApp)).toEqual([["b1", { told: true, mine: true }, null]]);
    expect(heard).toEqual([]);
  });
});
