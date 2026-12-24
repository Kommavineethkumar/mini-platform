// @vitest-environment happy-dom
// A switch that cannot be used here says why in everyday words, on its own row.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { must } from "../../testSupport";
import { Background } from "./Background";
import { Notifications } from "./Notifications";

let root: HTMLElement;
const row = (id: string) => must(root.querySelector<HTMLElement>(`[data-setting="${id}"]`), id);
const why = (id: string) => row(id).querySelector(".su")?.textContent;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const HERE = "Works only in the Mini app. This Mini is open in a browser.";

it("Show notifications says where it works", async () => {
  vi.spyOn(api, "notifications").mockResolvedValue({ supported: false, enabled: false, apps: {}, platform: null } as never);
  await act(async () => { render(h(Notifications, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root); });
  await vi.waitFor(() => expect(why("show-notifications")).toBe(HERE));
  expect(row("show-notifications").querySelector<HTMLButtonElement>('[role="switch"]')?.disabled).toBe(true);
});

it("so do the Background switches, and one that can be used says what it does", async () => {
  const info = vi.spyOn(api, "background").mockResolvedValue({ supported: false, allowed: true } as never);
  await act(async () => { render(h(Background, { toast: vi.fn() }), root); });
  await vi.waitFor(() => expect(why("keep-running")).toBe(HERE));
  expect(why("login-start")).toBe(HERE);
  info.mockResolvedValue({ supported: true, allowed: true, keepRunning: false, startAtLogin: false } as never);
  await act(async () => { render(null, root); render(h(Background, { toast: vi.fn() }), root); });
  await vi.waitFor(() => expect(why("keep-running")).toBe("Off: Mini quits with its last window."));
});
