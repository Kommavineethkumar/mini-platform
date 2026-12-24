// Clear cookies and site data also forgets what Compare pages kept of the same sites, and only with "site data" ticked.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../webview", () => ({ wv: { clearData: vi.fn(async () => ({ cleared: true, engine: "system", store: "personal", kinds: [] })) } }));
import { ClearDataPanel } from "./ClearData";
import { resetCompareForTests } from "../comparePages";
import { parseComparisons } from "../core/compare";
import { KV } from "../core/types";
import { mini, ready as init } from "../mini";

let root: HTMLElement;
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const press = async (text: string) => { const b = must([...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === text)); await act(async () => { b.click(); }); await settle(); };
const tick = async (label: string) => { const i = must([...root.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)?.querySelector("input")); await act(async () => { i.click(); }); await settle(); };
const page = (id: string, at: number) => ({ id, tabId: id, url: `https://www.${id}.example/x`, name: id, site: `${id}.example`, readAt: at, facts: [] });
const seed = (at: number) => mini.kv.set(KV.comparePages, { v: 1, items: [{ id: "cmp_1", at, used: at, pages: [page("aero", at), page("nimbus", at)], top: [], hidden: [], own: [] }] });
const kept = async () => parseComparisons(await mini.kv.get(KV.comparePages)).items.map((c) => c.pages.map((p) => p.id));

beforeEach(async () => { await init(); resetCompareForTests(); root = document.createElement("div"); document.body.append(root); await act(async () => { render(h(ClearDataPanel, { onClose: () => {} }), root); }); await settle(); });
afterEach(async () => { await act(async () => render(null, root)); root.remove(); await mini.kv.delete(KV.comparePages); });

it("forgets one site's pages in every comparison", async () => {
  await seed(1000);
  await tick("Everything"); await tick("One site");
  const site = must(root.querySelector<HTMLInputElement>('input[aria-label="Site to clear"]'));
  await act(async () => { site.value = "aero.example"; site.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Clear");
  await vi.waitFor(async () => expect(await kept()).toEqual([["nimbus"]]));
});
it("leaves a page alone that was read before the time chosen", async () => {
  await seed(1000); await tick("One site");
  const site = must(root.querySelector<HTMLInputElement>('input[aria-label="Site to clear"]'));
  await act(async () => { site.value = "aero.example"; site.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Clear"); await settle(50);
  expect(await kept()).toEqual([["aero", "nimbus"]]);
});
it("the last hour keeps older comparisons", async () => {
  await seed(1000); await press("Clear"); await settle(50);
  expect(await kept()).toEqual([["aero", "nimbus"]]);
});
it("forgets one used within the last hour", async () => {
  await seed(Date.now()); await press("Clear");
  await vi.waitFor(async () => expect(await kept()).toEqual([]));
});
