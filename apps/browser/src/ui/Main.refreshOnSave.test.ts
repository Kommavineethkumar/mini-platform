import { afterEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init } from "../mini";
import { boot, dispatch, tabs } from "../state";
import { REFRESH_LABEL } from "../core/toolbar";
import { refreshesOnSave } from "../refreshOnSave";
import type { Tab } from "../core/types";

const root = document.createElement("div");
const pause = (ms = 60) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const row = (words: string) => rows().find((b) => b.querySelector(".t")?.textContent?.startsWith(words));
const more = async () => { await act(async () => { root.querySelector<HTMLButtonElement>('.br-bar button[aria-label="More"]')?.click(); }); await pause(); };
const show = async (id: string, url: string, extra: Partial<Tab> = {}) => {
  await act(async () => { await dispatch({ type: "open", id, url, now: Date.now(), ...extra } as never, { type: "activate", id, now: Date.now() }); }); await pause();
};
const shut = async () => { await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); rows()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await pause(); };
afterEach(() => { render(null, root); root.remove(); });

it("the More menu offers it on a page this computer serves, in place of Read page later, and on no other page", async () => {
  await init(); await boot({ wipePrivate: false });
  document.body.append(root);
  await act(async () => { render(h(Main, {}), root); }); await pause();
  await show("local", "http://localhost:8000/");
  await more();
  expect(row(REFRESH_LABEL)?.getAttribute("aria-current")).toBeNull();
  expect(row("Read page later")).toBeUndefined();
  await act(async () => { row("More…")?.click(); }); await pause();
  expect(row("Read page later")).toBeDefined(); // placed, not removed
  await act(async () => { row(REFRESH_LABEL)?.click(); }); await pause();
  expect(refreshesOnSave(tabs.value.tabs.find((t) => t.id === "local"))).toBe(true);
  await more();
  expect(row(REFRESH_LABEL)?.getAttribute("aria-current")).toBe("true");
  await shut();
  await show("site", "https://example.com/");
  await more();
  expect(row(REFRESH_LABEL)).toBeUndefined();
  expect(row("Read page later")).toBeDefined();
  await shut();
  await show("priv", "http://localhost:8000/", { private: true });
  await more();
  expect(row("New tab")).toBeDefined();
  expect(row(REFRESH_LABEL)).toBeUndefined();
}, 20_000);
