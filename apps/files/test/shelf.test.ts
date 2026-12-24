import { describe, expect, it } from "vitest";
import { checkComment, checkFile, checkPiece, cleanComment, cleanWhy, commentRows, copyRoom, filterRows, joinPieces, markOf, MAX_SHARED_BYTES, mayStop, newToken, PIECE_BYTES, pieceId, piecesFor, sha256, shareProblem, type SharedFile, shelfRows, splitPieces, talkRoom, textOf } from "../src/shelf/shelf";

const ID = "a".repeat(24), COPY = "b".repeat(24);
const amy = { id: "u-amy", name: "Amy" };
export const shared = (over: Partial<SharedFile> = {}): SharedFile => ({ v: 1, id: ID, name: "plan.md", size: 10, by: amy, at: 1000, updatedAt: 1000, version: 1, sha256: "0".repeat(64), pieces: 1, copy: COPY, ...over });
const row = (value: unknown, by = "u-amy", at = 5000) => ({ id: (value as SharedFile).id, value, by, at });

describe("what may be shared", () => {
  it.each([
    ".env", "docs/.env.local", "keys/server.pem", "a/id_rsa", "id_ed25519", "me.p12", "vault.kdbx", "app.keystore", ".ssh/config", "home/.aws/credentials", "tokens/a.txt",
    ".npmrc", ".git/config", "docs/.hidden.md", ".mini-trash/t_1/plan.md", "credentials.json", "secrets.yaml", "service-account-prod.json", "ssh/known_hosts", "infra/terraform.tfstate",
  ])("refuses %s", (path) => { expect(shareProblem(path)).toBeTruthy(); });
  it.each(["plan.md", "docs/Q3 report.csv", "src/key-value.ts", "photos/keys.png", "notes on tokens.md"])("allows %s", (path) => { expect(shareProblem(path, { kind: "file", size: 10 })).toBeUndefined(); });
  it("says how big is too big, and refuses folders, links and empty files", () => {
    expect(shareProblem("a.txt", { kind: "file", size: MAX_SHARED_BYTES })).toBeUndefined();
    expect(shareProblem("a.txt", { kind: "file", size: MAX_SHARED_BYTES + 200_000 })).toBe("This file is 2.2 MB. Shared files can be up to 2.0 MB.");
    expect(shareProblem("docs", { kind: "dir", size: 0 })).toContain("not a folder");
    expect(shareProblem("a.txt", { kind: "symlink", size: 4 })).toContain("link to another file");
    expect(shareProblem("a.txt", { kind: "file", size: 0 })).toContain("empty");
  });
  it("refuses a name that hides what it is", () => { expect(shareProblem("report\u202etxt.exe")).toContain("don't show"); });
});

describe("what comes out of a room", () => {
  it("takes a good entry", () => { expect(checkFile(ID, shared())).toBeNull(); expect(checkFile(ID, shared({ why: "Check page 2" }))).toBeNull(); });
  it.each<[string, unknown]>([
    ["nothing", null], ["text", "x"], ["another shape", { v: 2 }], ["a path", shared({ name: "../../plan.md" })], ["a folder in the name", shared({ name: "docs/plan.md" })],
    ["a secret name", shared({ name: ".env" })], ["a hidden name", shared({ name: ".zshrc" })], ["turned-round text", shared({ name: "a\u202egpj.exe" })],
    ["a long name", shared({ name: `${"x".repeat(300)}.md` })], ["a size over the limit", shared({ size: MAX_SHARED_BYTES + 1, pieces: piecesFor(MAX_SHARED_BYTES + 1) })],
    ["pieces that do not add up", shared({ pieces: 90 })], ["another room's name", shared({ copy: "../shelf" })], ["no fingerprint", shared({ sha256: "zz" })],
    ["no person", shared({ by: { id: "", name: "" } })], ["a time before it was shared", shared({ updatedAt: 1 })], ["a broken time", shared({ at: Number.NaN })],
    ["a why over two lines", shared({ why: "a\nb" })], ["a long why", shared({ why: "x".repeat(201) })], ["another field", { ...shared(), path: "/Users/amy/plan.md" }], ["an id that is not its own", shared({ id: "c".repeat(24) })],
  ])("refuses %s", (_, value) => { expect(checkFile(ID, value)).not.toBeNull(); });

  it("leaves out a row whose words name someone else", () => {
    expect(shelfRows([row(shared()), row(shared({ id: "d".repeat(24) }), "u-mallory")]).map((f) => f.id)).toEqual([ID]);
  });
  it("puts the newest first, and a clock that runs ahead does not stay on top", () => {
    const rows = shelfRows([row(shared({ id: "1".repeat(24), at: 1, updatedAt: 9_999_999 }), "u-amy", 2000), row(shared({ id: "2".repeat(24), at: 1, updatedAt: 3000 }), "u-amy", 3000)]);
    expect(rows.map((f) => f.id[0])).toEqual(["2", "1"]);
    expect(rows[1]?.updatedAt).toBe(2000);
  });
  it("keeps two files of one name apart", () => { expect(shelfRows([row(shared()), row(shared({ id: "2".repeat(24) }))])).toHaveLength(2); });
  it("filters by name, person and why, every word", () => {
    const rows = [shared({ why: "Numbers for Friday" }), shared({ id: "2".repeat(24), name: "photo.png", by: { id: "b", name: "Ben" } })];
    expect(filterRows(rows, "AMY friday")).toHaveLength(1);
    expect(filterRows(rows, "ben plan")).toHaveLength(0);
    expect(filterRows(rows, " ")).toHaveLength(2);
  });
  it("takes comments of their own author only, oldest first", () => {
    const one = { v: 1, id: ID, text: "Second", by: amy, at: 20 }, two = { ...one, id: COPY, text: "First", at: 10 }, forged = { ...one, id: "e".repeat(24), text: "Fake" };
    expect(commentRows([row(one, "u-amy", 100), row(two, "u-amy", 100), row(forged, "u-mallory", 100)]).map((c) => c.text)).toEqual(["First", "Second"]);
    expect(checkComment(ID, { ...one, text: "x".repeat(2001) })).not.toBeNull();
    expect(checkComment(ID, { ...one, text: "a\u202eb" })).not.toBeNull();
    expect(checkComment(ID, { ...one, html: "<b>" })).not.toBeNull();
  });
  it("cleans what is typed into what is accepted", () => {
    expect(cleanWhy("  Check\nthis \u202e now ")).toBe("Check this now");
    const long = cleanWhy(`${"a".repeat(199)} b`);
    expect(checkFile(ID, shared({ why: long }))).toBeNull();
    const text = cleanComment(`  One\r\n\n\n\n\n\nTwo\u0007 ${"x".repeat(3000)}`);
    expect(checkComment(ID, { v: 1, id: ID, text, by: amy, at: 1 })).toBeNull();
  });
});

describe("bytes", () => {
  const bytes = Uint8Array.from({ length: PIECE_BYTES * 2 + 7 }, (_, i) => (i * 31) % 256);
  const build = async () => {
    const pieces = splitPieces(bytes), file = shared({ size: bytes.length, pieces: pieces.length, sha256: await sha256(bytes) });
    return { file, room: new Map<string, unknown>(pieces.map((d, i) => [pieceId(i), { d }])) };
  };
  it("splits and joins to the same bytes, each piece under the limit", async () => {
    const { file, room } = await build();
    for (const [id, value] of room) { expect(checkPiece(id, value)).toBeNull(); expect(JSON.stringify(value).length).toBeLessThan(32 * 1024); }
    expect(await joinPieces(file, (id) => room.get(id))).toEqual(bytes);
  });
  it("waits for a piece that is missing and refuses one that was changed", async () => {
    const { file, room } = await build();
    const last = room.get(pieceId(2));
    room.delete(pieceId(2));
    expect(await joinPieces(file, (id) => room.get(id))).toBe("waiting");
    room.set(pieceId(2), last);
    room.set(pieceId(1), { d: "AAAA" });
    expect(await joinPieces(file, (id) => room.get(id))).toBe("broken");
    room.set(pieceId(1), room.get(pieceId(0)));
    expect(await joinPieces(file, (id) => room.get(id))).toBe("broken");
  });
  it("fits the largest file and its rooms' names", () => {
    expect(checkPiece(pieceId(piecesFor(MAX_SHARED_BYTES) - 1), { d: "AAAA" })).toBeNull();
    expect(checkPiece(pieceId(piecesFor(MAX_SHARED_BYTES)), { d: "AAAA" })).not.toBeNull();
    for (const name of [copyRoom(newToken()), talkRoom(newToken())]) expect(name).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
  });
  it("knows text from other bytes", () => {
    expect(textOf(new TextEncoder().encode("Grüße"))).toBe("Grüße");
    expect(textOf(new Uint8Array([0xff, 0xfe, 0]))).toBeUndefined();
  });
});

describe("marks and roles", () => {
  it("says New once, then only what matters", () => {
    expect(markOf(shared(), { seen: {}, saved: {} }, "me")).toBe("New");
    expect(markOf(shared(), { seen: { [ID]: 1 }, saved: {} }, "me")).toBeUndefined();
    expect(markOf(shared({ version: 2 }), { seen: { [ID]: 1 }, saved: { [ID]: 1 } }, "me")).toBe("Updated since you saved a copy");
    expect(markOf(shared({ version: 2 }), { seen: {}, saved: { [ID]: 2 } }, "me")).toBeUndefined();
    expect(markOf(shared(), { seen: {}, saved: {} }, "u-amy")).toBeUndefined();
  });
  it("lets the sharer and the people who run the workspace stop sharing", () => {
    expect(["owner", "admin", "manager"].every((role) => mayStop(shared(), "me", role))).toBe(true);
    expect(mayStop(shared(), "me", "member")).toBe(false);
    expect(mayStop(shared(), "u-amy", "member")).toBe(true);
  });
});
