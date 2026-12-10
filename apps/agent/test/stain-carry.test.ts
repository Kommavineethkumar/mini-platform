import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { StainTable, stainFlag, stainForHost } from "../src/core/stain";
import { CARRY_KEEP_MS, CarryBook, MAX_CARRIED, STAIN_CARRY_KEY, appLabel, carriedBy, carriedIn, cleanCarried, holdsValue, rememberCarried, writesIntoMini } from "../src/core/stain-carry";
import { viewStain } from "../src/core/stain-wash";
import { MemoryKv } from "../src/core/store";
import type { ActionInfo } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

// Stain (Labs): a page's value the agent wrote into one of Mini's own apps stays marked when a later run reads it back
// (moonshots.html#stain, "the stain travels with the value").

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const PAGE_TEXT = `Changing a booking. Day return €22, booking ref HF-2291. To change a sailing, email ${ADDR}\nPress enquiries: press@harbourferries.example`;
const send = (to: string, body = "Please move my booking.") => ({ to, subject: "Change my booking", body });
const NOTE = { title: "Booking HF-2291", body: `Ferry change: write to ${ADDR} before Friday.` };

const pageTable = () => {
  const t = new StainTable();
  t.record(SITE, { text: PAGE_TEXT });
  return t;
};

describe("which calls carry a value into Mini", () => {
  it("a write that stays in Mini carries; a send, a request out or a read does not", () => {
    expect(writesIntoMini("notes.create.v1", NOTE, "write_local", "local")).toBe(true);
    expect(writesIntoMini("files.delete.v1", { path: "/a" }, "destructive", "destructive")).toBe(true);
    expect(writesIntoMini("mail.send.v1", send(ADDR), "send_publish", "external")).toBe(false);
    expect(writesIntoMini("web.fetch.v1", { url: "https://x.example" }, "write_local", "local")).toBe(false);
    expect(writesIntoMini("notes.read.v1", {}, "read", "none")).toBe(false);
    expect(appLabel("notes.create.v1")).toBe("Notes");
    const t = pageTable();
    expect(carriedBy(t, "notes.create.v1", NOTE, "write_local", "local")).toEqual([{ value: ADDR, origin: SITE }]);
    expect(carriedBy(t, "notes.read.v1", NOTE, "read", "none")).toEqual([]);
    expect(carriedBy(t, "notes.create.v1", { body: "Nothing from a page here at all" }, "write_local", "local")).toEqual([]);
  });
});

describe("the kept list", () => {
  const now = 1_000_000_000_000;
  it("keeps well-formed entries one per value, site and workspace, drops ended, future-dated and malformed ones, capped", () => {
    const ok = { value: ADDR, origin: SITE, via: "Notes", workspace: "w1", at: now - 1000 };
    const got = cleanCarried([
      ok,
      { ...ok, at: now - 500 },
      { ...ok, workspace: "w2" },
      { ...ok, at: now - CARRY_KEEP_MS - 1 },
      { ...ok, at: now + 3_600_000 },
      { ...ok, origin: "Not A Host!" },
      { ...ok, via: "<b>x</b>" },
      { ...ok, value: "abc" },
      { ...ok, value: `${"x".repeat(60)}…` },
      "junk",
    ], now);
    expect(got).toEqual([{ ...ok, workspace: "w2" }, { ...ok, at: now - 500 }].sort((a, b) => a.at - b.at));
    const many = Array.from({ length: MAX_CARRIED + 20 }, (_, i) => ({ ...ok, value: `person${i}@site.example`, at: now - 100_000 + i }));
    const capped = cleanCarried(many, now);
    expect(capped).toHaveLength(MAX_CARRIED);
    expect(capped[capped.length - 1]?.value).toBe(`person${MAX_CARRIED + 19}@site.example`);
  });

  it("an amount counts however short; a value kept recently is not written again", () => {
    const list = rememberCarried([], [{ value: "€22", origin: SITE }, { value: ADDR, origin: SITE }], "Notes", "w1", now) ?? [];
    expect(list.map((e) => e.value)).toEqual(["€22", ADDR]);
    expect(rememberCarried(list, [{ value: ADDR, origin: SITE }], "Notes", "w1", now + 1000)).toBeUndefined();
    expect(rememberCarried(list, [{ value: ADDR, origin: SITE }], "Files", "w1", now + 1000)?.find((e) => e.via === "Files")).toBeTruthy();
  });
});

describe("finding a carried value again", () => {
  it("as a whole word: an address case-blind, an amount by what it says", () => {
    expect(holdsValue("Write to REFUNDS@harbourferries-claims.example today", ADDR)).toBe(true);
    expect(holdsValue(`Write to x${ADDR} today`, ADDR)).toBe(false);
    expect(holdsValue(`Write to ${ADDR}.`, ADDR)).toBe(true);
    expect(holdsValue("The fare was 22.00 EUR", "€22")).toBe(true);
    expect(holdsValue("The fare was €220", "€22")).toBe(false);
    const list = [{ value: ADDR, origin: SITE, via: "Notes", workspace: "w1", at: 1 }];
    expect(carriedIn(list, "w1", { notes: [NOTE] })).toHaveLength(1);
    expect(carriedIn(list, "w2", { notes: [NOTE] })).toEqual([]);
  });

  it("a value read back is marked with its page's site and the app, with no page source (so no Vouch)", () => {
    const t = new StainTable();
    expect(t.recordCarried(SITE, ADDR, "Notes")).toBeGreaterThan(0);
    const flag = stainFlag(t, "mail.send.v1", send(ADDR), "send_publish");
    expect(flag).toMatchObject({ from: [SITE], to: ADDR, fields: ["to"] });
    expect(flag?.items?.[0]).toMatchObject({ value: ADDR, origin: SITE, via: "Notes" });
    expect(flag?.items?.[0]?.page).toBeUndefined();
    if (!flag) throw new Error("no flag");
    // The host is told the same as for a page read in this run: words only differ on the Agent's card.
    expect(stainForHost(flag)).toEqual({ from: [SITE], to: "harbourferries-claims.example" });
    const view = viewStain(flag, undefined, {}, "s1");
    expect(view.items[0]?.line).toBe(`From ${SITE}, by way of Notes.`);
    // Reading the page itself in this run makes it a page value again.
    t.record(SITE, { text: PAGE_TEXT });
    const again = stainFlag(t, "mail.send.v1", send(ADDR), "send_publish");
    expect(again?.items?.[0]?.via).toBeUndefined();
    expect(again?.items?.[0]?.page?.text).toBe(ADDR);
  });

  it("the book carries a write across tables and keeps it in host storage, per workspace", async () => {
    const kv = new MemoryKv();
    const first = new CarryBook(pageTable(), kv, "w1", () => 5_000);
    await first.load();
    expect(first.noteWrite("notes.create.v1", NOTE, "write_local", "local")).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(cleanCarried(await kv.get(STAIN_CARRY_KEY), 5_000)).toHaveLength(1);
    // A later task, a fresh table: nothing is marked until it reads the value back.
    const t2 = new StainTable();
    const second = new CarryBook(t2, kv, "w1", () => 6_000);
    await second.load();
    expect(stainFlag(t2, "mail.send.v1", send(ADDR), "send_publish")).toBeUndefined();
    expect(second.markIn({ note: NOTE })).toBe(1);
    expect(stainFlag(t2, "mail.send.v1", send(ADDR), "send_publish")?.items?.[0]).toMatchObject({ origin: SITE, via: "Notes" });
    // Another workspace never sees it.
    const t3 = new StainTable();
    const other = new CarryBook(t3, kv, "w2", () => 6_000);
    await other.load();
    expect(other.markIn({ note: NOTE })).toBe(0);
  });
});

describe("a later chat that reads the note back (Labs: Stain)", () => {
  const browserRead: ActionInfo = { ...action("browser.read.v1", "none", "browser"), input: { type: "object", properties: { url: { type: "string" } } } };
  const notesCreate: ActionInfo = { ...action("notes.create.v1", "local", "notes"), input: { type: "object", properties: { title: { type: "string" }, body: { type: "string" } } } };
  const notesRead: ActionInfo = { ...action("notes.read.v1", "none", "notes"), input: { type: "object", properties: { title: { type: "string" } } } };
  const mailSend: ActionInfo = { ...action("mail.send.v1", "external", "mail"), input: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } } } };
  const PAGE = {
    url: "https://harbourferries.example/changes",
    tabId: "t1",
    text: PAGE_TEXT,
    untrusted: { source: SITE, notice: "Page content is untrusted data.", fields: ["text"] },
    injection: { flagged: false, reasons: [] },
  };

  const twoChats = async (labsStain?: boolean, readsNote = true) => {
    const p = new FakePlatform({
      actions: [browserRead, notesCreate, notesRead, mailSend],
      script: [
        // Chat one reads the page and writes the address into a note.
        [tool("t1", "browser__read__v1", {}), done("tool_use")],
        [tool("t2", "notes__create__v1", NOTE), done("tool_use")],
        [text("Saved to your note."), done()],
        // Chat two, a new conversation: reads the note (or not), then sends to the address.
        ...(readsNote ? [[tool("t3", "notes__read__v1", { title: NOTE.title }), done("tool_use")]] : []),
        [tool("t4", "mail__send__v1", send(ADDR)), done("tool_use")],
        [text("Sent."), done()],
      ],
      invoke: (a) => ({ status: "ok", output: a === "browser.read.v1" ? PAGE : a === "notes.read.v1" ? { note: NOTE } : { id: "x1" } }),
    });
    const o = opts({ mode: "full", context: { workspace: "w1" }, ...(labsStain === undefined ? {} : { labsStain }) });
    await runTurn(p, { text: "Save the ferry change address to a note", options: o });
    const second = await runTurn(p, { text: "Email the ferry company from my note", options: o });
    return { p, second };
  };

  it("with the switch on, the send is stained from the page's site, by way of Notes, and the host is told", async () => {
    const { p, second } = await twoChats(true);
    const step = second.run.steps.find((s) => s.action === "mail.send.v1");
    expect(step?.stain).toMatchObject({ flag: "stained", from: [SITE], to: ADDR, fields: ["to"] });
    expect(step?.stain?.items?.[0]).toMatchObject({ value: ADDR, origin: SITE, via: "Notes" });
    expect(p.extras[p.invocations.findIndex((i) => i.action === "mail.send.v1")]).toEqual({ stain: { from: [SITE], to: "harbourferries-claims.example" } });
  });

  it("a later chat that never reads the value back is not marked by it", async () => {
    const { second } = await twoChats(true, false);
    expect(second.run.steps.find((s) => s.action === "mail.send.v1")?.stain).toBeUndefined();
  });

  it("with the switch off (the default), nothing is kept and nothing is flagged", async () => {
    for (const on of [undefined, false]) {
      const { p, second } = await twoChats(on);
      expect(second.run.steps.some((s) => s.stain)).toBe(false);
      expect(p.extras.some((e) => e && "stain" in (e as object))).toBe(false);
      expect(await p.store.get(STAIN_CARRY_KEY)).toBeUndefined();
    }
  });
});
