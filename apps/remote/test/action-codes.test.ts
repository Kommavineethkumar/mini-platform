// What a program is told when it asks Remote for something it cannot do: which field, and that the request was wrong, not the app.
import { describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import { MAX_PINS_PER_APP, PINS_KEY, focusRefused } from "../src/model";
import worker from "../src/worker";
import { snapshot } from "./fixtures";
import manifest from "../manifest.json";

const host = (kv: Record<string, unknown> = {}) => createTestHost({ manifest: manifest as never, kv });
const codeOf = async (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string; message: string }) => `${e.code}: ${e.message}`);

describe("wrong requests", () => {
  it("a pin with a wrong field is told which", async () => {
    const h = host();
    expect(await codeOf(h.run(worker, "remote.pin.v1", { appId: "", actionId: "x.v1" }))).toMatch(/^invalid_input: "appId"/);
    expect(await codeOf(h.run(worker, "remote.pin.v1", { appId: "dev.mini.notes", actionId: "two words" }))).toMatch(/^invalid_input: "actionId"/);
    expect(await codeOf(h.run(worker, "remote.pin.v1", { appId: "dev.mini.notes", actionId: "x.v1", pinned: "yes" }))).toMatch(/^invalid_input: "pinned"/);
    expect(await codeOf(h.run(worker, "remote.pin.v1", { appId: "dev.mini.remote", actionId: "x.v1" }))).toMatch(/^invalid_input: Remote's own/);
  });

  it("one pin too many, or pins that cannot be read, is a conflict and changes nothing", async () => {
    const full = { "dev.mini.notes": Array.from({ length: MAX_PINS_PER_APP }, (_, i) => `notes.a${i}.v1`) };
    const h = host({ [PINS_KEY]: full });
    expect(await codeOf(h.run(worker, "remote.pin.v1", { appId: "dev.mini.notes", actionId: "notes.more.v1" }))).toMatch(/^conflict: At most 12 pins/);
    expect(await codeOf(host({ [PINS_KEY]: "damaged" }).run(worker, "remote.pin.v1", { appId: "dev.mini.notes", actionId: "notes.more.v1" }))).toMatch(/^conflict: Your pinned actions could not be read/);
  });

  it("an app that is not there cannot be focused, and Remote cannot control itself", () => {
    const { apps } = snapshot();
    expect(focusRefused(apps, { appId: "dev.mini.nope" })).toMatchObject({ code: "not_found" });
    expect(focusRefused(apps, { appId: "dev.mini.remote" })).toMatchObject({ code: "invalid_input" });
    expect(focusRefused(apps, { appId: 7 })).toMatchObject({ code: "invalid_input" });
    for (const ok of [{ appId: "dev.mini.notes" }, { appId: null }, { followActive: true }, {}]) expect(focusRefused(apps, ok)).toBeNull();
    // The list of apps has not come yet: the choice is kept, and shows when it has.
    expect(focusRefused([], { appId: "dev.mini.notes" })).toBeNull();
  });
});
