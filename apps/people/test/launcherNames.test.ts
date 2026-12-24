// The people Mini's launcher lists: who is in the person's contacts, told by name alone, and one detail on the press.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { draft, fakeHost } from "./fake-ctx";

const PERSON = { actor: { kind: "user" } } as never;

describe("contacts among the launcher's people", () => {
  it("come by their name, with which details are kept and none of what is in them", async () => {
    const h = fakeHost(worker);
    const { contact: asha } = await h.run("people.save.v1", { contact: draft("Asha Rao", { about: "Met Tomas in rehab", company: "Kite", tags: ["family"], phones: [{ value: "+91 98450 12345" }], emails: [{ value: "asha@home.example" }] }) });
    await h.run("people.save.v1", { contact: draft("Tomas Lind") });
    const out = await h.run("people.launcher.names.v1", { query: "asha" }, PERSON);
    expect(out).toEqual({ people: [{ id: asha.id, name: "Asha Rao", has: ["phone", "email"] }] });
    // A word in a note, a tag or a company brings nobody up.
    expect((await h.run("people.launcher.names.v1", { query: "tomas" }, PERSON)).people.map((p) => [p.name, p.has])).toEqual([["Tomas Lind", []]]);
    for (const query of ["kite", "family", "98450", ""]) expect((await h.run("people.launcher.names.v1", { query }, PERSON)).people, query).toEqual([]);
  });
  it("say whose card holds an address the launcher has, and leave out the person's own card", async () => {
    const h = fakeHost(worker);
    const { contact: sam } = await h.run("people.save.v1", { contact: draft("Sammy L", { emails: [{ value: "sammy@home.example" }, { value: "Sam@Acme.test" }] }) });
    const { contact: me } = await h.run("people.save.v1", { contact: draft("Sam Me", { emails: [{ value: "me@acme.test" }] }) });
    await h.run("people.me.set.v1", { me: { id: me.id } });
    expect(await h.run("people.launcher.names.v1", { query: "sam lee", emails: ["sam@acme.test", "me@acme.test", "nobody@acme.test"] }, PERSON)).toEqual({ people: [{ id: sam.id, name: "Sammy L", has: ["email"], is: "sam@acme.test" }] });
  });
  it("give one detail when it is asked for", async () => {
    const h = fakeHost(worker);
    const { contact } = await h.run("people.save.v1", { contact: draft("Asha Rao", { phones: [{ value: "+91 98450 12345" }, { value: "+91 80 4000 1234" }] }) });
    expect(await h.run("people.launcher.reach.v1", { id: contact.id, what: "phone" }, PERSON)).toEqual({ value: "+91 98450 12345" });
    expect(await h.run("people.launcher.reach.v1", { id: contact.id, what: "email" }, PERSON)).toEqual({ value: null });
  });
});
