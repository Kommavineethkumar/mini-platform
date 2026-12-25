// @vitest-environment happy-dom
// Settings, Privacy and data, read while Mini was locked: when Mini is opened on the lock screen over it, the page reads the
// protection again instead of going on saying "Mini is locked", with "Erase sealed data…" beside it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const m = vi.hoisted(() => ({ state: "locked", reads: 0 }));
vi.mock("../../api/client", async (orig) => {
  const o = await orig<typeof import("../../api/client")>();
  return { ...o, api: { ...o.api, dpStatus: async () => { m.reads++; return { state: m.state, slots: ["passphrase"], hasPassphrase: true, autoLock: {} }; } } };
});

import { Privacy } from "./Privacy";
import { protection } from "../../state/lock";

let root: HTMLElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
beforeEach(() => { m.state = "locked"; m.reads = 0; protection.value = { state: "locked" } as never; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); protection.value = null; });

it("reads the protection again when the lock changes elsewhere, and only then", async () => {
  act(() => render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root));
  await flush();
  expect(root.textContent).toContain("Erase sealed data");
  expect(m.reads).toBe(1);
  // Opened on the lock screen. ("needs_setup" stands for any state after it: it draws little.)
  m.state = "needs_setup";
  act(() => { protection.value = { state: "needs_setup" } as never; });
  await flush();
  expect(root.textContent).not.toContain("Erase sealed data");
  expect(m.reads).toBe(2);
});
