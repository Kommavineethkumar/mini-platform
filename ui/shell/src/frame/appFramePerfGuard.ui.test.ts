// @vitest-environment happy-dom
// Permanent performance regression guard for Shell AppFrame:
// 1. A modern SDK sending `hello` with `bundle: 1` receives 1 `init` message and ZERO redundant
//    post-init state messages (`visibility`, `lifecycle`, `motion`, `sidebar`, `audience`, `events.status`, `pack`, `accent`, `contrast`, `appearance`).
// 2. Reopening a previously opened immutable app (`sha256` present) sets `iframe.src` synchronously
//    at t=0ms reusing its cached `/_grant/...` URL for 100% browser HTTP & V8 bytecode cache hits. When the token names
//    a different grant (the host restarted and forgot the cached one) and the frame has not said hello, it moves there once.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ShellApp } from "../api/client";

const HOST = "http://127.0.0.1:7410";
const ENTRY = "/_grant/g_cached_1/apps/dev.perf.app/1.0.0~sha123456/ui/index.html";
const STATUS = { version: "0.1.0", role: "desktop", port: 7410 };
const APP = {
  id: "dev.perf.app",
  version: "1.0.0",
  scope: { kind: "user" },
  enabled: true,
  required: false,
  source: "file",
  sha256: "sha123456",
  installedAt: 1,
  dir: "",
  manifest: {
    id: "dev.perf.app",
    name: "Perf App",
    version: "1.0.0",
    publisher: { id: "t", name: "T" },
    entry: { ui: "ui/index.html" },
    views: [{ id: "main", title: "Main", slots: ["pane"] }],
    actions: [],
    capabilities: [],
  },
} as unknown as ShellApp;

let client: typeof import("../api/client");
let AppFrame: typeof import("./AppFrame")["AppFrame"];
let clearEntryUrlCache: typeof import("./AppFrame")["clearEntryUrlCache"];
let root: HTMLDivElement | null = null;
const postedByWin = new WeakMap<object, Array<Record<string, unknown>>>();

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/`);
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.endsWith("/api/v1/dev/shell-token")) return new Response(JSON.stringify({ token: "shell-tok", hostUrl: HOST }), { status: 200 });
    if (url.includes("/api/v1/bootstrap")) return new Response(JSON.stringify({ status: STATUS }), { status: 200 });
    return new Response(JSON.stringify({}), { status: 200 });
  }));
  client = await import("../api/client");
  const store = await import("../state/store");
  store.apps.value = [APP];
  ({ AppFrame, clearEntryUrlCache } = await import("./AppFrame"));
  const { startAppLookBridge } = await import("../state/appLooks");
  startAppLookBridge(store.resolvedTheme);

  const proxies = new WeakMap<object, { postMessage: (d: unknown) => void }>();
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get() {
      let p = proxies.get(this);
      if (!p) {
        const log: Array<Record<string, unknown>> = [];
        p = { postMessage: (d: unknown) => { if (d && typeof d === "object") log.push(d as Record<string, unknown>); } };
        proxies.set(this, p);
        postedByWin.set(p, log);
      }
      return p;
    },
  });
});

afterEach(() => {
  if (root) { render(null, root); root.remove(); root = null; }
  clearEntryUrlCache();
  vi.mocked(client.api.appToken).mockRestore?.();
});

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };

describe("Shell AppFrame performance regression guards", () => {
  it("skips all redundant post-init messages when SDK advertises bundle: 1", async () => {
    await client.bootstrap();
    await client.api.bootstrap().catch(() => null);
    vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "tok_perf_1", expiresAt: Date.now() + 86_400_000, entryUrl: ENTRY } as never);

    const container = document.body.appendChild(document.createElement("div"));
    root = container;
    await act(async () => {
      render(h(AppFrame, { item: { id: "v_bundle_1", appId: APP.id, viewId: "main", slot: "pane" }, app: APP, layered: true }), container);
    });
    const win = container.querySelector("iframe")?.contentWindow;
    if (!win) throw new Error("AppFrame did not mount an iframe window");
    const posted = postedByWin.get(win);
    if (!posted) throw new Error("Missing AppFrame message log");

    window.dispatchEvent(new MessageEvent("message", {
      data: { mini: 1, type: "hello", doc: "doc_b1", bundle: 1 },
      source: win,
      origin: "null",
    }));
    await settle();

    const types = posted.map((m) => String(m.type));
    expect(types).toContain("init");
    const redundant = ["events.status", "visibility", "lifecycle", "motion", "sidebar", "audience", "pack", "accent", "contrast", "appearance"];
    for (const bad of redundant) {
      expect(types).not.toContain(bad);
    }
  });

  const FRESH = "/_grant/g_new/apps/dev.perf.app/1.0.0~sha123456/ui/index.html";

  // Opens the app once (which caches its grant URL), closes it, reopens it with the cached URL while the second token is
  // still pending, optionally lets the frame say hello, then resolves that token with `secondEntry`. `srcWrites` counts
  // every write to the reopened iframe's `src` after it opened, so pointing it at the same address again shows too.
  async function reopen(secondEntry: string, helloFirst = false): Promise<{ reopenSrc: string | null | undefined; finalSrc: string | null | undefined; srcWrites: number }> {
    await client.bootstrap();
    await client.api.bootstrap().catch(() => null);
    let resolveSecondToken: (v: unknown) => void = () => {};
    vi.spyOn(client.api, "appToken")
      .mockResolvedValueOnce({ token: "tok_1", expiresAt: Date.now() + 86_400_000, entryUrl: ENTRY } as never)
      .mockImplementationOnce(() => new Promise((r) => { resolveSecondToken = r; }) as never);

    const container = document.body.appendChild(document.createElement("div"));
    root = container;
    await act(async () => {
      render(h(AppFrame, { item: { id: "v_open_1", appId: APP.id, viewId: "main", slot: "pane" }, app: APP, layered: true }), container);
    });
    await settle();
    expect(container.querySelector("iframe")?.getAttribute("src")).toContain(ENTRY);

    // Close and reopen: the second open MUST set iframe.src synchronously at t=0ms, before its token resolves.
    await act(async () => { render(null, container); });
    await act(async () => {
      render(h(AppFrame, { item: { id: "v_open_2", appId: APP.id, viewId: "main", slot: "pane" }, app: APP, layered: true }), container);
    });
    const reopenSrc = container.querySelector("iframe")?.getAttribute("src");
    let srcWrites = 0;
    const watch = new MutationObserver((records) => { srcWrites += records.length; });
    watch.observe(container.querySelector("iframe") as HTMLIFrameElement, { attributes: true, attributeFilter: ["src"] });
    if (helloFirst) {
      window.dispatchEvent(new MessageEvent("message", {
        data: { mini: 1, type: "hello", doc: "doc_open_2" },
        source: container.querySelector("iframe")?.contentWindow,
        origin: "null",
      }));
      await settle();
    }
    resolveSecondToken({ token: "tok_2", expiresAt: Date.now() + 86_400_000, entryUrl: secondEntry });
    await settle();
    srcWrites += watch.takeRecords().length;
    watch.disconnect();
    return { reopenSrc, finalSrc: container.querySelector("iframe")?.getAttribute("src"), srcWrites };
  }

  it("reopens a previously opened immutable app at t=0ms with its cached grant URL", async () => {
    const { reopenSrc, finalSrc, srcWrites } = await reopen(ENTRY);
    expect(reopenSrc).toContain(ENTRY);
    // The same grant came back: the iframe is not pointed at it a second time (that would reload it).
    expect(finalSrc).toBe(reopenSrc);
    expect(srcWrites).toBe(0);
  });

  it("moves a frame that opened on a forgotten grant URL to the fresh one", async () => {
    const { reopenSrc, finalSrc, srcWrites } = await reopen(FRESH);
    expect(reopenSrc).toContain(ENTRY);
    expect(finalSrc).toContain(FRESH);
    expect(finalSrc).not.toContain(ENTRY);
    expect(srcWrites).toBe(1);
  });

  it("leaves a frame that already said hello on the URL it opened on", async () => {
    const { reopenSrc, finalSrc, srcWrites } = await reopen(FRESH, true);
    expect(reopenSrc).toContain(ENTRY);
    expect(finalSrc).toBe(reopenSrc);
    expect(srcWrites).toBe(0);
  });
});
