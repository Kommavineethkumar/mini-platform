// Standalone dev mode (?host=&token=…): the Portal boots outside the shell on the SDK, and talks to the host with that token.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toggle = vi.fn();
let calls: { url: string; init: RequestInit }[] = [];

beforeEach(() => {
  vi.resetModules();
  calls = [];
  toggle.mockClear();
  const win: any = { addEventListener() {}, removeEventListener() {} };
  win.parent = win; // not framed: no shell
  vi.stubGlobal("window", win);
  vi.stubGlobal("location", { search: "?host=http://127.0.0.1:7410/&token=tok_0123456789&theme=dark&account=acme&org=o_1&workspace=acme/ws&view=main" });
  vi.stubGlobal("document", { documentElement: { classList: { toggle } } });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(url.endsWith("/status") ? { version: "0.1.0", role: "desktop" } : { error: { code: "forbidden", message: "forbidden" } }), { status: url.endsWith("/status") ? 200 : 403, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("standalone dev mode", () => {
  it("boots from the query string with the dev token, context and theme", async () => {
    const H = await import("./host");
    const init = await H.boot();
    expect(init.hostUrl).toBe("http://127.0.0.1:7410");
    expect(init.token).toBe("tok_0123456789");
    expect(init.context).toMatchObject({ account: "acme", org: "o_1", workspace: "acme/ws" });
    expect(init.view).toMatchObject({ id: "main", slot: "full-page" });
    expect(init.theme).toBe("dark");
    expect(toggle).toHaveBeenCalledWith("dark", true);
  });

  it("host calls carry the dev token, and failures read as plain words", async () => {
    const H = await import("./host");
    await H.boot();
    expect(await H.hostStatus()).toMatchObject({ version: "0.1.0" });
    expect(calls[0].url).toBe("http://127.0.0.1:7410/api/v1/status");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer tok_0123456789");
    await expect(H.publishPackage({ path: "/x.minipkg", account: "acme", scope: { kind: "org", id: "o_1" } })).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("permission") });
  });

  it("goes through the portal proxy with the SDK helper", async () => {
    const H = await import("./host");
    await H.boot();
    await H.mini.portal.request("acme", "GET", "/orgs/o_1/members").catch(() => {});
    expect(calls.at(-1)!.url).toBe("http://127.0.0.1:7410/api/v1/portal/acme/orgs/o_1/members");
  });
});

describe("plain wording of transport failures", () => {
  it("turns developer-worded failures into a next step", async () => {
    const { plainText, toPortalError, NOT_REACHED } = await import("./host");
    expect(plainText("io: Connection refused (os error 61)")).toBe(NOT_REACHED);
    expect(toPortalError(new Error("Could not reach Mini: connection refused")).message).toBe(NOT_REACHED);
    expect(plainText("That person is already a member.")).toBe("That person is already a member.");
    expect(plainText("  ")).toBe("Something went wrong. Try again.");
  });
});
