// @vitest-environment happy-dom
// Fold and ShowMore: closed by default, open when something needs you without remembering that, a person's own toggle
// remembered in kv (falling back to memory when kv throws), children mounted while closed, "Show all (N)".
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Fold, ShowMore, foldKey, forgetFolds, useFold } from "./fold";

const kv = vi.hoisted(() => ({ store: new Map<string, unknown>(), broken: false, sets: [] as [string, unknown][] }));
vi.mock("@mini/sdk", async (orig) => ({
  ...(await orig<object>()),
  mini: {
    kv: {
      get: async (key: string) => { if (kv.broken) throw new Error("kv unavailable"); return kv.store.get(key); },
      set: async (key: string, value: unknown) => { if (kv.broken) throw new Error("kv unavailable"); kv.sets.push([key, value]); kv.store.set(key, value); },
    },
  },
}));

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const head = () => root.querySelector(".mini-disc-head") as HTMLButtonElement;
const body = () => root.querySelector(".mini-disc-body") as HTMLElement;
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const show = async (node: preact.VNode) => { render(node, root); await flush(); };

beforeEach(() => { kv.store.clear(); kv.sets = []; kv.broken = false; forgetFolds(); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

const fold = (autoOpen = false) => <Fold id="admin" title="Admin" sub="People and access" autoOpen={autoOpen}><p class="inside">Members</p></Fold>;

it("starts closed with its children mounted but hidden", async () => {
  await show(fold());
  expect(head().getAttribute("aria-expanded")).toBe("false");
  expect(body().hidden).toBe(true);
  expect(root.querySelector(".inside")?.textContent).toBe("Members");
});

it("opens when something needs you without remembering it", async () => {
  await show(fold(true));
  expect(head().getAttribute("aria-expanded")).toBe("true");
  expect(kv.sets).toEqual([]);
  render(null, root);
  await show(fold(false));
  expect(head().getAttribute("aria-expanded")).toBe("false");
});

it("remembers a person's toggle in kv", async () => {
  await show(fold());
  await act(async () => { head().click(); });
  await flush();
  expect(head().getAttribute("aria-expanded")).toBe("true");
  expect(kv.sets).toEqual([[foldKey("admin"), true]]);
  expect(foldKey("admin")).toBe("portal.fold.admin");

  render(null, root);
  forgetFolds();
  await show(fold());
  expect(head().getAttribute("aria-expanded")).toBe("true");
});

it("keeps the choice in memory when kv throws", async () => {
  kv.broken = true;
  await show(fold());
  await act(async () => { head().click(); });
  await flush();
  expect(head().getAttribute("aria-expanded")).toBe("true");
  render(null, root);
  await show(fold());
  expect(head().getAttribute("aria-expanded")).toBe("true");
});

it("lets a person close a fold that opened because something needs them", async () => {
  await show(fold(true));
  await act(async () => { head().click(); });
  await flush();
  expect(head().getAttribute("aria-expanded")).toBe("false");
});

it("shows a closed auto-open fold again when the reset key changes (a link to another page in it)", async () => {
  function Probe({ at }: { at: string }) {
    const [open, toggle] = useFold("admin", true, at);
    return <button type="button" class="probe" aria-expanded={open} onClick={toggle}>Admin</button>;
  }
  const probe = () => root.querySelector(".probe") as HTMLButtonElement;
  await show(<Probe at="members" />);
  await act(async () => { probe().click(); });
  await flush();
  expect(probe().getAttribute("aria-expanded")).toBe("false");
  await show(<Probe at="members" />);
  expect(probe().getAttribute("aria-expanded")).toBe("false");
  await show(<Probe at="policies" />);
  expect(probe().getAttribute("aria-expanded")).toBe("true");
});

it("shows the first few rows, then Show all (N) and Show fewer", async () => {
  const items = Array.from({ length: 8 }, (_, i) => <div class="row-item">Row {i + 1}</div>);
  await show(<ShowMore items={items} />);
  const rest = root.querySelector(".portal-showmore-rest") as HTMLElement;
  expect(root.querySelectorAll(".row-item").length).toBe(8);
  expect(rest.hidden).toBe(true);
  expect(rest.querySelectorAll(".row-item").length).toBe(3);
  await act(async () => { button("Show all (8)")?.click(); });
  expect(rest.hidden).toBe(false);
  expect(button("Show fewer")?.getAttribute("aria-expanded")).toBe("true");
  await act(async () => { button("Show fewer")?.click(); });
  expect(rest.hidden).toBe(true);
});

it("shows short lists whole, with no link", async () => {
  await show(<ShowMore items={[<span>a</span>, <span>b</span>]} limit={3} />);
  expect(root.querySelectorAll("button").length).toBe(0);
  expect(root.textContent).toBe("ab");
});
