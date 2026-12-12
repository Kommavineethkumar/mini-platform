// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { RevokeAgentProgressAccess } from "../src/ui/RevokeAgentProgressAccess";
import type { Controller } from "../src/ui/controller";

it("keeps checkpoint access when a canceled revocation confirmation arrives before repaint", async () => {
  const root = document.createElement("div");
  const revokeAgentProgress = vi.fn(async () => {});
  const c = { canPreviewTaskGraphProgress: () => true, revokeAgentProgress } as unknown as Controller;
  const button = (label: string) => {
    const node = [...root.querySelectorAll("button")].find(b => b.textContent === label);
    if (!node) throw new Error(`Missing button: ${label}`);
    return node;
  };
  try {
    await act(() => render(<RevokeAgentProgressAccess c={c} checkpointId="fixture" current={() => true}>Ready</RevokeAgentProgressAccess>, root));
    await act(() => button("Revoke checkpoint access").click());
    const dismissed = button("Confirm revoke access");
    await act(() => {
      button("Keep access").click();
      dismissed.click();
    });
    expect(revokeAgentProgress).not.toHaveBeenCalled();
    await act(() => button("Revoke checkpoint access").click());
    await act(async () => {
      const confirm = button("Confirm revoke access");
      confirm.click();
      confirm.click();
    });
    expect(revokeAgentProgress).toHaveBeenCalledTimes(1);
    expect(revokeAgentProgress).toHaveBeenCalledWith("fixture", expect.any(Function));
    expect(root.textContent).toContain("Access revoked.");
  } finally {
    await act(() => render(null, root));
  }
});
