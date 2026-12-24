import { expect, it } from "vitest";
import type { CollabScope } from "@mini/types";
import type { Looked } from "@mini/types/lookBacks";
import type { Counted } from "@mini/types/teamPolls";
import { waitsWords, whoCanAnswer, writesWords } from "./pollWaits";
import type { Lists } from "./whoCanSee";

const m = (userId: string, name: string, role = "member") => ({ userId, name, role });
const lists = (more: Partial<Lists> = {}): Lists => ({ runs: [m("u_op", "Operator", "owner")], guests: new Set(["u_gus"]), leaving: new Set(["u_lee"]), project: null, workspace: [m("u_me", "Asha"), m("u_ben", "Ben"), m("u_vic", "Vic", "viewer"), m("u_gus", "Gus"), m("u_lee", "Lee"), m("u_cy", "Cy", "admin")], ...more });
const scope = (kind: "workspace" | "project" = "workspace") => ({ kind, self: { id: "u_me", name: "Asha" }, label: { workspace: "Studio" } }) as unknown as CollabScope;
const poll = (picked: string[][], open = true) => ({ tally: { open, picked } }) as unknown as Counted;
const ids = (all: { id: string }[]) => all.map((p) => p.id);

it("waits only for people the place lists who can answer", () => {
  // Not the viewer, the guest, whoever is leaving, or the owner who is in no list of the workspace.
  expect(ids(whoCanAnswer(lists(), scope()))).toEqual(["u_ben", "u_cy"]);
  // A project's own people, and its workspace's where nobody else was added to it.
  expect(ids(whoCanAnswer(lists({ project: [m("u_me", "Asha", "manager"), m("u_ben", "Ben")] }), scope("project")))).toEqual(["u_ben"]);
  expect(ids(whoCanAnswer(lists({ project: [m("u_me", "Asha", "manager")] }), scope("project")))).toEqual(["u_ben", "u_cy"]);
  // A list this person may not read tells of nobody.
  expect(whoCanAnswer(lists({ workspace: null }), scope())).toEqual([]);
});

it("names up to three, counts more, and says when all have", () => {
  const all = ["Ben", "Cy", "Dee", "Eve"].map((name) => ({ id: `u_${name}`, name }));
  expect(waitsWords(poll([[], []]), all, "u_me")).toBe("4 people have not answered yet.");
  expect(waitsWords(poll([["u_Eve"], []]), all, "u_me")).toBe("Ben, Cy, and Dee have not answered yet.");
  expect(waitsWords(poll([["u_Eve", "u_Dee"], ["u_Cy"]]), all, "u_me")).toBe("Ben has not answered yet.");
  expect(waitsWords(poll([["u_Eve", "u_Dee"], ["u_Cy", "u_Ben"]]), all, "u_me")).toBe("Everyone else has answered.");
  expect(waitsWords(poll([["u_Eve", "u_Dee", "u_me"], ["u_Cy", "u_Ben"]]), all, "u_me")).toBe("Everyone has answered.");
  expect(waitsWords(poll([[], []], false), all, "u_me")).toBe("");
  expect(waitsWords(poll([[], []]), [], "u_me")).toBe("");
});

it("says who has not written in a look back, once somebody has", () => {
  const all = ["Ben", "Cy"].map((name) => ({ id: `u_${name}`, name })), look = (people: string[], open = true) => ({ open, people }) as unknown as Looked;
  expect(writesWords(look([]), all, "u_me")).toBe(""); // "Nobody has written yet" stands there
  expect(writesWords(look(["u_me"]), all, "u_me")).toBe("Ben and Cy have not written yet.");
  expect(writesWords(look(["u_Cy", "u_Ben"]), all, "u_me")).toBe("Everyone else has written.");
  expect(writesWords(look(["u_me"], false), all, "u_me")).toBe("");
  expect(writesWords(look(["u_me"]), [], "u_me")).toBe("");
});
