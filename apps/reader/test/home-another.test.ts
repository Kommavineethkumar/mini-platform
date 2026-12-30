// Telling another document from a new version of the same one, and where the marks of the one before go.
import { describe, expect, it } from "vitest";
import { another, asideOf, asidePath, docOf, isDoc } from "../src/home/another";
import { asidesOf, EMPTY_HOME, homeOf, putAside, readHome, sameFile, withPrint } from "../src/home/home";

const LEASE = "This tenancy agreement is made between the landlord and the tenant for the flat at 4 Mill Lane. The rent is 900 a month, due on the first. The deposit is held by the scheme and comes back within ten days of the end of the tenancy. The tenant keeps the flat clean and tells the landlord of damage at once.";
const BIRDS = "Chapter one. Swifts sleep on the wing, and spend ten months of the year without landing. They return to the same nest each May, a week later in cold springs. Counting them at dusk along a street is the easiest way to know how a colony is doing, and children are good at it.";
const HINDI = "यह किरायानामा मकान मालिक और किरायेदार के बीच चार मिल लेन के फ्लैट के लिए किया गया है। किराया हर महीने की पहली तारीख को देना होगा और जमा राशि योजना के पास रहेगी।";
const CHINESE = "雨燕在飞行中睡觉一年中有十个月不落地它们每年五月回到同一个巢里寒冷的春天会晚一周黄昏时沿街数它们是了解一个群落情况最容易的办法孩子们很擅长这件事所以学校常常请他们帮忙记录每条街上的数目";

describe("another document at the same path", () => {
  it("is one whose own id and first words are both different, in any script", () => {
    for (const [a, b] of [[LEASE, BIRDS], [LEASE, HINDI], [BIRDS, CHINESE]] as const) expect(another(docOf("aa", 1, a), docOf("bb", 1, b))).toBe(true);
  });
  it("is no new version of the same text: a changed line, pages put in, a new cover, a file written anew", () => {
    const was = docOf("aa", 4, LEASE);
    expect(another(was, docOf("bb", 4, LEASE))).toBe(false);
    expect(another(was, docOf("bb", 4, LEASE.replace("900", "950").replace("ten days", "two weeks")))).toBe(false);
    expect(another(was, docOf("bb", 6, `Draft 2, for comments. Changes since draft 1 are marked in blue. ${LEASE} Signed on the last page.`))).toBe(false);
    expect(another(was, docOf("aa", 9, BIRDS))).toBe(false); // the file's own id is the same: it was only added to
    expect(another(docOf("aa", 1, CHINESE), docOf("bb", 1, CHINESE.replace("五月", "六月")))).toBe(false);
  });
  it("goes by the number of pages when there are no words to go by", () => {
    expect([another(docOf("aa", 3, ""), docOf("bb", 3, "")), another(docOf("aa", 3, ""), docOf("bb", 5, "")), another(docOf("aa", 3, ""), docOf("bb", 3, LEASE))]).toEqual([false, true, false]);
  });
  it("is kept as a short line that holds none of the words", () => {
    const d = docOf("aa", 12, LEASE);
    expect(isDoc(d)).toBe(true); expect(d.length).toBeLessThan(110); expect(d).not.toMatch(/tenan|landl/);
    expect([isDoc(docOf("", 1, "")), isDoc("x"), isDoc(undefined)]).toEqual([true, false, false]);
  });
});

describe("the marks of the one before", () => {
  it("go to a path that no file can have, and lead back from it", () => {
    expect(asidePath("In/report.pdf", 1)).toBe("In/report.pdf/report (earlier).pdf");
    expect([asideOf(asidePath("In/report.pdf", 1)), asideOf(asidePath("report.PDF", 3)), asideOf("In/report (earlier).pdf"), asideOf("a.pdf/b (earlier).pdf")]).toEqual(["In/report.pdf", "report.PDF", null, null]);
  });
  it("are known by their own document, wherever it is opened next", () => {
    const [old, now, p1, p2] = [docOf("aa", 1, LEASE), docOf("bb", 1, BIRDS), "9.aaaa", "9.bbbb"], at = asidePath("r.pdf", 1);
    const h = withPrint(putAside(withPrint(EMPTY_HOME, "r.pdf", p1, 1, old), "r.pdf", at, 2), "r.pdf", p2, 3, now);
    expect([homeOf(h, "r.pdf")?.doc, homeOf(h, at)]).toEqual([now, { path: at, print: p1, doc: old, at: 2 }]);
    expect([sameFile(h, "old/r.pdf", p1).copies, asidesOf(h, "r.pdf"), asidesOf(h, "x.pdf")]).toEqual([[at], [at], []]);
    expect(readHome(JSON.parse(JSON.stringify({ v: 1, ...h })))).toEqual(h);
  });
  it("a new fingerprint without a word on the document forgets the old document's", () => {
    expect(homeOf(withPrint(withPrint(EMPTY_HOME, "r.pdf", "9.aaaa", 1, docOf("aa", 1, LEASE)), "r.pdf", "9.bbbb", 2), "r.pdf")).toEqual({ path: "r.pdf", print: "9.bbbb", at: 2 });
  });
});
