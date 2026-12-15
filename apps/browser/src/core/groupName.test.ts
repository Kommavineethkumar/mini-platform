import { describe, expect, it } from "vitest";
import { suggestGroupName } from "./groupName";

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
