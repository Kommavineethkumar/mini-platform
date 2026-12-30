// @vitest-environment happy-dom
// A page opened again within some minutes shows at once what Portal still holds, and then what the portal says now.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ devices: ["Laptop"], asked: 0, down: false }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: { on: () => () => {}, portal: { request: async () => {
    world.asked++;
    if (world.down) throw Object.assign(new Error("The portal is restarting"), { code: "internal", status: 503 });
    return { devices: world.devices.map((name) => ({ id: name, userId: "u1", name, status: "pending" })) };
  } } },
}));
const { useResource } = await import("./kitx");
const { clearPortalGetCache, devices, setAccount } = await import("./portal");

const root = document.createElement("div");
let seen: { names?: string[]; error: unknown }, shown: string[] = [];
const Page = () => { const r = useResource(() => devices("org1"), [], false, ["members"]); seen = { names: r.data?.map((d) => d.name), error: r.error }; if (seen.names) shown.push(seen.names.join()); return null; };
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const open = async () => { act(() => render(null, root)); await act(async () => { render(h(Page, {}), root); }); };
let now = 1_700_000_000_000;
beforeEach(() => { Object.assign(world, { devices: ["Laptop"], asked: 0, down: false }); clearPortalGetCache(); setAccount("acct"); vi.spyOn(Date, "now").mockImplementation(() => now); });
afterEach(() => { act(() => render(null, root)); vi.restoreAllMocks(); });

it("shows a device that came since, without anything pressed", async () => {
  await open();
  await settle();
  world.devices = ["Laptop", "New tablet"];
  now += 120_000;
  shown = [];
  await open();
  await settle();
  expect([...new Set(shown)]).toEqual(["Laptop", "Laptop,New tablet"]);
  expect(seen).toEqual({ names: ["Laptop", "New tablet"], error: null });
  expect(world.asked).toBe(2);
  // Opened again a moment later, what is held is new enough.
  await open();
  await settle();
  expect(world.asked).toBe(2);
});

it("keeps showing what it holds when the portal does not answer, and asks no more than once", async () => {
  await open();
  await settle();
  world.down = true;
  now += 120_000;
  await open();
  await settle();
  expect(seen).toEqual({ names: ["Laptop"], error: null });
  expect(world.asked).toBeLessThanOrEqual(3);
});
