// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { BotSharing } from "./sections/BotSharing";

const { patch, reload } = vi.hoisted(() => ({ patch: vi.fn(), reload: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "fixture" }, orgInfo: { sharedBots: true, sharedBotsChoice: true }, reloadOrg: reload }) }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), patchOrg: patch }));

it("does not send a competing bot-sharing choice before the first one settles", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  patch.mockReturnValue(gate);
  reload.mockResolvedValue(undefined);
  try {
    await act(() => render(h(BotSharing, { editable: true }), root));
    const toggle = root.querySelector<HTMLButtonElement>('[role="switch"]');
    const defaults = [...root.querySelectorAll("button")].find(button => button.textContent?.includes("portal's default"));
    if (!toggle || !defaults) throw new Error("Missing bot sharing switch or defaults button");
    await act(() => { toggle.click(); defaults.click(); });
    expect(patch).toHaveBeenCalledExactlyOnceWith("fixture", { sharedBots: false });
    expect(toggle.disabled).toBe(true);
    expect(defaults.disabled).toBe(true);
    await act(async () => { finish(); await gate; });
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    finish();
    await act(() => render(null, root));
    root.remove();
    patch.mockReset();
    reload.mockReset();
  }
});
