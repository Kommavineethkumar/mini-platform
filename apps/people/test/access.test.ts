import { describe, expect, it } from "vitest";
import { agentAsks, callerOf, notAsked, refused } from "../src/access";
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
      expect([e.code, e.message]).toEqual(["forbidden", (id === "people.lookup.v1" ? notAsked() : refused()).message]);
      expect([h.host.calls, h.host.invoked]).toEqual([[], []]);
    });
  }

  const AGENT = { kind: "agent", appId: "dev.mini.agent", runId: "r1" } as const, asked = { name: "Asha", unattended: false };
  it("lets Mini's own Agent in when the person asks in their chat, and nobody who is like it", () => {
    expect(agentAsks(AGENT, "r1", asked)).toBe(true);
    for (const [actor, task, input] of [
      [AGENT, "r1", { name: "Asha", unattended: true }], [AGENT, "r1", { name: "Asha" }], [AGENT, "r1", { name: "Asha", unattended: "false" }], [AGENT, "r1", null],
      [AGENT, undefined, asked], [AGENT, "r2", asked], [{ ...AGENT, runId: "" }, "", asked],
      [{ ...AGENT, appId: APP }, "r1", asked], [{ ...AGENT, appId: "dev.mini.agent.x" }, "r1", asked], [{ ...AGENT, appId: "person.built.helper" }, "r1", asked],
      [{ kind: "external", agentId: "dev.mini.agent", name: "Agent" }, "r1", asked], [{ kind: "app", appId: "dev.mini.agent" }, "r1", asked], [{ kind: "app", appId: "dev.mini.recipes" }, undefined, asked],
      [null, "r1", asked],
    ] as const) expect(agentAsks(actor as never, task, input), JSON.stringify([actor, task, input])).toBe(false);
  });

  const OTHER_IDS = ids.filter((id) => id !== "people.lookup.v1");
  it.each(OTHER_IDS)("%s refuses that same Agent as before", async (id) => {
    const h = fakeHost(worker, { lends: true });
    const e = await thrown(h.run(id, asked as never, { actor: AGENT, task: "r1" } as never));
    expect([e.code, e.message, h.host.calls]).toEqual(["forbidden", refused().message, []]);
  });

  it("answers the person and Mini through People itself, which alone may open the store", async () => {
    const h = fakeHost(worker);
    const { contact } = await h.run("people.save.v1", { contact: draft("Asha Rao") });
    for (const kind of ["user", "system"] as const) {
      const caller = { actor: { kind } } as never;
      expect((await h.run("people.list.v1", {}, caller)).people).toEqual([contact]);
      expect(await h.run("people.launcher.find.v1", { query: "asha" }, caller)).toMatchObject({ screen: "list", items: [{ id: contact.id }] });
    }
  });
});
