import { describe, expect, it } from "vitest";
import { LOGIN_FIELD_SCRIPT, canOfferLogin, dismissKey, loginOfferFor, readLoginField, vaultGlance, vaultRefusal } from "./loginOffer";

const tab = { id: "t1", url: "https://northwind.example/login" };
const page = { wvId: "wv1", loading: false };

/** Run the page script against a document built from `html`, with focus on `#f`. */
function fieldIn(html: string): unknown {
  document.body.innerHTML = html;
  (document.getElementById("f") as HTMLElement | null)?.focus();
  return new Function(`return ${LOGIN_FIELD_SCRIPT}`)();
}

describe("login offer (BRW-31)", () => {
  it("names the focused sign-in field and nothing else", () => {
    expect(fieldIn(`<form><input id="f" type="email"><input type="password"></form>`)).toBe("username");
    expect(fieldIn(`<form><input id="f" name="username"><input type="password"></form>`)).toBe("username");
    expect(fieldIn(`<form><input name="user"><input id="f" type="password"></form>`)).toBe("password");
    // A text box in a form with no password box (a search, a comment) is not a sign-in field.
    expect(fieldIn(`<form><input id="f" name="username"></form>`)).toBeNull();
    expect(fieldIn(`<form><input id="f" name="q"><input type="password"></form>`)).toBeNull();
    // Making a new password or typing a code is not signing in with a saved login.
    expect(fieldIn(`<form><input id="f" type="password" autocomplete="new-password"></form>`)).toBeNull();
    expect(fieldIn(`<form><input id="f" autocomplete="one-time-code"><input type="password"></form>`)).toBeNull();
    expect(fieldIn(`<form><input id="f" type="checkbox"><input type="password"></form>`)).toBeNull();
    expect(fieldIn(`<p>nothing focused</p>`)).toBeNull();
  });

  it("takes only the two answers from the page", () => {
    expect(readLoginField("username")).toBe("username");
    expect(readLoginField("password")).toBe("password");
    expect(readLoginField("hunter2")).toBeNull();
    expect(readLoginField({})).toBeNull();
  });

  it("asks only a loaded native web page that is not the agent's", () => {
    expect(canOfferLogin(tab, page)).toBe(true);
    expect(canOfferLogin({ ...tab, agent: true }, page)).toBe(false);
    expect(canOfferLogin({ ...tab, url: "mini://history" }, page)).toBe(false);
    expect(canOfferLogin(tab, { ...page, loading: true })).toBe(false);
    expect(canOfferLogin(tab, { ...page, failed: "x" })).toBe(false);
    expect(canOfferLogin(tab, { ...page, offscreen: true })).toBe(false);
    expect(canOfferLogin(tab, {})).toBe(false);
    expect(canOfferLogin(null, page)).toBe(false);
  });

  it("offers for the focused field until Not now for that page", () => {
    expect(loginOfferFor(tab, page, "username", new Set())).toEqual({ tabId: "t1", url: tab.url, host: "northwind.example", field: "username" });
    expect(loginOfferFor(tab, page, null, new Set())).toBeNull();
    const dismissed = new Set([dismissKey("t1", "https://northwind.example/login#top")]);
    expect(loginOfferFor(tab, page, "password", dismissed)).toBeNull();
    expect(loginOfferFor({ ...tab, url: "https://northwind.example/login/2fa" }, page, "password", dismissed)).not.toBeNull();
  });
});

describe("Vault's per-use question (CR SEC2)", () => {
  it("says a declined or unanswered request plainly, and leaves every other answer to its own message", () => {
    const err = (code: string) => Object.assign(new Error("host words"), { code });
    expect(vaultRefusal(err("request_denied"), "fill")).toBe("The request to use Vault was declined, so the login wasn’t filled.");
    expect(vaultRefusal(err("request_expired"), "fill")).toBe("Nobody answered Vault’s request in time, so the login wasn’t filled.");
    expect(vaultRefusal(err("request_denied"), "list")).toBe("The request to use Vault was declined, so Vault didn’t share saved logins.");
    expect(vaultRefusal(err("request_expired"), "list")).toBe("Nobody answered Vault’s request in time, so Vault didn’t share saved logins.");
    // A login for another site is `forbidden`, with the host's own plain message.
    expect(vaultRefusal(err("forbidden"), "fill")).toBeUndefined();
    expect(vaultRefusal(undefined, "list")).toBeUndefined();
  });

  it("lists only when Vault's status (never asked) says there may be something to list", async () => {
    expect(await vaultGlance({ status: async () => ({ locked: false, count: 3 }) })).toBe("listable");
    expect(await vaultGlance({ status: async () => ({ locked: false, count: 0 }) })).toBe("empty");
    expect(await vaultGlance({ status: async () => ({ locked: true, count: 0 }) })).toBe("locked");
    // An older host or SDK without status: list as before.
    expect(await vaultGlance({ status: async () => { throw Object.assign(new Error("vault has no operation status."), { code: "not_found" }); } })).toBe("listable");
    expect(await vaultGlance({})).toBe("listable");
    expect(await vaultGlance(undefined)).toBe("listable");
  });
});
