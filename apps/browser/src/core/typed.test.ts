// Keep what you type, the rules: which boxes are never kept, whether it is the same page and the same box again, and what goes when.
import { describe, expect, it } from "vitest";
import {
  ENDED_MS, KEEP_MS, MAX_PER_SITE, boxName, endWords, findKept, goesAt, isSecret, matchBoxes, mayKeepBox, offerable, offersFor, overdue, pageOf, pieceOf, readKeptText, sameOrigin, sumOf,
  type BoxMarks, type KeptMeta, type PageBox, type Peer,
} from "./typed";

const peer = (x: Partial<Peer> = {}): Peer => ({ type: "text", auto: "", name: "", id: "", label: "", hint: "", ...x });
const marks = (x: Partial<BoxMarks> & { masked?: boolean; peers?: Peer[] } = {}) => ({ tag: "textarea" as const, type: "textarea", auto: "", name: "comment", id: "", label: "Add a comment", hint: "", mode: "", role: "", nth: 0, masked: false, peers: [], ...x });
const line = (x: Partial<BoxMarks> = {}) => marks({ tag: "input", type: "text", name: "", label: "", ...x });
const PAGE = "https://a.example/post/1";

describe("which boxes may be kept", () => {
  it("a comment, a rich text editor and a long line of an application", () => {
    for (const b of [marks(), marks({ tag: "rich", type: "", name: "", label: "Your review" }), line({ label: "What you would like to be called in one line" }), marks({ label: "Cover letter", peers: [peer({ label: "Date of birth" }), peer({ type: "email", name: "email" })] })]) expect([b.label, mayKeepBox(b, PAGE)]).toEqual([b.label, true]);
  });
  it("never a password, a card, a code, an ID or a bank number, whatever language it is asked in", () => {
    for (const x of [{ type: "password" }, { auto: "cc-number" }, { auto: "one-time-code" }, { auto: "current-password" }, { mode: "numeric" }, { mode: "tel" }, { type: "email" }, { label: "Card number" }, { label: "IBAN" }, { name: "ssn" },
      { label: "Passport number" }, { label: "Steuer-ID" }, { label: "Kreditkarte" }, { label: "カード番号" }, { label: "Пароль" }, { label: "User name" }, { auto: "username" }, { label: "Email" }, { label: "Phone" }]) expect([x, mayKeepBox(line(x), PAGE)]).toEqual([x, false]);
    for (const label of ["Recovery phrase", "Seed phrase", "Private key", "Your API key", "Bank account number"]) expect([label, mayKeepBox(marks({ label }), PAGE)]).toEqual([label, false]);
    expect(mayKeepBox(marks({ masked: true }), PAGE)).toBe(false);
  });
  it("nothing in a form with a password, a card, a code or a payment company's frame", () => {
    for (const p of [{ type: "password" }, { auto: "cc-csc" }, { auto: "one-time-code" }, { label: "Card number" }, { name: "iban" }, { label: "CVC" }, { label: "Kartennummer" }, { label: "Verification code" },
      { type: "frame", label: "Secure card payment input frame" }, { type: "frame", id: "js.stripe.com" }]) expect([p, mayKeepBox(marks({ label: "Order notes", peers: [peer({ name: "city" }), peer(p)] }), PAGE)]).toEqual([p, false]);
    expect(mayKeepBox(marks({ peers: [peer({ type: "frame", id: "www.youtube.com", label: "A video" })] }), PAGE)).toBe(true);
  });
  it("nothing on a sign-in or payment page, and no search", () => {
    for (const u of ["https://a.example/login", "https://a.example/account/sign-in/", "https://a.example/shop/checkout/notes", "https://a.example/Payment"]) expect([u, mayKeepBox(marks(), u)]).toEqual([u, false]);
    expect(mayKeepBox(marks(), "https://a.example/blog/how-payment-works")).toBe(true);
    for (const x of [{ name: "q", label: "" }, { label: "Search mail" }, { role: "searchbox" }]) expect(mayKeepBox(marks(x), PAGE)).toBe(false);
  });
  it("a private key in any box", () => { expect(isSecret("-----BEGIN OPENSSH PRIVATE KEY-----\nabc")).toBe(true); expect(isSecret("My private key does not open the door")).toBe(false); });
});

describe("the same page, the same box", () => {
  it("knows a page again without its jump marks and an advertisement's", () => {
    expect(pageOf("https://a.example/x/?b=2&a=1&utm_source=mail#reply")).toBe(pageOf("https://a.example/x?a=1&b=2"));
    expect(pageOf("https://a.example/x?a=1")).not.toBe(pageOf("https://a.example/x?a=2"));
    expect(pageOf("https://a.example/#/one")).not.toBe(pageOf("https://a.example/#/two"));
    expect(sameOrigin("https://a.example/x", "https://a.example/y")).toBe(true);
    for (const [a, b] of [["https://a.example/", "https://b.example/"], ["https://a.example/", "http://a.example/"], ["about:blank", "about:blank"], ["", ""]]) expect(sameOrigin(a as string, b as string)).toBe(false);
  });
  const box = (i: number, x: Partial<PageBox>): PageBox => ({ ...marks(), i, len: 0, nth: i, ...x });
  const kept = (id: string, x: Partial<KeptMeta["box"]>, more: Partial<KeptMeta> = {}): KeptMeta => ({ id, url: PAGE, title: "", at: 1, len: 100, box: { tag: "textarea", name: "", id: "", label: "", hint: "", nth: 0, ...x }, ...more });
  const at = (k: KeptMeta[], b: PageBox[]) => Object.fromEntries([...matchBoxes(k, b)].map(([id, x]) => [id, x.i]));
  it("by its name, its label, or its place where it has neither; and never by a name made up anew", () => {
    const two = [box(0, { name: "cover", label: "Cover letter" }), box(1, { name: "why", label: "Why us?" })];
    expect(at([kept("a", { name: "why", label: "Why us?", nth: 0 }), kept("b", { name: "cover", label: "Cover letter", nth: 1 })], two)).toEqual({ a: 1, b: 0 });
    expect(at([kept("a", { name: "", id: ":r12:", label: "Reply" })], [box(0, { name: "", id: ":r77:", label: "Reply" })])).toEqual({ a: 0 });
    expect(at([kept("a", { nth: 1 })], [box(0, { name: "", label: "" }), box(1, { name: "", label: "" })])).toEqual({ a: 1 });
    expect(at([kept("a", { name: "comment", label: "Add a comment" })], [box(0, { name: "bio", label: "About you" })])).toEqual({});
    expect(at([kept("a", { tag: "rich", label: "Reply" })], [box(0, { label: "Reply" })])).toEqual({});
  });
  it("offers what is not in its box: the newest for each, not what the page shows, and what is full stays quiet", () => {
    const k = kept("a", { name: "comment", label: "Add a comment" }), b = box(0, {});
    expect(offersFor([k], [b], [])).toEqual([{ kept: k, box: b }]);
    expect(offersFor([k], [{ ...b, len: 40 }], [])).toHaveLength(1);
    expect(offersFor([k], [{ ...b, len: 100 }], [])).toEqual([]);
    expect(offersFor([{ ...k, sum: 7 }], [b], [7])).toEqual([]);
    expect(offersFor([k], [], [])).toEqual([{ kept: k }]);
    expect(offersFor([k, { ...k, id: "older" }], [b], []).map((o) => o.kept.id)).toEqual(["a"]);
  });
  it("offers on that page alone, in that profile, and not what is in a box now, put aside or cleared", () => {
    const now = 1000, k = kept("a", {}), ids = (x: Partial<KeptMeta>, page = { url: PAGE } as { url: string; profile?: string }, held: string[] = []) => offerable([{ ...k, ...x }], page, new Set(held), now).length;
    expect(ids({})).toBe(1); expect(ids({ end: { how: "sent", at: 900 } })).toBe(1);
    expect([ids({ quiet: true }), ids({ end: { how: "cleared", at: 900 } }), ids({}, { url: "https://a.example/post/2" }), ids({}, { url: PAGE, profile: "project-x" }), ids({}, { url: PAGE }, ["a"]), ids({ end: { how: "sent", at: now - ENDED_MS } })]).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

describe("what is kept, and until when", () => {
  const k = (id: string, x: Partial<KeptMeta> = {}): KeptMeta => ({ id, url: PAGE, title: "", at: 1_000, len: 100, box: { tag: "textarea", name: "", id: "", label: "", hint: "", nth: 0 }, ...x });
  it("14 days, and an hour once it was sent", () => {
    expect(goesAt(k("a"))).toBe(1_000 + KEEP_MS); expect(goesAt(k("a", { end: { how: "sent", at: 5_000 } }))).toBe(5_000 + ENDED_MS);
    expect(overdue([k("old"), k("new", { at: KEEP_MS }), k("sent", { at: KEEP_MS, end: { how: "sent", at: KEEP_MS - ENDED_MS } })], KEEP_MS + 1_000)).toEqual(["sent", "old"]);
  });
  it("so much from one site, so that one can't push out the rest, and so much in all", () => {
    const many = Array.from({ length: MAX_PER_SITE + 2 }, (_, i) => k(`m${i}`, { at: 10_000 - i })), other = k("other", { url: "https://b.example/", at: 5 });
    expect(overdue([...many, other], 10_000)).toEqual([`m${MAX_PER_SITE}`, `m${MAX_PER_SITE + 1}`]);
    expect(overdue([k("big", { len: 900_000, at: 9 }), k("more", { len: 200_000, at: 8 })], 10)).toEqual(["more"]);
  });
  it("reads back only what makes sense", () => {
    const good = { v: 1, id: "a", url: PAGE, title: "T", at: 5, box: { tag: "rich", label: "Reply" }, text: "words", end: { how: "sent", at: 6 }, quiet: true, extra: 1 };
    expect(readKeptText(good)).toMatchObject({ id: "a", len: 5, end: { how: "sent", at: 6 }, quiet: true }); expect(readKeptText(good)).not.toHaveProperty("extra");
    for (const bad of [null, {}, { ...good, v: 2 }, { ...good, url: "javascript:1" }, { ...good, text: "" }, { ...good, at: "x" }, { ...good, box: null }]) expect(readKeptText(bad)).toBeNull();
  });
  it("names, search and the words about its end are plain", () => {
    expect(boxName({ label: "Cover letter *", hint: "" })).toBe("Cover letter"); expect(boxName({ label: "", hint: "Be kind…" })).toBe("Be kind"); expect(boxName({ label: "", hint: "" })).toBe("Text box");
    expect(endWords(k("a", { end: { how: "sent", at: 0 } }), () => "15:40")).toBe("Sent. Kept until 15:40 in case you need it."); expect(endWords(k("a"), () => "")).toBe("");
    const list = [{ ...k("a"), v: 1 as const, text: "The heron waits by the river" }, { ...k("b", { url: "https://shop.example/" }), v: 1 as const, text: "Late parcel" }];
    expect(findKept(list, "RIVER heron").map((x) => x.id)).toEqual(["a"]); expect(findKept(list, "shop.example").map((x) => x.id)).toEqual(["b"]); expect(findKept(list, "")).toHaveLength(2);
    expect(pieceOf(`${"a ".repeat(200)}needle${" b".repeat(200)}`, "needle")).toMatch(/^….*needle.*…$/);
    expect(sumOf("too short")).toBeUndefined(); expect(sumOf("The same words, here and there, all along.")).toBe(sumOf("the same words here and there — all along. And more"));
  });
});
