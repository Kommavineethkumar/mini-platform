// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

vi.mock("@mini/sdk", () => ({ mini: { ready: () => Promise.reject(new Error("outside Mini")) } }));
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); vi.useRealTimers(); });
it("masks the generated secret again after 15 seconds", async () => {
  vi.useFakeTimers();
  await act(() => { render(<App />, host); });
  const input = host.querySelector<HTMLInputElement>('[aria-label="Generated secret"]')!;
  expect(input.value).toBe("••••••••••••");
  await act(() => { host.querySelector<HTMLButtonElement>('[aria-label="Reveal generated secret"]')!.click(); });
  expect(input.value).not.toBe("••••••••••••");
  await act(() => { vi.advanceTimersByTime(15_000); });
  expect(input.value).toBe("••••••••••••");
});
