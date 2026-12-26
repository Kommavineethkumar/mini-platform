import { describe, expect, it } from "vitest";
import { CommandHistory, HISTORY_LIMIT, HistoryFeed, isSecretLine, isSecretPrompt } from "../src/history";

describe("isSecretLine", () => {
  it("flags secret assignments, flags, headers and URL credentials", () => {
    for (const l of ["GITHUB_TOKEN=x", "export AWS_SECRET_ACCESS_KEY=abc", "db_password=1", "API_KEY = z", "mysql --password hunter2", "cli --token=abc", "x --api-key k", "curl -H 'Authorization: Basic abc'", "curl -H 'x: Bearer abc'", "git clone https://me:pw@github.com/a/b"]) expect(isSecretLine(l), l).toBe(true);
  });
  it("leaves ordinary commands alone", () => {
    for (const l of ["ls -la", "git push origin main", "echo token", "cat tokens.txt", "curl https://github.com/a/b", "git clone git@github.com:a/b"]) expect(isSecretLine(l), l).toBe(false);
  });
});

describe("isSecretPrompt", () => {
  it("recognises echo-off prompts", () => {
    for (const l of ["Password:", "[sudo] password for v:  ", "Enter passphrase for key '/a/b':", "Verification code:", "PIN: ", "Token:"]) expect(isSecretPrompt(l), l).toBe(true);
    for (const l of ["$ ls", "Password ok", "user@host:~$"]) expect(isSecretPrompt(l), l).toBe(false);
  });
});

describe("CommandHistory", () => {
  it("keeps newest first and moves duplicates up", () => {
    const h = new CommandHistory();
    for (const l of ["a", " b ", "c", "a"]) h.add(l);
    expect(h.list()).toEqual(["a", "c", "b"]);
  });
  it("ignores empty, long, multi-line and secret lines", () => {
    const h = new CommandHistory();
    for (const l of ["", "  ", "x".repeat(2001), "a\nb", "TOKEN=1"]) h.add(l);
    expect(h.list()).toEqual([]);
    h.add("x".repeat(2000));
    expect(h.list()).toHaveLength(1);
  });
  it("caps at the limit, dropping the oldest", () => {
    const h = new CommandHistory();
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) h.add(`cmd ${i}`);
    expect(h.list()).toHaveLength(HISTORY_LIMIT);
    expect(h.list()[0]).toBe(`cmd ${HISTORY_LIMIT + 4}`);
    expect(h.list().includes("cmd 0")).toBe(false);
  });
  it("searches case-insensitively with every term", () => {
    const h = new CommandHistory();
    for (const l of ["git push origin", "git status", "ls Git"]) h.add(l);
    expect(h.search("GIT  push")).toEqual(["git push origin"]);
    expect(h.search("git")).toEqual(["ls Git", "git status", "git push origin"]);
    expect(h.search("")).toEqual(h.list());
  });
  it("clears", () => { const h = new CommandHistory(); h.add("a"); h.clear(); expect(h.list()).toEqual([]); });
});

describe("HistoryFeed", () => {
  it("keeps typed lines, but not one typed with a leading space", () => {
    const h = new CommandHistory();
    const feed = new HistoryFeed(h);
    expect(feed.typed("ls -la", "s1", false)).toBe(true);
    expect(feed.typed(" export SECRET_THING=1", "s1", false)).toBe(false);
    expect(feed.typed("\tgit push", "s1", true)).toBe(false);
    expect(h.list()).toEqual(["ls -la"]);
  });
  it("takes a reporting shell's commands instead of its prompt's keystrokes", () => {
    const h = new CommandHistory();
    const feed = new HistoryFeed(h);
    // Before the shell has reported anything, keystrokes are the only source.
    expect(feed.typed("git sta", "s1", true)).toBe(true);
    expect(feed.finished("s1", "git status")).toBe(true);
    // Now the shell's word counts at its prompt: the half-typed line completed with Tab is not added again.
    expect(feed.typed("cargo te", "s1", true)).toBe(false);
    expect(feed.finished("s1", "cargo test")).toBe(true);
    // Inside a program it runs (ssh, a REPL), keystrokes still count; another session is not affected.
    expect(feed.typed("uptime", "s1", false)).toBe(true);
    expect(feed.typed("make", "s2", true)).toBe(true);
    expect(h.list()).toEqual(["make", "uptime", "cargo test", "git status", "git sta"]);
  });
  it("keeps nothing the shell's history left out, and still filters secrets", () => {
    const h = new CommandHistory();
    const feed = new HistoryFeed(h);
    expect(feed.finished("s1", null)).toBe(false);
    expect(feed.finished("s1", undefined)).toBe(false);
    expect(feed.finished("s1", 42)).toBe(false);
    expect(feed.finished("s1", "curl -H 'Authorization: Bearer abc' x")).toBe(false);
    // The session still counts as reporting: its prompt's keystrokes are not used.
    expect(feed.typed("echo hidden", "s1", true)).toBe(false);
    expect(h.list()).toEqual([]);
    feed.forget("s1");
    expect(feed.typed("echo again", "s1", true)).toBe(true);
  });
});

it("takes one line out and keeps the rest", () => {
  const h = new CommandHistory();
  for (const l of ["a", "b", "c"]) h.add(l);
  expect([h.remove("b"), h.remove("b"), h.list()]).toEqual([true, false, ["c", "a"]]);
});
