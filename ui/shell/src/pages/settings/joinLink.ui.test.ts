// @vitest-environment happy-dom
// "Join with a link" in the Portal opens the form in Settings › Accounts itself, on the invite, once for each press.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import type { PageProps } from "../common/shell";
import { Accounts } from "./Accounts";
import { joinFrom } from "./accountsLogic";

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "local:ws_1", name: "Personal" }], accounts: [], active: { workspace: "local:ws_1" } } as never);
  vi.spyOn(api, "rules").mockResolvedValue([]);
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const show = async (params: Record<string, unknown>) => {
  await act(() => { render(h(Accounts, { params, navigate: vi.fn(), toast: vi.fn() } as unknown as PageProps), root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
};
const invite = () => document.querySelector<HTMLInputElement>('input[name="invite"]');
const press = (label: string) => act(() => { [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)?.click(); });

it("reads only the two forms it knows", () => {
  expect(joinFrom({ join: "invite", n: 3 })).toEqual({ mode: "invite", key: "invite|3" });
  expect(joinFrom({ join: "recover" })).toBeNull();
  expect(joinFrom(undefined)).toBeNull();
});

it("opens on the invite, stays closed once closed, and opens again for the next press", async () => {
  await show({ section: "accounts", join: "invite", n: 1 });
  expect(invite()).not.toBeNull();
  await press("Cancel");
  await show({ section: "accounts", join: "invite", n: 1 });
  expect(invite()).toBeNull();
  await show({ section: "accounts", join: "invite", n: 2 });
  expect(invite()).not.toBeNull();
});

it("opens nothing by itself otherwise", async () => {
  await show({ section: "accounts" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
