// @vitest-environment happy-dom
// Two administrators each add a widget to the team layout in the same moment: both stay in it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ items: [] as { widget: string; size?: string }[], meanwhile: null as { widget: string } | null, puts: [] as unknown[], old: false }));
vi.mock("../api/client", async (original) => {
  const real = await original<typeof import("../api/client")>();
  const portal = async (_a: string, method: string, _path: string, body?: { values: { layout: { items: { widget: string }[] } }; base?: { layout: unknown } }) => {
    if (method === "GET") {
      const layout = structuredClone({ items: host.items });
      if (host.meanwhile) { host.items = [...host.items, host.meanwhile]; host.meanwhile = null; }
      return { values: { layout } };
    }
    host.puts.push(body);
    if (!host.old && JSON.stringify(body?.base?.layout) !== JSON.stringify({ items: host.items })) {
      throw new real.HostError(409, { code: "conflict", message: "Changed", detail: { reason: "field_conflict", field: "layout", current: { items: host.items } } } as never);
    }
    host.items = body?.values.layout.items ?? [];
    return {};
  };
  return { ...real, api: new Proxy(real.api, { get: (t, k) => k === "portal" ? portal : Reflect.get(t, k) }) };
});

import { contexts } from "./store";
import { placeWidget } from "./widgets";

const add = () => placeWidget({ target: "team", size: "m", widget: { appId: "dev.mini.notes", widget: "recent", title: "Recent notes", placements: ["dashboard"] } } as never);
beforeEach(() => {
  Object.assign(host, { items: [{ widget: "builtin:clock" }], meanwhile: null, puts: [], old: false });
  contexts.value = { local: [], accounts: [{ id: "a", orgs: [{ id: "acme", name: "Acme", role: "admin", workspaces: [] }] }], active: { account: "a", org: "acme" } } as never;
});
afterEach(() => { contexts.value = null; });

it("keeps the widget that another administrator added between the read and the write", async () => {
  host.meanwhile = { widget: "builtin:needs-you" };
  await add();
  expect(host.items.map((i) => i.widget)).toEqual(["builtin:clock", "builtin:needs-you", expect.stringContaining("dev.mini.notes")]);
  expect(host.puts).toHaveLength(2);
});

it("adds it in one write on a Portal from before that check", async () => {
  host.old = true;
  await add();
  expect(host.items).toHaveLength(2);
  expect(host.puts).toHaveLength(1);
});
