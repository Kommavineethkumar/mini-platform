import { describe, expect, it } from "vitest";
import { callerOf, refused } from "../src/access";
import worker from "../src/worker";
import { APP, draft, fakeHost, manifest, thrown } from "./fake-ctx";

const OTHERS = [
  ["an agent", { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }],
  ["an agent run of People itself", { actor: { kind: "agent", appId: APP, runId: "r1" } }],
  ["another app", { actor: { kind: "app", appId: "dev.mini.notes" } }],
  ["an outside agent", { actor: { kind: "external", agentId: "x", name: "x" } }],
  ["People with an agent run behind it", { actor: { kind: "app", appId: APP }, task: "run_1" }],
  ["the person with an agent run behind it", { actor: { kind: "user" }, task: "run_1" }],
  ["Mini with an agent run behind it", { actor: { kind: "system" }, task: "run_1" }],
] as const;

describe("who may ask", () => {
  it("knows its three callers and nobody else", () => {
    expect(callerOf({ kind: "app", appId: APP }, undefined)).toBe("app");
    expect(callerOf({ kind: "app", appId: APP }, null)).toBe("app");
    expect(callerOf({ kind: "user" }, "")).toBe("person");
    expect(callerOf({ kind: "system" }, undefined)).toBe("person");
    for (const odd of [undefined, null, {}, { kind: "app" }, { kind: "User" }, { kind: "agent", appId: APP }]) expect(callerOf(odd, undefined)).toBe("other");
    expect(callerOf({ kind: "user" }, { id: 1 })).toBe("other");
  });

  const ids = manifest.actions.map((a: { id: string }) => a.id) as (keyof typeof worker)[];
  it("covers every action of the manifest, and no more", () => expect(Object.keys(worker).sort()).toEqual([...ids].sort()));

  for (const [who, caller] of OTHERS) {
    it.each(ids)(`%s refuses ${who} before it reads or writes`, async (id) => {
      const h = fakeHost(worker);
      const e = await thrown(h.run(id, {} as never, caller as never));
      expect([e.code, e.message]).toEqual(["forbidden", refused().message]);
      expect([h.host.calls, h.host.invoked]).toEqual([[], []]);
    });
  }

  it("answers the person and Mini through People itself, which alone may open the store", async () => {
    const h = fakeHost(worker);
    const { contact } = await h.run("people.save.v1", { contact: draft("Asha Rao") });
    for (const kind of ["user", "system"] as const) {
      const caller = { actor: { kind } } as never;
      expect((await h.run("people.list.v1", {}, caller)).people).toEqual([contact]);
      expect(await h.run("people.launcher.find.v1", { query: "asha" }, caller)).toMatchObject({ screen: "list", items: [{ id: contact.id }] });
      expect(await h.run("people.widget.soon.v1", undefined, caller)).toMatchObject({ kind: "empty" });
    }
  });
});
