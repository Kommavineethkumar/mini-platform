// What is taken out of a run that leaves the Agent (core/redact-run.ts): a password is found by where it is given away, not by
// how it looks, and is then gone everywhere.
import { describe, expect, it } from "vitest";
import { runMarkdown } from "../src/core/chat-export";
import { HIDDEN, hider, linesHidden, redactRun, secretsIn } from "../src/core/redact-run";
import type { Run } from "../src/core/types";

describe("a password that is an ordinary word", () => {
  it.each([
    ["my password is sunshine", "sunshine"], ["The password for the shop is sunshine.", "sunshine"], ["Wifi password: bluehouse, ask Sam", "bluehouse"], ["password → 'correct horse battery'", "correct horse battery"],
    ["PIN: 4321", "4321"], ["**Password:** tulips", "tulips"], ['{ "pass": 1, "passcode": "tulips"', "tulips"], ["the door code is 7788#", "7788#"], ["use the password sunshine42 there", "sunshine42"], ["Passwort ist sonnenschein", "sonnenschein"], ["La contraseña es solecito.", "solecito"],
    ["Le mot de passe est soleil", "soleil"], ["passcode was “moonlight”", "moonlight"], ["пароль: солнышко", "солнышко"], ["パスワード：ひまわりです", "ひまわりです"], ["the alarm code to the office is now 9911", "9911"],
  ])("is found in “%s”", (said, secret) => {
    expect(secretsIn(said)).toEqual([secret]);
    expect(redactRun(said)).not.toContain(secret);
  });

  it.each(["The password is required.", "Your password was changed yesterday", "password is not set", "Enter your password to go on", "Forgot your password?", "The passwords are different", "Pin the note to the board", "a pin on the map is missing", "spinning: yes", "The password is too short"])("is not seen in “%s”", (said) => {
    expect(secretsIn(said)).toEqual([]);
  });

  it("is gone from every other place in the run once it is known", () => {
    const run = [
      { text: "Log in to the shop, my password is Sunshine" }, { input: { ref: "e4", text: "sunshine" } }, { output: "Typed sunshine into the box. Sunshine! It worked." },
      { url: "https://shop.example/in?p=sunshine&next=1" }, { json: JSON.stringify({ typed: "sunshine", page: "Offers" }) },
    ];
    const text = JSON.stringify(redactRun(run));
    expect(text.toLowerCase()).not.toContain("sunshine");
    expect(text).toContain("Offers");
    expect(text).toContain("next=1");
    expect(redactRun("Sunshines are flowers", ["sunshine"])).toBe("Sunshines are flowers");
  });

  it("is found in a page's password box, a labelled pair and a field with another name", () => {
    const page = '- textbox "Email" [ref=e3]\n- textbox "Password" [ref=e4]\n- button "Sign in" [ref=e5]';
    expect(secretsIn([{ output: page }, { input: { ref: "e3", text: "sam" } }, { input: { ref: "e4", text: "marigold" } }])).toEqual(["marigold"]);
    expect(secretsIn([{ input: { ref: "e4", text: "marigold" } }, { output: page }])).toEqual(["marigold"]);
    expect(secretsIn({ fields: [{ label: "Wi-Fi password", value: "bluehouse" }, { label: "Network", value: "Home" }] })).toEqual(["bluehouse"]);
    expect(redactRun({ pwd: "tulip", doorCode: "1234", inputTokens: 900, totalTokens: 1200, spin: "left" })).toEqual({ pwd: HIDDEN, doorCode: HIDDEN, inputTokens: 900, totalTokens: 1200, spin: "left" });
  });

  it("is hidden in a long output without a line moving", () => {
    const text = '{\n  "password": "marigold",\n  "note": "try marigold twice"\n}\n\nend';
    expect(linesHidden(text)).toBe(`{\n  "password": ${HIDDEN},\n  "note": "try ${HIDDEN} twice"\n}\n\nend`);
  });

  it("does not empty the file for a word that says nothing", () => {
    const v = [{ label: "Password", type: "password", value: "true" }, { text: "It is true that the password is missing" }];
    expect(secretsIn(v)).toEqual([]);
  });
});

describe("people's contact details in a file", () => {
  it("are swapped for made-up ones, the same one each time", () => {
    const h = hider({ contacts: true });
    expect(h.value(["Mail priya@corp.test and sam.lee@corp.test", { to: "Priya@corp.test" }])).toEqual(["Mail person1@example.com and person2@example.com", { to: "person1@example.com" }]);
    expect(h.value("Call +49 170 1234567 or (415) 555-2671")).toBe("Call +1 555 0101 or +1 555 0102");
    expect(h.value({ phone: "01701234567", birthday: "1990-04-02", postcode: "SW1A 1AA" })).toEqual({ phone: "+1 555 0101", birthday: HIDDEN, postcode: HIDDEN });
    expect(h.value("/Users/priya/notes/a.md and C:\\Users\\sam\\b.txt")).toBe("/Users/someone/notes/a.md and C:\\Users\\someone\\b.txt");
    expect(h.swapped()).toBe(6);
  });

  it("leaves dates, times, ids, versions and amounts alone", () => {
    const v = "2026-12-24 14:20, order 48213, build 1.93.0, 1766600000000, ₹9,000, 192.168.0.12, note_102, 12-14 March, a@b";
    expect(hider({ contacts: true }).value(v)).toBe(v);
  });

  it("takes out the words the person names, as whole words, and changes nothing it is given", () => {
    const v = { text: "Lunch with Priya at Maple Street. Priyanka comes too." };
    expect(hider({ words: ["priya", "Maple Street"] }).value(v)).toEqual({ text: `Lunch with ${HIDDEN} at ${HIDDEN}. Priyanka comes too.` });
    expect(v.text).toContain("Priya at");
  });
});

it("takes a private key out of a text line by line, with as many lines as before", () => {
  const of = (word: string) => `-----${word} PRIVATE ${"KEY"}-----`, row = "a1B2c3D4e5F6g7H8".repeat(4);
  expect(linesHidden(["one", of("BEGIN"), row, row, of("END"), "six"].join("\n")).split("\n")).toEqual(["one", HIDDEN, "", "", "", "six"]);
  expect(linesHidden(["one", of("BEGIN"), row, "two words"].join("\n")).split("\n")).toEqual(["one", HIDDEN, "", "two words"]);
  expect(JSON.stringify(redactRun({ output: [of("BEGIN"), row, row].join("\n") }))).not.toContain(row);
});

it("a run saved as Markdown says why it failed without the key the answer repeated", () => {
  const key = `gl${"pat-"}${"a1B2c3D4".repeat(3)}`;
  const md = runMarkdown({ title: "Run", status: "error", mode: "ask", startedAt: 0, steps: [], segments: [], error: `The server refused ${key}` } as unknown as Run);
  expect(md).toContain("The server refused [redacted]");
  expect(md).not.toContain(key);
});
