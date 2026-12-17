import { describe, expect, it } from "vitest";
import { MAX_GROUP_NAME, suggestGroupName, uniqueGroupName } from "./groupName";

const web = (url: string) => ({ url, private: false, agent: false });

describe("suggestGroupName", () => {
  it("a tab on a site is named after the site", () => {
    expect(suggestGroupName(web("https://www.github.com/mini/pull/1"), [])).toBe("Github");
  });

  it("subdomains share the site name", () => {
    expect(suggestGroupName(web("https://docs.github.com/en"), [])).toBe("Github");
    expect(suggestGroupName(web("https://github.com/"), [])).toBe("Github");
  });

  it("country-style hosts use the name before the suffix", () => {
    expect(suggestGroupName(web("https://www.bbc.co.uk/news"), [])).toBe("Bbc");
    expect(suggestGroupName(web("https://foo.com.au/"), [])).toBe("Foo");
  });

  it("short site names are not skipped", () => {
    expect(suggestGroupName(web("https://docs.npm.com/"), [])).toBe("Npm");
    expect(suggestGroupName(web("https://app.box.com/"), [])).toBe("Box");
    expect(suggestGroupName(web("https://m.vk.com/"), [])).toBe("Vk");
    expect(suggestGroupName(web("https://console.aws.com/"), [])).toBe("Aws");
    expect(suggestGroupName(web("https://support.hp.com/"), [])).toBe("Hp");
  });

  it("a port is ignored", () => {
    expect(suggestGroupName(web("https://a.example:8080/"), [])).toBe("A");
  });

  it("bad hosts are not sites", () => {
    for (const url of ["http://192.168.1.4/", "http://[::1]:3000/", "http://localhost:3000/", "https://xn--bcher-kva.example/", "https://123.example/", "mini://settings", "about:blank", ""]) {
      expect(suggestGroupName(web(url), []), url).toBe("Group 1");
    }
  });

  it("private and agent tabs are never read", () => {
    expect(suggestGroupName({ url: "https://bank.example/", private: true, agent: false }, [])).toBe("Group 1");
    expect(suggestGroupName({ url: "https://other.example/", private: false, agent: true }, [])).toBe("Group 1");
  });

  it("only the url is read", () => {
    const tab = { ...web("https://www.github.com/x"), title: "Quarterly budget", name: "Secret plans" };
    expect(suggestGroupName(tab, [])).toBe("Github");
  });

  it("a taken name gets a number", () => {
    expect(suggestGroupName(web("https://github.com/"), ["Github"])).toBe("Github 2");
    expect(suggestGroupName(web("https://github.com/"), ["github", "Github 2"])).toBe("Github 3");
    expect(suggestGroupName(web("https://github.com/"), ["  GITHUB  "])).toBe("Github 2");
  });

  it("fallback numbers from the group count and skips taken ones", () => {
    expect(suggestGroupName(web(""), ["x", "y"])).toBe("Group 3");
    expect(suggestGroupName(web(""), ["x", "Group 3"])).toBe("Group 4");
  });

  it("names are at most 40 characters", () => {
    const tab = web(`https://${"a".repeat(60)}.com/`);
    const first = suggestGroupName(tab, []);
    expect(first.length).toBeLessThanOrEqual(40);
    const second = suggestGroupName(tab, [first]);
    expect(second.length).toBeGreaterThan(0);
    expect(second.length).toBeLessThanOrEqual(40);
    expect(second).not.toBe(first);
  });
});

import { suggestGroupNameFor } from "./groupName";

const pg = (url: string, title = "", extra: Record<string, boolean> = {}) => ({ url, title, private: false, agent: false, ...extra });

describe("suggestGroupNameFor", () => {
  it("one site on at least two thirds of the tabs names the group", () => {
    const tabs = [pg("https://github.com/a"), pg("https://docs.github.com/b"), pg("https://example.org/c")];
    expect(suggestGroupNameFor(tabs, [], "")).toBe("Github");
  });

  it("half the tabs on one site is not enough", () => {
    const tabs = [pg("https://github.com/a", "Rust async book"), pg("https://example.org/c", "Rust async notes")];
    expect(suggestGroupNameFor(tabs, [], "")).toBe("Rust async");
  });

  it("words several tabs share name the group, in the order they first appear, at most two", () => {
    const tabs = [
      pg("https://a.test/1", "Tokio runtime guide"),
      pg("https://b.test/2", "Tokio runtime internals"),
      pg("https://c.test/3", "Guide to tokio runtime"),
    ];
    expect(suggestGroupNameFor(tabs, [], "")).toBe("Tokio runtime");
  });

  it("filler words, numbers and short words never name a group", () => {
    const tabs = [pg("https://a.test/1", "The 2024 guide to it"), pg("https://b.test/2", "The 2024 page for it")];
    expect(suggestGroupNameFor(tabs, [], "")).toBe("Group 1");
  });

  it("a word on only one tab is not shared", () => {
    const tabs = [pg("https://a.test/1", "Kayaks"), pg("https://b.test/2", "Bicycles"), pg("https://c.test/3", "Tents")];
    expect(suggestGroupNameFor(tabs, ["Group 1"], "")).toBe("Group 2");
  });

  it("private and agent tabs do not count", () => {
    const tabs = [pg("https://secret.test/", "x", { private: true }), pg("https://bot.test/", "x", { agent: true }), pg("https://github.com/a")];
    expect(suggestGroupNameFor(tabs, [], "")).toBe("Github");
  });

  it("a name that is still right is kept, numbered or not", () => {
    const tabs = [pg("https://github.com/a")];
    expect(suggestGroupNameFor(tabs, ["Github"], "Github 3")).toBe("Github 3");
    expect(suggestGroupNameFor(tabs, [], "Github")).toBe("Github");
  });

  it("another group's name makes a number", () => {
    expect(suggestGroupNameFor([pg("https://github.com/a")], ["Github"], "")).toBe("Github 2");
  });

  it("a group with no counting tab keeps its name", () => {
    expect(suggestGroupNameFor([pg("https://x.test/", "", { agent: true })], [], "Mine")).toBe("Mine");
  });

  it("a name stays within the limit", () => {
    const long = "a".repeat(60);
    expect(suggestGroupNameFor([pg(`https://${long}.com/`)], [], "").length).toBeLessThanOrEqual(40);
  });

  it("a group of addresses with no site falls back to Group N and keeps it", () => {
    const tabs = [pg("http://192.168.0.1/"), pg("http://localhost:3000/")];
    expect(suggestGroupNameFor(tabs, ["Github"], "")).toBe("Group 2");
    expect(suggestGroupNameFor(tabs, ["Github"], "Group 7")).toBe("Group 7");
  });
  it("a name cut at the limit never splits a letter outside the basic plane", () => {
    const word = `a${"\u{1d4d0}".repeat(30)}`;
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    const t = (url: string) => ({ url, title: `${word} notes`, private: false, agent: false });
    const name = suggestGroupNameFor([t("http://localhost/a"), t("http://localhost/b")], [], "");
    expect(name.length).toBeLessThanOrEqual(40);
    expect(lone.test(name)).toBe(false);
    const second = suggestGroupNameFor([t("http://localhost/a"), t("http://localhost/b")], [name], "");
    expect(lone.test(second)).toBe(false);
    expect(second.length).toBeLessThanOrEqual(40);
  });
});

describe("uniqueGroupName", () => {
  it("keeps the name when no other group has it", () => {
    expect(uniqueGroupName("Trip", ["Work"])).toBe("Trip");
  });

  it("adds the next free number when the name is taken, ignoring case", () => {
    expect(uniqueGroupName("Trip", ["trip"])).toBe("Trip 2");
    expect(uniqueGroupName("Trip", ["Trip", "Trip 2"])).toBe("Trip 3");
  });

  it("calls a blank name Group", () => {
    expect(uniqueGroupName("  ", [])).toBe("Group");
    expect(uniqueGroupName("", ["Group"])).toBe("Group 2");
  });

  it("keeps a long name inside the limit when a number is added", () => {
    const long = "x".repeat(60);
    const first = uniqueGroupName(long, []);
    expect(first).toHaveLength(MAX_GROUP_NAME);
    const second = uniqueGroupName(long, [first]);
    expect(second.length).toBeLessThanOrEqual(MAX_GROUP_NAME);
    expect(second.endsWith(" 2")).toBe(true);
  });
});
