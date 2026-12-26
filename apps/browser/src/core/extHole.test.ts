// The extension-shaped hole (Labs): which addresses are store listings, what is read from one, and which kind of extension it is.
// The listings below are made up in the shape the two stores use; nothing is fetched.
import { describe, expect, it } from "vitest";
import {
  KINDS, LISTING_READ_SCRIPT, MIN_SCORE, firstSentence, listingOf, matchListing, nameFromTitle, noneSentence, oneSentence, readListing, sameListing, scoreKind, stillLoading,
  type Listing,
} from "./extHole";

const CHROME_ID = "cjpalhdlnbpafiamejdnhcphjbkeiagm";
const listing = (name: string, description = "", categories: string[] = []): Listing => ({ store: "chrome", name, description, categories, fromPage: true });
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const kindOf = (l: Listing) => matchListing(l).kind?.id ?? null;

describe("listingOf", () => {
  it("reads Chrome Web Store listings, new and old addresses, with or without a slug", () => {
    expect(listingOf(`https://chromewebstore.google.com/detail/ublock-origin/${CHROME_ID}`)).toEqual({ store: "chrome", key: CHROME_ID, slug: "ublock origin" });
    expect(listingOf(`https://chromewebstore.google.com/detail/${CHROME_ID}?hl=en`)).toEqual({ store: "chrome", key: CHROME_ID, slug: "" });
    expect(listingOf(`https://chrome.google.com/webstore/detail/ublock-origin/${CHROME_ID}`)).toEqual({ store: "chrome", key: CHROME_ID, slug: "ublock origin" });
    expect(listingOf("https://chromewebstore.google.com/detail/link-saver")).toEqual({ store: "chrome", key: "link-saver", slug: "link saver" });
  });

  it("reads Firefox Add-ons listings, with or without a locale", () => {
    expect(listingOf("https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/")).toEqual({ store: "firefox", key: "ublock-origin", slug: "ublock origin" });
    expect(listingOf("https://addons.mozilla.org/firefox/addon/Dark-Reader")).toEqual({ store: "firefox", key: "dark-reader", slug: "Dark Reader" });
    expect(listingOf("https://addons.mozilla.org/de/android/addon/tab-corral/reviews/")?.key).toBe("tab-corral");
  });

  it("is null for anything that is not a listing", () => {
    for (const u of [
      "", "not a url", "https://chromewebstore.google.com/", "https://chromewebstore.google.com/category/extensions",
      "https://chrome.google.com/webstore/category/extensions", "https://addons.mozilla.org/en-US/firefox/", "https://addons.mozilla.org/en-US/firefox/search/?q=tabs",
      `http://chromewebstore.google.com/detail/ublock-origin/${CHROME_ID}`, `https://chromewebstore.google.com.evil.example/detail/x/${CHROME_ID}`,
      "https://example.com/detail/ublock-origin", "https://addons.mozilla.org/en-US/thunderbird/addon/x/", "mini://newtab",
    ]) expect(listingOf(u), u).toBeNull();
    expect(listingOf(null)).toBeNull();
  });

  it("knows two addresses of one listing", () => {
    const a = listingOf(`https://chromewebstore.google.com/detail/ublock-origin/${CHROME_ID}`);
    const b = listingOf(`https://chromewebstore.google.com/detail/${CHROME_ID}?hl=fr#reviews`);
    expect(sameListing(a, b)).toBe(true);
    expect(sameListing(a, listingOf("https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/"))).toBe(false);
    expect(sameListing(a, null)).toBe(false);
  });
});

describe("reading the listing", () => {
  const link = must(listingOf(`https://chromewebstore.google.com/detail/ublock-origin/${CHROME_ID}`));
  const url = `https://chromewebstore.google.com/detail/ublock-origin/${CHROME_ID}`;

  it("the page script only reads: no fetch, no navigation, no writes to the page", () => {
    expect(LISTING_READ_SCRIPT).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|location\s*=|\.href\s*=|innerHTML\s*=|appendChild|chrome\.|browser\.runtime/);
    expect(LISTING_READ_SCRIPT).toContain("og:description");
  });

  it("takes the store's own words off a title", () => {
    expect(nameFromTitle("uBlock Origin - Chrome Web Store")).toBe("uBlock Origin");
    expect(nameFromTitle("Dark Reader – Get this Extension for 🦊 Firefox (en-US)")).toBe("Dark Reader");
    expect(nameFromTitle("  Tab Corral  ")).toBe("Tab Corral");
  });

  it("cleans and caps what the page said", () => {
    const l = readListing({ url, title: "x - Chrome Web Store", ogTitle: "uBlock Origin - Chrome Web Store", ogDescription: `  Finally, an efficient\n blocker.   ${"a".repeat(900)}`, categories: ["Privacy & Security", "Privacy & Security", 7, "Tools"] }, link);
    expect(l.name).toBe("uBlock Origin");
    expect(l.description.startsWith("Finally, an efficient blocker.")).toBe(true);
    expect(l.description.length).toBeLessThanOrEqual(600);
    expect(l.categories).toEqual(["Privacy & Security", "Tools"]);
    expect(l.fromPage).toBe(true);
  });

  it("falls back to the tab's title, then the slug, when the page could not be read or answered for another listing", () => {
    expect(readListing(null, link, "uBlock Origin - Chrome Web Store")).toMatchObject({ name: "uBlock Origin", description: "", fromPage: false });
    expect(readListing(null, link)).toMatchObject({ name: "Ublock Origin", fromPage: false });
    const other = readListing({ url: "https://chromewebstore.google.com/detail/other/abcdefghijklmnopabcdefghijklmnop", ogTitle: "Honey", ogDescription: "Coupons" }, link, "");
    expect(other).toMatchObject({ name: "Ublock Origin", description: "", fromPage: false });
    expect(readListing("nonsense", link).fromPage).toBe(false);
  });

  it("uses only the address when the last reply is still loading, even if it contains provisional metadata", () => {
    const partial = { url, loading: true, title: "Provisional previous title", ogTitle: "Fixture password manager", ogDescription: "Password and login vault", categories: ["Privacy"] };
    expect(readListing(partial, link, "Previous tab title")).toEqual({ store: "chrome", name: "Ublock Origin", description: "", categories: [], fromPage: false });
    expect(readListing({ ...partial, loading: false }, link, "Previous tab title")).toMatchObject({ name: "Fixture password manager", description: "Password and login vault", categories: ["Privacy"], fromPage: true });
  });

  it("a page that answered with nothing of its own is named from the address, not from a title left by the page before", () => {
    const blank = readListing({ url, title: "", ogTitle: "", ogDescription: "", categories: [] }, link, "Dark Reader – Get this Extension for Firefox");
    expect(blank).toMatchObject({ name: "Ublock Origin", description: "", categories: [], fromPage: false });
    expect(stillLoading({ url, loading: true })).toBe(true);
    expect(stillLoading({ url })).toBe(false);
    expect(stillLoading(null)).toBe(false);
    expect(LISTING_READ_SCRIPT).toContain("document.readyState");
  });

  it("first sentence, capped", () => {
    expect(firstSentence("Saves the page you are on. Then more.")).toBe("Saves the page you are on.");
    expect(firstSentence("x".repeat(400), 50)).toHaveLength(50);
  });
});

describe("matching a kind", () => {
  it("knows the common kinds by name, category and description", () => {
    expect(kindOf(listing("uBlock Origin", "Finally, an efficient blocker. Easy on CPU and memory."))).toBe("blocker");
    expect(kindOf(listing("AdGuard AdBlocker", "Unmatched adblock extension against advertising."))).toBe("blocker");
    expect(kindOf(listing("Bitwarden Password Manager", "At home, at work, or on the go, Bitwarden easily secures all your passwords."))).toBe("password");
    expect(kindOf(listing("OneTab", "Save up to 95% memory and reduce tab clutter"))).toBe("tabs");
    expect(kindOf(listing("Just Read", "A customizable reader view extension."))).toBe("reader");
    expect(kindOf(listing("Evernote Web Clipper", "Use the Evernote extension to save things you see on the web."))).toBe("clipper");
    expect(kindOf(listing("Dark Reader", "Dark mode for every website."))).toBe("dark");
    expect(kindOf(listing("Pocket", "Save articles and videos to read later."))).toBe("readlater");
    expect(kindOf(listing("Weava Highlighter", "Highlight web pages and PDFs."))).toBe("highlighter");
    expect(kindOf(listing("Distill Web Monitor", "Monitor changes on websites."))).toBe("monitor");
    expect(kindOf(listing("TLDR This", "Summarize any article in one click."))).toBe("summary");
    expect(kindOf(listing("User-Agent Switcher", "Switch your user agent quickly."))).toBe("useragent");
    expect(kindOf(listing("Google Translate", "View translations easily as you browse the web."))).toBe("translator");
  });

  it("a coupon finder, cashback or wallet is refused, never offered a built-in", () => {
    for (const l of [
      listing("Honey: Automatic Coupons & Rewards", "Save money at checkout."),
      listing("Rakuten: Get Cash Back For Shopping", "Earn cash back."),
      listing("MetaMask", "An Ethereum wallet in your browser."),
      listing("Shopping Helper", "Finds and applies coupon codes at checkout."),
      listing("Coupon Clipper", "Clips pages too."),
      listing("Coupon Hawk", "tries coupon codes on checkout pages"),
    ]) {
      const m = matchListing(l);
      expect(m.refused, l.name).toBe(true);
      expect(m.kind?.offers ?? [], l.name).toHaveLength(0);
      expect(noneSentence(m)).toContain("pays for you");
    }
  });

  it("a stray word in a description does not make a match", () => {
    const l = listing("Weather Now", "Shows the forecast in a new tab.");
    expect(scoreKind(l, must(KINDS.find((k) => k.id === "tabs"))).score).toBeLessThan(MIN_SCORE);
    expect(matchListing(l)).toEqual({ kind: null, refused: false });
    expect(matchListing(listing("", "", []))).toEqual({ kind: null, refused: false });
  });

  it("a stronger kind beats a passing mention of a refused one", () => {
    expect(matchListing(listing("Bitwarden Password Manager", "Store passwords, cards and addresses. Pay with saved cards."))).toMatchObject({ refused: false, kind: { id: "password" } });
  });

  it("every kind says what it does, and only refused or empty kinds have nothing to offer", () => {
    for (const k of KINDS) {
      expect(k.does.length, k.id).toBeGreaterThan(10);
      expect(k.words.length, k.id).toBeGreaterThan(0);
      if (k.refuse) { expect(k.offers, k.id).toHaveLength(0); expect(k.none, k.id).toBeTruthy(); }
      else if (!k.offers.length) expect(k.none, k.id).toBeTruthy();
      for (const o of k.offers) { expect(o.name.length, k.id).toBeLessThanOrEqual(20); expect(o.how, k.id).toMatch(/[.]$/); }
    }
  });
});

describe("the one sentence", () => {
  it("says what the kind does when it matched", () => {
    const l = listing("uBlock Origin", "Finally, an efficient blocker.");
    expect(oneSentence(l, matchListing(l))).toBe("uBlock Origin blocks ads and trackers on the pages you visit.");
  });

  it("quotes the listing's own first sentence when nothing matched", () => {
    const l = listing("Weather Now", "Shows the forecast in a new tab. Free.");
    expect(oneSentence(l, matchListing(l))).toBe("Weather Now, in its listing's words: “Shows the forecast in a new tab.”");
    expect(noneSentence(matchListing(l))).toContain("Nothing in Mini matches this one yet");
  });

  it("says plainly when it could not tell", () => {
    expect(oneSentence(listing("Mystery", ""), { kind: null, refused: false })).toBe("Mystery's listing doesn't say plainly what it does.");
    expect(oneSentence({ ...listing("Mystery"), fromPage: false }, { kind: null, refused: false })).toContain("couldn't read");
  });
});
