import { checkWidgetData } from "@mini/sdk";
import { widgetProblems } from "@mini/types/widgets";
import { describe, expect, it } from "vitest";
import { PEOPLE_APP } from "../src/types";
import { APP, manifest } from "./fake-ctx";

describe("the manifest", () => {
  it("is People's, for the person only, and off until they get it", () => {
    expect([manifest.id, APP, manifest.audience]).toEqual([PEOPLE_APP, PEOPLE_APP, "person"]);
  });

  it("asks for nothing that could send a contact anywhere, and names every action of another app it uses", () => {
    expect(manifest.capabilities.map((c: { id: string }) => c.id)).toEqual(["storage.person", "storage.kv", "actions.invoke", "shell.views"]);
    expect(manifest.capabilities[2].actions).toEqual(["schedule.events.list.v1", "notes.search.v1", "notes.get.v1", "teamboard.tasks.list.v1"]);
  });

  it("tells the truth about which actions change something", () => {
    const changes = manifest.actions.filter((a: { sideEffect: string }) => a.sideEffect !== "none").map((a: { id: string }) => a.id.split(".")[1]);
    expect(changes).toEqual(["save", "remove", "tag", "import", "merge", "notsame", "undo", "talked", "me"]);
  });

  it("takes text and contacts files from other apps in its own page only, never by an action that runs by itself", () => {
    expect(manifest.intents.map((i: { intent: string; view?: string; action?: string }) => [i.intent, i.view, i.action])).toEqual([["share.text", "main", undefined], ["share.file", "main", undefined]]);
    // Without these, "Add to People" would stand on every file.
    expect(manifest.intents[1]).toMatchObject({ extensions: ["vcf", "vcard", "csv"], types: ["text/vcard", "text/x-vcard", "text/csv"] });
  });

  it("has a widget with a valid, private preview that reads only the contacts", () => {
    for (const [i, w] of manifest.widgets.entries()) {
      expect(widgetProblems(manifest, w, `widgets[${i}]`)).toEqual([]);
      expect(checkWidgetData(w.preview)).toBeNull();
      expect([w.privacy, w.needs]).toEqual(["private", ["storage.person"]]);
      expect(w.preview.items.every((x: { private: boolean }) => x.private)).toBe(true);
    }
  });
});
