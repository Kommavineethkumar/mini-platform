// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini, type IntentResult } from "@mini/sdk";
import { BuiltinView, openLink } from "../src/ui/builtins";
import { StoreCtx } from "../src/ui/ctx";
import type { Store } from "../src/store";
import { createHost } from "../src/host";
import { createBridge } from "../src/bridge";

vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return { ...sdk, mini:Object.create(sdk.mini, { ui:{ value:{ openView:() => {} } } }) };
});

const root = document.createElement("div");
document.body.append(root);
const store = { say: vi.fn(), open: vi.fn(), fixed: { value: true }, doc: { value: null } } as unknown as Store;
afterEach(() => { render(null, root); vi.restoreAllMocks(); vi.clearAllMocks(); });

it("routes a URL tile through the Mini open.url chooser", async () => {
  const send = vi.spyOn(mini.intents, "send").mockResolvedValue({ ok: true, handler: "dev.mini.browser" });
  const external = vi.spyOn(window, "open").mockReturnValue(null);
  await act(() => render(<StoreCtx.Provider value={store}><BuiltinView id="links" state={{ status: "ok" }} inst={{ id: "links", ref: { t: "builtin", id: "links" }, size: "m", input: { links: [{ id: "example", title: "Example", url: "https://example.org/page" }] } }} /></StoreCtx.Provider>, root));
  await act(() => root.querySelector<HTMLButtonElement>('[role="listitem"]')!.click());
  expect(send).toHaveBeenCalledWith({ intent: "open.url", data: { url: "https://example.org/page" } });
  expect(external).not.toHaveBeenCalled();
});

it.each(["none", "error", "standalone"])("falls back to the browser for %s", async (status) => {
  const send = vi.spyOn(mini.intents, "send");
  if (status === "standalone") send.mockRejectedValue(new Error("not_in_mini"));
  else send.mockResolvedValue({ ok: false, handler: null, status: status as IntentResult["status"] });
  const external = vi.spyOn(window, "open").mockReturnValue(null);
  await openLink(store, { id: "example", title: "Example", url: "https://example.org/page" });
  expect(external).toHaveBeenCalledWith("https://example.org/page", "_blank", "noopener,noreferrer");
});

it.each(["cancelled", "pending", "denied"] as const)("does not open an external window when routing is %s", async (status) => {
  vi.spyOn(mini.intents, "send").mockResolvedValue({ ok: false, handler: null, status });
  const external = vi.spyOn(window, "open").mockReturnValue(null);
  await openLink(store, { id: "example", title: "Example", url: "https://example.org" });
  expect(external).not.toHaveBeenCalled();
});

it("retains app links and rejects unsafe or malformed URLs", async () => {
  const send = vi.spyOn(mini.intents, "send");
  const external = vi.spyOn(window, "open").mockReturnValue(null);
  await openLink(store, { id: "notes", title: "Notes", app: "dev.mini.notes", view: "main" });
  expect(store.open).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main" });
  await openLink(store, { id: "bad", title: "Bad", url: "javascript:alert(1)" });
  await openLink(store, { id: "bad", title: "Bad", url: "invalid" });
  expect(send).not.toHaveBeenCalled();
  expect(external).not.toHaveBeenCalled();
  expect(store.say).toHaveBeenCalledWith("That link is not a valid web address.");
});


it.each(["denied", "error", "lost reply"] as const)("does not send another Ask handoff when routing returns %s", async status => {
  const send = vi.spyOn(mini.intents, "send");
  if (status === "lost reply") send.mockRejectedValue(Object.assign(new Error("Connection closed"), { code:"timeout" }));
  else send.mockResolvedValue({ ok:false, handler:null, status });
  const fallback = vi.spyOn(mini.ui, "openView").mockImplementation(() => {});
  const host = createHost(createBridge({ parent:null, listen:() => () => {} }));
  const result = host.askAgent("My private question");
  await expect(result).rejects.toMatchObject({ code:status === "denied" ? "request_denied" : "handoff_unconfirmed" });
  expect(send).toHaveBeenCalledTimes(1);
  expect(fallback).not.toHaveBeenCalled();
});

it("opens the Agent once when routing explicitly reports that no handler is installed", async () => {
  const send = vi.spyOn(mini.intents, "send").mockResolvedValue({ ok:false, handler:null, status:"none" });
  const fallback = vi.spyOn(mini.ui, "openView").mockImplementation(() => {});
  const host = createHost(createBridge({ parent:null, listen:() => () => {} }));
  await expect(host.askAgent("Open this question")).resolves.toBe("view");
  expect(send).toHaveBeenCalledTimes(1);
  expect(fallback.mock.calls).toEqual([[{ app:"dev.mini.agent", view:"panel", slot:"sidebar-panel",
    params:{ prompt:"Open this question", send:true, source:"dashboard" } }]]);
});
