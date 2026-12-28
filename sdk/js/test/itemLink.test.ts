// Links to shared items (sdk/types/itemLink.ts): what is written, and that nothing but a whole, right link is read as one.
import { describe, expect, it } from "vitest";
import { itemLink, itemLinkParts, itemLinkWords, parseItemLink, withoutItemLinks } from "@mini/types/itemLink";
import { previewText } from "../src/conversations";

const APP = "dev.mini.canvas";
const LINK = `mini://open?app=${APP}&item=launch&ws=ws_1`;

describe("writing a link", () => {
  it("names the app, the key and the Portal's own ids, and no account and no title", () => {
    expect(itemLink({ app: APP, key: "launch", workspace: "acct_9/ws_1", project: "prj_2" })).toBe(`${LINK}&prj=prj_2`);
    expect(itemLink({ app: APP, view: "side", key: "launch" })).toBe(`mini://open?app=${APP}&view=side&item=launch`);
  });

  it.each([["a path", "Plans/Q3 (final).md"], ["marks a query uses", "a&b=c?d#e+f%20g"], ["other scripts", "திட்டம்"], ["a joined emoji", "👩‍🚀 log"], ["quotes", `it's "it"`], ["the longest key", "界".repeat(120)]])("brings %s back as it was", (_what, key) => {
    const text = itemLink({ app: APP, key, workspace: "ws_1" }) ?? "";
    expect(parseItemLink(text)).toEqual({ app: APP, key, workspace: "ws_1" });
    // In a sentence too, whatever stands after it.
    expect(itemLinkParts(`See ${text}.`)).toEqual([{ text: "See " }, { link: { app: APP, key, workspace: "ws_1" }, raw: text }, { text: "." }]);
  });

  it("writes none for what it could not read back", () => {
    for (const key of ["", " a", "a\nb", "x".repeat(121), "half \ud83d"]) expect(itemLink({ app: APP, key })).toBeNull();
    expect(itemLink({ app: "core", key: "a" })).toBeNull();
    expect(itemLink({ app: APP, key: "a", project: "prj_1" })).toBeNull();
    expect(itemLink({ app: APP, key: "a", workspace: "local:me" })).toBeNull();
    // Only for what the person alone reads: what they moved out of their own workspace still leads back there.
    expect(itemLink({ app: APP, key: "mine:a", workspace: "local:me" }, true)).toBe(`mini://open?app=${APP}&item=mine%3Aa&ws=local:me`);
  });
});

describe("reading one a stranger may have written", () => {
  it.each([
    ["no item", `mini://open?app=${APP}&ws=ws_1`],
    ["no app", "mini://open?item=launch"],
    ["Mini itself as the app", "mini://open?app=core&item=launch"],
    ["another scheme", `https://open?app=${APP}&item=launch`],
    ["another route", `mini://run?app=${APP}&item=launch`],
    ["a param of the app's own", `mini://open?app=${APP}&item=launch&go=s1:2`],
    ["a param that asks for more", `mini://open?app=${APP}&item=launch&send=1`],
    ["a title", `mini://open?app=${APP}&item=launch&title=Payroll`],
    ["the item twice", `mini://open?app=${APP}&item=launch&item=other`],
    ["the workspace twice", `${LINK}&ws=ws_2`],
    ["the workspace twice, once encoded", `${LINK}&%77s=ws_2`],
    ["an overlong key", `mini://open?app=${APP}&item=${"x".repeat(121)}`],
    ["an overlong link", `${LINK}&prj=${"x".repeat(2048)}`],
    ["a control character", `mini://open?app=${APP}&item=a%00b`],
    ["a line break", `mini://open?app=${APP}&item=a%0Ab`],
    ["white space at an end", `mini://open?app=${APP}&item=launch%20`],
    ["a character cut in half", `mini://open?app=${APP}&item=%E7%95`],
    ["a broken escape", `mini://open?app=${APP}&item=%zz`],
    ["an account in the workspace", `mini://open?app=${APP}&item=launch&ws=acct_9/ws_1`],
    ["a personal workspace of an account", `mini://open?app=${APP}&item=launch&ws=local:a/me`],
    ["a project alone", `mini://open?app=${APP}&item=launch&prj=prj_1`],
    ["a view that cannot be", `mini://open?app=${APP}&view=../x&item=launch`],
    ["a fragment", `${LINK}#x`],
    ["more text", `${LINK} and`],
  ])("is none with %s, and stays the text it is in a message", (_what, text) => {
    expect(parseItemLink(text)).toBeNull();
    const parts = itemLinkParts(`x ${text}`);
    if (text === `${LINK} and`) expect(parts).toHaveLength(3); else expect(parts).toEqual([{ text: `x ${text}` }]);
  });

  it("is none for what is no text", () => { for (const v of [null, undefined, 1, {}, [LINK]]) expect(parseItemLink(v)).toBeNull(); });

  it("does not take part of another address or word for one", () => {
    for (const t of [`https://a.example/?u=${LINK}`, `x${LINK}`, `javascript:${LINK}`.replace(":", "/")]) expect(itemLinkParts(t)).toEqual([{ text: t }]);
  });

  it("finds each in a longer message, and leaves markup around them as the text it is", () => {
    const parts = itemLinkParts(`<b>${LINK}</b>, (${LINK}) and\n${LINK}`);
    expect(parts.filter((p) => "link" in p)).toHaveLength(3);
    expect(parts[0]).toEqual({ text: "<b>" });
    expect(parts.map((p) => ("link" in p ? p.raw : p.text)).join("")).toBe(`<b>${LINK}</b>, (${LINK}) and\n${LINK}`);
  });
});

it("reads the longest comment at once, whatever it ends in", () => {
  // Every reader draws it again with each new comment: what follows the address must not be gone through once for every character.
  const long = `${LINK}${".".repeat(50_000)}x ${LINK})`, t0 = performance.now(), parts = itemLinkParts(long);
  expect(performance.now() - t0).toBeLessThan(500);
  expect(parts.at(-1)).toEqual({ text: ")" });
  expect(parts.map((p) => ("link" in p ? p.raw : p.text)).join("")).toBe(long);
});

it("is called by the item's name, or only by its app", () => {
  expect(itemLinkWords("Launch plan", "Canvas")).toEqual({ words: "Launch plan · Canvas", label: "Open Launch plan in Canvas" });
  expect(itemLinkWords(undefined, "Canvas")).toEqual({ words: "An item in Canvas", label: "Open an item in Canvas" });
  expect(itemLinkWords(null, "Board", "task:t1")).toEqual({ words: "A task in Board", label: "Open a task in Board" });
  expect(itemLinkWords(null, "Interviews", "record:candidates:c1").words).toBe("A record in Interviews");
  expect(itemLinkWords("Fix the login", "Board", "task:t1").words).toBe("Fix the login · Board");
  for (const key of ["t1", "constructor:x", "board:b1", ""]) expect(itemLinkWords(null, "Board", key).words, key).toBe("An item in Board");
  expect(withoutItemLinks(`Look: ${LINK}!`)).toBe("Look: an item in Canvas!");
  expect(withoutItemLinks("About this: mini://open?app=dev.mini.portal&item=message%3Ac7%2Fm9&ws=ws_1")).toBe("About this: a message in Portal");
  expect(previewText(`@{user:bea} see ${LINK}`, { "user:bea": "Bea" })).toBe("@Bea see an item in Canvas");
});
