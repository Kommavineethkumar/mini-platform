import { describe, expect, it } from "vitest";
import { cleanTarget, insteadLine, likeness, nearest, pickMatch, rankLocators } from "./locate";
import { hasCard, holdsCode, keepUrl, looksSecret, mustNotKeep, safeLine } from "./redact";
import { addMove, addStep, blankName, blanksUsed, callsRule, choicesFor, cleanStep, countSteps, editable, fillBlanks, isCallsRule, openUrl, stepFrom, stepLine, suggestCheck, withText, type Step } from "./steps";
import { addRun, blanksFor, fileName, fromFile, listedFrom, mayUseChecks, parseCheck, parsePicture, parseRuns, reportText, startHost, suggestName, toFile, valuesFor, type LastRun, type PageCheck } from "./store";
import type { Facts, Hit, Locator, Target } from "./wire";

const loc = (by: Locator["by"], value: string, more: Record<string, unknown> = {}): Locator => ({ by, value, of: 1, n: 0, ...(by === "role" ? { role: "button" } : {}), ...(by === "text" ? { tag: "button" } : {}), ...(by === "testid" ? { attr: "data-testid" } : {}), ...more }) as Locator;
const button = (name: string, locators: Locator[] = [loc("role", name), loc("css", "#form > button:nth-of-type(1)")]): Target => ({ role: "button", tag: "button", name, locators });
const field = (name: string): Target => ({ role: "textbox", tag: "input", name, locators: [loc("role", name, { role: "textbox" }), loc("label", name), loc("css", `#${name.toLowerCase()} > input`)] });
const facts = (name: string, more: Partial<Facts> = {}): Facts => ({ key: 1, name, role: "button", tag: "button", box: { x: 0, y: 0, w: 10, h: 10 }, ...more });
const none: Hit = { all: 0, seen: 0, at: null };
const hit = (at: Facts, seen = 1): Hit => ({ all: seen, seen, at });

/** The value, or a failed test. */
const sure = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };

describe("what may be kept", () => {
  it("an address loses its sign-in part and token-like values, and keeps the rest", () => {
    expect(keepUrl("https://ada:pw@shop.example/a?page=2&access_token=abc&session_id=1#top")).toBe("https://shop.example/a?page=2#top");
    expect(keepUrl("https://shop.example/#/settings/team")).toBe("https://shop.example/#/settings/team");
    expect(keepUrl("https://shop.example/cb#access_token=abc&state=1")).toBe("https://shop.example/cb");
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "mini://newtab", "", 7]) expect(keepUrl(bad)).toBeUndefined();
  });
  it("knows a card number however it is written, and leaves ordinary numbers alone", () => {
    for (const card of ["4242424242424242", "4242 4242 4242 4242", "4242-4242-4242-4242", "card 5555.5555.5555.4444 ok"]) expect(hasCard(card), card).toBe(true);
    for (const fine of ["2026-12-24", "+44 20 7946 0958", "1234567890123", "order 0000 0000 0000 0000"]) expect(hasCard(fine), fine).toBe(false);
  });
  it("knows a key, and leaves words, ids and addresses alone", () => {
    for (const key of ["sk-live_abcdefghijklmnop", "ghp_abcdefghijklmnopqrst1", "eyJhbGciOiJI.eyJzdWIiOiIx", "aB3xK9mQ2pL7vR4tY8wN1zC6dF5g"]) expect(looksSecret(key), key.slice(0, 6)).toBe(true);
    for (const fine of ["Create your account", "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e", "internationalisation-and-localisation", "ada@example.com"]) expect(looksSecret(fine), fine).toBe(false);
  });
  it("a console line keeps no query and no key", () => {
    expect(safeLine("GET https://api.example/v1/a?token=abc 500\n at x")).toBe("GET https://api.example/v1/a 500 at x");
    expect(safeLine("bad key sk-live_abcdefghijklmnop")).not.toContain("sk-live");
  });
});

describe("ways to find an element", () => {
  it("ranks unique ways first, then which-of-many, and the path last", () => {
    const all = [loc("css", "body > a"), loc("role", "Delete", { of: 3, n: 1 }), loc("id", "del"), loc("text", "Delete", { of: 3, n: 1 }), loc("testid", "delete-ada")];
    expect(rankLocators(all).map((l) => l.by)).toEqual(["testid", "id", "role", "text", "css"]);
  });
  it("drops what is not a way Mini writes, and what may not be kept", () => {
    const t = cleanTarget({ role: "button", tag: "button", name: "x", locators: [loc("css", "a{}</style>"), loc("testid", "a", { attr: "onclick" }), loc("role", "4242 4242 4242 4242"), loc("role", "Save", { of: 0 }), loc("role", "Save")] });
    expect(t?.locators).toEqual([loc("role", "Save")]);
    expect(cleanTarget({ role: "button", locators: [loc("role", "sk-live_abcdefghijklmnop")] })).toBeNull();
    expect(cleanTarget(null)).toBeNull();
  });
  it("trusts only the best way until the page has settled", () => {
    const t = button("Save");
    expect(pickMatch(t, [none, hit(facts("Save"))], false)).toEqual({ state: "missing" });
    expect(pickMatch(t, [none, hit(facts("Save"))], true)).toMatchObject({ state: "found", moved: true, renamed: false, via: { by: "css" } });
    expect(pickMatch(t, [hit(facts("Save")), none], false)).toMatchObject({ state: "found", moved: false });
  });
  it("never presses what merely stands in the same place under another name, and says what it is", () => {
    expect(pickMatch(button("Pay now"), [none, hit(facts("Delete account"))], true)).toEqual({ state: "missing", place: facts("Delete account") });
  });
  it("goes on by id when only the name changed, but not to another kind of element", () => {
    const t = button("Pay now", [loc("role", "Pay now"), loc("id", "pay"), loc("css", "#f > button")]);
    expect(pickMatch(t, [none, hit(facts("Pay £20")), none], true)).toMatchObject({ state: "found", moved: true, renamed: true, via: { by: "id" } });
    expect(pickMatch(t, [none, hit(facts("Pay £20", { role: "link", tag: "a" })), none], true)).toEqual({ state: "missing" });
  });
  it("tells hidden, and several alike, from missing", () => {
    expect(pickMatch(button("Save"), [{ all: 1, seen: 0, at: null }, none], true)).toEqual({ state: "hidden" });
    expect(pickMatch(button("Save"), [{ all: 2, seen: 2, at: null }, none], true)).toEqual({ state: "many", count: 2 });
  });
  it("names what was there instead, the likeliest first", () => {
    const near = nearest(button("Pay now"), [{ role: "link", name: "Home" }, { role: "button", name: "Pay £20" }, { role: "button", name: "Cancel" }]);
    expect(near.map((n) => n.name)).toEqual(["Pay £20"]);
    expect(insteadLine(near)).toBe("There is a button “Pay £20”.");
    expect(insteadLine([])).toBe("");
    expect(likeness("Sign in", "Sign in")).toBeGreaterThan(likeness("Sign in", "Sign up"));
  });
});

describe("steps", () => {
  const click = (name: string): Step => ({ id: "a", do: "click", target: button(name) });
  it("reads as sentences", () => {
    const say = (s: unknown) => stepLine(sure(cleanStep(s, "s")));
    expect(stepLine(click("Sign in"))).toBe("Click “Sign in”");
    expect(say({ do: "type", target: field("Email"), value: "ada@example.com" })).toBe("Type “ada@example.com” in Email");
    expect(say({ do: "type", target: field("Email"), value: "{{email}}" })).toBe("Type your email in Email");
    expect(say({ do: "secret", target: field("Password"), what: "password" })).toBe("Your password goes here, in Password");
    expect(say({ do: "tick", target: { ...button("I agree"), role: "checkbox" }, on: true })).toBe("Tick “I agree”");
    expect(say({ do: "choose", target: field("Country"), values: ["Norway"] })).toBe("Choose “Norway” in Country");
    expect(say({ do: "open", url: "https://shop.example/signup" })).toBe("Open shop.example/signup");
    expect(say({ do: "check", must: { is: "url", text: "/welcome" } })).toBe("Check that the address contains “/welcome”");
    expect(say({ do: "blind", what: "frame", host: "pay.example" })).toMatch(/Mini can't see inside it/);
  });
  it("a password, a card or a key is a step without its value, whatever the page answered", () => {
    expect(stepFrom({ k: "secret", what: "password", v: "hunter2", t: field("Password") }, "a")).toEqual({ id: "a", do: "secret", what: "password", target: field("Password") });
    const typed = stepFrom({ k: "type", v: "4242 4242 4242 4242", t: field("Reference") }, "a");
    expect(typed).toMatchObject({ do: "secret", what: "secret" });
    expect(JSON.stringify(typed)).not.toContain("4242");
    expect(withText({ id: "a", do: "type", target: field("Email"), value: "x" }, "4242424242424242")).toMatch(/never keeps one/);
  });
  it("joins what is one thing to a person", () => {
    const type = (value: string): Step => ({ id: value, do: "type", target: field("Email"), value });
    expect(addStep(addStep([], type("a")), type("ab"))).toHaveLength(1);
    expect(addStep([type("a")], { ...type("b"), target: field("Name") } as Step)).toHaveLength(2);
    expect(addStep([click("Edit")], { ...click("Edit"), twice: true } as Step)).toEqual([{ ...click("Edit"), twice: true }]);
    expect(addStep([click("+")], click("+"))).toHaveLength(2);
  });
  it("a page that moves on belongs to the press before it; one the person opened is a step", () => {
    const at = 100_000;
    expect(addMove([click("Next")], { url: "https://a.example/2", at: at + 3000, led: true }, at, "n")).toEqual([{ ...click("Next"), moves: true }]);
    expect(addMove([click("Next")], { url: "https://b.example/", at: at + 5000, led: false }, at, "n").at(-1)).toEqual({ id: "n", do: "open", url: "https://b.example/" });
    expect(addMove([click("Next")], { url: "https://a.example/2", at: at + 60_000, led: true }, at, "n")).toHaveLength(2);
    const moved = [{ ...click("Next"), moves: true } as Step];
    expect(addMove(moved, { url: "https://a.example/3", at: at + 500, led: true }, at, "n")).toEqual(moved); // a redirect
    expect(addMove(moved, { url: "https://a.example/1", at: at + 3000, led: true, again: true }, at, "n").at(-1)).toMatchObject({ do: "open", url: "https://a.example/1" }); // Back
  });
  it("blanks are found, filled and missed by name", () => {
    const steps: Step[] = [{ id: "1", do: "open", url: "{{site}}/signup" }, { id: "2", do: "type", target: field("Email"), value: "{{ email }}" }, { id: "3", do: "keep", target: button("Order 7"), name: "order" }, { id: "4", do: "check", must: { is: "url", text: "/{{order}}" } }];
    expect(blanksUsed(steps)).toEqual(["site", "email"]);
    expect(fillBlanks("Hi {{name}}", { name: "Ada" })).toEqual({ text: "Hi Ada" });
    expect(fillBlanks("Hi {{name}}", {})).toMatchObject({ missing: "name" });
    expect(fillBlanks("{{constructor}}", {}).missing).toBe("constructor");
    expect(openUrl("{{site}}/signup")).toBe("{{site}}/signup");
    expect(openUrl("javascript:{{x}}")).toBeUndefined();
    expect(blankName("E-mail address")).toBe("e_mail_address");
  });
  it("offers the checks that make sense for a part, never the text of a secret one", () => {
    const heading = { t: { ...button("Welcome, Ada"), role: "heading", tag: "h1" }, text: "Welcome, Ada" };
    const c = sure(choicesFor(heading, "https://a.example/home?x=1"));
    expect(c.choices.map((x) => x.id)).toEqual(["text", "visible", "gone", "url", "keep"]);
    expect(c.build("text", "Welcome")).toMatchObject({ is: "text", text: "Welcome" });
    expect(c.build("count", "3")).toMatch(/whole number/);
    const secret = sure(choicesFor({ t: field("Password"), value: "hunter2", secret: "password" }, "https://a.example/"));
    expect(JSON.stringify(secret.choices)).not.toContain("hunter2");
    const rows = sure(choicesFor({ ...heading, rows: { t: { ...button(""), role: "list", tag: "ul" }, tag: "li", n: 4 } }, "https://a.example/"));
    expect(stepLine({ id: "x", do: "check", must: rows.build("count", "4") as never })).toBe("Check that there are 4 rows");
  });
  it("suggests the main heading, else where it ended", () => {
    expect(suggestCheck({ t: button("Thank you"), text: "Thank you" }, "https://a.example/done")).toMatchObject({ is: "text", text: "Thank you" });
    expect(suggestCheck(null, "https://a.example/done")).toEqual({ is: "url", text: "/done" });
    expect(suggestCheck(null, "https://a.example/")).toBeNull();
  });
});

const check = (over: Partial<PageCheck> = {}): PageCheck => ({
  v: 1, id: "c1", name: "Sign up", at: 5, blanks: [{ name: "email", default: "ada@example.com" }], profile: "project-x",
  steps: [{ id: "s1", do: "open", url: "https://shop.example/signup" }, { id: "s2", do: "type", target: field("Email"), value: "{{email}}" }, { id: "s3", do: "secret", what: "password", target: field("Password") }, { id: "s4", do: "blind", what: "file" }, { id: "s5", do: "check", must: { is: "count", target: button("List"), tag: "li", n: 3 } }], ...over,
});

describe("keeping checks", () => {
  it("reads back what it wrote", () => { expect(parseCheck(JSON.parse(JSON.stringify(check())))).toEqual(check()); });
  it("refuses a check with a step it can't run, and strips what does not belong", () => {
    expect(parseCheck({ ...check(), steps: [{ do: "eval", code: "x" }] })).toBeNull();
    expect(parseCheck({ ...check(), steps: [{ do: "open", url: "javascript:1" }] })).toBeNull();
    expect(parseCheck({ ...check(), steps: [] })).toBeNull();
    expect(JSON.stringify(parseCheck({ ...check(), evil: "x" }))).not.toContain("evil");
  });
  it("a file goes out and comes in whole, without the id, the project or a result", () => {
    const text = toFile(check());
    expect(text).not.toMatch(/project-x|"c1"/);
    const back = fromFile(text, "c2", 9) as PageCheck;
    expect(back).toEqual({ ...check(), id: "c2", at: 9, profile: undefined });
    expect(fromFile("{}", "x", 1)).toBe("not_ours");
    expect(fromFile("nope", "x", 1)).toBe("not_ours");
    expect(fromFile(text.replace('"do": "secret"', '"do": "later"'), "x", 1)).toBe("not_whole");
    expect(fromFile("x".repeat(700_000), "x", 1)).toBe("too_big");
    expect(fileName(check({ name: "Sign up / déjà vu" }))).toBe("sign-up-de-ja-vu.pagecheck.json");
  });
  it("blanks follow the steps, and a run gets its values over the defaults", () => {
    expect(blanksFor(check().steps, [{ name: "old", default: "x" }])).toEqual([{ name: "email" }]);
    expect(valuesFor(check(), { email: "bob@example.com", other: "x", __proto__: "y" })).toEqual({ email: "bob@example.com" });
    expect(valuesFor(check(), undefined)).toEqual({ email: "ada@example.com" });
  });
  it("keeps twenty small results and one in full, with nothing private in the errors", () => {
    const o = { ok: false, said: "Failed at step 2: x", ms: 10.4, steps: [{ id: "s1", say: "Open", state: "passed" as const, ms: 3.2 }], repairs: [], kept: { order: "7" } };
    let r = parseRuns(null);
    for (let i = 0; i < 25; i++) r = addRun(r, o, { at: i, errors: ["boom sk-live_abcdefghijklmnop"], url: "https://a.example/x?token=1", hasPicture: true });
    expect(r.facts).toHaveLength(20);
    expect(r.facts[0]?.at).toBe(24);
    expect(JSON.stringify(r)).not.toMatch(/sk-live|token|"order"/);
    expect(parseRuns(JSON.parse(JSON.stringify(r)))).toEqual(r);
    expect(listedFrom(check(), "c1", r)).toEqual({ id: "c1", name: "Sign up", startHost: "shop.example", steps: 4, inputs: check().blanks, last: { ok: false, at: 24, ms: 10, said: o.said } });
    expect(startHost(check())).toBe("shop.example");
    expect(countSteps(check().steps)).toBe(4);
  });
  it("takes only a small picture", () => {
    expect(parsePicture({ at: 1, mime: "image/jpeg", data: "QUJD", w: 1, h: 1 })).toMatchObject({ data: "QUJD" });
    for (const bad of [{ mime: "image/svg+xml", data: "QUJD" }, { mime: "image/jpeg", data: "\"><script>" }, { mime: "image/jpeg", data: "A".repeat(800_000) }]) expect(parsePicture(bad)).toBeNull();
  });
  it("the report reads as a bug ticket", () => {
    const r: LastRun = { ok: false, at: 1, ms: 10, said: "Failed at step 2: could not find a button named “Pay now”", steps: [{ id: "a", say: "Open shop.example", state: "passed", ms: 12 }, { id: "b", say: "Click “Pay now”", state: "failed", ms: 10_000, note: "There is a button “Pay £20”." }], instead: "There is a button “Pay £20”.", errors: ["TypeError: x"], errorsKnown: true, url: "https://shop.example/pay", width: 900, hasPicture: true };
    expect(reportText("Pay", r, "24 December 2026, 10:00")).toMatchInlineSnapshot(`
      "Failed at step 2: could not find a button named “Pay now”

      Page check: Pay
      When: 24 December 2026, 10:00
      Page at the end: https://shop.example/pay
      Page width: 900 px

      Steps
      1. Open shop.example (Passed, 12 ms)
      2. Click “Pay now” (FAILED, 10000 ms)
         There is a button “Pay £20”.

      Errors the page reported
      - TypeError: x

      A picture of the failing step is kept in Mini.
      "
    `);
  });
  it("only the person and Mini's own apps for them may use them, never an agent or a task", () => {
    expect(mayUseChecks(undefined), "a caller nobody named").toBe(false);
    expect(mayUseChecks({ actor: { kind: "user" } })).toBe(true);
    expect(mayUseChecks({ actor: { kind: "app", appId: "dev.mini.tests" } })).toBe(true);
    for (const c of [{ actor: { kind: "agent", appId: "dev.mini.agent" } }, { actor: { kind: "external" } }, { actor: { kind: "system" } }, { actor: { kind: "app", appId: "com.example.x" } }, { actor: { kind: "app", appId: "dev.mini.agent" } }, { actor: { kind: "user" }, task: "run_1" }, {}]) expect(mayUseChecks(c), JSON.stringify(c)).toBe(false);
    expect(mustNotKeep("plain words")).toBe(false);
  });
});

describe("what a page may not smuggle into a check", () => {
  const LINK = "x8Kd02mQp4Zt7Lr1Vb9N";
  it("an address that lets someone in is not kept; a document's own id is", () => {
    for (const u of [`https://a.example/reset/${LINK}`, `https://a.example/auth/magic-link/${LINK}`, `https://a.example/verify-email/7f3a9c1e5b7d9f1a3c5e/done`]) expect(keepUrl(u)).toBeUndefined();
    expect(keepUrl(`https://docs.example/document/d/${LINK}/edit`)).toBe(`https://docs.example/document/d/${LINK}/edit`);
    expect(keepUrl("https://a.example/login/help-signing-in-2024")).toBe("https://a.example/login/help-signing-in-2024");
    expect(keepUrl("https://a.example/x?ref=eyJhbGciOiJIUzI1.eyJzdWIiOi&page=2")).toBe("https://a.example/x?page=2");
  });
  it("a one-time code in a title, a heading or a question is left out", () => {
    for (const s of ["482913 is your code", "Your verification code: 48 29 13", "G-482913 is your Google verification code", "OTP 4829"]) expect(holdsCode(s), s).toBe(true);
    for (const s of ["Order 482913", "Post code 560001", "Discount code 2024", "Enter your code"]) expect(holdsCode(s), s).toBe(false);
    expect(suggestName("482913 is your code", "mail.example")).toBe("mail.example");
    expect(suggestCheck({ t: { role: "heading", tag: "h1", name: "Your code 482913", locators: [{ by: "css", value: "h1", of: 1, n: 0 }] }, text: "Your code 482913" }, "https://a.example/done")).toEqual({ is: "url", text: "/done" });
    expect(stepFrom({ k: "answer", ask: "alert", says: "Your code is 482913", yes: true }, "s1")).toMatchObject({ says: "" });
  });
  it("a console line loses what is named a token, not what a fault is called", () => {
    expect(safeLine('POST /api?token=abc123 {"password":"hunter22","user":"ada"} Authorization: Bearer abc.def')).toBe('POST /api?token=(left out) {"password":"(left out)","user":"ada"} Authorization: Bearer (left out)');
    expect(safeLine("Payment script failed to load: 503, code: 1, session: expired")).toBe("Payment script failed to load: 503, code: 1, session: expired");
    expect(safeLine(`GET https://a.example/reset/${LINK} 404`)).toBe("GET https://a.example/… 404");
  });
  it("a step keeps its id when a check is read again, and two never share one", () => {
    const open = { do: "open", url: "https://a.example/" };
    expect(parseCheck({ v: 1, id: "c", name: "x", steps: [{ ...open, id: "s4" }, { ...open, id: "s4" }, { ...open, id: "s2" }, { ...open, id: "<b>" }] })?.steps.map((s) => s.id)).toEqual(["s4", "s2", "s3", "s100003"]);
  });
  it("a value given for a run is named in a sentence, never printed", () => {
    expect(stepLine({ id: "s", do: "check", must: { is: "text", target: { role: "", tag: "h1", name: "", locators: [] }, text: "Welcome, {{first_name}}" } })).toBe("Check that the page shows “Welcome, your first name”");
  });
  it("the rule that no call may fail is a step like any other: read back, said, counted as a check, and added once at the end", () => {
    const rule = callsRule([{ id: "s1", do: "open", url: "https://a.example/" }, { id: "s3", do: "blind", what: "file" }]);
    expect(rule).toEqual({ id: "s4", do: "check", must: { is: "calls" } });
    expect(cleanStep({ ...rule, more: 1 }, "s9")).toEqual({ id: "s9", do: "check", must: { is: "calls" } });
    expect([stepLine(rule), isCallsRule(rule), editable(rule)]).toEqual(["Check that no call to a server failed", true, null]);
  });
  it("the report lists the calls that failed during the run, when they are known", () => {
    const last: LastRun = { ok: false, at: 1, ms: 1, said: "Failed", steps: [], errors: [], errorsKnown: true, hasPicture: false };
    expect(reportText("x", last, "today", { calls: ["POST /orders, 500"] })).toContain("Calls to a server that failed during the run\n- POST /orders, 500");
    expect(reportText("x", last, "today")).not.toContain("Calls");
  });
});
