import { describe, expect, it } from "vitest";
import worker from "../worker";
import { historyText, isSearchPage, isSignInPage, withoutTop } from "./noteText";
import { KV, type BookmarksState, type HistoryEntry, type TabsState } from "./types";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
const visit = (url: string, title: string, visitedAt: number): HistoryEntry => ({ url, title, visitedAt, by: "you" });
const ctx = (kv: Record<string, unknown>, actor?: { kind: string }) => ({ ...(actor ? { actor } : {}), cap: async (_c: string, op: string, a?: Record<string, unknown>) => { if (op !== "get") throw new Error(`wrote with ${op}`); return { value: kv[String(a?.key)] ?? null }; } });

describe("history in words", () => {
  it("lists pages by day, each address once, and keeps a title from becoming a heading", () => {
    const text = historyText([
      visit("https://a.example/post", "# A post\n# more", at(24, 12)),
      visit("https://b.example/", "B [x](https://evil.example)", at(24, 11)),
      visit("https://www.google.com/search?q=secret", "secret - Google Search", at(24, 10)),
      visit("https://accounts.google.com/v3/signin", "Sign in", at(24, 10)),
      visit("https://a.example/post#part", "A post", at(23, 9)),
      visit("https://c.example/x", "", at(23, 8)),
    ]);
    expect(text).toBe("## Thu 24 Dec\n\n- [# A post # more](https://a.example/post)\n- [B \\[x\\](https://evil.example)](https://b.example/)\n\n## Wed 23 Dec\n\n- [c.example](https://c.example/x)");
  });
  it("tells search and sign-in pages from pages to read", () => {
    for (const u of ["https://duckduckgo.com/?q=x", "https://www.bing.com/search?q=x", "https://www.google.co.in/search?hl=en&q=x", "https://search.brave.com/search?q=x"]) expect(isSearchPage(u), u).toBe(true);
    for (const u of ["https://docs.google.com/document/d/1", "https://example.com/?q=x", "https://www.google.com/maps"]) expect(isSearchPage(u), u).toBe(false);
    for (const u of ["https://login.example.com/", "https://example.com/users/sign_in", "https://example.com/login.php", "https://github.com/login/oauth/authorize?x=1", "https://app.example/cb?code=abc", "https://app.example/reset?token=abc", "https://me:pw@example.com/"]) expect(isSignInPage(u), u).toBe(true);
    for (const u of ["https://example.com/blog/how-to-sign-in", "https://example.com/login-page-design", "https://id.wikipedia.org/wiki/Kopi", "https://example.com/authors/x"]) expect(isSignInPage(u), u).toBe(false);
  });
  it("stops at the size it is given and says how much is missing", () => {
    const many = Array.from({ length: 50 }, (_, i) => visit(`https://a.example/${i}`, `Page ${i}`, at(24, 12)));
    const text = historyText(many, 400);
    expect(text.length).toBeLessThan(450);
    expect(text).toMatch(/\n\n\d+ more pages are not listed here\.$/);
  });
});

describe("the reading actions", () => {
  const bookmarks: BookmarksState = {
    folders: [{ id: "f1", name: "Recipes" }, { id: "f2", name: "Work" }],
    items: [
      { id: "1", url: "https://a.example/", title: "A", folder: null, addedAt: 1 },
      { id: "2", url: "https://b.example/", title: "B", folder: "f1", addedAt: 5 },
      { id: "3", url: "https://c.example/", title: "C", folder: "f1", addedAt: 3 },
      { id: "4", url: "https://hidden.example/", title: "Hidden", folder: "f1", addedAt: 9, private: true },
    ],
  };
  const list = worker["browser.bookmarks.list.v1"];
  const kv = { [KV.bookmarks]: bookmarks };
  it("bookmarks: everything as before, with a count and links by folder", async () => {
    const out = await list({}, ctx(kv));
    expect(out).toMatchObject({ folders: ["Recipes", "Work"], count: 3 });
    expect(out.bookmarks[1]).toEqual({ id: "2", url: "https://b.example/", title: "B", folder: "Recipes", addedAt: 5 });
    expect(out.text).toBe("- [A](https://a.example/)\n\n## Recipes\n\n- [B](https://b.example/)\n- [C](https://c.example/)");
    expect(JSON.stringify(out)).not.toContain("hidden.example");
    expect((await list({}, ctx(kv, { kind: "user" }))).text).toContain("hidden.example");
    expect(await list(undefined, ctx({}))).toEqual({ folders: [], bookmarks: [], count: 0, text: "" });
  });
  it("bookmarks: only since a time, in a folder, or the newest", async () => {
    const ids = async (input: Record<string, unknown>) => (await list(input, ctx(kv))).bookmarks.map((b) => b.id);
    expect(await ids({ sinceMs: 3 })).toEqual(["2", "3"]);
    expect(await ids({ folder: " recipes" })).toEqual(["2", "3"]);
    expect(await ids({ limit: 1 })).toEqual(["2"]);
    expect(await ids({ sinceMs: null, folder: "", limit: null })).toEqual(["1", "2", "3"]);
    await expect(list({ folder: "Nope" }, ctx(kv))).rejects.toMatchObject({ code: "invalid_input", message: "There is no bookmark folder with that name." });
    for (const bad of [{ sinceMs: "x" }, { limit: 0 }, { folder: 3 }]) await expect(list(bad, ctx(kv))).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("open tabs: only the tabs, never a private one", async () => {
    const tab = (o: object) => ({ group: null, pinned: false, private: false, agent: false, lastActive: 1, ...o });
    const tabs = { rev: 1, activeId: "a", groups: [{ id: "g", name: "Trip", color: "#000", collapsed: false }], tabs: [tab({ id: "a", url: "https://a.example/", title: "A", group: "g" }), tab({ id: "p", url: "https://secret.example/", title: "S", private: true }), tab({ id: "b", url: "https://b.example/", title: "B" })] } as unknown as TabsState;
    const out = await worker["browser.tabs.export.v1"]({}, ctx({ ...kv, [KV.tabs]: tabs }, { kind: "user" }));
    expect(out).toMatchObject({ count: 2, text: "## Trip\n\n- [A](https://a.example/)\n\n## Other tabs\n\n- [B](https://b.example/)" });
    expect(out.markdown).toContain("# Bookmarks");
    expect(withoutTop("")).toBe("");
  });
  it("history: a count and the pages beside the entries", async () => {
    const out = await worker["browser.history.search.v1"]({}, ctx({ [KV.history]: [visit("https://a.example/", "A", at(24, 9))] }));
    expect(out).toMatchObject({ count: 1, text: "## Thu 24 Dec\n\n- [A](https://a.example/)" });
  });
});
