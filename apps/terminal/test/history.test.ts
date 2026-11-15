import { describe, expect, it } from "vitest";
import { CommandHistory, HISTORY_LIMIT, isSecretLine, isSecretPrompt } from "../src/history";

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
