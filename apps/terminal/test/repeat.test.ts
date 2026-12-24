// Labs: Run again when you save. When a command repeats, when it gives up, and what is never offered.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CmdEntry } from "../src/cmdLog";
import { MAX_AGE_MS, QUIET_MS, type RepeatDeps, Repeats, SETTLE_MS } from "../src/repeat";
import { countsAsSave, isAutomatic, mayRepeat, whyNot } from "../src/repeatRules";

describe("what may repeat", () => {
  it.each(["npm run typecheck", "npm test", "pnpm --filter shop test -- cart", "cargo build --release", "cargo test", "make check", "npx tsc --noEmit -p .", "FOO=1 pytest -q tests/push.test.py",
    "git status", "git -c color.ui=always diff --stat", "node scripts/check.mjs && npm run lint", "vitest run src/release/notes.test.ts", "curl localhost:3000/health", "go vet ./... 2>&1", "python main.py"])("%s", (c) => expect(mayRepeat(c)).toBe(true));
  it.each(["rm notes.txt", "rm -rf dist && npm run build", "git push", "git commit -am wip", "npm run build && git push --force", "sudo make install", "npm publish", "npm run deploy", "./deploy.sh", "bash scripts/deploy.sh staging", "python release.py",
    "npm run db:reset", "make deploy-prod", "ssh box uptime", "kubectl get pods", "terraform plan", "claude", "npx codex", "vim src/a.ts", "less out.txt", "watch ls", "npm run dev &", "a\nb", "docker system prune", "curl -X POST https://x.test", "dd if=a of=/dev/sda", "echo $(git push)", " "])("never: %s", (c) => expect(mayRepeat(c)).toBe(false));

  const entry = (over: Partial<CmdEntry> = {}) => ({ n: 1, command: "npm test", untold: null, cwd: "/w", running: false, exit: 1, startedAt: 1, endedAt: 2, ...over }) as CmdEntry;
  const now = { cwd: "/w", screen: false, agent: false };
  it("is offered for a command that ended by itself, here, and says why it is not otherwise", () => {
    expect(whyNot(entry(), now)).toBeNull();
    expect(whyNot(entry({ exit: 0 }), now)).toBeNull();
    expect(whyNot(null, now)).toMatch(/Run a command/);
    expect(whyNot(entry({ running: true }), now)).toMatch(/Run a command/);
    expect(whyNot(entry({ exit: 130 }), now)).toMatch(/Run a command/);
    expect(whyNot(entry({ command: null }), now)).toMatch(/did not keep/);
    expect(whyNot(entry({ command: "git push" }), now)).toMatch(/change or delete/);
    expect(whyNot(entry(), { ...now, screen: true })).toMatch(/keyboard/);
    expect(whyNot(entry(), { ...now, agent: true })).toMatch(/keyboard/);
    expect(whyNot(entry(), { ...now, cwd: "/w/src" })).toMatch(/another folder/);
  });
  it("does not take what a tool leaves behind for a save", () => {
    expect(countsAsSave(["cart.ts"])).toBe(true);
    expect(countsAsSave([".cart.ts.swp", "cart.ts"])).toBe(true);
    for (const n of [".git", "cart.ts~", "4913", "npm-debug.log", "tsconfig.tsbuildinfo", "node_modules", "dist", undefined]) expect(countsAsSave([n])).toBe(false);
  });
  it("knows a terminal's own answers from typing", () => {
    for (const s of ["\x1b[I", "\x1b[O", "\x1b[?1;2c", "\x1b[12;40R", "\x1b]11;rgb:ffff/ffff/ffff\x1b\\"]) expect(isAutomatic(s)).toBe(true);
    for (const s of ["a", "\r", "\x03", "\x1b[A", "\x1b[200~ls\x1b[201~", " "]) expect(isAutomatic(s)).toBe(false);
  });
});

describe("when it runs", () => {
  const ran: string[] = [], said: string[] = [];
  let ready = true, refuse: string | null = null, outcome: Awaited<ReturnType<RepeatDeps["outcome"]>>, desk: Repeats;
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    ran.length = said.length = 0; ready = true; refuse = null; outcome = { words: "Passed", kind: "ok" };
    desk = new Repeats({ ready: () => ready, run: (_, c) => { if (refuse) return refuse; ran.push(c); return null; }, outcome: async () => outcome, changed: () => {}, say: (t) => said.push(t) });
    desk.start("one", "npm test", "/w");
  });
  afterEach(() => { desk.close(); vi.useRealTimers(); });
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const run = async (ms = 100) => { desk.began("one"); await wait(ms); desk.ended("one", 0); await wait(0); };

  it("runs nothing at the press, and once after several files saved together", async () => {
    await wait(5000);
    expect(ran).toEqual([]);
    desk.saved(); await wait(QUIET_MS - 50); desk.saved(); desk.touched("one"); await wait(QUIET_MS - 50);
    expect(ran).toEqual([]);
    await wait(60);
    expect(ran).toEqual(["npm test"]);
    await run();
    expect(desk.get("one")).toMatchObject({ running: false, times: 1, outcome: { words: "Passed" } });
    await wait(60_000);
    expect(ran).toHaveLength(1);
  });
  it("lets a run finish, then runs once more however often was saved meanwhile", async () => {
    desk.saved(); await wait(QUIET_MS); desk.began("one");
    desk.saved(); await wait(3000); desk.saved(); await wait(3000);
    expect(ran).toHaveLength(1);
    desk.ended("one", 2); await wait(QUIET_MS);
    expect(ran).toHaveLength(2);
    await run(); await wait(10_000);
    expect(ran).toHaveLength(2);
  });
  it("does not follow the files the command itself writes", async () => {
    desk.saved(); await wait(QUIET_MS);
    desk.touched("one"); desk.began("one"); desk.touched("one"); desk.ended("one", 0);
    desk.touched("one"); await wait(SETTLE_MS - 100); desk.touched("one"); await wait(5000);
    expect(ran).toHaveLength(1);
    desk.touched("one"); await wait(QUIET_MS);
    expect(ran).toHaveLength(2);
  });
  it("a save in the Editor counts right after a run", async () => {
    desk.saved(); await wait(QUIET_MS); await run();
    desk.saved(); await wait(QUIET_MS);
    expect(ran).toHaveLength(2);
  });
  it("stops with a line when files change by themselves again and again", async () => {
    for (let i = 0; i < 14; i++) { desk.touched("one"); await wait(QUIET_MS); if (!desk.get("one")) break; await run(); await wait(SETTLE_MS); }
    expect(ran).toHaveLength(10);
    expect(desk.get("one")).toBeUndefined();
    expect(said).toEqual([expect.stringMatching(/^npm test no longer runs when you save, because it ran 10 times in a minute/)]);
  });
  it("saves in the Editor are never taken for that: they wait their turn", async () => {
    for (let i = 0; i < 14; i++) { desk.saved(); await wait(QUIET_MS); if (ran.length === i + 1) await run(); await wait(1000); }
    expect(ran).toHaveLength(10);
    expect(desk.get("one")).toBeDefined();
    await wait(60_000 - 14 * 1400);
    expect(ran).toHaveLength(11);
    expect(said).toEqual([]);
  });
  it("stops when something is typed or run there, the folder changes, or it could not run", async () => {
    desk.typed("two"); expect(desk.get("one")).toBeDefined();
    desk.moved("one", "/w"); expect(desk.get("one")).toBeDefined();
    desk.typed("one"); expect(desk.get("one")).toBeUndefined();
    desk.start("one", "npm test", "/w"); desk.began("one"); expect(desk.get("one")).toBeUndefined();
    desk.start("one", "npm test", "/w"); desk.moved("one", "/w/src"); expect(desk.get("one")).toBeUndefined();
    desk.start("one", "npm test", "/w"); refuse = "Something is already typed at the prompt"; desk.saved(); await wait(QUIET_MS); expect(desk.get("one")).toBeUndefined();
    expect(said).toHaveLength(4);
    expect(said[3]).toBe("npm test no longer runs when you save, because it could not run: something is already typed at the prompt");
    desk.saved(); await wait(5000);
    expect(ran).toEqual([]);
  });
  it("Stop drops a run that was waiting, and says nothing", async () => {
    desk.saved(); desk.stop("one"); await wait(5000);
    expect(ran).toEqual([]); expect(said).toEqual([]);
  });
  it("waits a moment for a prompt that is still being drawn", async () => {
    ready = false; desk.saved(); await wait(QUIET_MS + 300);
    expect(ran).toEqual([]);
    ready = true; await wait(300);
    expect(ran).toHaveLength(1);
  });
  it("gives up when the terminal never starts it, and after 8 hours", async () => {
    desk.saved(); await wait(QUIET_MS + 5000);
    expect(desk.get("one")).toBeUndefined();
    desk.start("one", "npm test", "/w"); await wait(MAX_AGE_MS);
    expect(desk.get("one")).toBeUndefined();
    expect(said[1]).toMatch(/after 8 hours$/);
  });
});

it("both manifests name the same link, so the shell lets it through", () => {
  const m = (app: string) => JSON.parse(readFileSync(new URL(`../../${app}/manifest.json`, import.meta.url), "utf8")) as { provides?: { id: string; version: string }[]; consumes?: { id: string; range: string; optional?: boolean }[] };
  expect(m("editor").provides).toContainEqual({ id: "editor.saved", version: "1.0.0" });
  expect(m("terminal").consumes).toContainEqual({ id: "editor.saved", range: "^1.0.0", optional: true });
});
