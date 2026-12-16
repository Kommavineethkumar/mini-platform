// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  LOGIN_SUBMIT_SCRIPT, MAX_NEVER, canReadSubmit, knowLogin, neverFor, offerAgain, readKnown, readNever, readSubmit, saveOfferFor, saveOfferLabel,
  saveOfferQuestion, savedToast,
} from "./loginSave";

const tab = { id: "t1", url: "https://www.northwind.example/login" };
const page = { wvId: "wv1", loading: false };
const sent = { username: "ava@northwind.example", password: "s3cret-typed" };

describe("offer to save a login, the decision", () => {
  it("offers to save a login after a form with a password is submitted on a site with no saved login", () => {
    expect(saveOfferFor(tab, page, sent, {}, [])).toEqual({ tabId: "t1", host: "northwind.example", username: "ava@northwind.example", kind: "save" });
    // A login for another name on the same site is still a new login.
    expect(saveOfferFor(tab, page, sent, { "northwind.example": ["ben"] }, [])?.kind).toBe("save");
    // A form with no sign-in name (a second step, a PIN page) is offered with the name left empty.
    expect(saveOfferFor(tab, page, { ...sent, username: "" }, {}, [])).toMatchObject({ username: "", kind: "save" });
  });

  it("offers to update when the password differs: the site has a saved login for that name and the person typed a password instead of filling it", () => {
    expect(saveOfferFor(tab, page, sent, { "northwind.example": ["ava@northwind.example"] }, [])).toEqual({ tabId: "t1", host: "northwind.example", username: "ava@northwind.example", kind: "update" });
  });

  it("never offers on a site marked never", () => {
    expect(saveOfferFor(tab, page, sent, {}, ["northwind.example"])).toBeNull();
    expect(saveOfferFor(tab, page, sent, {}, ["other.example"])).not.toBeNull();
    expect(canReadSubmit(tab, page, ["northwind.example"])).toBe(false);
  });

  it("never offers in a private tab, and the page is not even asked there", () => {
    const priv = { ...tab, private: true };
    expect(saveOfferFor(priv, page, sent, {}, [])).toBeNull();
    expect(canReadSubmit(priv, page, [])).toBe(false);
  });

  it("never offers in an agent's tab, on a page that is not a website, a failed page, or a page an off-screen engine draws", () => {
    expect(saveOfferFor({ ...tab, agent: true }, page, sent, {}, [])).toBeNull();
    expect(saveOfferFor({ ...tab, url: "mini://settings" }, page, sent, {}, [])).toBeNull();
    expect(saveOfferFor(tab, { ...page, failed: "dns" }, sent, {}, [])).toBeNull();
    expect(saveOfferFor(tab, { wvId: "wv1", offscreen: true }, sent, {}, [])).toBeNull();
    expect(saveOfferFor(tab, undefined, sent, {}, [])).toBeNull();
    expect(saveOfferFor(tab, page, null, {}, [])).toBeNull();
  });

  it("still reads a page that is loading: a form that was just sent leaves through a loading page", () => {
    expect(canReadSubmit(tab, { wvId: "wv1", loading: true }, [])).toBe(true);
    expect(saveOfferFor(tab, { wvId: "wv1", loading: true }, sent, {}, [])).not.toBeNull();
  });

  it("never offers on a plain http page: Vault keeps one login per site, so a save from there would replace the password saved from the https site", () => {
    const plain = { ...tab, url: "http://www.northwind.example/login" };
    const known = { "northwind.example": ["ava@northwind.example"] };
    expect(saveOfferFor(plain, page, sent, known, [])).toBeNull();
    // The Browser only knows the logins it saved itself, so a site with none known is not offered either.
    expect(saveOfferFor(plain, page, sent, {}, [])).toBeNull();
    expect(saveOfferFor({ ...tab, url: "HTTP://www.northwind.example/login" }, page, sent, {}, [])).toBeNull();
    // The page is not asked either: nothing typed there is read.
    expect(canReadSubmit(plain, page, [])).toBe(false);
    expect(canReadSubmit({ ...tab, url: "http://192.168.1.1/admin" }, page, [])).toBe(false);
    // A name that only looks like this computer is another site.
    expect(canReadSubmit({ ...tab, url: "http://localhost.northwind.example/" }, page, [])).toBe(false);
    expect(canReadSubmit({ ...tab, url: "http://127.0.0.1.northwind.example/" }, page, [])).toBe(false);
    expect(canReadSubmit({ ...tab, url: "http://localhost@northwind.example/" }, page, [])).toBe(false);
  });

  it("still offers on a page served by this computer over http: nothing on a network can change it", () => {
    for (const url of ["http://localhost:3000/login", "http://127.0.0.1:8080/login", "http://[::1]:8080/login", "http://app.localhost/login"]) {
      expect(canReadSubmit({ ...tab, url }, page, []), url).toBe(true);
      expect(saveOfferFor({ ...tab, url }, page, sent, {}, []), url).not.toBeNull();
    }
  });

  it("the offer itself never holds the password", () => {
    expect(JSON.stringify(saveOfferFor(tab, page, sent, {}, []))).not.toContain(sent.password);
  });
});

describe("what the page answered, as untrusted input", () => {
  it("reads a sent form from JSON text or an object, and nothing else", () => {
    expect(readSubmit(JSON.stringify({ filling: true, sent, retyped: false }))).toEqual({ filling: true, retyped: false, sent });
    expect(readSubmit({ filling: false, sent: null, retyped: true })).toEqual({ filling: false, retyped: true, sent: null });
    for (const bad of [null, undefined, 7, "x", "{", [], { sent: "pw" }, { sent: { username: 1, password: "p" } }, { sent: { username: "u" } }, { sent: { username: "u", password: "" } }]) {
      expect(readSubmit(bad).sent, JSON.stringify(bad)).toBeNull();
    }
  });
  it("drops a password or a name longer than a login can be", () => {
    expect(readSubmit({ sent: { username: "u", password: "p".repeat(4097) } }).sent).toBeNull();
    expect(readSubmit({ sent: { username: "u".repeat(501), password: "p" } }).sent).toBeNull();
  });
});

describe("the never list and the names the Browser knows are saved", () => {
  it("adds a site once, newest last, and takes it back", () => {
    const a = neverFor([], "northwind.example");
    expect(neverFor(a, "Northwind.example")).toEqual(["northwind.example"]);
    expect(offerAgain(neverFor(a, "b.example"), "northwind.example")).toEqual(["b.example"]);
    const full = Array.from({ length: MAX_NEVER }, (_, i) => `s${i}.example`);
    const next = neverFor(full, "new.example");
    expect(next.length).toBe(MAX_NEVER);
    expect([next[0], next.at(-1)]).toEqual(["s1.example", "new.example"]);
  });
  it("reads stored lists as untrusted input", () => {
    expect(readNever(["a.example", 7, "", "A.example", "b.example"])).toEqual(["a.example", "b.example"]);
    expect(readNever("nope")).toEqual([]);
    expect(readKnown({ "a.example": ["ava", 7, "ava"], bad: "x", "": ["y"] })).toEqual({ "a.example": ["ava"] });
    expect(readKnown(null)).toEqual({});
  });
  it("learns a saved name once per site and keeps the list bounded", () => {
    const k = knowLogin(knowLogin({}, "a.example", "ava"), "a.example", "ava");
    expect(k).toEqual({ "a.example": ["ava"] });
    expect(knowLogin(k, "a.example", "")).toEqual({ "a.example": ["ava", ""] });
    let many = {};
    for (let i = 0; i < 600; i++) many = knowLogin(many, `s${i}.example`, "u");
    expect(Object.keys(many).length).toBe(500);
    expect(Object.keys(many)[0]).toBe("s100.example");
  });
});

describe("the words", () => {
  it("names the result on the button and the site and name in the question", () => {
    expect(saveOfferLabel("save")).toBe("Save login");
    expect(saveOfferLabel("update")).toBe("Update saved login");
    expect(saveOfferQuestion({ tabId: "t", host: "a.example", username: "ava", kind: "save" })).toBe("Save the login ava for a.example to Vault?");
    expect(saveOfferQuestion({ tabId: "t", host: "a.example", username: "", kind: "save" })).toBe("Save the login for a.example to Vault?");
    expect(saveOfferQuestion({ tabId: "t", host: "a.example", username: "ava", kind: "update" })).toBe("Update the saved password of ava for a.example in Vault?");
    expect(savedToast("created")).toBe("Login saved to Vault");
    expect(savedToast("updated")).toBe("Password updated in Vault");
    expect(savedToast("unchanged")).toBe("Vault already has this login. Nothing changed.");
  });
});

// The page script, run against a real document. A person's typing is a trusted event; a script's is not.
function run(): unknown { return new Function(`return ${LOGIN_SUBMIT_SCRIPT}`)(); }
function trusted(type: string, init: Record<string, unknown> = {}): Event {
  const Ctor = type === "keydown" ? KeyboardEvent : Event;
  const e = new Ctor(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(e, "isTrusted", { value: true });
  return e;
}
function type(id: string, value: string, byPerson = true): void {
  const el = document.getElementById(id) as HTMLInputElement;
  el.value = value;
  el.dispatchEvent(byPerson ? trusted("input") : new Event("input", { bubbles: true }));
}
const el = (id: string) => document.getElementById(id) as HTMLElement;
const send = (formId = "form") => { el(formId).dispatchEvent(trusted("submit")); };
const SIGN_IN = `<form id="form"><input id="u" type="email" name="email"><input id="p" type="password"><button id="go">Sign in</button></form>`;

describe("the page script", () => {
  beforeEach(() => {
    // A new page: a new document, with nothing installed.
    delete (window as unknown as Record<symbol, unknown>)[Symbol.for("mini.loginSave")];
    document.body.innerHTML = "";
  });

  it("says nothing was sent while the person is still typing, only that a password is being filled", () => {
    document.body.innerHTML = SIGN_IN;
    expect(readSubmit(run())).toEqual({ filling: false, retyped: false, sent: null });
    type("u", "ava@northwind.example"); type("p", "s3cret");
    const r = readSubmit(run());
    expect(r).toEqual({ filling: true, retyped: true, sent: null });
    expect(JSON.stringify(run())).not.toContain("s3cret");
  });

  it("hands over the sign-in name and the password once the form is sent, one time only", () => {
    document.body.innerHTML = SIGN_IN;
    run();
    type("u", "ava@northwind.example"); type("p", "s3cret-typed");
    send();
    expect(readSubmit(run()).sent).toEqual({ username: "ava@northwind.example", password: "s3cret-typed" });
    expect(readSubmit(run()).sent).toBeNull();
  });

  it("counts Enter in the form and a press on its button as sending it", () => {
    document.body.innerHTML = SIGN_IN;
    run();
    type("u", "ava"); type("p", "by-enter");
    el("p").dispatchEvent(trusted("keydown", { key: "Enter" }));
    expect(readSubmit(run()).sent).toEqual({ username: "ava", password: "by-enter" });
    type("p", "by-button");
    el("go").dispatchEvent(trusted("click"));
    expect(readSubmit(run()).sent).toEqual({ username: "ava", password: "by-button" });
  });

  it("hands over nothing when the password was filled, not typed (a Vault fill, the page's own script)", () => {
    document.body.innerHTML = SIGN_IN;
    run();
    type("u", "ava"); type("p", "filled-by-vault", false);
    send();
    expect(readSubmit(run()).sent).toBeNull();
  });

  it("ignores a submit the page's own script made up", () => {
    document.body.innerHTML = SIGN_IN;
    run();
    type("u", "ava"); type("p", "typed");
    el("form").dispatchEvent(new Event("submit", { bubbles: true }));
    expect(readSubmit(run()).sent).toBeNull();
  });

  it("takes the new password of a change-password or sign-up form, not the current one", () => {
    document.body.innerHTML = `<form id="form"><input id="u" type="text" autocomplete="username"><input id="cur" type="password" autocomplete="current-password"><input id="new" type="password" autocomplete="new-password"><input id="again" type="password" autocomplete="new-password"></form>`;
    run();
    type("u", "ava"); type("cur", "old-one"); type("new", "new-one"); type("again", "new-one");
    send();
    expect(readSubmit(run()).sent).toEqual({ username: "ava", password: "new-one" });
  });

  it("keeps following a password box the page turned into plain text (show password)", () => {
    document.body.innerHTML = SIGN_IN;
    run();
    type("u", "ava"); type("p", "shown");
    (document.getElementById("p") as HTMLInputElement).type = "text";
    send();
    expect(readSubmit(run()).sent).toEqual({ username: "ava", password: "shown" });
  });

  it("never takes a one-time code or a card number box for a password", () => {
    document.body.innerHTML = `<form id="form"><input id="u" type="text" name="user"><input id="p" type="password" autocomplete="one-time-code"></form><form id="pay"><input id="c" type="password" autocomplete="cc-csc"></form>`;
    run();
    type("u", "ava"); type("p", "123456"); type("c", "999");
    send(); send("pay");
    expect(readSubmit(run())).toEqual({ filling: false, retyped: false, sent: null });
  });

  it("takes back a sent form when the person goes on typing the password (the press was not the sign-in)", () => {
    document.body.innerHTML = SIGN_IN;
    run();
    type("u", "ava"); type("p", "half");
    el("go").dispatchEvent(trusted("click"));
    type("p", "half-and-more");
    expect(readSubmit(run())).toEqual({ filling: true, retyped: true, sent: null });
  });

  it("works for a sign-in with no form around it", () => {
    document.body.innerHTML = `<div><input id="u" type="email"><input id="p" type="password"><button id="go" type="button">Continue</button></div>`;
    run();
    type("u", "ava@northwind.example"); type("p", "no-form");
    el("go").dispatchEvent(trusted("click"));
    expect(readSubmit(run()).sent).toEqual({ username: "ava@northwind.example", password: "no-form" });
  });
});
