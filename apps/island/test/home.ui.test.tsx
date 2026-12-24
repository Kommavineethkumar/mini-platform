// @vitest-environment happy-dom
// The Island's page: what the island is and what to press, with Voice's line and switch only once Voice is there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { LinkStatus } from "@mini/sdk/link";

const fixture = vi.hoisted(() => ({ status: (_: unknown): void => {}, update: vi.fn(async () => {}) }));
vi.mock("@mini/sdk", () => ({ mini: {
  on: () => () => {}, updateSettings: fixture.update,
  link: { consume: () => ({ on: (_: string, cb: (s: unknown) => void) => { fixture.status = cb; return () => {}; }, call: async () => {}, close: () => {} }) },
} }));
const { Home } = await import("../src/ui/Home");

const root = document.createElement("div");
const open = async (settings: Record<string, unknown> = {}) => { document.body.append(root); await act(() => render(<Home settings={{ current: settings }} />, root)); };
const voice = (s: LinkStatus) => act(() => fixture.status(s));
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

it("says what the island is and what to press, and leaves Voice and Reset out until they apply", async () => {
  await open();
  await voice({ state: "down", reason: "no_provider" } as LinkStatus);
  expect(root.querySelector(".lead")?.textContent).toContain("press it to start a timer");
  expect(root.textContent).not.toMatch(/Voice|Reset/);
});

it("shows the Voice switch once Voice answers, and still reaches a changed setting without it", async () => {
  await open();
  await voice({ state: "up" } as LinkStatus);
  expect(root.textContent).toContain("Voice is connected");
  expect(root.querySelector('[aria-label="Voice button"]')).not.toBeNull();
  await act(() => render(null, root));
  await open({ voiceButton: false });
  expect(root.querySelector('[aria-label="Voice button"]')).not.toBeNull();
  expect(root.textContent).toContain("Reset");
});
