// @vitest-environment happy-dom
// "Join with a link" in the Portal opens the form in Settings › Accounts itself, on the invite, once for each press.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import type { PageProps } from "../common/shell";
import { Accounts } from "./Accounts";
import { joinFrom } from "./accountsLogic";
import { arrivedInvite } from "../../state/joinLink";

let root: HTMLDivElement;
beforeEach(() => {
  localStorage.clear();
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

it("does not open again by itself when the page comes back with what it was opened with, as after a restart", async () => {
  await show({ section: "accounts", join: "invite", n: 3 });
  await press("Cancel");
  await act(() => { render(null, root); });
  await show({ section: "accounts", join: "invite", n: 3 });
  expect(invite()).toBeNull();
});

it("has the invite that opened Mini in it, once", async () => {
  arrivedInvite.value = "https://team.example.test/invite/abcdefghijklmnop1234";
  await show({ section: "accounts", join: "invite", n: 5 });
  expect(invite()?.value).toBe("https://team.example.test/invite/abcdefghijklmnop1234");
  expect(document.querySelector<HTMLInputElement>('input[name="portal"]')?.value).toBe("https://team.example.test");
  await press("Cancel");
  await show({ section: "accounts", join: "invite", n: 6 });
  expect(invite()?.value).toBe("");
});

it("opens nothing by itself otherwise", async () => {
  await show({ section: "accounts" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
