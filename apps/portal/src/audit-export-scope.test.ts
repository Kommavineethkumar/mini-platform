// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ account: "first", link: {} as Record<string, string>, list: vi.fn(), export: vi.fn(), download: vi.fn(), copy: vi.fn(), toast: vi.fn() }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()), audit: fixture.list, auditCsvExport: fixture.export,
}));
vi.mock("./session", () => ({
  useSession: () => ({ account: fixture.account, nav: { section: "audit", params: fixture.link }, org: { id: "org_fixture", name: "Fixture workspace" }, people: [], nameOf: () => "Fixture person" }),
}));
vi.mock("./kitx", async (orig) => ({
  ...(await orig<typeof import("./kitx")>()), downloadText: fixture.download, copyText: fixture.copy, toast: fixture.toast,
}));

const { Audit } = await import("./sections/Audit");
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); fixture.link = {}; vi.resetAllMocks(); });
const paint = () => act(async () => { render(h(Audit, {}), root); });
const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;

it("never downloads or copies an old account's export after switching accounts on the same organization ID", async () => {
  fixture.account = "first";
  const row = { id: "reviewed-event", action: "fixture.account.first", at: Date.now(), actorKind: "system", targetKind: "fixture", targetId: "one" };
  fixture.list.mockImplementation(async () => fixture.account === "first" ? [row] : []);
  let finish!: (s: string | null) => void;
  fixture.export.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fixture.download.mockReturnValue(true);
  await paint();
  await vi.waitFor(() => expect(button("Export CSV")?.disabled).toBe(false));
  await act(() => { button("Export CSV").click(); });
  expect(fixture.export).toHaveBeenCalledTimes(1);
  fixture.account = "second";
  await paint();
  await act(async () => { finish("action\nfixture.account.first"); });
  expect(fixture.download).not.toHaveBeenCalled();
  expect(fixture.copy).not.toHaveBeenCalled();
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain("fixture.account.first");
  expect(fixture.list).toHaveBeenCalledTimes(2);
});

it("does not export the previous audit rows while a changed filter is waiting to load", async () => {
  fixture.account = "first";
  const event = (name: string) => ({ id: name, action: name, at: Date.now(), actorKind: "system", targetKind: "fixture", targetId: name });
  let release!: (rows: ReturnType<typeof event>[]) => void;
  fixture.list.mockResolvedValueOnce([event("old.audit.event")])
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  fixture.export.mockResolvedValue(null);
  fixture.download.mockReturnValue(true);
  await paint();
  await vi.waitFor(() => expect(button("Export CSV")?.disabled).toBe(false));
  const input = root.querySelector<HTMLInputElement>('input[placeholder^="Filter by action"]');
  if (!input) throw new Error("Missing audit action filter");
  await act(() => { input.value = "new.audit"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(button("Export CSV").disabled).toBe(true);
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  expect(button("Export CSV").disabled).toBe(true);
  expect(root.textContent).not.toContain("old.audit.event");
  expect(fixture.export).not.toHaveBeenCalled();
  await act(async () => { release([event("new.audit.event")]); });
  await vi.waitFor(() => expect(button("Export CSV").disabled).toBe(false));
  await act(async () => { button("Export CSV").click(); });
  expect(fixture.export).toHaveBeenCalledExactlyOnceWith("org_fixture", expect.objectContaining({ action: "new.audit" }));
  expect(fixture.download).toHaveBeenCalledTimes(1);
  const csv = fixture.download.mock.calls[0]?.[1];
  expect(csv).toContain("new.audit.event");
  expect(csv).not.toContain("old.audit.event");
});

it("starts one audit export before repaint and waits through the clipboard fallback", async () => {
  fixture.account = "first";
  const row = { id: "fixture-one", action: "fixture.export.once", at: Date.now(), actorKind: "system", targetKind: "fixture", targetId: "one" };
  fixture.list.mockResolvedValue([row]);
  let result!: (csv: string | null) => void;
  const waiting = new Promise<string | null>(resolve => { result = resolve; });
  let copied!: (ok: boolean) => void;
  const clipboard = new Promise<boolean>(resolve => { copied = resolve; });
  fixture.export.mockReturnValueOnce(waiting).mockResolvedValue("action\nfixture.export.once");
  fixture.download.mockReturnValueOnce(false).mockReturnValue(true);
  fixture.copy.mockReturnValueOnce(clipboard);
  try {
    await paint();
    await vi.waitFor(() => expect(button("Export CSV")?.disabled).toBe(false));
    const original = button("Export CSV");
    await act(() => { original.click(); original.click(); });
    expect(fixture.export).toHaveBeenCalledTimes(1);
    expect(button("Exporting…")?.disabled).toBe(true);
    await act(async () => { result(null); await waiting; });
    await vi.waitFor(() => expect(fixture.copy).toHaveBeenCalledTimes(1));
    expect(fixture.download).toHaveBeenCalledTimes(1);
    expect(button("Exporting…")?.disabled).toBe(true);
    expect(fixture.toast).not.toHaveBeenCalled();
    await act(async () => { copied(true); await clipboard; });
    await vi.waitFor(() => expect(button("Export CSV")?.disabled).toBe(false));
    expect(fixture.toast).toHaveBeenCalledTimes(1);
    await act(async () => { button("Export CSV").click(); });
    expect(fixture.export).toHaveBeenCalledTimes(2);
    expect(fixture.download).toHaveBeenCalledTimes(2);
    expect(fixture.copy).toHaveBeenCalledTimes(1);
  } finally {
    result(null); copied(false);
  }
});

it("applies a new audit link while already in the current organisation’s log", async () => {
  fixture.link = { action: "device.approved", target: "old-device", range: "7d" };
  fixture.list.mockResolvedValue([]);
  await paint();
  await vi.waitFor(() => expect(fixture.list).toHaveBeenCalledExactlyOnceWith("org_fixture",
    expect.objectContaining({ action: "device.approved", target: "old-device" })));
  fixture.link = { action: "device.denied", target: "current-device", range: "all" };
  await paint();
  const target = root.querySelector<HTMLInputElement>('input[placeholder^="Filter by name"]');
  expect(target?.value).toBe("current-device");
  await vi.waitFor(() => expect(fixture.list).toHaveBeenLastCalledWith("org_fixture",
    expect.objectContaining({ action: "device.denied", target: "current-device", since: undefined })));
  expect(fixture.list).toHaveBeenCalledTimes(2);
});

it("does not export retained audit rows after Refresh is activated before repaint", async () => {
  fixture.account = "first";
  const event = (name: string) => ({ id: name, action: name, at: Date.now(), actorKind: "system", targetKind: "fixture", targetId: name });
  let finish = () => {};
  fixture.list.mockResolvedValueOnce([event("fixture.before.refresh")])
    .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([event("fixture.after.refresh")]); }));
  fixture.export.mockResolvedValue(null);
  fixture.download.mockReturnValue(true);
  try {
    await paint();
    await vi.waitFor(() => expect(button("Export CSV")?.disabled).toBe(false));
    const oldExport = button("Export CSV");
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')?.click(); oldExport.click(); });
    expect(fixture.export).not.toHaveBeenCalled();
    expect(fixture.download).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    await vi.waitFor(() => expect(button("Export CSV")?.disabled).toBe(false));
    await act(async () => { button("Export CSV").click(); });
    expect(fixture.download).toHaveBeenCalledTimes(1);
    expect(fixture.download.mock.calls[0]?.[1]).toContain("fixture.after.refresh");
    expect(fixture.download.mock.calls[0]?.[1]).not.toContain("fixture.before.refresh");
  } finally { finish(); }
});
