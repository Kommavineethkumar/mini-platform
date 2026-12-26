// @vitest-environment happy-dom
// The question between a note and its organisation (src/ui/PublishPage.tsx): nothing is sent before Publish is pressed, a
// published note says whether its page is up to date, and Take down asks once more.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const sdk = vi.hoisted(() => ({ store: new Map<string, unknown>(), invokeOrWait: vi.fn(), openView: vi.fn(), context: { workspace: "acct_1/ws_1", org: "acct_1/org_9" } as { workspace: string; org: string } }));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return sdk.context; }, invokeOrWait: sdk.invokeOrWait, ui: { openView: sdk.openView },
    kv: { get: async (k: string) => sdk.store.get(k), set: async (k: string, v: unknown) => { sdk.store.set(k, v); }, delete: async (k: string) => { sdk.store.delete(k); } },
  },
}));
import { PublishPage } from "../src/ui/PublishPage";
import { textMark } from "../src/orgPage";

const NOTE = { id: "n_1", title: "Time off", text: "Ask your lead.", org: "acct_1/org_9", workspace: "acct_1/ws_1" };
const host = document.createElement("div");
const onClose = vi.fn(), announce = vi.fn();
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const show = async () => { await act(async () => { render(<PublishPage note={NOTE} onClose={onClose} announce={announce} />, host); }); await settle(); };
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await settle(); };
beforeEach(() => { document.body.append(host); sdk.store.clear(); sdk.context = { workspace: "acct_1/ws_1", org: "acct_1/org_9" }; vi.clearAllMocks(); });
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); });

describe("publishing a note", () => {
  it("says who will read it, sends nothing until Publish, then says it is a page and offers to open it", async () => {
    sdk.invokeOrWait.mockResolvedValue({ status: "ok", output: { pageId: "snap_1", revision: 1 }, invocation: "i" });
    await show();
    expect(document.body.textContent).toContain("Everyone in your organisation will be able to read it.");
    expect(sdk.invokeOrWait).not.toHaveBeenCalled();
    await press("Publish");
    expect(sdk.invokeOrWait).toHaveBeenCalledWith("portal.page.publish.v1", { title: "Time off", content: "Ask your lead." }, expect.anything());
    expect(announce).toHaveBeenCalledWith("Published to your organisation.");
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Published just now. The page says what this note says.");
    await press("Open the page");
    expect(sdk.openView).toHaveBeenCalledWith({ app: "dev.mini.portal", view: "main", params: { section: "shared", page: "snap_1" } });
  });
  it("stays open with the reason when it did not work", async () => {
    sdk.invokeOrWait.mockResolvedValue({ status: "denied", error: { code: "invalid_input", message: "This note has what looks like a password or key in it." }, invocation: "i" });
    await show();
    await press("Publish");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("looks like a password");
    expect(onClose).not.toHaveBeenCalled();
  });
  it("publishes nothing once the person has moved to another workspace", async () => {
    await show();
    sdk.context = { workspace: "acct_1/ws_2", org: "acct_1/org_9" };
    await press("Publish");
    expect(sdk.invokeOrWait).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});

describe("a published note", () => {
  const record = (text: string) => sdk.store.set("page:n_1", { pageId: "snap_1", revision: 2, org: NOTE.org, at: Date.now(), text: textMark(text) });
  it("offers to publish changes only when there are some", async () => {
    record(NOTE.text);
    await show();
    expect(document.body.textContent).toContain("The page says what this note says.");
    expect(button("Publish changes")?.disabled).toBe(true);
    await press("Open the page");
    expect(sdk.openView).toHaveBeenCalledWith({ app: "dev.mini.portal", view: "main", params: { section: "shared", page: "snap_1" } });
  });
  it("takes the page down on a second press", async () => {
    record("older words");
    sdk.invokeOrWait.mockResolvedValue({ status: "ok", output: { ok: true }, invocation: "i" });
    await show();
    expect(button("Publish changes")?.disabled).toBe(false);
    await press("Take down");
    expect(sdk.invokeOrWait).not.toHaveBeenCalled();
    // The keyboard stands on "Keep it", and Escape keeps the page and the dialog.
    expect(document.activeElement?.textContent).toBe("Keep it");
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(button("Take down")).toBeTruthy();
    expect(sdk.invokeOrWait).not.toHaveBeenCalled();
    await press("Take down");
    await press("Take it down for everyone");
    expect(sdk.invokeOrWait).toHaveBeenCalledWith("portal.page.takeDown.v1", { pageId: "snap_1" }, expect.anything());
    expect(sdk.store.size).toBe(0);
  });
});
