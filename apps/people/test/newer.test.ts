import { describe, expect, it } from "vitest";
import { overNewer } from "../src/core/newer";
import { draft } from "./fake-ctx";

const work = { value: "+91 98400 12345", label: "work" }, home = { value: "044 2345 6789", label: "home" }, desk = { value: "+44 20 7946 0958" };
const asha = draft("Asha Rao", { company: "Northlight", role: "Editor", phones: [work, home], tags: ["family"] });

describe("a card that was changed twice at once", () => {
  it("keeps what was changed elsewhere in what the person did not touch", () => {
    expect(overNewer(asha, { ...asha, name: "Asha R. Rao" }, { ...asha, role: "Publisher", starred: true, about: "Likes a call." }))
      .toEqual({ ...asha, name: "Asha R. Rao", role: "Publisher", starred: true, about: "Likes a call." });
  });
  it("keeps the person's own where both changed it, also when they cleared it", () => {
    const { role: _r, ...none } = asha;
    expect(overNewer(asha, none, { ...asha, role: "Publisher", company: "Harbour" })).toEqual({ ...none, company: "Harbour" });
  });
  it("joins what was put on and taken off a list from both sides", () => {
    const mine = { ...asha, phones: [work, desk], tags: ["family", "choir"] }, newer = { ...asha, phones: [{ ...work, label: "mobile" }, home], tags: ["family", "book club"] };
    expect(overNewer(asha, mine, newer)).toMatchObject({ phones: [{ ...work, label: "mobile" }, desk], tags: ["family", "book club", "choir"] });
  });
});
