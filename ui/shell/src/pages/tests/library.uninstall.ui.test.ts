// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppSettings } from "../library/AppSettings";
import { api, bootstrap, HostError } from "../../api/client";
import { request as httpRequest } from "node:http";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { must } from "../../testSupport";
import { guardedHostFixture } from "../../../../../tools/e2e/guarded-host-fixture";

const fixture = (id: string, name: string, version = "1.0.0", workspace = "test-a", reviewed = true) => ({
  id, version, scope: { kind: "workspace", id: workspace }, source: "local", sha256: version,
  installedAt: 1, enabled: true, required: false, settings: {}, grants: [],
  ...(reviewed ? { uninstallReview: { keep: `keep-${id}`, purge: `purge-${id}` } } : {}),
  manifest: { id, name, version, publisher: { name: "Fixture" }, actions: [], views: [], capabilities: [] },
}) as unknown as Awaited<ReturnType<typeof api.app>>;

const removalReceipt = (app: ReturnType<typeof fixture>, purged = false) => ({ removed: app.id, scope: app.scope, purged, stillRunning: 0 });

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const dialog = () => document.body.querySelector('[role="dialog"]');
const button = (label: string, within: ParentNode = root) =>
  [...within.querySelectorAll("button")].find(btn => btn.textContent?.trim() === label);
const theDialog = () => must(dialog(), "the dialog");
const press = (label: string, within: ParentNode = root) => must(button(label, within), `the ${label} button`);
const mount = (id: string, onGone = vi.fn(), toast = vi.fn()) => act(async () => {
  render(h(AppSettings, { appId: id, tree: undefined, onBack() {}, openApp() {}, toast, onGone }), root);
});
const openReview = async () => {
  await vi.waitFor(() => expect(button("Uninstall")).toBeDefined());
  await act(() => press("Uninstall").click());
  expect(dialog()).not.toBeNull();
};

it("does not carry an uninstall confirmation over to a different app", async () => {
  const first = fixture("dev.fixture.first", "First fixture");
  const second = fixture("dev.fixture.second", "Second fixture", "1.0.0", "test-b");
  vi.spyOn(api, "app").mockImplementation(async id => id === first.id ? first : second);
  const uninstall = vi.spyOn(api, "uninstallReviewed").mockResolvedValue(removalReceipt(second));
  await mount(first.id);
  await openReview();
  expect(dialog()?.textContent).toContain("Uninstall First fixture?");
  await mount(second.id);
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Second fixture"));
  expect(dialog()).toBeNull();
  expect(uninstall).not.toHaveBeenCalled();
  await openReview();
  await act(() => press("Uninstall", theDialog()).click());
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(second.id, "workspace:test-b", `keep-${second.id}`, false);
});

it("sends only one uninstall when Confirm is pressed twice before repaint", async () => {
  const app = fixture("dev.fixture.first", "First fixture");
  vi.spyOn(api, "app").mockResolvedValue(app);
  let finish!: (v: ReturnType<typeof removalReceipt>) => void;
  const pending = new Promise<ReturnType<typeof removalReceipt>>(resolve => { finish = resolve; });
  const uninstall = vi.spyOn(api, "uninstallReviewed").mockReturnValue(pending);
  const gone = vi.fn();
  await mount(app.id, gone);
  await openReview();
  const confirm = press("Uninstall", theDialog());
  await act(() => { confirm.click(); confirm.click(); });
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", `keep-${app.id}`, false);
  await act(async () => { finish(removalReceipt(app)); await pending; });
  expect(gone).toHaveBeenCalledTimes(1);
});

it("does not navigate away from a replacement app when the original removal finishes", async () => {
  const first = fixture("dev.fixture.first", "First fixture");
  const second = fixture("dev.fixture.second", "Second fixture", "1.0.0", "test-b");
  vi.spyOn(api, "app").mockImplementation(async id => id === first.id ? first : second);
  let finish!: (v: ReturnType<typeof removalReceipt>) => void;
  const pending = new Promise<ReturnType<typeof removalReceipt>>(resolve => { finish = resolve; });
  const uninstall = vi.spyOn(api, "uninstallReviewed").mockReturnValue(pending);
  const gone = vi.fn();
  await mount(first.id, gone);
  await openReview();
  await act(() => press("Uninstall", theDialog()).click());
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(first.id, "workspace:test-a", `keep-${first.id}`, false);
  await mount(second.id, gone);
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Second fixture"));
  await act(async () => { finish(removalReceipt(first)); await pending; });
  expect(dialog()).toBeNull();
  expect(gone).not.toHaveBeenCalled();
  expect(root.querySelector("h1")?.textContent).toBe("Second fixture");
});

it("never sends removal from a Host that does not offer reviewed removal", async () => {
  const app = fixture("dev.fixture.legacy", "Legacy fixture", "1.0.0", "test-a", false);
  vi.spyOn(api, "app").mockResolvedValue(app);
  const legacy = vi.spyOn(api, "uninstall");
  await mount(app.id);
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Legacy fixture"));
  expect(button("Uninstall")?.disabled).toBe(true);
  expect(root.textContent).toContain("This Host did not provide a removal review");
  await act(() => press("Uninstall").click());
  expect(dialog()).toBeNull();
  expect(legacy).not.toHaveBeenCalled();
});

it.each([409, 404])("uses the exact Delete data proof and requires a read after Host status %s", async (status) => {
  const app = fixture("dev.fixture.first", "First fixture");
  const read = vi.spyOn(api, "app").mockResolvedValue(app);
  const legacy = vi.spyOn(api, "uninstall");
  const guarded = vi.spyOn(api, "uninstallReviewed").mockRejectedValue(new HostError(status, { code: status === 409 ? "conflict" : "not_found", message: "Removal was not confirmed." }));
  await mount(app.id);
  await openReview();
  await act(() => theDialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());
  await act(() => press("Uninstall and delete data", theDialog()).click());
  expect(guarded).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", `purge-${app.id}`, true);
  await vi.waitFor(() => expect(button("Check installation", theDialog())).toBeDefined());
  expect(button("Uninstall and delete data", theDialog())?.disabled).toBe(true);
  expect(legacy).not.toHaveBeenCalled();
  await act(() => press("Check installation", theDialog()).click());
  expect(dialog()).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  expect(guarded).toHaveBeenCalledTimes(1);
});


it.each(["empty response", "generic success", "other app", "other workspace", "other scope kind", "other data choice"])(
  "checks the installation without claiming success from %s",
  async outcome => {
    const app = fixture("dev.fixture.first", "First fixture");
    const exact = removalReceipt(app, true);
    const response = outcome === "empty response" ? undefined
      : outcome === "generic success" ? { ok: true }
      : outcome === "other app" ? { ...exact, removed: "dev.fixture.other" }
      : outcome === "other workspace" ? { ...exact, scope: { kind: "workspace", id: "test-b" } }
      : outcome === "other scope kind" ? { ...exact, scope: { kind: "project", id: app.scope.id } }
      : { ...exact, purged: false };
    const read = vi.spyOn(api, "app").mockResolvedValue(app);
    const legacy = vi.spyOn(api, "uninstall");
    const guarded = vi.spyOn(api, "uninstallReviewed").mockResolvedValue(response);
    const gone = vi.fn(), toast = vi.fn();
    await mount(app.id, gone, toast);
    await openReview();
    await act(() => theDialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());
    const confirm = press("Uninstall and delete data", theDialog());
    await act(() => confirm.click());
    expect(guarded).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", `purge-${app.id}`, true);
    await vi.waitFor(() => expect(gone.mock.calls.length > 0 || !!button("Check installation", dialog() ?? root)).toBe(true));
    expect(gone).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("Mini could not confirm this removal.");
    expect(confirm.disabled).toBe(true);
    await act(() => confirm.click());
    await act(() => press("Check installation", theDialog()).click());
    expect(read).toHaveBeenCalledTimes(2);
    expect(guarded).toHaveBeenCalledTimes(1);
    expect(legacy).not.toHaveBeenCalled();
    expect(gone).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  },
);

it("confirms the exact reviewed Delete data receipt", async () => {
  const app = fixture("dev.fixture.first", "First fixture");
  vi.spyOn(api, "app").mockResolvedValue(app);
  const guarded = vi.spyOn(api, "uninstallReviewed").mockResolvedValue(removalReceipt(app, true));
  const gone = vi.fn(), toast = vi.fn();
  await mount(app.id, gone, toast);
  await openReview();
  await act(() => theDialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());
  await act(() => press("Uninstall and delete data", theDialog()).click());
  expect(guarded).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", `purge-${app.id}`, true);
  await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
  expect(toast).toHaveBeenCalledExactlyOnceWith("First fixture and its data were removed");
  expect(dialog()).toBeNull();
});

it.skipIf(!process.env.MINI_P380_BASE)("keeps replacement data when the real Host refuses an old Library review", async () => {
  const base = new URL(process.env.MINI_P380_BASE!);
  expect(base.protocol).toBe("http:");
  expect(base.hostname).toBe("127.0.0.1");
  expect(base.port).not.toBe("");
  const auth = process.env.MINI_P380_TOKEN!, id = process.env.MINI_P380_APP!, pkg = process.env.MINI_P380_PACKAGE!;
  expect(id).toMatch(/^dev\.test\.shell-removal-[a-z0-9]+$/);
  const appPath = `/api/v1/apps/${id}`;
  const guardedPath = `${appPath}/uninstall-reviewed`;
  const call = (method: string, path: string, body?: string, token = auth): Promise<Response> =>
    new Promise((resolve, reject) => {
      const req = httpRequest(new URL(path, base), {
        method, headers: { Authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }) },
      }, res => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", piece => { raw += piece; });
        res.on("end", () => resolve(new Response(raw, { status: res.statusCode })));
      });
      req.setTimeout(3000, () => req.destroy(new Error("Disposable Host did not reply.")));
      req.on("error", reject);
      req.end(body);
    });
  const writes: { path: string; purge: boolean; status: number }[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe(base.origin);
    const method = init?.method ?? "GET";
    if (method === "GET" && (url.pathname === appPath || url.pathname === "/api/v1/surfaces")) return call(method, url.pathname);
    if (method !== "POST" || url.pathname !== guardedPath) throw new Error("Unexpected request in reviewed removal fixture.");
    const body = String(init?.body);
    const response = await call(method, url.pathname, body);
    writes.push({ path: url.pathname, purge: JSON.parse(body).purge, status: response.status });
    return response;
  });
  const install = async () => {
    const r = await call("POST", "/api/v1/apps/install", JSON.stringify({ source: { kind: "file", path: pkg }, scope: { kind: "user" } }));
    expect(r.status).toBe(200);
    const state = await r.json();
    if (state.status !== "review") return;
    expect((await call("POST", "/api/v1/apps/install/confirm", JSON.stringify({ reviewId: state.review.id, grants: [] }))).status).toBe(200);
  };
  const storage = async (op: "set" | "get", value?: string) => {
    const token = await call("POST", `${appPath}/token`, JSON.stringify({ instance: "fixture" })).then(r => r.json());
    const result = await call("POST", `/api/v1/cap/storage.kv/${op}`, JSON.stringify({ key: "fixture-copy", value }), token.token);
    expect(result.status).toBe(200);
    return result.json();
  };
  const initial = await call("GET", appPath).then(r => r.json());
  expect(initial.id).toBe(id);
  expect(initial.source).toBe("file");
  vi.stubGlobal("__MINI__", { hostUrl: base.origin, token: auth });
  await bootstrap();
  const gone = vi.fn();
  await mount(id, gone);
  await openReview();
  await act(() => theDialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());

  // The fixture owner replaces the reviewed package with its identical archive while the dialog stays open.
  expect((await call("DELETE", `${appPath}?scope=user`)).status).toBe(200);
  await install();
  const replacement = await call("GET", appPath).then(r => r.json());
  expect(replacement.sha256).toBe(initial.sha256);
  await storage("set", "a replacement fixture note");

  await act(() => press("Uninstall and delete data", theDialog()).click());
  await vi.waitFor(() => expect(button("Check installation", theDialog())).toBeDefined());
  expect(writes).toEqual([{ path: guardedPath, purge: true, status: 409 }]);
  expect((await storage("get")).value).toBe("a replacement fixture note");
  expect(gone).not.toHaveBeenCalled();
  await act(() => press("Check installation", theDialog()).click());
  await vi.waitFor(() => expect(button("Uninstall")?.disabled).toBe(false));
  expect(writes).toHaveLength(1);
  await openReview();
  await act(() => press("Uninstall", theDialog()).click());
  await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
  expect(writes).toEqual([{ path: guardedPath, purge: true, status: 409 }, { path: guardedPath, purge: false, status: 200 }]);
  expect((await call("GET", appPath)).status).toBe(404);
  await install();
  expect((await storage("get")).value).toBe("a replacement fixture note");
}, 12000);

it.skipIf(!process.env.MINI_P381_OLDER_HOST)("keeps a real older Host's installed fixture usable without unguarded removal", async () => {
  const binary = process.env.MINI_P381_OLDER_HOST!;
  const pkg = process.env.MINI_P381_FIXTURE!;
  for (const [file, sha] of [[binary, process.env.MINI_P381_HOST_SHA], [pkg, process.env.MINI_P381_FIXTURE_SHA]] as const) {
    expect(sha).toMatch(/^[a-f0-9]{64}$/);
    expect(createHash("sha256").update(await readFile(file)).digest("hex")).toBe(sha);
  }
  vi.unstubAllGlobals();
  const id = "dev.test.legacy-removal";
  const fixture = await guardedHostFixture(binary, id, (code, message, status) =>
    new HostError(status, { code, message } as ConstructorParameters<typeof HostError>[1]));
  try {
    const host = await fixture.open();
    expect(await host.shell("GET", "/models/providers")).toEqual([]);
    const installed = await host.shell("POST", "/apps/install", { source: { kind: "file", path: pkg }, scope: { kind: "user" } });
    if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id, grants: [] });
    const before = await host.shell("GET", `/apps/${id}`);
    expect(before.id).toBe(id);
    expect(before.uninstallReview).toBeUndefined();
    vi.spyOn(api, "app").mockImplementation(() => host.shell("GET", `/apps/${id}`));
    vi.spyOn(api, "surfaces").mockImplementation(() => host.shell("GET", "/surfaces"));
    const fetchFixture = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
      if (input === `/api/v1/apps/${id}/icon`) return Promise.resolve(new Response("", { status: 404 }));
      const url = new URL(input);
      if (url.hostname !== "127.0.0.1" || ![`/api/v1/apps/${id}`, "/api/v1/surfaces"].includes(url.pathname)) {
        throw new Error("Unexpected read outside the disposable older Host fixture.");
      }
      return fetchFixture(input, init);
    });
    const legacy = vi.spyOn(api, "uninstall").mockRejectedValue(new Error("No removal allowed in the older Host fixture."));
    const guarded = vi.spyOn(api, "uninstallReviewed").mockRejectedValue(new Error("No removal allowed in the older Host fixture."));
    await mount(id);
    await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Legacy fixture"));
    expect(root.textContent).toContain("This Host did not provide a removal review");
    await act(() => press("Uninstall").click());
    expect(dialog()).toBeNull();
    expect(legacy).not.toHaveBeenCalled();
    expect(guarded).not.toHaveBeenCalled();
    const after = await host.shell("GET", `/apps/${id}`);
    expect(after.sha256).toBe(before.sha256);
    expect(after.enabled).toBe(true);
  } finally { await fixture.close(); }
}, 12000);
