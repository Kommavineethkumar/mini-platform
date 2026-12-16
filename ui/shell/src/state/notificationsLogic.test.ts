import { describe, expect, it } from "vitest";
import { appRows, appsPatch, notificationsOf, platformLine } from "./notificationsLogic";

const base = { supported: true, enabled: true, details: false, detailsLocked: false, dndMirror: true, miniDnd: false, apps: {}, platform: { backend: "freedesktop", state: "authorized" } };

describe("notificationsOf", () => {
  it("reads the host's answer", () => {
    const i = notificationsOf({ ...base, apps: { "dev.mini.mail": { enabled: false, details: true } } });
    expect(i).toMatchObject({ supported: true, enabled: true, details: false, dndMirror: true });
    expect(i.apps).toEqual({ "dev.mini.mail": { enabled: false, details: true } });
    expect(i.platform).toEqual({ backend: "freedesktop", state: "authorized" });
  });
  it("reads a host that does not know notifications as off and unsupported, and never throws", () => {
    for (const body of [undefined, null, {}, [], "x", 3]) {
      const i = notificationsOf(body);
      expect(i.supported).toBe(false);
      expect(i.enabled).toBe(false);
      expect(i.details).toBe(false);
      expect(i.apps).toEqual({});
      expect(i.platform).toBeNull();
    }
  });
  it("ignores a permission state it does not know", () => {
    expect(notificationsOf({ platform: { backend: "x", state: "weird" } }).platform?.state).toBe("unknown");
  });
});

describe("platformLine", () => {
  it("says what the computer allows, and where to change it", () => {
    expect(platformLine(notificationsOf(base))?.tone).toBe("ok");
    const denied = platformLine(notificationsOf({ ...base, platform: { backend: "usernotifications", state: "denied", hint: "System Settings > Notifications > Mini." } }));
    expect(denied?.tone).toBe("warn");
    expect(denied?.text).toContain("System Settings > Notifications > Mini.");
    expect(platformLine(notificationsOf({ ...base, platform: { backend: "freedesktop", state: "unavailable", reason: "No notification service is running." } }))?.text).toContain("No notification service");
    expect(platformLine(notificationsOf({ ...base, enabled: false, platform: { backend: "x", state: "unknown" } }))).toBeUndefined();
  });
});

describe("appRows", () => {
  const apps = [{ id: "com.acme.crm", name: "CRM" }, { id: "dev.mini.notes", name: "Notes", firstParty: true }, { id: "dev.mini.agent", name: "Agent", firstParty: true }];
  it("lists Mini's own apps first, on; other apps off until allowed", () => {
    const rows = appRows(apps, notificationsOf(base));
    expect(rows.map((r) => [r.name, r.enabled])).toEqual([["Agent", true], ["Notes", true], ["CRM", false]]);
  });
  it("takes what came with Mini from the host, never from the app's id", () => {
    const rows = appRows([{ id: "dev.mini.lookalike", name: "Lookalike" }, { id: "dev.mini.notes", name: "Notes", firstParty: true }], notificationsOf(base));
    expect(rows.map((r) => [r.name, r.enabled, r.firstParty])).toEqual([["Notes", true, true], ["Lookalike", false, false]]);
  });
  it("follows the saved choice and the global details switch, and the organisation's lock", () => {
    const i = notificationsOf({ ...base, details: true, apps: { "dev.mini.notes": { enabled: false }, "com.acme.crm": { enabled: true, details: false } } });
    const rows = Object.fromEntries(appRows(apps, i).map((r) => [r.appId, r]));
    expect(rows["dev.mini.notes"]).toMatchObject({ enabled: false, details: true });
    expect(rows["com.acme.crm"]).toMatchObject({ enabled: true, details: false });
    const locked = appRows(apps, notificationsOf({ ...base, details: true, detailsLocked: true }));
    expect(locked.every((r) => !r.details)).toBe(true);
  });
});

describe("appsPatch", () => {
  it("changes one app and keeps the others", () => {
    expect(appsPatch({ a: { enabled: true } }, "b", { details: true })).toEqual({ a: { enabled: true }, b: { details: true } });
    expect(appsPatch({ a: { enabled: true } }, "a", { details: false })).toEqual({ a: { enabled: true, details: false } });
  });
  it("drops an app whose choices are all cleared", () => {
    expect(appsPatch({ a: { enabled: true } }, "a", { enabled: undefined })).toEqual({});
  });
});
