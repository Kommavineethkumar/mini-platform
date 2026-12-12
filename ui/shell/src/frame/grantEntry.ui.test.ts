// @vitest-environment happy-dom
// Where an app's frame opens. A host that answered `GET /api/v1/bootstrap` names the entry's grant path with the frame's
// token (`entryUrl`): the frame waits for the token and opens there, with no redirect from the public name. On any other
// host the frame opens on the public name at once, as before.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
/** The address without the scheme and pack the shell adds for the app's first frame (`withBoot`, `mb`). */
const noBoot = (u: string | null | undefined) => u?.replace(/&mb=[^&]*$/, "");

const HOST = "http://127.0.0.1:7410";
const APP: InstalledApp = {
  id: "dev.test.app", version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: "dev.test.app", name: "Test app", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Test app", slots: ["pane", "window"], default: "pane" }], capabilities: [] },
} as unknown as InstalledApp;
const STATUS = { version: "1.0.0", role: "desktop", profile: "default", uptimeMs: 1, relaySession: null, portals: [] };
const ENTRY = "/_grant/g0123456789abcdef/apps/dev.test.app/1.0.0/ui/index.html";
const PUBLIC = `${HOST}/apps/dev.test.app/1.0.0/ui/index.html`;

type Client = typeof import("../api/client");
let client: Client;
let AppFrame: typeof import("./AppFrame")["AppFrame"];
let grantedFrameSrc: typeof import("./AppFrame")["grantedFrameSrc"];
/** What `GET /api/v1/bootstrap` answers: a status on a host that has the route, nothing useful otherwise. */
let bootstrapBody: unknown = {};

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST });
  vi.stubGlobal("fetch", async (url: string) => new Response(JSON.stringify(String(url).includes("/api/v1/bootstrap") ? bootstrapBody : {}), { status: 200, headers: { "content-type": "application/json" } }));
  client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "settings").mockResolvedValue({} as never);
  const store = await import("../state/store");
  store.apps.value = [APP];
  ({ AppFrame, grantedFrameSrc } = await import("./AppFrame"));
  // happy-dom gives an iframe no window until its page has loaded; a browser gives it one at once.
  const proxies = new WeakMap<object, { postMessage: (d: unknown) => void }>();
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get() {
      let p = proxies.get(this);
      if (!p) { p = { postMessage: () => {} }; proxies.set(this, p); }
      return p;
    },
  });
});

let root: HTMLElement | null = null;
afterEach(() => { if (root) { render(null, root); root.remove(); root = null; } vi.mocked(client.api.appToken).mockRestore?.(); });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/** Sign in to a host that has (or lacks) the bootstrap route, then mount one frame and return its iframe. */
async function open(id: string, host: { bootstrap: unknown; token: Record<string, unknown> | Promise<Record<string, unknown>> }) {
  bootstrapBody = host.bootstrap;
  await client.bootstrap();
  await client.api.bootstrap().catch(() => null);
  vi.spyOn(client.api, "appToken").mockImplementation((async () => host.token) as never);
  root = document.createElement("div");
  document.body.appendChild(root);
  const item = { id, appId: APP.id, viewId: "main", slot: "pane" } satisfies import("../state/layout").ViewItem;
  await act(async () => { render(h(AppFrame, { item, app: APP, layered: true }), root as HTMLElement); });
  return root.querySelector("iframe") as HTMLIFrameElement;
}
const token = (extra: Record<string, unknown> = {}) => ({ token: "app-token", expiresAt: Date.now() + 86_400_000, ...extra });

describe("grantedFrameSrc", () => {
  it("is the grant path on the host, with the frame's view and instance", () => {
    expect(grantedFrameSrc(ENTRY, APP.id, "main", "v 1")).toBe(`${HOST}${ENTRY}?view=main&instance=v%201`);
    expect(grantedFrameSrc("/_grant/g1/apps/dev.test.app/1.0.0~abc123/ui/index.html", APP.id, "main", "v_1"))
      .toBe(`${HOST}/_grant/g1/apps/dev.test.app/1.0.0~abc123/ui/index.html?view=main&instance=v_1`);
  });
  it("is null for anything but a grant path of this app", () => {
    for (const bad of [
      undefined, null, 7, "", "/apps/dev.test.app/1.0.0/ui/index.html", "https://evil.example/_grant/g1/apps/dev.test.app/1.0.0/ui/index.html",
      "//evil.example/_grant/g1/apps/dev.test.app/1.0.0/ui/index.html", "/_grant/g1/apps/dev.test.app/1.0.0/../../x", "/_grant/g1//apps/dev.test.app/1.0.0/ui/index.html",
      "/_grant/g1/apps/dev.test.app/1.0.0/ui/index.html?view=other", "/_grant/g1/apps/dev.test.app/1.0.0/ui/index.html#x", "/_grant/g1/apps/dev.other.app/1.0.0/ui/index.html",
      "/_grant/g1/apps/dev.test.app/1.0.0/ui\\index.html",
    ]) expect(`${String(bad)} → ${grantedFrameSrc(bad, APP.id, "main", "v_1")}`).toBe(`${String(bad)} → null`);
  });
});

describe("where a frame opens", () => {
  it("on the public name at once, on a host without the bootstrap route", async () => {
    const iframe = await open("v_public", { bootstrap: {}, token: token() });
    expect(client.expectsEntryUrl()).toBe(false);
    expect(noBoot(iframe.getAttribute("src"))).toBe(`${PUBLIC}?view=main&instance=v_public`);
    await settle();
    expect(noBoot(iframe.getAttribute("src"))).toBe(`${PUBLIC}?view=main&instance=v_public`);
  });

  it("on the grant path its token names, once the token is there, on a host with the route", async () => {
    let issue: (t: Record<string, unknown>) => void = () => {};
    const iframe = await open("v_grant", { bootstrap: { status: STATUS }, token: new Promise((r) => { issue = r; }) });
    expect(client.expectsEntryUrl()).toBe(true);
    expect(iframe.getAttribute("src")).toBeNull(); // nothing asked of the host before the token
    issue(token({ entryUrl: ENTRY }));
    await settle();
    expect(noBoot(iframe.getAttribute("src"))).toBe(`${HOST}${ENTRY}?view=main&instance=v_grant`);
    expect(client.expectsEntryUrl()).toBe(true);
    expect(vi.mocked(client.api.appToken)).toHaveBeenCalledTimes(1);
  });

  it("on the public name when the token names no entry, and later frames stop waiting", async () => {
    const iframe = await open("v_none", { bootstrap: { status: STATUS }, token: token() });
    await settle();
    expect(noBoot(iframe.getAttribute("src"))).toBe(`${PUBLIC}?view=main&instance=v_none`);
    expect(client.expectsEntryUrl()).toBe(false);
  });

  it("on the public name when the host names a path that is not this app's grant path", async () => {
    const iframe = await open("v_bad", { bootstrap: { status: STATUS }, token: token({ entryUrl: "https://evil.example/x" }) });
    await settle();
    expect(noBoot(iframe.getAttribute("src"))).toBe(`${PUBLIC}?view=main&instance=v_bad`);
  });

  it("on the public name at once over Relay, whose host names no entry", async () => {
    const iframe = await open("v_relay", { bootstrap: { status: { ...STATUS, relaySession: "mrs_1" } }, token: token() });
    expect(client.expectsEntryUrl()).toBe(false);
    expect(noBoot(iframe.getAttribute("src"))).toBe(`${PUBLIC}?view=main&instance=v_relay`);
  });
});
