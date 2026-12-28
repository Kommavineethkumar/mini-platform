// "Add a client" of an app whose records are shared: done by the action for everyone, after a form that says who sees it.
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo } from "@mini/types";
import { launcher, type LaunchDeps } from "./launch";
import type { Place } from "./Place";
import type { LaunchData } from "./rows";

const APP = "local.signoffs", fields = { name: { type: "string", title: "Name" }, contact: { type: "string", title: "Contact" } };
const act = (id: string, over: object = {}) => ({ id, appId: APP, appName: "Sign-offs", title: id, input: { type: "object", properties: fields, required: ["name"] }, sideEffect: "local", handler: "worker", ...over }) as unknown as ActionInfo;
const ADD = act("signoffs.clients.add.v1"), ALL = act("signoffs.clients.change-shared.v1", { sideEffect: "external", handler: "ui", input: { type: "object", properties: { id: { type: "string" }, ...fields } } });
const row = (over: object = {}) => ({ from: "app", appId: APP, appName: "Sign-offs", command: { id: "add-clients", title: "Add a client", mode: "run", action: ADD.id, ...over } }) as LaunchData;

async function press(shared: { many: string; may: boolean } | null, { actions = [ADD, ALL], rest = "", data = row() }: { actions?: ActionInfo[]; rest?: string; data?: LaunchData } = {}) {
  const places: Place[] = [], ran: [string, unknown, boolean][] = [], said: string[] = [], asked: string[] = [];
  const host = { close: vi.fn(), manifest: () => ({}), action: async (_: string, id: string) => actions.find((a) => a.id === id) ?? null, run: async (a: ActionInfo, input: unknown, ok: boolean) => { ran.push([a.id, input, ok]); return true; } };
  launcher({ host, actions, busy: { current: false }, live: () => true, push: (p: Place) => places.push(p), notice: (t: string) => said.push(t), fail: (e: unknown) => { throw e; }, shared: async (_: string, stem: string) => { asked.push(stem); return shared; } } as unknown as LaunchDeps).launch(data, rest);
  await vi.waitFor(() => expect(places.length + ran.length + said.length).toBeGreaterThan(0));
  return { places, ran, said, asked };
}
const form = (p: Place | undefined) => p as Extract<Place, { kind: "form" }>;

describe("an app's own Add command", () => {
  it("adds for everyone once the records are shared, and its form says so", async () => {
    const { places, ran, asked } = await press({ many: "clients", may: true });
    expect(asked).toEqual(["signoffs.clients"]);
    expect([form(places[0]).title, form(places[0]).note]).toEqual(["Add a client", "Everyone who can see the clients of Sign-offs will see it."]);
    expect(form(places[0]).fields.map((f) => [f.key, !!f.required])).toEqual([["name", true], ["contact", false]]);
    form(places[0]).done({ name: "Acme" });
    expect(ran).toEqual([[ALL.id, { name: "Acme" }, true]]);
  });
  it("typed after its word it still shows the form first, filled in", async () => {
    const { places, ran } = await press({ many: "clients", may: true }, { rest: "Acme", data: row({ arguments: [{ name: "name", title: "Name", required: true }] }) });
    expect(form(places[0]).values).toMatchObject({ name: "Acme" });
    expect(ran).toEqual([]);
  });
  it("tells a person who may only look, before anything is typed", async () => {
    const { places, said } = await press({ many: "clients", may: false });
    expect(places).toEqual([]);
    expect(said).toEqual(["You can look at the clients of Sign-offs, not add to them."]);
  });
  it("is the private one as before while nothing is shared, and is not asked about where the app cannot share", async () => {
    const mine = await press(null);
    form(mine.places[0]).done({ name: "Acme" });
    expect(mine.ran).toEqual([[ADD.id, { name: "Acme" }, false]]);
    expect((await press({ many: "clients", may: true }, { actions: [ADD] })).asked).toEqual([]);
  });
});
