// "Watch this page" (everyday basics, round two): starts Recipes' own "Watch a web page" recipe for the page in front, through
// Recipes' public action, and says plainly when it runs.
import { describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { WATCH_AT, WATCH_QUERY_NOTE, WATCH_RECIPE, WATCH_SECRET_PARAMS, WATCH_STRIPPED_NOTE, WATCH_WHEN, canWatch, watchIdFor, watchNotes, watchRequest, watchUrl } from "./core/watchPage";
import { CREATE_ACTION, LIST_ACTION, startWatch } from "./watchPage";

const tab = (url: string, extra: Record<string, unknown> = {}) => ({ id: "t1", url, title: "Prices", private: false, agent: false, ...extra });

describe("which pages can be watched", () => {
  it("a web page in the person's own tab; never a private tab, an agent's tab or one of the Browser's own pages", () => {
    expect(canWatch(tab("https://shop.example/prices"))).toBe(true);
    expect(canWatch(tab("http://shop.example/"))).toBe(true);
    expect(canWatch(tab("https://shop.example/", { private: true }))).toBe(false);
    expect(canWatch(tab("https://shop.example/", { agent: true }))).toBe(false);
    expect(canWatch(tab("mini://history"))).toBe(false);
    expect(canWatch(tab("file:///etc/hosts"))).toBe(false);
    expect(canWatch(null)).toBe(false);
  });

  it("a sign-in name or password written in the address is never handed over", () => {
    expect(watchUrl("https://ada:hunter2@shop.example/prices?x=1#top")).toBe("https://shop.example/prices?x=1");
    expect(JSON.stringify(watchRequest(tab("https://ada:hunter2@shop.example/prices")))).not.toMatch(/ada|hunter2/);
  });

  it("a sign-in key written after the ? is never handed over: the watch would replay it every day", () => {
    // A password-reset link, a signed download link, a magic sign-in link.
    expect(watchUrl("https://shop.example/reset?token=abc123&lang=en")).toBe("https://shop.example/reset?lang=en");
    expect(watchUrl("https://files.example/report.pdf?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIA&X-Amz-Expires=60&page=2")).toBe("https://files.example/report.pdf?X-Amz-Expires=60&page=2");
    expect(watchUrl("https://app.example/in?ACCESS_TOKEN=zzz&Sig=1&code=4%2F0A")).toBe("https://app.example/in");
    for (const name of WATCH_SECRET_PARAMS) {
      expect(watchUrl(`https://shop.example/p?${name}=s3cret&q=shoes`), name).toBe("https://shop.example/p?q=shoes");
    }
    const req = watchRequest(tab("https://shop.example/reset?token=abc123&lang=en"));
    expect(JSON.stringify(req)).not.toContain("abc123");
    // The id is made from the address that is kept, so the same page with a fresh key is the same watch.
    expect(req?.inputs.watchId).toBe(watchIdFor("https://shop.example/reset?lang=en"));
    // An ordinary query is left exactly as it was written.
    expect(watchUrl("https://shop.example/search?q=red+shoes&page=2")).toBe("https://shop.example/search?q=red+shoes&page=2");
    expect(watchUrl("https://shop.example/prices")).toBe("https://shop.example/prices");
  });

  it("the question warns when the address still carries something after the ?, and says when a key was left out", () => {
    expect(watchNotes("https://shop.example/prices")).toEqual([]);
    expect(watchNotes("https://shop.example/search?q=shoes")).toEqual([WATCH_QUERY_NOTE]);
    expect(watchNotes("https://shop.example/reset?token=abc123")).toEqual([WATCH_STRIPPED_NOTE]);
    expect(watchNotes("https://shop.example/reset?token=abc123&lang=en")).toEqual([WATCH_STRIPPED_NOTE, WATCH_QUERY_NOTE]);
    expect(watchNotes("mini://history")).toEqual([]);
    expect(WATCH_QUERY_NOTE).toContain("saved with the watch");
  });

  it("the request names the built-in recipe, the page, a stable id for it, and a daily time", () => {
    const req = watchRequest(tab("https://shop.example/prices"));
    expect(req).toEqual({
      recipeId: WATCH_RECIPE, label: "Watch shop.example", daily: WATCH_AT, notify: "toast",
      inputs: { url: "https://shop.example/prices", watchId: watchIdFor("https://shop.example/prices") },
    });
    expect(WATCH_RECIPE).toBe("watch-page");
    expect(req?.inputs.watchId).toMatch(/^[a-zA-Z0-9_-]{1,80}$/);
    expect(watchIdFor("https://shop.example/prices")).toBe(watchIdFor("https://shop.example/prices"));
    expect(watchIdFor("https://shop.example/prices")).not.toBe(watchIdFor("https://shop.example/other"));
    expect(watchRequest(tab("https://shop.example/", { private: true }))).toBeNull();
  });

  it("one page is one watch wherever on it the person is: the part after # is not part of the page", () => {
    expect(watchUrl("https://shop.example/prices#a")).toBe("https://shop.example/prices");
    expect(watchUrl("https://shop.example/prices#b")).toBe(watchUrl("https://shop.example/prices#a"));
    const [a, b, plain] = [watchRequest(tab("https://shop.example/prices#a")), watchRequest(tab("https://shop.example/prices#b")), watchRequest(tab("https://shop.example/prices"))];
    expect(a?.inputs).toEqual(plain?.inputs);
    expect(b?.inputs.watchId).toBe(plain?.inputs.watchId);
    // the query is part of the page
    expect(watchRequest(tab("https://shop.example/prices?page=2#a"))?.inputs.watchId).not.toBe(plain?.inputs.watchId);
  });

  it("says honestly that it only runs while Mini is open", () => {
    expect(WATCH_WHEN).toContain("only while Mini is open");
    expect(WATCH_WHEN).toContain("Browser");
  });
});

describe("startWatch", () => {
  const routine = (url: string, recipeId = WATCH_RECIPE) => ({ id: "rt1", recipeId, inputs: { url, watchId: "x" } });

  it("starts the page-watch recipe for the current page through Recipes' own action", async () => {
    const call = vi.fn(async (action: string, _input: unknown) => (action === LIST_ACTION ? { routines: [routine("https://other.example/")] } : { routine: { id: "rt2" } }));
    expect(await startWatch(tab("https://shop.example/prices"), { call })).toEqual({ kind: "started" });
    expect(call.mock.calls.map((c) => c[0])).toEqual([LIST_ACTION, CREATE_ACTION]);
    expect(CREATE_ACTION).toBe("recipes.routine.create.v1");
    expect(call.mock.calls[1]?.[1]).toEqual(watchRequest(tab("https://shop.example/prices")));
  });

  it("a page already watched is not watched twice", async () => {
    const call = vi.fn(async () => ({ routines: [routine("https://shop.example/prices")] }));
    expect(await startWatch(tab("https://shop.example/prices"), { call })).toEqual({ kind: "already" });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("without Recipes it starts nothing and says Recipes isn't installed", async () => {
    const call = vi.fn(async () => { throw new MiniApiError("not_found", "No installed app provides recipes.routine.list.v1 here.", 404); });
    expect(await startWatch(tab("https://shop.example/prices"), { call })).toEqual({ kind: "refused", text: "Recipes isn't installed here." });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("a recipe that was removed, a no from the person, and any other failure are said in plain words", async () => {
    const failing = (err: unknown) => vi.fn(async (action: string) => { if (action === LIST_ACTION) return { routines: [] }; throw err; });
    expect(await startWatch(tab("https://shop.example/"), { call: failing(new MiniApiError("not_found", 'There is no recipe "watch-page".')) }))
      .toEqual({ kind: "refused", text: "Recipes no longer has its “Watch a web page” recipe. Put it back in Recipes, then try again." });
    expect(await startWatch(tab("https://shop.example/"), { call: failing(new MiniApiError("request_denied", "No.")) }))
      .toEqual({ kind: "refused", text: "Nothing was started." });
    expect(await startWatch(tab("https://shop.example/"), { call: failing(new Error("boom")) }))
      .toEqual({ kind: "refused", text: "Recipes couldn't start the watch: boom" });
  });

  it("a private tab is refused before anything is called", async () => {
    const call = vi.fn();
    expect(await startWatch(tab("https://shop.example/", { private: true }), { call })).toEqual({ kind: "refused", text: "Private tabs can't be watched." });
    expect(await startWatch(tab("mini://newtab"), { call })).toEqual({ kind: "refused", text: "Open a web page first." });
    expect(call).not.toHaveBeenCalled();
  });
});
