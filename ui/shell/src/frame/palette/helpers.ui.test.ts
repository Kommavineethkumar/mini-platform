// @vitest-environment happy-dom
// Mini's own search, live: words typed bring up who can help with them, what is typed is not sent anywhere, and Return opens their profile.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const portal = vi.fn(async (_a: string, _m: string, _p: string) => ({ profiles: [{ userId: "sam", name: "Sam Lee", help: ["Pricing"], languages: [] }], nextCursor: null }));
vi.mock("../../api/client", async (orig) => { const real = await orig<typeof import("../../api/client")>(); return { ...real, api: { ...real.api, portal } }; });
const { appById, apps, contexts } = await import("../../state/store");
const { PORTAL_APP } = await import("../../state/inboxLogic");
const { usePeople } = await import("./usePeople");

const root = document.body.appendChild(document.createElement("div"));
let people: ReturnType<typeof usePeople>;
const Probe = ({ q, on }: { q: string; on: boolean }) => { people = usePeople({ on, standalone: false, q, actions: [], context: { account: "a", org: "o", workspace: "a/w" }, session: 1, before: () => {} }); return null; };
const show = (q: string, on = true) => act(async () => { render(h(Probe, { q, on }), root); });
afterEach(() => { render(null, root); });

it("reads what people help with once, looks through it here and opens the one that is picked", async () => {
  contexts.value = { active: { account: "a", org: "o", workspace: "a/w" }, accounts: [{ id: "a", user: { id: "me", name: "Me" }, orgs: [{ id: "o", role: "member", workspaces: [] }] }] } as never;
  apps.value = [{ manifest: { id: PORTAL_APP }, id: PORTAL_APP, enabled: true }] as never;
  expect(appById.value.get(PORTAL_APP)?.enabled).toBe(true);
  await show("pr");
  expect(portal).not.toHaveBeenCalled();
  await show("pric");
  await vi.waitFor(() => expect(people.items.map((i) => [i.title, i.sub])).toEqual([["Sam Lee", "Can help with Pricing"]]));
  await show("pricing");
  expect(portal.mock.calls).toEqual([["a", "GET", "orgs/o/profiles"]]);
  expect(people.place([]).map((g) => g.title)).toEqual(["People"]);
  const open = vi.fn(), item = people.items[0];
  if (!item) throw new Error("nobody found");
  expect(people.verb(item)).toBe("open their profile");
  expect(people.run(item, { close: () => {}, open } as never)).toBe(true);
  expect(open).toHaveBeenCalledWith(PORTAL_APP, { section: "people", person: "sam" });
  // Nothing while Mini is locked, or when the words ask for something of a person.
  await show("tasks for pricing");
  expect(people.items).toEqual([]);
  await show("pricing", false);
  expect(people.items).toEqual([]);
});
