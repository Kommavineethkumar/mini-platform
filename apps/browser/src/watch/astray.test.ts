import { describe, expect, it, vi } from "vitest";
import { READ_SCRIPT } from "./core/page";
import { loadPage } from "./load";
import { watchActions, type Ctx } from "./worker";

// Where a page leads: a redirect, or its own script, to a site the organisation blocks or to the person's own network.
const PAGE = "https://shop.example/a", TEXT = `${"The hall is open every evening this week.\n".repeat(20)}Sold out`;
const blocked = (url: string) => new URL(url).hostname === "blocked.example";
function mini(answer: { status?: number; url?: string; body?: string }, at?: string) {
  const did: string[] = [];
  const cap = vi.fn(async (capability: string, op: string, args: any = {}): Promise<any> => {
    did.push(`${capability}/${op}`);
    switch (`${capability}/${op}`) {
      case "net.fetch/request": return { status: 200, url: args.url, headers: { "content-type": "text/html" }, size: 10, body: "<div id=root></div>", ...answer };
      case "host.webview/create": return { id: "wv_1" };
      case "host.webview/eval": return { result: args.script === READ_SCRIPT ? { ready: "complete", bytes: 1, url: at, title: "Router", text: TEXT, extra: [], data: [], password: false } : null };
      case "storage.kv/get": return { value: null };
      default: return {};
    }
  });
  return { cap, did };
}

describe("a page that leads elsewhere", () => {
  it.each([["a shell", 200], ["a sign-in", 401], ["a refusal", 403]])("is not opened once it has been sent on to a blocked site, which answers with %s", async (_what, status) => {
    const m = mini({ status, url: "https://blocked.example/x" }, "https://blocked.example/x");
    for (const via of [undefined, "page"] as const) expect(await loadPage(m, PAGE, { blocked, ...(via ? { via } : {}) })).toMatchObject({ ok: false, problem: "blocked" });
    expect(m.did).not.toContain("host.webview/create");
  });
  it.each([["https://blocked.example/x", "blocked"], ["http://192.168.1.1/", "not_public"], ["http://localhost:8080/admin", "not_public"]])("is closed unread when its own script goes to %s", async (at, problem) => {
    const m = mini({}, at), r = await loadPage(m, PAGE, { blocked });
    expect(r).toMatchObject({ ok: false, problem });
    expect(JSON.stringify(r)).not.toContain("Sold out");
    expect(m.did.filter((x) => x === "host.webview/eval")).toHaveLength(1);
    expect(m.did).toContain("host.webview/close");
  });
  it("is read as before when it stays on the public web", async () => {
    expect(await loadPage(mini({}, "https://shop.example/b"), PAGE, { blocked })).toMatchObject({ ok: true, reading: { url: "https://shop.example/b" } });
  });
});

describe("a link that lets somebody in", () => {
  it.each(["https://app.example/magic-link/9f3ab2c4d5e6f7a8b9", "https://app.example/a?access_token=abc123"])("%s is neither watched nor asked for", async (url) => {
    const m = mini({}), ctx: Ctx = { cap: m.cap, actor: { kind: "user" } };
    for (const run of [watchActions["browser.watch.create.v1"], watchActions["browser.watch.try.v1"], watchActions["browser.prices.read.v1"]]) await expect(run({ url }, ctx)).rejects.toMatchObject({ code: "invalid_input", detail: { reason: "sign_in_link" } });
    expect(m.did).not.toContain("net.fetch/request");
  });
});
