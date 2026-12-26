// @vitest-environment happy-dom
// The command bar's rows for settings: found by their name or an everyday word, few, and only where they are there.
import { afterEach, describe, expect, it } from "vitest";
import { contexts } from "../state/store";
import { PLACE_ROWS_MAX, settingPlaceItems } from "./settingPlaces";

const rows = (q: string) => settingPlaceItems(q).map((i) => i.data as { row?: string }).map((d) => d.row);
const signIn = () => { contexts.value = { accounts: [{ id: "acct_1", orgs: [], user: { email: "a@example.test" } }] } as never; };
afterEach(() => { contexts.value = null; });

describe("settings in the command bar", () => {
  it("finds a setting by its name or a word for it, says where it is, and opens its row", () => {
    expect(settingPlaceItems("recovery key")[0]).toMatchObject({ kind: "setting", title: "Recovery key", sub: "Settings › Privacy and security › Privacy and data", data: { route: "settings/privacy", row: "recovery-key" } });
    expect(rows("auto lock")).toContain("lock-idle");
    expect(rows("touch id")).toContain("lock-touch-id");
  });
  it("offers signing out and the password only to somebody who is signed in", () => {
    for (const q of ["sign out", "logout", "log out"]) expect(rows(q)).toEqual([]);
    signIn();
    for (const q of ["sign out", "logout", "log out"]) expect(rows(q)[0]).toBe("account-leave");
    expect(rows("change my password")[0]).toBe("account-password");
  });
  it("says when Mini has no such setting", () => {
    expect(settingPlaceItems("language")).toMatchObject([{ title: "Mini has no language setting yet", sub: "It is in English." }]);
  });
  it("waits for three letters, needs every word, lists two at most, and leaves what has a row of its own", () => {
    expect(rows("re")).toEqual([]);
    expect(rows("recovery zebra")).toEqual([]);
    expect(rows("ecovery")).toEqual([]);
    for (const q of ["the", "key", "sound", "app", "agent"]) expect(rows(q).length).toBeLessThanOrEqual(PLACE_ROWS_MAX);
    for (const q of ["currency", "text size", "dark mode", "make a backup", "start page"]) expect(rows(q)).not.toEqual(expect.arrayContaining(["region"]));
    expect(rows("shortcuts")).not.toContain("lasso-shortcuts"); // Selection shortcuts is a page with a row of its own
    expect(rows("text size")).not.toContain("text-size");
  });
});
