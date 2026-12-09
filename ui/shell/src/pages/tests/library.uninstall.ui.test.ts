// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppSettings } from "../library/AppSettings";
import { api, HostError } from "../../api/client";

const fixture = (id: string, name: string, version = "1.0.0", workspace = "test-a", reviewed = true) => ({
  id, version, scope: { kind: "workspace", id: workspace }, source: "local", sha256: version,
  installedAt: 1, enabled: true, required: false, settings: {}, grants: [],
  ...(reviewed ? { uninstallReview: { keep: "keep-" + id, purge: "purge-" + id } } : {}),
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
  const uninstall = vi.spyOn(api, "uninstallReviewed").mockResolvedValue({ ok: true });
  await mount(first.id);
  await openReview();
  expect(dialog()?.textContent).toContain("Uninstall First fixture?");
  await mount(second.id);
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Second fixture"));
  expect(dialog()).toBeNull();
  expect(uninstall).not.toHaveBeenCalled();
  await openReview();
  await act(() => button("Uninstall", dialog()!)!.click());
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(second.id, "workspace:test-b", "keep-" + second.id, false);
});

it("sends only one uninstall when Confirm is pressed twice before repaint", async () => {
  const app = fixture("dev.fixture.first", "First fixture");
  vi.spyOn(api, "app").mockResolvedValue(app);
  let finish!: (v: { ok: boolean }) => void;
  const pending = new Promise<{ ok: boolean }>(resolve => { finish = resolve; });
  const uninstall = vi.spyOn(api, "uninstallReviewed").mockReturnValue(pending);
  const gone = vi.fn();
  await mount(app.id, gone);
  await openReview();
  const confirm = button("Uninstall", dialog()!)!;
  await act(() => { confirm.click(); confirm.click(); });
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", "keep-" + app.id, false);
  await act(async () => { finish({ ok: true }); await pending; });
  expect(gone).toHaveBeenCalledTimes(1);
});

it("does not navigate away from a replacement app when the original removal finishes", async () => {
  const first = fixture("dev.fixture.first", "First fixture");
  const second = fixture("dev.fixture.second", "Second fixture", "1.0.0", "test-b");
  vi.spyOn(api, "app").mockImplementation(async id => id === first.id ? first : second);
  let finish!: (v: { ok: boolean }) => void;
  const pending = new Promise<{ ok: boolean }>(resolve => { finish = resolve; });
  const uninstall = vi.spyOn(api, "uninstallReviewed").mockReturnValue(pending);
  const gone = vi.fn();
  await mount(first.id, gone);
  await openReview();
  await act(() => button("Uninstall", dialog()!)!.click());
  expect(uninstall).toHaveBeenCalledExactlyOnceWith(first.id, "workspace:test-a", "keep-" + first.id, false);
  await mount(second.id, gone);
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Second fixture"));
  await act(async () => { finish({ ok: true }); await pending; });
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
  await act(() => button("Uninstall")!.click());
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
  await act(() => dialog()!.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());
  await act(() => button("Uninstall", dialog()!)!.click());
  expect(guarded).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", "purge-" + app.id, true);
  await vi.waitFor(() => expect(button("Check installation", dialog()!)).toBeDefined());
  expect(button("Uninstall", dialog()!)?.disabled).toBe(true);
  expect(legacy).not.toHaveBeenCalled();
  await act(() => button("Check installation", dialog()!)!.click());
  expect(dialog()).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  expect(guarded).toHaveBeenCalledTimes(1);
});
