// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { BotPackV2 } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { exportBots } from "../src/ui/bots/actions";
import { PackExport } from "../src/ui/bots/Fleet";

vi.mock("../src/ui/bots/actions", async (original) => ({
  ...await original<typeof import("../src/ui/bots/actions")>(),
  exportBots: vi.fn(),
}));

it("withholds an in-flight pack if working memory was excluded before it finished", async () => {
  const root = document.createElement("div");
  const pack: BotPackV2 = { schema: "mini.bot-pack/v2", bots: [], exportedAt: 1 };
  const c = {} as Controller;
  let finish!: (value: BotPackV2) => void;
  const make = vi.mocked(exportBots).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValueOnce(pack);
  const button = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Export pack")!;
  const state = () => [...root.querySelectorAll("input")].find((b) => b.closest("label")?.textContent?.includes("Include working memory"))!;
  const check = (value: boolean) => act(() => {
    const input = state();
    input.checked = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  try {
    await act(() => { render(<PackExport c={c} ids={["fixture-bot"]} />, root); });
    await check(true);
    await act(() => { button().click(); });
    expect(make).toHaveBeenNthCalledWith(1, c, ["fixture-bot"], { includeTests: true, includeState: true });
    await check(false);
    await act(async () => { finish(pack); });
    expect(root.querySelector('[aria-label="Exported pack"]')).toBeNull();
    await act(async () => { button().click(); });
    expect(make).toHaveBeenNthCalledWith(2, c, ["fixture-bot"], { includeTests: true, includeState: false });
    expect(root.querySelector('[aria-label="Exported pack"]')).not.toBeNull();
  } finally {
    render(null, root);
  }
});
