import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { teamRows, type TeamEntry, type TeamPage } from "./teamPages";
import { teamPassageRows, type TeamPassage } from "./teamPassages";
import { PASSAGE_REPLIES_MAX, REPLY_MAX, cleanReply, passageOfReply, repliesToMe, replyEntryId, spentReplies, teamReplyProblem, teamReplyRows, type TeamReply } from "./teamReplies";
import { teamRoomProblem } from "./teamRoom";
import { searchTeam, searchWords } from "./teamSearch";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const page: TeamPage = { v: 1, url: "https://tides.example/tables", title: "Tide tables", at: 1_000, by: asha };
const passage = (over: Partial<TeamPassage> = {}): TeamPassage => ({ v: 1, quote: "High water at noon", at: 1_500, by: asha, ...over });
const reply = (over: Partial<TeamReply> = {}): TeamReply => ({ v: 1, reply: "Yes, I rang them", at: 2_000, by: ben, ...over });
const entry = <T extends { by: { id: string } }>(id: string, value: T, by = value.by.id): CollabEntry<T> => ({ id, value, by, seq: 1, at: 1 });
const passagesOf = (all: CollabEntry<unknown>[]) => teamPassageRows(all, teamRows(all as CollabEntry<TeamEntry>[], asha.id), asha.id);
const rowsOf = (all: CollabEntry<unknown>[]) => teamReplyRows(all, passagesOf(all), asha.id);

it("is believed only in the form it is sent in", () => {
  const id = replyEntryId("q:tide:one1", "back");
  expect(id).toBe("y:tide:one1:back");
  expect(passageOfReply(id)).toBe("q:tide:one1");
  expect(teamRoomProblem(id, reply())).toBeNull();
  expect(teamReplyProblem("q:tide:one1", reply())).toBeUndefined();
  expect(cleanReply("  Yes,\n I\u202e rang ")).toBe("Yes, I rang");
  const wave = cleanReply(`x${"🌊".repeat(REPLY_MAX)}`);
  expect(teamReplyProblem(id, reply({ reply: wave }))).toBeNull();
  for (const [at, bad] of [["y:tide:one1", reply()], [id, reply({ reply: "" })], [id, reply({ reply: "two\nlines" })], [id, reply({ reply: "x".repeat(REPLY_MAX + 1) })], [id, reply({ at: 0 })], [id, null]] as const)
    expect(teamRoomProblem(at, bad), JSON.stringify(bad)?.slice(0, 60)).toEqual(expect.any(String));
});

describe("the replies to each passage", () => {
  const base = [entry("p:tide", page), entry("q:tide:one1", passage())];
  it("are in order, only from who wrote them, only to a passage that is shown, and no more than one passage holds", () => {
    const all = [...base, entry("y:tide:one1:late", reply({ at: 3_000 })), entry("y:tide:one1:soon", reply()), entry("y:tide:one1:fake", reply(), "u_eve"), entry("y:tide:gone:none", reply())];
    expect(rowsOf(all)).toEqual({ "q:tide:one1": [expect.objectContaining({ id: "y:tide:one1:soon", mine: false }), expect.objectContaining({ id: "y:tide:one1:late" })] });
    expect(rowsOf([...all].reverse())).toEqual(rowsOf(all));
    const many = [...base, ...Array.from({ length: PASSAGE_REPLIES_MAX + 5 }, (_, i) => entry(`y:tide:one1:n${1_000 + i}`, reply({ at: 2_000 + i })))];
    expect(rowsOf(many)["q:tide:one1"]).toHaveLength(PASSAGE_REPLIES_MAX);
  });
  it("are for whoever pointed the words out, and for whoever replied before", () => {
    const list = rowsOf([...base, entry("y:tide:one1:bens", reply()), entry("y:tide:one1:mine", reply({ by: asha, at: 3_000 })), entry("y:tide:one1:bens2", reply({ at: 4_000 }))])["q:tide:one1"] ?? [];
    const [own] = passagesOf(base)["p:tide"] ?? [];
    if (!own) throw new Error("no passage");
    expect(repliesToMe(own, list).map((r) => r.id)).toEqual(["y:tide:one1:bens", "y:tide:one1:bens2"]);
    expect(repliesToMe({ ...own, mine: false }, list).map((r) => r.id)).toEqual(["y:tide:one1:bens2"]);
    expect(repliesToMe({ ...own, mine: false }, list.filter((r) => !r.mine))).toEqual([]);
    expect(repliesToMe(own)).toEqual([]);
  });
  it("are for whoever replied before, also when written offline or by a clock that is behind, and only what came after", () => {
    // Ben wrote his at 1_800 with no network, and it reached the team after Asha's.
    const put = (id: string, seq: number, value: TeamReply, more = {}) => ({ ...entry(id, value), seq, ...more });
    const all = [...base, put("y:tide:one1:bens", 5, reply({ at: 4_000 })), put("y:tide:one1:mine", 6, reply({ by: asha, at: 3_000 })), put("y:tide:one1:bens2", 7, reply({ at: 1_800 }))];
    const [own] = passagesOf(base)["p:tide"] ?? [];
    if (!own) throw new Error("no passage");
    expect(repliesToMe({ ...own, mine: false }, rowsOf(all)["q:tide:one1"]).map((r) => r.id)).toEqual(["y:tide:one1:bens2"]);
  });
  it("find their page in the team’s search", () => {
    const all = [...base, entry("y:tide:one1:bens", reply())], lists = { pages: teamRows(all as CollabEntry<TeamEntry>[], asha.id), passages: passagesOf(all), replies: rowsOf(all), groups: [], links: [], sites: [], watches: [] };
    expect(searchTeam(lists, searchWords("rang noon")).pages.map((p) => p.id)).toEqual(["p:tide"]);
    expect(searchTeam(lists, searchWords("wrote")).pages).toEqual([]);
  });
});

it("lets go of one’s own to passages that are gone, but not at once", () => {
  const all = [entry("p:tide", page), entry("q:tide:one1", passage()), entry("y:tide:one1:mine", reply({ by: asha })), entry("y:tide:gone:mine", reply({ by: asha })), entry("y:tide:gone:bens", reply()), entry("y:tide:gone:late", reply({ by: asha, at: 3_600_000 }))];
  expect(spentReplies(all, asha.id, 3_700_000)).toEqual(["y:tide:gone:mine"]);
  // The passage went a minute ago, however old the reply is.
  expect(spentReplies(all, asha.id, 3_700_000, () => 3_640_000)).toEqual([]);
});
