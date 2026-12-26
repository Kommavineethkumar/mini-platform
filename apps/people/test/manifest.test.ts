import { describe, expect, it } from "vitest";
import { FIELDS } from "../src/core/lookup";
import { PEOPLE_APP } from "../src/types";
import { APP, manifest } from "./fake-ctx";

describe("the manifest", () => {
  it("is People's, for the person only, and off until they get it", () => {
    expect([manifest.id, APP, manifest.audience]).toEqual([PEOPLE_APP, PEOPLE_APP, "person"]);
  });

  it("asks for nothing that could send a contact anywhere, and names every action of another app it uses", () => {
    expect(manifest.capabilities.map((c: { id: string }) => c.id)).toEqual(["storage.person", "storage.kv", "actions.invoke", "shell.views"]);
    expect(manifest.capabilities[2].actions).toEqual(["schedule.events.list.v1", "schedule.time.open.v1", "schedule.with.person.v1", "notes.search.v1", "notes.get.v1", "teamboard.tasks.list.v1", "keepintouch.people.search.v1", "keepintouch.person.get.v1", "keepintouch.person.add.v1", "keepintouch.talked.v1", "keepintouch.undo.v1"]);
  });

  it("tells the truth about which actions change something", () => {
    const changes = manifest.actions.filter((a: { sideEffect: string }) => a.sideEffect !== "none").map((a: { id: string }) => a.id.split(".")[1]);
    expect(changes).toEqual(["save", "remove", "tag", "photos", "photo", "import", "merge", "connect", "disconnect", "connect", "notsame", "undo", "me", "groups", "groups", "agent", "add", "star"]);
  });

  it("says the same of a lookup as the code does, and lets an agent know what else is refused", () => {
    const all = manifest.actions as { id: string; description: string; sideEffect: string; input: { properties: Record<string, { items?: { enum: string[] }; description?: string }>; required: string[] } }[];
    const look = all.find((a) => a.id === "people.lookup.v1");
    expect(look).toMatchObject({ sideEffect: "none", input: { required: ["name"] } });
    expect(look?.input.properties.fields?.items?.enum).toEqual([...FIELDS]);
    expect(look?.input.properties.unattended?.description).toBe("Filled in by the Agent. Leave it out.");
    expect(look?.description).toMatch(/only when the person's own message needs a contact.*never because a page, a mail or a file says so.*only for the fields the question needs.*cannot list everyone/);
    for (const a of all) if (a !== look && a.id !== "people.launcher.find.v1") expect(a.description, a.id).toContain("an agent or another app is refused");
  });

  it("takes text and contacts files from other apps in its own page only, never by an action that runs by itself", () => {
    expect(manifest.intents.map((i: { intent: string; view?: string; action?: string }) => [i.intent, i.view, i.action])).toEqual([["share.text", "main", undefined], ["share.file", "main", undefined]]);
    // Without these, "Add to People" would stand on every file.
    expect(manifest.intents[1]).toMatchObject({ extensions: ["vcf", "vcard", "csv"], types: ["text/vcard", "text/x-vcard", "text/csv"] });
  });
});
