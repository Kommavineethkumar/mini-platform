// @vitest-environment happy-dom
// Settings › MCP servers › Agent IDs: Publish next key, and the rotate confirmation's "The key leaked" box.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { AgentIds } from "./AgentIds";
import type { AgentIdsStatus } from "./agentIdsModel";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, agentIds: vi.fn(), rotateAgentIdsKey: vi.fn(), prepareNextAgentIdsKey: vi.fn() } };
});

const STATUS: AgentIdsStatus = {
  enabled: true, issuer: "https://ids.example.com/mini", ttlSeconds: 45, recent: [], kid: "cur", graceSeconds: 86_400,
  jwks: { keys: [] }, jwksUrl: "https://ids.example.com/mini/jwks.json",
};

let root: HTMLElement;
const toast = vi.fn();
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async () => { act(() => render(h(AgentIds, { wagServers: 1, toast }), root)); await flush(); };
const buttons = () => [...document.querySelectorAll("button")];
/** The last button with this label: the dialog's, when the page and the dialog share one. */
function button(label: string): HTMLButtonElement {
  const b = buttons().filter((x) => x.textContent?.trim() === label).pop();
  if (!b) throw new Error(`no ${label} button`);
  return b;
}
function leakedBox(): HTMLInputElement {
  const label = [...document.querySelectorAll("label")].find((l) => l.textContent?.includes("The key leaked"));
  const input = label?.querySelector("input");
  if (!input) throw new Error("no The key leaked box");
  return input;
}

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.mocked(api.agentIds).mockReset().mockResolvedValue(STATUS);
  vi.mocked(api.rotateAgentIdsKey).mockReset().mockResolvedValue({ ...STATUS, kid: "new" });
  vi.mocked(api.prepareNextAgentIdsKey).mockReset().mockResolvedValue({ ...STATUS, next: { kid: "nxt", preparedAt: 1 } });
  toast.mockReset();
});
afterEach(() => { render(null, root); document.body.innerHTML = ""; });

describe("Agent IDs keys", () => {
  it("publishes the next key ahead and says to republish", async () => {
    await mount();
    await act(async () => { button("Publish next key").click(); });
    await flush();
    expect(api.prepareNextAgentIdsKey).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("Key nxt is in the public keys now"));
    expect(api.rotateAgentIdsKey).not.toHaveBeenCalled();
  });

  it("hides Publish next key once one is published, and names it under Signing key", async () => {
    vi.mocked(api.agentIds).mockResolvedValue({ ...STATUS, next: { kid: "nxt", preparedAt: 1 } });
    await mount();
    expect(buttons().some((b) => b.textContent?.trim() === "Publish next key")).toBe(false);
    expect(root.textContent).toContain("Key nxt is published ahead and signs after the next rotation.");
  });

  it("rotates planned by default, and only takes the old key out at once when the box is ticked", async () => {
    await mount();
    await act(async () => { button("Rotate key").click(); });
    expect(document.body.textContent).toContain("stays in the public keys until");
    await act(async () => { button("Rotate key").click(); });
    await flush();
    expect(api.rotateAgentIdsKey).toHaveBeenLastCalledWith(false);

    await act(async () => { button("Rotate key").click(); });
    const box = leakedBox();
    expect(box.checked).toBe(false);
    await act(async () => { box.click(); });
    expect(document.body.textContent).toContain("with no grace period");
    await act(async () => { button("Rotate and take out").click(); });
    await flush();
    expect(api.rotateAgentIdsKey).toHaveBeenLastCalledWith(true);
    expect(toast).toHaveBeenLastCalledWith(expect.stringContaining("old one taken out"));
  });

  it("says when the public keys are copied, and when the system refused the copy", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("NotAllowedError"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await mount();
    await act(async () => { button("Copy").click(); });
    expect(toast).toHaveBeenLastCalledWith("Public keys copied");
    await act(async () => { button("Copy").click(); });
    expect(toast).toHaveBeenLastCalledWith("Mini could not copy it. Your system did not allow it.", undefined, "error");
  });

  it("forgets the leaked box when the confirmation is cancelled", async () => {
    await mount();
    await act(async () => { button("Rotate key").click(); });
    await act(async () => { leakedBox().click(); });
    await act(async () => { button("Cancel").click(); });
    await act(async () => { button("Rotate key").click(); });
    expect(leakedBox().checked).toBe(false);
  });
});
