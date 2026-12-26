import { describe, expect, it } from "vitest";
import { atSection, linkPlace, openPageOf, sameTabNote } from "./sameTab";
import type { Tab } from "./types";

const tab = (id: string, url: string, more: Partial<Tab> = {}) => ({ id, url, title: "", pinned: false, private: false, agent: false, lastActive: 1, ...more }) as Tab;
const mine = { profile: null };
const PR = "https://github.com/acme/app/pull/12";

describe("which open tab a link goes to", () => {
  it("knows the page by any of its addresses, and opens nothing in place of another page", () => {
    const doc = tab("doc", "https://docs.google.com/document/d/abcdefghij123/edit?tab=t.0");
    const site = tab("site", "https://www.a.example/post/?utm_source=x");
    const tabs = [doc, site, tab("pr", `${PR}/files`)];
    expect(openPageOf("https://docs.google.com/document/d/abcdefghij123/view", tabs, mine)).toBe(doc);
    expect(openPageOf("http://a.example/post", tabs, mine)).toBe(site);
    expect(openPageOf(PR, tabs, mine)?.id).toBe("pr");
    expect(openPageOf("https://a.example/other", tabs, mine)).toBeUndefined();
    expect(openPageOf("https://a.example/post?id=2", [tab("x", "https://a.example/post?id=3")], mine)).toBeUndefined();
  });

  it("never picks a private, agent or snoozed tab or a preview; a sleeping one counts", () => {
    const not: Partial<Tab>[] = [{ private: true }, { agent: true }, { snoozedUntil: 5 }, { peek: true }];
    for (const more of not) expect(openPageOf(PR, [tab("x", PR, more)], mine)).toBeUndefined();
    expect(openPageOf(PR, [tab("s", PR, { sleeping: true })], mine)?.id).toBe("s");
  });

  it("stays in the profile the link would open in", () => {
    const tabs = [tab("home", PR), tab("work", PR, { profile: "project-work" })];
    expect(openPageOf(PR, tabs, mine)?.id).toBe("home");
    expect(openPageOf(PR, tabs, { profile: "project-work" })?.id).toBe("work");
    expect(openPageOf(PR, tabs, { profile: "project-other" })).toBeUndefined();
  });

  it("prefers the tab the same thing opened, then the one in front, then the one used last", () => {
    const from = { appId: "dev.mini.notes", id: "n1" };
    const tabs = [tab("old", PR, { openedBy: from }), tab("new", PR, { lastActive: 9 }), tab("newer", PR, { lastActive: 10, openedBy: { appId: "dev.mini.agent", id: "n1" } })];
    expect(openPageOf(PR, tabs, { ...mine, openedBy: from })?.id).toBe("old");
    expect(openPageOf(PR, tabs, mine)?.id).toBe("newer");
    expect(openPageOf(PR, tabs, { ...mine, activeId: "new" })?.id).toBe("new");
  });

  it("puts a tab at the link's own address before one on another address of the page", () => {
    const from = { appId: "dev.mini.notes", id: "n1" };
    const tabs = [tab("files", `${PR}/files`, { lastActive: 9, openedBy: from }), tab("talk", `${PR}#note-1`)];
    expect(openPageOf(PR, tabs, { ...mine, openedBy: from })?.id).toBe("talk");
  });

  it("takes an address the page rule does not read only letter by letter", () => {
    const odd = "https://user@a.example/x";
    expect(openPageOf(odd, [tab("o", odd)], mine)?.id).toBe("o");
    expect(openPageOf(odd, [tab("o", "https://a.example/x")], mine)).toBeUndefined();
  });
});

describe("where the link points in that tab", () => {
  it.each([
    ["https://a.example/p", "https://www.a.example/p/?utm_source=x", "here"],
    ["https://a.example/p", "https://a.example/p#two", "here"],
    ["https://a.example/p#two", "https://a.example/p#two", "here"],
    ["https://a.example/p#two", "https://www.a.example/p?utm_source=x#one", "section"],
    ["https://a.example/p?sort=new", "https://a.example/p", "elsewhere"],
    ["https://a.example/p?sort=new#two", "https://a.example/p", "elsewhere"],
    [PR, `${PR}/files`, "elsewhere"],
    ["https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "elsewhere"],
    ["https://a.example/#/inbox/", "https://a.example/#/inbox", "here"],
    ["https://a.example/#/inbox", "https://a.example/#two", "elsewhere"],
  ])("%s with the tab at %s is %s", (link, at, place) => expect(linkPlace(link, at)).toBe(place));

  it("changes only the section of the tab's own address, so the page is not loaded again", () => {
    expect(atSection("http://a.example/p#two", "https://www.a.example/p?utm_source=x#one")).toBe("https://www.a.example/p?utm_source=x#two");
  });
});

it("says it once and quietly: nothing when the tab was in front already, unless the link points somewhere else", () => {
  expect(sameTabNote(true, false)).toEqual({ text: "This page was already open", label: "Open another copy" });
  expect(sameTabNote(true, true)).toBeNull();
  expect(sameTabNote(false, false)).toEqual({ text: "This page was already open, at another address", label: "Open the link itself" });
  expect(sameTabNote(false, true)).toEqual(sameTabNote(false, false));
});
