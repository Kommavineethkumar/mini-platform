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

describe("package upload", () => {
  it("sends the picked file as multipart with the token and no JSON content type", async () => {
    const H = await import("./host");
    await H.boot();
    const file = new File([new Uint8Array([1, 2, 3])], "notes.minipkg");
    await H.uploadPackage("acme", file, { scopeKind: "org", scopeId: "o_1", availability: "all" }).catch(() => {});
    const call = calls.at(-1);
    if (!call) throw new Error("no request was sent");
    expect(call.url).toBe("http://127.0.0.1:7410/api/v1/portal/acme/packages");
    expect(call.init.method).toBe("POST");
    const headers = new Headers(call.init.headers as HeadersInit);
    expect(headers.get("authorization")).toBe("Bearer tok_0123456789");
    expect(headers.get("content-type") ?? "").not.toContain("application/json");
    const body = call.init.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get("scopeKind")).toBe("org");
    expect(body.get("scopeId")).toBe("o_1");
    expect((body.get("file") as File).name).toBe("notes.minipkg");
  });

  it("words a too-large file as the person's input, not a fault in Mini", async () => {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response("Payload Too Large", { status: 413 });
    });
    const H = await import("./host");
    await H.boot();
    const file = new File([new Uint8Array([1])], "big.minipkg");
    await expect(H.uploadPackage("acme", file, { scopeKind: "org" })).rejects.toMatchObject({ code: "invalid_input" });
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

it("never shows the id of somebody who left while they were being picked", async () => {
  const { toPortalError } = await import("./host");
  const says = (message: string) => toPortalError({ code: "invalid_input", status: 400, message }).message;
  expect(says("usr_01a2cc6f8d3170 is not an active member of the organisation.")).toBe("They are not in the organisation any more.");
  expect(says("transferTo must be an active member of this organisation.")).toBe("Whoever was to take over is not in the organisation any more. Choose somebody else.");
  expect(says("The requester is no longer an active member of the organisation.")).toBe("The requester is no longer an active member of the organisation.");
});
