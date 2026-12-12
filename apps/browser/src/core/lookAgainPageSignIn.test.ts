// @vitest-environment happy-dom
// Look again (Labs): a sign-in on the page's own form. The rule (a box that held text, then the page moving on by itself or the
// box going away), and the script that asks the page, run against a real DOM: only a number comes back, never what was typed.
import { afterEach, describe, expect, it } from "vitest";
import { PASSWORD_STATE_SCRIPT, leave, observe, readPasswordState } from "./lookAgainPageSignIn";

const ask = (): unknown => new Function(`return ${PASSWORD_STATE_SCRIPT}`)();
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

afterEach(() => { document.body.innerHTML = ""; });

describe("asking the page about its password boxes", () => {
  it("answers none, empty or holding text, and never what is typed", () => {
    expect(ask()).toBe(0);
    document.body.innerHTML = `<form><input name="user" value="sam"><input type="password" name="pw"></form>`;
    expect(ask()).toBe(1);
    const box = must(document.querySelector<HTMLInputElement>("input[type=password]"));
    box.value = "hunter2-secret";
    const answer = ask();
    expect(answer).toBe(2);
    expect(JSON.stringify(answer)).not.toContain("hunter2");
  });

  it("passes over disabled boxes and looks inside same-origin frames", () => {
    document.body.innerHTML = `<input type="password" disabled><iframe></iframe>`;
    const off = must(document.querySelector<HTMLInputElement>("input"));
    off.value = "typed while disabled";
    expect(ask()).toBe(0);
    const frame = must(document.querySelector("iframe"));
    const d = frame.contentDocument;
    if (!d) return; // happy-dom without frame documents: the top document was checked above
    d.body.innerHTML = `<input type="password">`;
    must(d.querySelector<HTMLInputElement>("input")).value = "x";
    expect(ask()).toBe(2);
  });

  it("takes only the three numbers as an answer", () => {
    expect(readPasswordState(0)).toBe(0);
    expect(readPasswordState(2)).toBe(2);
    for (const raw of [null, undefined, "2", 3, true, { s: 2 }]) expect(readPasswordState(raw)).toBeNull();
  });
});

describe("what counts as a sign-in", () => {
  it("the page moving on by itself after a box held text", () => {
    const w = observe(undefined, 1, "news.example", 2).watch;
    expect(w).toEqual({ load: 1, host: "news.example", filled: true });
    expect(leave(w, "page")).toBe("news.example");
  });

  it("never the person's own Back, Reload or address bar, nor a page left with every box empty", () => {
    const filled = observe(undefined, 1, "news.example", 2).watch;
    expect(leave(filled, "browser")).toBeNull();
    const emptied = observe(filled, 1, "news.example", 1).watch;
    expect(emptied?.filled).toBe(false);
    expect(leave(emptied, "page")).toBeNull();
    expect(leave(undefined, "page")).toBeNull();
  });

  it("a box that held text gone from the page without a load (a page that signs in with a script)", () => {
    const w = observe(undefined, 3, "app.example", 2).watch;
    expect(observe(w, 3, "app.example", 0)).toEqual({ watch: undefined, signedIn: "app.example" });
    // A page that never had a box, or had only an empty one, says nothing when it has none.
    expect(observe(undefined, 3, "app.example", 0)).toEqual({ watch: undefined, signedIn: null });
    expect(observe(observe(undefined, 3, "app.example", 1).watch, 3, "app.example", 0).signedIn).toBeNull();
  });

  it("a watch from an earlier load does not carry into the next page", () => {
    const old = observe(undefined, 1, "news.example", 2).watch;
    expect(observe(old, 2, "news.example", 0).signedIn).toBeNull();
  });
});
