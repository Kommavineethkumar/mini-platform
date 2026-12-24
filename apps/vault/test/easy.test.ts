import { expect, it } from "vitest";
import { generatePassphrase, generatePassword } from "../src/core";
import { easyBecause, fromOldWords, OLD_WORDS } from "../src/easy";

it("knows a passphrase Vault made from its old short list, in every form it made them", () => {
  expect(OLD_WORDS.size).toBe(71);
  expect(fromOldWords("amber-moss-river-pine-sky-tide")).toBe(true);
  expect(fromOldWords("Amber-Moss-River-Pine-Sky-Tide-4")).toBe(true);
  expect(fromOldWords(" amber-moss-river ")).toBe(true);
  expect(easyBecause("amber-moss-river-pine-sky-tide")).toMatch(/the 71 an earlier Vault picked from/);
});

it("does not call others one: a word off the list, a single word, or ten of them", () => {
  expect(fromOldWords("amber-moss-river-zebra-sky-tide")).toBe(false);
  expect(fromOldWords("amber")).toBe(false);
  expect(fromOldWords(Array(10).fill("amber").join("-"))).toBe(false);
  expect(fromOldWords("")).toBe(false);
});

it.each([
  ["abc123", "it is short"], ["abababab", "it repeats itself"], ["12345678", "its keys follow one another"], ["qwertyuiop", "its keys follow one another"], ["87654321", "its keys follow one another"],
  ["19850412", "it is only numbers"], ["P@ssw0rd2024!", "it is a common word with little added"], ["Summer2026", "it is a common word with little added"],
  ["Netflix2024", "it is made from the site or your name there"], ["ana.martins77", "it is made from the site or your name there"],
])("says why %s is easy to guess", (password, why) => {
  expect(easyBecause(password, { name: "TV", site: "https://www.netflix.com/login", username: "ana.martins@example.com" })).toBe(why);
});

it("says nothing about what the generator makes, a long sentence, or an empty field", () => {
  for (let i = 0; i < 200; i++) {
    expect(easyBecause(generatePassword(12, ["lower", "upper", "digits", "symbols"]))).toBeNull();
    expect(easyBecause(generatePassphrase(6))).toBeNull();
  }
  expect(easyBecause("the summer we went to lisbon")).toBeNull();
  expect(easyBecause("")).toBeNull();
});

it("never repeats the password in its answer", () => {
  for (const password of ["amber-moss-river", "Summer2026", "aaaaaaaa", "xk2"]) expect(easyBecause(password)).not.toContain(password);
});
