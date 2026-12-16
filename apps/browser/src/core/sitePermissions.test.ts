// Site permissions page (everyday basics, round two): "lists every site with a remembered answer".
import { describe, expect, it } from "vitest";
import { SITE_ROWS_LIMIT, permissionName, siteRows, sitesLine } from "./sitePermissions";

const profiles = [{ key: "acme", name: "Acme launch" }];

describe("siteRows", () => {
  it("lists every site with a remembered answer, by name, with each answer in plain words", () => {
    const rows = siteRows({ "https://meet.example": { camera: "allow", geolocation: "deny" }, "https://maps.example": { geolocation: "allow" } }, [], profiles).rows;
    expect(rows.map((r) => r.host)).toEqual(["maps.example", "meet.example"]);
    expect(rows[1]).toEqual({
      key: "https://meet.example", origin: "https://meet.example", host: "meet.example", neverSave: false,
      answers: [{ permission: "camera", name: "Camera", decision: "allow" }, { permission: "geolocation", name: "Location", decision: "deny" }],
    });
  });

  it("a site on the save-login never list is a site with a remembered answer too, on its own or beside its permissions", () => {
    const rows = siteRows({ "https://bank.example": { notifications: "deny" } }, ["bank.example", "shop.example"], profiles).rows;
    expect(rows.map((r) => [r.host, r.neverSave, r.answers.length])).toEqual([["bank.example", true, 1], ["shop.example", true, 0]]);
    expect(rows[1]?.origin).toBeUndefined();
  });

  it("an answer given in a project profile is its own row and names the profile; a profile that is gone says so", () => {
    const rows = siteRows({
      "https://meet.example": { camera: "allow" },
      [JSON.stringify(["project-acme", "https://meet.example"])]: { camera: "deny" },
      [JSON.stringify(["project-gone", "https://meet.example"])]: { camera: "deny" },
    }, ["meet.example"], profiles).rows;
    expect(rows.map((r) => [r.host, r.profile, r.profileName, r.neverSave])).toEqual([
      ["meet.example", undefined, undefined, true],
      ["meet.example", "project-acme", "Acme launch", false],
      ["meet.example", "project-gone", "A profile that was removed", false],
    ]);
  });

  it("narrows by words in the site's name, and skips entries it cannot read", () => {
    const perms = { "https://meet.example": { camera: "allow" as const }, "https://maps.example": { geolocation: "allow" as const }, "not a site": { camera: "allow" as const }, "https://empty.example": {} };
    expect(siteRows(perms, [], profiles).rows.map((r) => r.host)).toEqual(["maps.example", "meet.example"]);
    expect(siteRows(perms, ["shop.example"], profiles, "MEET").rows.map((r) => r.host)).toEqual(["meet.example"]);
    expect(siteRows(perms, [], profiles, "nothing").rows).toEqual([]);
  });

  it("a very long list: at most SITE_ROWS_LIMIT rows, with the rest counted in plain words", () => {
    const never = Array.from({ length: 5000 }, (_, i) => `s${String(i).padStart(4, "0")}.example`);
    const found = siteRows({}, never, profiles);
    expect(found.rows).toHaveLength(SITE_ROWS_LIMIT);
    expect(found.total).toBe(5000);
    expect(sitesLine(found)).toBe(`Showing ${SITE_ROWS_LIMIT} of 5,000 sites. Search to find the rest.`);
    expect(sitesLine(siteRows({}, ["a.example"], profiles))).toBe("");
  });

  it("names permissions in plain words", () => {
    expect(permissionName("geolocation")).toBe("Location");
    expect(permissionName("clipboard-read")).toBe("Clipboard");
    expect(permissionName("idle-detection")).toBe("Idle detection");
  });
});
