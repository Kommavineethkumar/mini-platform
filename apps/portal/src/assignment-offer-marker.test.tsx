// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { AssignmentOffer } from "./sections/AssignmentOffer";

const fx = vi.hoisted(() => ({
  account: "fixture",
  context: { workspace: "workspace-a" },
  listeners: new Set<() => void>(),
  read: vi.fn(),
  exchange: vi.fn(),
  check: vi.fn(),
  send: vi.fn(),
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: { context: fx.context, on: (_event: string, callback: () => void) => {
    fx.listeners.add(callback);
    return () => fx.listeners.delete(callback);
  }, kv: { get: fx.read, compareExchange: fx.exchange } },
}));
vi.mock("./portal", () => ({
  getAccount: () => fx.account, readAssignmentOfferReceipt: fx.check, sendAssignmentOffer: fx.send,
}));
const root = document.body.appendChild(document.createElement("div"));
const marker = { nomineeId: "nominee", requestId: "12345678-1234-1234-1234-123456789012", reviewBinding: "a".repeat(64) };
const props = { account: "fixture", lead: "lead", order: "order-a", workspace: "workspace-a",
  proposal: { nomineeId: "other", name: "Other teammate", binding: "b".repeat(64) } };
const button = (text: string) => Array.from(root.querySelectorAll("button")).find(b => b.textContent?.trim() === text);
const readyButton = async (text: string) => vi.waitFor(() => {
  const control = button(text);
  if (!control || control.disabled) throw new Error(`Expected enabled control: ${text}`);
  return control;
});
const show = (withProposal = true) => act(async () => render(<AssignmentOffer {...props} proposal={withProposal ? props.proposal : undefined} />, root));
const noEffects = () => {
  expect(fx.check).not.toHaveBeenCalled();
  expect(fx.send).not.toHaveBeenCalled();
  expect(fx.exchange).not.toHaveBeenCalled();
};

afterEach(async () => {
  await act(async () => render(null, root));
  fx.account = "fixture";
  fx.context.workspace = "workspace-a";
  fx.listeners.clear();
  fx.read.mockReset(); fx.exchange.mockReset(); fx.check.mockReset(); fx.send.mockReset();
});

it("retries only the exact saved marker and restores its separate Check action", async () => {
  let finish!: (value: unknown) => void;
  const held = new Promise(resolve => { finish = resolve; });
  fx.read.mockRejectedValueOnce(new Error("Temporary device read failure")).mockReturnValueOnce(held);
  try {
    await show(false);
    await vi.waitFor(() => expect(root.textContent).toContain("couldn’t read the saved offer check"));
    expect(button("Confirm handoff offer")).toBeUndefined();
    const retry = await readyButton("Retry saved offer check");
    await act(async () => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(fx.read).toHaveBeenCalledTimes(2));
    expect(fx.read.mock.calls[1]).toEqual(fx.read.mock.calls[0]);
    expect(fx.read.mock.calls[0]?.[1]).toBe("workspace-a");
    expect(root.textContent).toContain("Checking the saved offer on this device");
    noEffects();
    await act(async () => { finish(marker); });
    await readyButton("Check that the offer was sent");
    expect(button("Confirm handoff offer")).toBeUndefined();
    await act(async () => { retry.click(); });
    expect(fx.read).toHaveBeenCalledTimes(2);
    noEffects();
  } finally { finish(marker); }
});

it("requires explicit attestation after a successful empty read and rejects a retry retired by context", async () => {
  let finish!: (value: unknown) => void;
  fx.read.mockRejectedValueOnce(new Error("Temporary device read failure"))
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(undefined);
  try {
    await show();
    const retry = await readyButton("Retry saved offer check");
    await act(async () => { retry.click(); });
    await vi.waitFor(() => expect(fx.read).toHaveBeenCalledTimes(2));
    await act(async () => {
      fx.context.workspace = "workspace-b";
      for (const callback of fx.listeners) callback();
      retry.click();
    });
    expect(root.textContent).not.toContain("There’s a saved check");
    await act(async () => {
      fx.context.workspace = "workspace-a";
      for (const callback of fx.listeners) callback();
    });
    await vi.waitFor(() => expect(button("Confirm handoff offer")?.disabled).toBe(true));
    await act(async () => { finish(marker); retry.click(); });
    expect(button("Check that the offer was sent")).toBeUndefined();
    expect(root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
    expect(button("Confirm handoff offer")?.disabled).toBe(true);
    expect(fx.read).toHaveBeenCalledTimes(3);
    noEffects();
  } finally { finish(marker); }
});
