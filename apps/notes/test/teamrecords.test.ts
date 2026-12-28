// A record of an app the team made, in a note (teamrecords/model.ts): which lines are cards, what is kept of what was read, what is written.
import { describe, expect, it } from "vitest";
import type { Looked, RecordCard } from "@mini/types/recordCard";
import { parseItemLink } from "@mini/types/itemLink";
import { lineFor, nextStates, putLine, recordLine, recordMention, recordsIn, setTo, type RecordStates } from "../src/teamrecords/model";

const APP = "dev.mini.sales", KEY = "record:leads:r1", WS = "acc/ws_1", LINK = `mini://open?app=${APP}&item=${encodeURIComponent(KEY)}&ws=ws_1`;
const RECORD: RecordCard = { app: APP, key: KEY, appName: "Sales", title: "Acme", kind: "Lead", dates: [], status: { field: "stage", value: "New", label: "New", done: false, choices: [] } };

describe("a line that is a record", () => {
  it("is only a link to one, bare or named, of this workspace and of any project of it", () => {
    expect(recordLine(LINK, WS)).toEqual({ app: APP, key: KEY });
    expect(recordLine(`  [Acme](${LINK}&prj=p1) `, WS)).toEqual({ app: APP, key: KEY, name: "Acme" });
    for (const line of [`See ${LINK}`, `- ${LINK}`, `[Acme](${LINK}) and more`, `[Acme](${LINK.replace("ws_1", "ws_2")})`, LINK.replace("&ws=ws_1", ""), "[A task](mini://open?app=dev.mini.teamboard&item=task%3At1&ws=ws_1)", "[x](https://a.example)", ""])
      expect(recordLine(line, WS), line).toBeNull();
    expect(recordLine(LINK, undefined)).toBeNull();
  });
  it("is asked about once, and not in code", () => {
    expect(recordsIn(`# Plan\n${LINK}\n[Acme](${LINK})\n\`\`\`\n${LINK.replace("r1", "r2")}\n\`\`\`\nend`, WS)).toEqual([{ app: APP, key: KEY }]);
    expect(recordsIn(`Ask [Acme](${LINK}) and [Bo](${LINK.replace("r1", "r3")}).\nNot [x](${LINK.replace("ws_1", "ws_2")}), nor a bare ${LINK.replace("r1", "r4")}`, WS).map((r) => r.key)).toEqual([KEY, "record:leads:r3"]);
    expect(recordsIn(Array.from({ length: 90 }, (_, i) => LINK.replace("r1", `n${i}`)).join("\n"), WS)).toHaveLength(60);
  });
});

describe("a link among other words", () => {
  it("names a record of this workspace, and nothing of another", () => {
    const item = parseItemLink(LINK) ?? undefined;
    expect(recordMention(" Acme ", item, WS)).toEqual({ app: APP, key: KEY, name: "Acme" });
    expect(recordMention("", item, WS)).toEqual({ app: APP, key: KEY });
    for (const [i, ws] of [[item, "acc/ws_2"], [item, undefined], [undefined, WS], [{ app: "dev.mini.teamboard", key: "task:t1", workspace: "ws_1" }, WS], [{ app: APP, key: KEY }, WS]] as const) expect(recordMention("Acme", i, ws)).toBeNull();
  });
});

describe("what is known of one", () => {
  const at = { app: APP, key: KEY }, read = (was: RecordStates, l: Looked | null) => nextStates(was, [at], l ? [l] : null).get(`${APP} ${KEY}`), here = new Map([[`${APP} ${KEY}`, { ...at, is: "here" as const, record: RECORD }]]);
  it("stays while the team is out of reach, and goes when it is not this person's to read", () => {
    expect(read(here, null)).toEqual({ ...at, is: "away", record: RECORD });
    expect(read(here, { ...at, is: "closed" })).toEqual({ ...at, is: "closed" });
    expect(read(new Map(), null)).toEqual({ ...at, is: "away" });
  });
});

describe("what is written", () => {
  it("is an ordinary link by the record's name, and in a project's note by its app alone", () => {
    expect(lineFor(RECORD, WS, false)).toBe(`[Acme](${LINK})`);
    expect(recordLine(lineFor({ ...RECORD, title: "A [b] *c*" }, WS, false) ?? "", WS)?.name).toBe("A b c");
    expect(lineFor(RECORD, WS, true)).toBe(`[A record in Sales](${LINK})`);
    expect(lineFor({ ...RECORD, limited: true }, WS, false)).toBe(`[A record in Sales](${LINK})`);
  });
  it("stands on a line of its own, with the caret under it", () => {
    const put = (text: string, caret = text.length) => { const e = putLine(text, caret, "LINK"), all = text.slice(0, e.from) + e.insert + text.slice(e.to); return [all.slice(0, e.selFrom), all.slice(e.selFrom)]; };
    expect(put("Plan\n")).toEqual(["Plan\n\nLINK\n", ""]);
    expect(put("Plan\nWords here", 10)).toEqual(["Plan\nWords\n\nLINK\n\n", " here"]);
    expect(put("")).toEqual(["LINK\n", ""]);
  });
  it("sends a status with the one it had", () => {
    expect(setTo(RECORD, "stage", "Won", "New")).toEqual({ app: APP, key: KEY, fields: { stage: "Won" }, expect: { stage: "New" } });
  });
});
