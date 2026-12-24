// The password a new Vault item is offered: long, of every kind of character, from the system's secure randomness and with no bias.
import { afterEach, expect, it, vi } from "vitest";
import { PASSWORD_LENGTH, PASSWORD_SETS, makePassword } from "./passwordMaker";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("has a small letter, a capital, a digit and a symbol every time, and is never the same twice", () => {
  const made = Array.from({ length: 300 }, () => makePassword());
  for (const p of made) {
    expect(p).toHaveLength(PASSWORD_LENGTH);
    for (const set of PASSWORD_SETS) expect([...p].some((c) => set.includes(c))).toBe(true);
    expect([...p].every((c) => PASSWORD_SETS.join("").includes(c))).toBe(true);
  }
  expect(new Set(made).size).toBe(300);
});

it("throws away a byte that would favour the first characters, and never uses Math.random", () => {
  const all = PASSWORD_SETS.join("");
  const limit = 256 - (256 % all.length);
  const guess = vi.spyOn(Math, "random");
  // Every other byte is one past the last whole multiple of the alphabet: used, it would come out as "a", "b", "c"…
  const good = [30, 60, 70, 5, 31, 61, 71, 6];
  let n = 0;
  vi.stubGlobal("crypto", { getRandomValues: (buf: Uint8Array) => { for (let i = 0; i < buf.length; i++) buf[i] = i % 2 ? limit + (i % (256 - limit)) : good[n++ % good.length] ?? 0; return buf; } });
  expect(makePassword(8)).toBe(good.map((i) => all.charAt(i)).join(""));
  expect(guess).not.toHaveBeenCalled();
});

it("makes nothing rather than a weak one", () => {
  expect(() => makePassword(4)).toThrow();
  vi.stubGlobal("crypto", { getRandomValues: () => { throw new Error("no randomness"); } });
  expect(() => makePassword()).toThrow("no randomness");
});
