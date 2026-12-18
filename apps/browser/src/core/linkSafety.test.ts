import { describe, expect, it } from "vitest";
import { BRAND_NAMES, BUNDLED_BAD_HOSTS, checkLink } from "./linkSafety";

const why = (url: string, allowed?: ReadonlySet<string>) => { const v = checkLink(url, { allowed }); return v.ok ? "ok" : v.why; };

describe("checkLink: ordinary addresses", () => {
  it.each([
    "https://example.com/",
    "https://www.wikipedia.org/wiki/Apple",
    "https://bücher.de/",
    "https://日本語.jp/",
    "https://пример.рф/",
    "https://docs.microsoft.com/en-us/",
    "https://www.paypal.com/signin",
    "https://paypal.me/someone",
    "https://google.github.io/styleguide/",
    "https://applesauce.com/",
    "https://apple-farm.com/",
    "https://paypal.xyz/",
    "https://amazon.co.uk/login",
    "http://localhost:3000/login",
    "http://192.168.1.1/login",
    "http://127.0.0.1:8080/account",
    "http://203.0.113.9/files/report.pdf",
    "about:blank",
    "mini://newtab",
    "not an address",
    "",
  ])("%s is fine", (u) => expect(why(u)).toBe("ok"));
});

describe("checkLink: mixed letters", () => {
  it("flags a Cyrillic letter standing in for a Latin one", () => expect(why("https://аpple.com/")).toBe("mixed_script"));
  it("flags a whole Cyrillic name made of Latin lookalikes", () => expect(why("https://аррӏе.com/")).toBe("mixed_script"));
  it("flags a Greek letter among Latin ones", () => expect(why("https://gοogle.com/")).toBe("mixed_script"));
  it("flags it in a subdomain too", () => expect(why("https://аpple.example.org/")).toBe("mixed_script"));
  it("reports the host it looked at", () => expect(checkLink("https://аpple.com:8443/x")).toEqual({ ok: false, why: "mixed_script", host: "xn--pple-43d.com" }));
});

describe("checkLink: a brand in the host", () => {
  it("flags a brand in front of another domain", () => expect(why("https://paypal.example.com/")).toBe("brand_in_host"));
  it("flags a brand next to a sign-in word", () => expect(why("https://paypal-login.com/")).toBe("brand_in_host"));
  it("flags it behind a sign-in word", () => expect(why("https://secure-apple-id.net/")).toBe("brand_in_host"));
  it("flags it on a shared hosting name", () => expect(why("https://paypal-login.github.io/")).toBe("brand_in_host"));
  it("leaves the brand's own addresses alone", () => { expect(why("https://login.paypal.com/")).toBe("ok"); expect(why("https://signin.apple.com/")).toBe("ok"); });
  it("every brand lists at least one address of its own", () => { for (const [b, own] of Object.entries(BRAND_NAMES)) expect(own.length, b).toBeGreaterThan(0); });
});

describe("checkLink: a bare IP address with a sign-in word", () => {
  it("flags a public IPv4 address asking for a login", () => expect(why("http://203.0.113.9/secure/login.php")).toBe("ip_login"));
  it("flags a word in the query", () => expect(why("http://203.0.113.9/?page=verify")).toBe("ip_login"));
  it("flags a public IPv6 address", () => expect(why("http://[2001:db8::1]/account")).toBe("ip_login"));
  it("does not read a sign-in word inside another word", () => expect(why("http://203.0.113.9/blogin-tools")).toBe("ok"));
});

describe("checkLink: the bundled list", () => {
  it("is small", () => expect(BUNDLED_BAD_HOSTS.size).toBeLessThan(50));
  it("flags a listed host and its subdomains", () => {
    expect(why("https://malware.testing.google.test/testing/malware/")).toBe("known_bad");
    expect(why("https://a.b.phishing.testing.google.test/")).toBe("known_bad");
  });
  it("does not flag a host that only ends the same way", () => expect(why("https://notphishing.testing.google.test/")).toBe("ok"));
});

describe("checkLink: what the person already allowed", () => {
  it("a host the person opened anyway is not checked again", () => {
    expect(why("https://paypal.example.com/", new Set(["paypal.example.com"]))).toBe("ok");
    expect(why("https://paypal.example.com/")).toBe("brand_in_host");
  });
  it("does not throw on a malformed address", () => expect(() => checkLink("https://%zz/")).not.toThrow());
});
