// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppSettings } from "../library/AppSettings";
import { api } from "../../api/client";

const fixture = (id: string, name: string, version = "1.0.0", workspace = "test-a") => ({
  id, version, scope: { kind: "workspace", id: workspace }, source: "local", sha256: version,
  installedAt: 1, enabled: true, required: false, settings: {}, grants: [],
  manifest: { id, name, version, publisher: { name: "Fixture" }, actions: [], views: [], capabilities: [] },
}) as unknown as Awaited<ReturnType<typeof api.app>>;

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
const mount = (id: string, onGone = vi.fn()) => act(async () => {
  render(h(AppSettings, { appId: id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone }), root);
});
const openReview = async () => {
  await vi.waitFor(() => expect(button("Uninstall")).toBeDefined());
  await act(() => button("Uninstall")!.click());
  expect(dialog()).not.toBeNull();
};

it("does not carry an uninstall confirmation over to a different app", async () => {
  const first = fixture("dev.fixture.first", "First fixture");
  const second = fixture("dev.fixture.second", "Second fixture", "1.0.0", "test-b");
  vi.spyOn(api, "app").mockImplementation(async id => id === first.id ? first : second);
  const uninstall = vi.spyOn(api, "uninstall").mockResolvedValue({ ok: true });
  await mount(first.id);
  await openReview();
  expect(dialog()?.textContent).toContain("Uninstall First fixture?");
  await mount(second.id);
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Second fixture"));
  expect(dialog()).toBeNull();
  expect(uninstall).not.toHaveBeenCalled();
  await openReview();
  await act(() => button("Uninstall", dialog()!)!.click());
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(second.id, "workspace:test-b", false);
});

it("sends only one uninstall when Confirm is pressed twice before repaint", async () => {
  const app = fixture("dev.fixture.first", "First fixture");
  vi.spyOn(api, "app").mockResolvedValue(app);
  let finish!: (v: { ok: boolean }) => void;
  const pending = new Promise<{ ok: boolean }>(resolve => { finish = resolve; });
  const uninstall = vi.spyOn(api, "uninstall").mockReturnValue(pending);
  const gone = vi.fn();
  await mount(app.id, gone);
  await openReview();
  const confirm = button("Uninstall", dialog()!)!;
  await act(() => { confirm.click(); confirm.click(); });
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", false);
  await act(async () => { finish({ ok: true }); await pending; });
  expect(gone).toHaveBeenCalledTimes(1);
});

it("does not navigate away from a replacement app when the original removal finishes", async () => {
  const first = fixture("dev.fixture.first", "First fixture");
  const second = fixture("dev.fixture.second", "Second fixture", "1.0.0", "test-b");
  vi.spyOn(api, "app").mockImplementation(async id => id === first.id ? first : second);
  let finish!: (v: { ok: boolean }) => void;
  const pending = new Promise<{ ok: boolean }>(resolve => { finish = resolve; });
  const uninstall = vi.spyOn(api, "uninstall").mockReturnValue(pending);
  const gone = vi.fn();
  await mount(first.id, gone);
  await openReview();
  await act(() => button("Uninstall", dialog()!)!.click());
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(first.id, "workspace:test-a", false);
  await mount(second.id, gone);
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Second fixture"));
  await act(async () => { finish({ ok: true }); await pending; });
  expect(dialog()).toBeNull();
  expect(gone).not.toHaveBeenCalled();
  expect(root.querySelector("h1")?.textContent).toBe("Second fixture");
});
