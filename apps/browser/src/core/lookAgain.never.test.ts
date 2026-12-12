// Look again, third step: the never-store list. Built-in mail, sign-in, banking and health hosts and account paths are never
// kept; the person's own list ("Never keep this site") is matched by host and subdomain; forgetSite clears a site's pages.
import { describe, expect, it } from "vitest";
import { LOOK_KV, NEVER_KV_KEY, createSnapshotStore, mayKeep, onNeverList, readNeverList, siteOf, type SnapshotKv } from "./lookAgain";

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv & { m: Map<string, unknown> } = {
    m,
    async get<T>(k: string) { return m.get(k) as T | undefined; }, async set(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); },
    async list(p = "") { return [...m.keys()].filter((k) => k.startsWith(p)); },
  };
  return kv;
}
const text = "A page with enough words in it to be worth keeping for the next visit, about ferries and fares.";

describe("the built-in never-store list", () => {
  it.each([
    "https://mail.google.com/mail/u/0/#inbox", "https://outlook.live.com/mail/0/", "https://accounts.google.com/v3/signin",
    "https://www.paypal.com/myaccount/summary", "https://secure.chase.com/web/auth", "https://www.bankofamerica.com/", "https://app.monzo.com/",
    "https://mychart.example-health.org/MyChart/", "https://netbank.example.com/overview", "https://webmail.example.net/", "https://my.example.bank/",
    "https://www.kp.org/appointments", "https://example.com/login", "https://example.com/account/orders", "https://shop.example/checkout/pay",
    "https://example.com/signin?next=/", "https://accounts.example.org/", "https://example.com/banking/statements",
  ])("never keeps %s", (url) => {
    expect(mayKeep({ url }, true)).toBe(false);
  });

  it.each([
    "https://news.example/story", "https://www.worldbank.org/en/topic/poverty", "https://www.google.com/search?q=ferries", "https://gmail-tips.example/",
    "https://fern.example/listing/42", "https://harbour.dev/docs/deploy", "https://en.wikipedia.org/wiki/Bank",
  ])("keeps %s", (url) => {
    expect(mayKeep({ url }, true)).toBe(true);
  });
});

describe("the person's own list", () => {
  it("matches the host and its subdomains, without www", () => {
    expect(siteOf("https://www.Fern.example/listing/42#photos")).toBe("fern.example");
    expect(onNeverList("https://fern.example/a", ["fern.example"])).toBe(true);
    expect(onNeverList("https://www.fern.example/a", ["fern.example"])).toBe(true);
    expect(onNeverList("https://rent.fern.example/a", ["fern.example"])).toBe(true);
    expect(onNeverList("https://notfern.example/a", ["fern.example"])).toBe(false);
    expect(mayKeep({ url: "https://fern.example/listing/42" }, true, ["fern.example"])).toBe(false);
  });

  it("reads a stored list, dropping anything malformed", () => {
    expect(readNeverList({ v: 1, hosts: ["fern.example", "FERN.example", 3, "bad host/"] })).toEqual(["fern.example"]);
    expect(readNeverList(undefined)).toEqual([]);
  });

  it("the store keeps nothing for a site on it, and forgetSite clears what it kept, in every profile", async () => {
    const kv = memKv();
    let never: string[] = [];
    const store = createSnapshotStore({ kv, enabled: () => true, never: () => never });
    expect(await store.record({ url: "https://fern.example/listing/42", text })).toBe(true);
    expect(await store.record({ url: "https://rent.fern.example/b", profile: "project-a", text })).toBe(true);
    expect(await store.record({ url: "https://news.example/story", text })).toBe(true);
    never = ["fern.example"];
    expect(await store.record({ url: "https://fern.example/listing/43", text })).toBe(false);
    expect(await store.forgetSite("fern.example")).toBe(2);
    expect(await store.read("https://fern.example/listing/42")).toBeUndefined();
    expect(await store.read("https://rent.fern.example/b", "project-a")).toBeUndefined();
    expect(await store.read("https://news.example/story")).toBeDefined();
    expect(await store.count()).toBe(1);
  });

  it("Forget what Mini saw leaves the list alone: it is a choice, not something Mini saw", async () => {
    const kv = memKv();
    await kv.set(NEVER_KV_KEY, { v: 1, hosts: ["fern.example"] });
    const store = createSnapshotStore({ kv, enabled: () => true });
    await store.record({ url: "https://news.example/story", text });
    expect(NEVER_KV_KEY.startsWith(LOOK_KV.prefix)).toBe(false);
    await store.forgetAll();
    expect([...kv.m.keys()]).toEqual([NEVER_KV_KEY]);
  });
});
