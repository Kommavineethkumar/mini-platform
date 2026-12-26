import { describe, expect, it } from "vitest";
import { covered, endDone, endMeans, findGuests, guestSummary, guestsIn, placeWords, placesOf } from "./guests";

const me = { orgs: [
  { id: "org_other", workspaces: [{ id: "ws_x", name: "Not ours", projects: [] }] },
  { id: "org", workspaces: [
    { id: "ws_design", name: "Design", projects: [{ id: "p_atlas", name: "Atlas" }, { id: "p_brand", name: "Brand" }, { id: "p_bad" }] },
    { id: "ws_sales", name: "Sales", projects: [{ id: "p_launch", name: "Launch" }] },
    null, { id: "ws_none" },
  ] },
] };
const places = placesOf(me, "org"), at = (id: string) => { const p = places.find((x) => x.id === id); if (!p) throw new Error(id); return p; };
const m = (userId: string, name: string, role = "guest") => ({ userId, name, role });
const [gia, hal, ivy] = guestsIn([m("ivy", "Ivy"), m("hal", "Hal"), m("gia", "Gia"), m("lea", "Lea")], new Set(["lea"]), [
  { place: at("ws_design"), members: [m("gia", "Gia", "viewer"), m("ben", "Ben", "member"), m("lea", "Lea", "viewer")] },
  { place: at("p_atlas"), members: [m("gia", "Gia", "viewer")] },
  { place: at("p_launch"), members: [m("gia", "Gia", "viewer"), m("hal", "Hal", "member")] },
]);

describe("what each guest can open", () => {
  it("reads the places of one organisation from the Portal's answer, and leaves out what is not whole", () => {
    expect(places.map((p) => `${p.kind} ${p.name} in ${p.wsName}`)).toEqual(["workspace Design in Design", "project Atlas in Design", "project Brand in Design", "workspace Sales in Sales", "project Launch in Sales"]);
    expect([placesOf(null, "org"), placesOf({ orgs: "no" }, "org"), placesOf(me, "nowhere")]).toEqual([[], [], []]);
  });
  it("names each guest with the lists they are on, and nobody who is no guest or is on their way out", () => {
    expect([gia, hal, ivy].map((g) => [g.name, g.stays.map((s) => `${s.place.name} ${s.role}`)])).toEqual([["Gia", ["Design viewer", "Atlas viewer", "Launch viewer"]], ["Hal", ["Launch member"]], ["Ivy", []]]);
  });
  it("says which project they see through its workspace", () => {
    expect(gia.stays.map((s) => [covered(gia, s.place), placeWords(gia, s.place)])).toEqual([[false, "This workspace, and every project in it"], [true, "Project in Design, which they are in as well"], [false, "Project in Sales"]]);
  });
  it("sums it up", () => {
    expect(guestSummary([gia, hal, ivy], "Acme")).toBe("Acme has 3 guests. 2 of them are in a workspace or project.");
    expect(guestSummary([gia, ivy], "Acme")).toBe("Acme has 2 guests. 1 of them is in a workspace or project.");
    expect([guestSummary([gia], "Acme"), guestSummary([ivy], "Acme"), guestSummary([], "Acme")]).toEqual(["Acme has 1 guest.", "Acme has 1 guest. They are in no workspace or project.", "Acme has no guests."]);
  });
  it("finds a guest by their name or by a place", () => {
    expect([findGuests([gia, hal, ivy], "launch").length, findGuests([gia, hal, ivy], "gi atl").map((g) => g.name), findGuests([gia, hal, ivy], "zed")]).toEqual([2, ["Gia"], []]);
  });
  it("says what ending it means, and what stays open", () => {
    expect(endMeans(gia, [gia.stays[0]], "Acme")).toEqual({ title: "Take Gia out of Design?", body: "Gia can no longer open it, or the projects in it other than Atlas, which they were added to by name.", confirm: "Take out" });
    expect(endMeans(hal, hal.stays, "Acme").title).toBe("Take Hal out of Launch?");
    expect(endMeans(gia, gia.stays, "Acme")).toEqual({ title: "Take Gia out of everything?", body: "Gia can no longer open Design, Atlas, and Launch. They are still a guest of Acme, so they can be added again.", confirm: "Take out" });
    expect(endDone(gia, gia.stays)).toBe("Gia is out of Design, Atlas, and Launch");
  });
});
