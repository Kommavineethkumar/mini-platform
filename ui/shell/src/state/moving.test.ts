import { describe, expect, it } from "vitest";
import {
  answerVisit, bookmarksHow, boxCount, boxOf, boxStatus, dropCookieSite, finishBox, fromStored, moving, newMove, NO_READERS, pickCookieSite, plan, pressMoveIn,
  setCount, setSealedSites, siteOf, stillSealed, summary, toggleBox, toStored, undoable, undoBox, unreadableFile, visitAsk, type Readers,
} from "./moving";

const FILE_OK: Readers = { ...NO_READERS, bookmarksFile: true };
/** A future host that reads Chrome's profile and has Vault's sealed box. Nothing ships this today. */
const ALL: Readers = { bookmarksFile: true, profile: { chrome: true, safari: true, firefox: true }, sealedBox: true };

describe("boxes per source", () => {
  it("a bookmarks file gives one bookmarks box, uncounted until a file is chosen", () => {
    const m = newMove("file", FILE_OK);
    expect(m.boxes.map((b) => b.kind)).toEqual(["bookmarks"]);
    expect(m.boxes[0]).toMatchObject({ state: "packed", available: true, count: null, bring: true });
    expect(boxCount(m.boxes[0]!)).toBe("Choose a file");
  });

  it("without the Browser app the file box is disabled with a reason", () => {
    expect(newMove("file").boxes[0]).toMatchObject({ available: false, why: "Needs the Browser app. Add it from the Library." });
    expect(newMove("file", { ...NO_READERS, bookmarksWhy: "Needs a newer Browser app." }).boxes[0]!.why).toBe("Needs a newer Browser app.");
    // A file is not a browser: the summary does not call it one.
    expect(summary(newMove("file"))).toBe("Nothing can move from a file yet.");
    expect(summary(newMove("file", { ...NO_READERS, bookmarksFile: true }))).toBe("Choose the file your old browser exported.");
  });

  it("a browser gives four boxes, each disabled with the reason while no host reads its profile", () => {
    const m = newMove("chrome");
    expect(m.boxes.map((b) => b.kind)).toEqual(["bookmarks", "history", "passwords", "cookies"]);
    for (const b of m.boxes) { expect(b.available).toBe(false); expect(b.why).toContain("Needs Mini's desktop app to read Chrome's profile."); expect(b.count).toBeNull(); }
    expect(boxOf(newMove("safari"), "passwords")!.why).toMatch(/^Safari keeps logins in iCloud Keychain\./);
    expect(boxStatus(m.boxes[0]!)).toBe("Can't read yet");
    expect(summary(m)).toBe("Mini can't read this browser yet.");
  });

  it("passwords wait for Vault's sealed box even when the profile can be read", () => {
    const m = newMove("chrome", { ...ALL, sealedBox: false });
    expect(boxOf(m, "bookmarks")!.available).toBe(true);
    expect(boxOf(m, "passwords")).toMatchObject({ available: false, why: "Needs Vault's sealed box, which is not built yet." });
  });

  it("bookmarks, history and passwords are chosen by default; cookies stay behind", () => {
    const m = newMove("chrome", ALL);
    expect(m.boxes.map((b) => [b.kind, b.bring, boxStatus(b)])).toEqual([["bookmarks", true, "Bringing"], ["history", true, "Bringing"], ["passwords", true, "Unpacks on visit"], ["cookies", false, "Stay behind"]]);
  });
});

describe("nothing moves without a press", () => {
  it("counting and choosing never start a box moving", () => {
    let m = setCount(newMove("file", FILE_OK), "bookmarks", 203, "203 new.");
    m = toggleBox(toggleBox(m, "bookmarks"), "bookmarks");
    expect(moving(m)).toBe(false);
    expect(boxOf(m, "bookmarks")).toMatchObject({ state: "packed", count: 203, note: "203 new." });
    expect(summary(m)).toBe("Ready to move 203 bookmarks. Nothing has moved yet.");
  });

  it("the press moves only chosen, counted boxes; the ones left out are left behind", () => {
    let m = newMove("chrome", ALL);
    m = setCount(setCount(m, "bookmarks", 412), "history", 9840);
    m = toggleBox(m, "history");
    m = setSealedSites(m, ["https://github.com/login", "www.Figma.com", "not a site"]);
    expect(plan(m).map((b) => b.kind)).toEqual(["bookmarks", "passwords"]);
    m = pressMoveIn(m);
    expect(m.boxes.map((b) => b.state)).toEqual(["moving", "left", "moving", "left"]);
    expect(pressMoveIn(m)).toBe(m);
  });

  it("an uncounted or empty box does not move, and with nothing to move the press does nothing", () => {
    const m = newMove("file", FILE_OK);
    expect(pressMoveIn(m)).toBe(m);
    const empty = setCount(m, "bookmarks", 0);
    expect(plan(empty)).toEqual([]);
    expect(pressMoveIn(empty)).toBe(empty);
    const unread = newMove("chrome");
    expect(pressMoveIn(unread)).toBe(unread);
  });

  it("a disabled box cannot be counted or chosen", () => {
    const m = newMove("chrome");
    expect(setCount(m, "bookmarks", 5)).toBe(m);
    expect(toggleBox(m, "bookmarks")).toBe(m);
    expect(pickCookieSite(m, "github.com")).toBe(m);
  });
});

describe("cookies only for picked sites", () => {
  it("picking a site brings its cookies; dropping the last one leaves them behind", () => {
    let m = newMove("chrome", ALL);
    expect(toggleBox(m, "cookies")).toBe(m);
    m = pickCookieSite(m, "https://www.github.com/settings");
    m = pickCookieSite(m, "github.com");
    expect(boxOf(m, "cookies")).toMatchObject({ sites: ["github.com"], bring: true });
    expect(boxStatus(boxOf(m, "cookies")!)).toBe("Bringing 1 site");
    expect(plan(m).map((b) => b.kind)).toEqual(["cookies"]);
    m = dropCookieSite(m, "github.com");
    expect(boxOf(m, "cookies")).toMatchObject({ sites: [], bring: false });
    expect(pickCookieSite(m, "javascript:alert(1)")).toBe(m);
  });
});

describe("landing and undo", () => {
  const moved = () => pressMoveIn(setCount(newMove("file", FILE_OK), "bookmarks", 203));

  it("a box lands unpacked with its undo handle; undo packs it again", () => {
    let m = finishBox(moved(), "bookmarks", { ok: true, count: 200, batch: "imp_1", note: "Imported 200 bookmarks." });
    expect(boxOf(m, "bookmarks")).toMatchObject({ state: "unpacked", count: 200, batch: "imp_1" });
    expect(summary(m)).toBe("200 bookmarks unpacked.");
    expect(undoable(boxOf(m, "bookmarks")!)).toBe("Undo");
    m = undoBox(m, "bookmarks", "Took back 200 bookmarks.");
    expect(boxOf(m, "bookmarks")).toMatchObject({ state: "packed", bring: true, note: "Took back 200 bookmarks." });
    expect(boxOf(m, "bookmarks")!.batch).toBeUndefined();
    expect(undoable(boxOf(m, "bookmarks")!)).toBeNull();
  });

  it("a failure packs the box again with the reason, and a second answer is ignored", () => {
    const m = finishBox(moved(), "bookmarks", { ok: false, note: "Couldn't import that file." });
    expect(boxOf(m, "bookmarks")).toMatchObject({ state: "packed", note: "Couldn't import that file." });
    expect(finishBox(m, "bookmarks", { ok: true })).toBe(m);
  });

  it("a box left behind can be packed again", () => {
    let m = pressMoveIn(setCount(toggleBox(newMove("chrome", ALL), "history"), "bookmarks", 3));
    expect(boxOf(m, "history")!.state).toBe("left");
    expect(undoable(boxOf(m, "history")!)).toBe("Pack again");
    m = undoBox(m, "history");
    expect(boxOf(m, "history")).toMatchObject({ state: "packed", bring: true });
  });
});

describe("passwords stay sealed and unpack per site on first visit", () => {
  const sealed = () => {
    let m = setSealedSites(newMove("chrome", ALL), ["github.com", "figma.com", "bank.example"]);
    m = pressMoveIn(m);
    return finishBox(m, "passwords", { ok: true, batch: "box_1" });
  };

  it("lands sealed, not unpacked", () => {
    const m = sealed();
    expect(boxOf(m, "passwords")).toMatchObject({ state: "sealed", count: 3 });
    expect(boxStatus(boxOf(m, "passwords")!)).toBe("Sealed, unpacks on visit");
    expect(summary(m)).toContain("3 logins sealed in Vault");
  });

  it("asks only on a first visit to a site in the box", () => {
    const m = sealed();
    expect(visitAsk(m, "https://www.github.com/login")).toBe("github.com");
    expect(visitAsk(m, "https://elsewhere.example/")).toBeNull();
    expect(visitAsk(newMove("chrome", ALL), "https://github.com/")).toBeNull();
  });

  it("yes unpacks that one login; no keeps it sealed and the site stops asking", () => {
    let m = answerVisit(sealed(), "github.com", true);
    expect(boxOf(m, "passwords")!.opened).toEqual(["github.com"]);
    expect(stillSealed(boxOf(m, "passwords")!)).toBe(2);
    expect(visitAsk(m, "https://github.com/")).toBeNull();
    m = answerVisit(m, "figma.com", false);
    expect(boxOf(m, "passwords")!.kept).toEqual(["figma.com"]);
    expect(visitAsk(m, "figma.com")).toBeNull();
    expect(stillSealed(boxOf(m, "passwords")!)).toBe(2);
    expect(answerVisit(m, "figma.com", true)).toBe(m);
    expect(answerVisit(m, "nowhere.example", true)).toBe(m);
  });

  it("undo reseals the box and forgets every answer", () => {
    const m = undoBox(answerVisit(sealed(), "github.com", true), "passwords");
    expect(boxOf(m, "passwords")).toMatchObject({ state: "packed", opened: [], kept: [] });
  });
});

describe("sites and storage", () => {
  it("compares sites by host without www. or a port", () => {
    expect(siteOf("https://WWW.Example.com:8443/a?b")).toBe("example.com");
    expect(siteOf("sub.example.co.uk")).toBe("sub.example.co.uk");
    expect(siteOf("localhost")).toBeNull();
    expect(siteOf("")).toBeNull();
    expect(siteOf("http://")).toBeNull();
  });

  it("round-trips counts, states and undo handles, and works out availability again", () => {
    const m = finishBox(pressMoveIn(setCount(newMove("file", FILE_OK), "bookmarks", 9)), "bookmarks", { ok: true, batch: "imp_9" });
    const raw = JSON.parse(JSON.stringify(toStored(m)));
    expect(JSON.stringify(raw)).not.toContain("why");
    expect(fromStored(raw, FILE_OK)).toEqual(m);
    // The Browser app went away: the moved box keeps its undo handle, but reads as not available now.
    expect(boxOf(fromStored(raw)!, "bookmarks")).toMatchObject({ state: "unpacked", batch: "imp_9", available: false });
  });

  it("a box moving when Mini quit is packed again; junk reads as nothing", () => {
    const m = pressMoveIn(setCount(newMove("file", FILE_OK), "bookmarks", 9));
    expect(boxOf(fromStored(toStored(m), FILE_OK)!, "bookmarks")!.state).toBe("packed");
    expect(fromStored(null)).toBeNull();
    expect(fromStored({ source: "netscape", boxes: [] })).toBeNull();
    expect(fromStored({ source: "chrome", boxes: [{ kind: "bookmarks", state: "unpacked", count: -3 }, 7, { kind: "tabs" }] })!.boxes[0]).toMatchObject({ state: "unpacked", count: null });
  });
});

describe("a browser whose profile Mini cannot read yet", () => {
  it("brings bookmarks from a chosen file; history, passwords and cookies stay disabled with their reason", () => {
    for (const id of ["chrome", "firefox", "safari"] as const) {
      const m = newMove(id, FILE_OK);
      expect(boxOf(m, "bookmarks")).toMatchObject({ available: true, viaFile: true, state: "packed", count: null });
      for (const kind of ["history", "passwords", "cookies"] as const) expect(boxOf(m, kind)).toMatchObject({ available: false, viaFile: false });
      expect(boxOf(m, "history")?.why).toContain("Needs Mini's desktop app");
      expect(summary(m)).toBe("Choose the file your old browser exported.");
    }
  });
  it("says why the bookmarks box is off when the Browser app is missing, and reads the profile once a host can", () => {
    expect(boxOf(newMove("chrome"), "bookmarks")).toMatchObject({ available: false, viaFile: false });
    expect(boxOf(newMove("chrome", { ...NO_READERS, bookmarksWhy: "Needs a newer Browser app." }), "bookmarks")?.why).toBe("Needs a newer Browser app.");
    expect(boxOf(newMove("chrome", ALL), "bookmarks")).toMatchObject({ available: true, viaFile: false });
  });
  it("a counted file box moves like the file source and stores no file flag", () => {
    const m = pressMoveIn(setCount(newMove("chrome", FILE_OK), "bookmarks", 12));
    expect(boxOf(m, "bookmarks")?.state).toBe("moving");
    expect(JSON.stringify(toStored(m))).not.toContain("viaFile");
  });
  it("has one line on getting the file for each browser, none for a file source", () => {
    expect(bookmarksHow("chrome")).toContain("Export bookmarks");
    expect(bookmarksHow("firefox")).toContain("Export Bookmarks to HTML");
    expect(bookmarksHow("safari")).toContain("File, then Export, then Bookmarks");
    expect(bookmarksHow("file")).toBeNull();
  });
  it("recognises Safari's plist and Firefox's compressed backup by their first bytes", () => {
    expect(unreadableFile("bplist00")).toMatch(/^That is Safari's own bookmarks file/);
    expect(unreadableFile("mozLz40\u0000")).toMatch(/^That is a compressed Firefox backup/);
    expect(unreadableFile("<!DOCTYP")).toBeNull();
    expect(unreadableFile('{"roots"')).toBeNull();
  });
});
