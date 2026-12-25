// Kin (Labs): rows an app publishes only to show what a chat found wait for the Kin switch.
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InstalledApp } from "@mini/types";
import { entries, kinOnlyRow, listedOnce, sidebarEntries } from "./sidebar";
import { apps } from "./store";
import { labKin } from "./labSignals";
import type { SbEntry } from "./sidebarModel";

const app = (id: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name: id, version: "1.0.0", publisher: { id: "t", name: "t" }, entry: {}, views: [], actions: [],
    capabilities: [{ id: "shell.sidebar" }] },
} as unknown as InstalledApp);
const chat: SbEntry = { appId: "dev.mini.agent", id: "c1", kind: "item", title: "Trip plan" };
const found: SbEntry = { appId: "dev.mini.agent", id: "found:r1:0", kind: "item", title: "lisbon.pdf", subtitle: "Found in Trip plan", parentId: "c1", from: [{ rel: "found", id: "c1" }] };

beforeEach(() => { apps.value = [app("dev.mini.agent")]; sidebarEntries.value = [chat, found]; });
afterEach(() => { labKin.value = false; });

describe("found and made rows and the Kin switch", () => {
  it("leaves found rows out while Kin is off", () => {
    labKin.value = false;
    expect(entries.value.map((e) => e.id)).toEqual(["c1"]);
  });
  it("shows them once Kin is on", () => {
    labKin.value = true;
    expect(entries.value.map((e) => e.id)).toEqual(["c1", "found:r1:0"]);
  });
  it("waits for the switch with a made row too (a file the run created)", () => {
    const made: SbEntry = { ...found, id: "found:r1:f0", title: "plan.md", subtitle: "Made in Trip plan", from: [{ rel: "made", id: "c1" }] };
    sidebarEntries.value = [chat, made];
    labKin.value = false;
    expect(entries.value.map((e) => e.id)).toEqual(["c1"]);
    labKin.value = true;
    expect(entries.value.map((e) => e.id)).toEqual(["c1", "found:r1:f0"]);
  });
  it("only counts a row as kin-only when every link is a found or made link", () => {
    expect(kinOnlyRow(found)).toBe(true);
    expect(kinOnlyRow({ ...found, from: [{ rel: "made", id: "c1" }] })).toBe(true);
    expect(kinOnlyRow({ ...found, from: [{ rel: "made", id: "c1" }, { rel: "found", id: "c1" }] })).toBe(true);
    expect(kinOnlyRow({ ...found, from: [{ rel: "made", id: "c1" }, { rel: "opened", id: "t1" }] })).toBe(false);
    expect(kinOnlyRow({ ...found, from: [{ rel: "found", id: "c1" }, { rel: "cites", id: "n2" }] } as SbEntry)).toBe(false);
    expect(kinOnlyRow({ ...found, id: "n9" })).toBe(false);
    expect(kinOnlyRow(chat)).toBe(false);
  });
  it("lists a note a chat made once, as the row its own app has for it, save where the links are drawn", () => {
    const made: SbEntry = { ...found, id: "found:r1:f0", title: "Buy a gift", from: [{ rel: "made", id: "c1" }] };
    const note: SbEntry = { appId: "dev.mini.notes", id: "n1", kind: "item", title: "Buy a gift" };
    expect(listedOnce([chat, made, found, note], "thread").map((e) => e.id)).toEqual(["c1", "found:r1:0", "n1"]);
    expect(listedOnce([chat, made, note], "rooms")).toHaveLength(3);
    const plain = [chat, note];
    expect(listedOnce(plain, "thread")).toBe(plain);
  });
});
