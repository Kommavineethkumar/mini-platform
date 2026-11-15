// Standalone development (`mini.ready({standalone})`) against a host that takes the caller's view from the token alone
// (crates/mini-host/src/api.rs `webview_caller_view`): the SDK never names a placeholder view the token was not minted
// for, and `mintStandalone` makes a token and init info that agree.
import { describe, expect, it } from "vitest";
import { createMini, mintStandalone } from "../src/mini";
import { fakeRoot, makeFetch } from "./harness";

const HOST = "http://127.0.0.1:7410";
const SHELL = "tok_shell_0123456789";
/** The view-scoped ops of `host.webview` (api.rs `WEBVIEW_INSTANCE_OPS`). */
const SCOPED = new Set(["create", "adopt", "closeAll", "setBounds", "show", "hide", "close", "setMuted", "navigate", "back", "forward", "reload", "stop"]);

/** A strict host: app tokens with their view claim (null: unbound); only the shell token mints them. */
function strictHost(tokens: Record<string, string | null>) {
  let minted = 0;
  const deny = (message: string) => ({ status: 403, json: { error: { code: "forbidden", message } } });
  return makeFetch((c) => {
    const token = c.headers.Authorization?.replace(/^Bearer /, "") ?? "";
    const mint = c.url.match(/\/api\/v1\/apps\/([^/]+)\/token$/);
    if (mint) {
      if (token !== SHELL) return deny("Only the shell may mint app tokens.");
      const t = `tok_app_minted_${++minted}`;
      tokens[t] = (c.body as { instance?: string }).instance ?? null;
      return { json: { token: t, expiresAt: 0 } };
    }
    if (!(token in tokens)) return { status: 401, json: { error: { code: "unauthorized", message: "bad token" } } };
    const op = c.url.split("/api/v1/cap/host.webview/")[1];
    if (op === undefined) return { json: {} };
    const claim = tokens[token];
    const header = c.headers["X-Mini-Instance"];
    if (claim && header !== undefined && header !== claim) return deny("The instance header does not match the view this token was issued for.");
    if (!claim && SCOPED.has(op)) return deny("This call acts for a view: use the token issued for that view.");
    if (op === "create") return { json: { id: "wv_1" } };
    if (op === "list") return { json: { webviews: [] } };
    return { json: { ok: true } };
  });
}

const standaloneMini = (fetch: ReturnType<typeof makeFetch>["fetch"]) =>
  createMini({ bridge: { parent: null, isTop: true, listen: () => () => {} }, fetch, root: fakeRoot(), document: undefined });
const webviewOps = (calls: { url: string }[]) => calls.filter((c) => c.url.includes("/host.webview/")).map((c) => c.url.split("/host.webview/")[1]);

describe("standalone development against a host that checks the token's view", () => {
  it("an existing {hostUrl, token} caller with a token minted for a view acts as that view (no placeholder header)", async () => {
    const host = strictHost({ tok_view_bound_01: "pane-7" });
    const mini = standaloneMini(host.fetch);
    await mini.ready({ standalone: { hostUrl: `${HOST}/`, token: "tok_view_bound_01" } });
    const wv = await mini.webview.create({ url: "https://example.com", bounds: { x: 0, y: 0, w: 10, h: 10 } });
    await mini.webview.list();
    await mini.cap("host.webview", "answerDialog", { id: wv.id, accept: true });
    await wv.navigate("https://example.org/");
    expect(webviewOps(host.calls)).toEqual(["create", "list", "answerDialog", "navigate"]);
    for (const c of host.calls) {
      expect(c.headers["X-Mini-Instance"], c.url).toBeUndefined();
      expect(c.body ?? {}, c.url).not.toHaveProperty("viewInstance");
    }
    expect(mini.view.instance).toBe("dev"); // what the page reads is unchanged for existing callers
  });

  it("an unbound token claims no view: unscoped calls work, creating a page is refused by the host", async () => {
    const host = strictHost({ tok_unbound_0001: null });
    const mini = standaloneMini(host.fetch);
    await mini.ready({ standalone: { hostUrl: HOST, token: "tok_unbound_0001" } });
    expect(await mini.webview.list()).toEqual([]);
    await expect(mini.cap("host.webview", "create", { url: "https://example.com" })).rejects.toMatchObject({ code: "forbidden" });
    expect(host.calls.every((c) => c.headers["X-Mini-Instance"] === undefined)).toBe(true);
  });

  it("mintStandalone binds the token to a view with the shell token, and the SDK then names exactly that view", async () => {
    const host = strictHost({});
    const standalone = await mintStandalone({ hostUrl: `${HOST}/`, shellToken: SHELL, appId: "dev.app", instance: "bench-1", fetch: host.fetch });
    expect(host.calls[0]).toMatchObject({ method: "POST", url: `${HOST}/api/v1/apps/dev.app/token`, body: { instance: "bench-1" } });
    expect(host.calls[0]!.headers.Authorization).toBe(`Bearer ${SHELL}`);
    expect(standalone).toMatchObject({ hostUrl: HOST, app: { id: "dev.app" }, view: { id: "main", instance: "bench-1", slot: "full-page" } });
    const mini = standaloneMini(host.fetch);
    await mini.ready({ standalone });
    expect(mini.view.instance).toBe("bench-1");
    const wv = await mini.webview.create({ url: "https://example.com", bounds: { x: 0, y: 0, w: 10, h: 10 } });
    await mini.webview.list();
    await mini.cap("host.webview", "answerDialog", { id: wv.id, accept: true });
    await wv.close();
    const ops = host.calls.filter((c) => c.url.includes("/host.webview/"));
    expect(ops.map((c) => c.url.split("/host.webview/")[1])).toEqual(["create", "list", "answerDialog", "close"]);
    for (const c of ops) expect(c.headers["X-Mini-Instance"], c.url).toBe("bench-1");
  });

  it("mintStandalone defaults the view to `dev`, and an app token cannot mint one (no identity of its choosing)", async () => {
    const host = strictHost({ tok_app_plain_01: null });
    expect((await mintStandalone({ hostUrl: HOST, shellToken: SHELL, appId: "dev.app", fetch: host.fetch })).view?.instance).toBe("dev");
    await expect(mintStandalone({ hostUrl: HOST, shellToken: "tok_app_plain_01", appId: "dev.app", instance: "pane-1", fetch: host.fetch })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("an explicit view that is not the token's own is named to the host, which refuses it (it is not masked)", async () => {
    const host = strictHost({ tok_view_bound_02: "pane-7" });
    const mini = standaloneMini(host.fetch);
    await mini.ready({ standalone: { hostUrl: HOST, token: "tok_view_bound_02", view: { id: "main", instance: "pane-1", slot: "full-page" } } });
    await expect(mini.webview.list()).rejects.toMatchObject({ code: "forbidden" });
    expect(host.calls[0]!.headers["X-Mini-Instance"]).toBe("pane-1");
  });
});
