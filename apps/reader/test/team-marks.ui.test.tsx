// @vitest-environment happy-dom
// Team highlights in the whole Reader, for two people with the same PDF in one shared space (team-kit.tsx).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { fakeMini, KEY, LINES, makeSpace, openReader, PDF, personScope, viewer, type Page } from "./team-kit";
import { synthPdf } from "./synth-pdf";

vi.setConfig({ testTimeout: 40_000 });
let space: ReturnType<typeof makeSpace>;
const pages: Page[] = [];
beforeEach(() => { space = makeSpace(); });
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/pdf"); vi.doUnmock("../src/view/PageScroller"); });
const open = async (mini: object, path = "plan.pdf", bytes?: Uint8Array) => { const p = await openReader(mini, path, bytes); pages.push(p); return p; };
const settle = (ms = 700) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const marks = (p: Page) => p.all(".mark[data-peer-hue]");
const kinds = () => space.entries().map((e) => e.id.split(":").slice(0, 2).join(":")).sort();
const SHARE = "Share highlights with Studio…";

/** Asha highlights a line, shares it, and only then does anything leave. */
async function ashaShares(all = true) {
  const mini = fakeMini(space, personScope("Asha")), p = await open(mini);
  await p.highlight(0);
  await p.press("More");
  await p.press(SHARE);
  if (all) await act(async () => { p.root.querySelectorAll<HTMLInputElement>('.mini-dialog input[type="radio"]')[1]?.click(); });
  await p.press("Share highlights");
  await p.says("Shared with Studio.");
  return { mini, p };
}

it("is nothing with the switch off, alone, or in a personal workspace: no row, no space opened, nothing read", async () => {
  const off = await open(fakeMini(space, personScope("Asha"), {}));
  const alone = await open(fakeMini(space, personScope("Asha", { kind: "personal" })));
  await settle(200);
  for (const p of [off, alone]) expect((await p.more()).filter((x) => /highlight|Study/.test(x))).toEqual([]);
  expect(space.opened).toEqual([]);
});

it("follows its switch, with one row in More", async () => {
  const mini = fakeMini(space, personScope("Asha"), {}), p = await open(mini);
  // Complete once the PDF is known: only then can a page be bookmarked.
  await vi.waitFor(async () => expect(await p.more()).toContain("Bookmark this page"), { timeout: 5000 });
  const before = await p.more();
  mini.settings.labsTeamMarks = true;
  await act(async () => { mini.emit("settings", { labsTeamMarks: true }); });
  await vi.waitFor(async () => expect((await p.more()).filter((x) => !before.includes(x))).toEqual([SHARE]), { timeout: 5000 });
  expect(space.opened).toEqual([{ name: "team-highlights", opts: { presenceMs: 0, notifySetConfirmation: true } }]);
  await act(async () => { mini.emit("settings", {}); });
  expect(await p.more()).toEqual(before);
  expect(mini.collab.open()).toBe(0);
});

it("says what teammates will see, sends nothing before the person agrees, and by default only new ones", async () => {
  const mini = fakeMini(space, personScope("Asha")), p = await open(mini);
  await p.highlight(0);
  await settle();
  expect(space.batches).toEqual([]);
  await p.press("More");
  await p.press(SHARE);
  const dialog = p.root.querySelector('[role="dialog"]');
  for (const words of ["the title of this document", "the words of each passage you highlight", "the notes you write", "your name", "The file itself is not sent"]) expect(dialog?.textContent).toContain(words);
  expect([...dialog?.querySelectorAll<HTMLInputElement>("input") ?? []].map((i) => [i.closest("label")?.textContent, i.checked])).toEqual([["Only new ones from now on", true], ["The one I have now, too", false]]);
  await p.press("Cancel");
  await settle();
  expect(space.batches).toEqual([]);
  await p.press("More");
  await p.press(SHARE);
  await p.press("Share highlights");
  await p.says("Shared with Studio.");
  expect(kinds()).toEqual(["share:asha"]);
  await p.says("Only you see this one");
  await p.highlight(1);
  await vi.waitFor(() => expect(kinds()).toEqual(["mark:asha", "share:asha"]), { timeout: 4000 });
  // The name of the file, and any other word of the page, stays here.
  const sent = JSON.stringify(space.entries());
  expect(sent).toContain(LINES[1]);
  for (const no of ["plan.pdf", LINES[0], LINES[2]]) expect(sent).not.toContain(no);
});

it("shows a teammate one quiet line, then their highlights, and looking sends nothing", async () => {
  await ashaShares();
  const sent = space.batches.length;
  const ben = await open(fakeMini(space, personScope("Ben")), "another name.pdf");
  await ben.says("Asha shared 1 highlight in this document");
  expect(marks(ben)).toEqual([]);
  await ben.press("Show");
  await vi.waitFor(() => expect(marks(ben)).toHaveLength(1));
  // Not by colour alone: a shape on the page, a name in the list.
  expect(marks(ben)[0]?.dataset.glyph).toBeTruthy();
  expect(marks(ben)[0]?.getAttribute("aria-label")).toBe(`Open the highlight by Asha: “${LINES[0]}”`);
  const card = ben.root.querySelector<HTMLElement>(".team-card");
  expect([card?.getAttribute("aria-label"), card?.querySelector(".team-name")?.textContent, card?.querySelector(".study-quote")?.textContent]).toEqual(["Highlight by Asha on page 1", "Asha", LINES[0]]);
  await vi.waitFor(() => expect(document.activeElement).toBe(card));
  await ben.key(card, "Enter");
  expect(ben.jumps.at(-1)).toMatchObject([1, {}]);
  await ben.press("Mine");
  expect([marks(ben).length, ben.all(".team-card").length]).toEqual([0, 0]);
  await ben.press("Everyone");
  expect(ben.all(".team-card")).toHaveLength(1);
  // Only the author changes one: there is no way to remove it here.
  expect(ben.button("Remove excerpt")).toBeUndefined();
  await settle();
  expect(space.batches).toHaveLength(sent);
  expect(space.entries().some((e) => e.by === "ben")).toBe(false);
});

it("remembers “Not now”, and says nothing about another file of any size", async () => {
  await ashaShares();
  const disk = new Map<string, unknown>(), ben = await open(fakeMini(space, personScope("Ben"), undefined, disk));
  await ben.says("Asha shared 1 highlight");
  await ben.press("Not now");
  expect(ben.all(".team-offer")).toEqual([]);
  await settle(100);
  await pages.pop()?.leave();
  const again = await open(fakeMini(space, personScope("Ben"), undefined, disk));
  const other = await open(fakeMini(space, personScope("Cleo")), "plan.pdf", synthPdf([{ lines: ["Another plan."] }]));
  // As long as the shared file, to the byte, but not the same.
  const twin = PDF.slice(); twin[twin.indexOf(77)] = 78;
  const same = await open(fakeMini(space, personScope("Dev")), "plan.pdf", twin);
  await settle();
  expect([again, other, same].map((p) => [p.all(".team-offer").length, marks(p).length])).toEqual([[0, 0], [0, 0], [0, 0]]);
});

it("carries a reply both ways, and only its writer can remove it", async () => {
  const { p: asha, mini } = await ashaShares();
  const ben = await open(fakeMini(space, personScope("Ben")));
  await ben.press("Show");
  await ben.press("Reply to Asha's highlight");
  await ben.says("Everyone in Studio can see your name and this reply.");
  const box = () => ben.root.querySelector<HTMLTextAreaElement>(".team-write textarea");
  await ben.type(box(), "Is Monday firm? <b>Ask</b>");
  await ben.key(box(), "Enter");
  await asha.says("Is Monday firm? <b>Ask</b>");
  expect(asha.root.querySelector(".team-text b")).toBeNull();
  expect(mini.toasts).toContain("Ben replied to your highlight on page 1.");
  expect(asha.button("Remove your reply")).toBeUndefined();
  await asha.press("Reply to your highlight");
  await asha.type(asha.root.querySelector(".team-write textarea"), "Yes");
  await asha.press("Send");
  await vi.waitFor(() => expect(ben.all(".team-text").map((e) => e.textContent)).toEqual(["Is Monday firm? <b>Ask</b>", "Yes"]));
  await ben.press("Remove your reply");
  await vi.waitFor(() => expect(asha.all(".team-text").map((e) => e.textContent)).toEqual(["Yes"]));
});

it("says when there is no space left for a reply", async () => {
  await ashaShares();
  const ben = await open(fakeMini(space, personScope("Ben")));
  await ben.press("Show");
  space.refuse("collab_too_large");
  await ben.press("Reply to Asha's highlight");
  await ben.type(ben.root.querySelector(".team-write textarea"), "Is Monday firm?");
  await ben.press("Send");
  await ben.says("has no space for these");
});

it("keeps a copy as one's own, which is never shared on", async () => {
  await ashaShares();
  const ben = await open(fakeMini(space, personScope("Ben")));
  await ben.press("Show");
  await ben.press("Keep a copy");
  await ben.says("Kept from Asha");
  await ben.says("In your highlights");
  await ben.press("Share with Studio…");
  expect(ben.root.querySelector('[role="dialog"] input')).toBeNull(); // nothing of their own to offer
  await ben.press("Share highlights");
  await ben.says("Shared with Studio.");
  await settle();
  expect(space.entries().filter((e) => e.by === "ben").map((e) => e.id.split(":")[0])).toEqual(["share"]);
});

it("sends a changed note and a removed highlight, and stopping takes everything of mine away after a question", async () => {
  const { p: asha } = await ashaShares();
  const ben = await open(fakeMini(space, personScope("Ben")));
  await ben.press("Show");
  await act(async () => { asha.root.querySelector<HTMLElement>(".study-card")?.focus(); });
  await asha.type(asha.root.querySelector(".study-card textarea"), "Tell Dana");
  await ben.says("Tell Dana");
  await asha.highlight(2);
  await vi.waitFor(() => expect(marks(ben)).toHaveLength(2), { timeout: 4000 });
  await asha.press("Remove excerpt");
  await vi.waitFor(() => expect(marks(ben)).toHaveLength(1), { timeout: 4000 });
  await asha.press("Stop sharing…");
  expect(asha.root.querySelector('[role="alertdialog"]')?.textContent).toContain("Your 1 highlight and the replies to it go away for everyone in Studio.");
  await asha.press("Keep sharing");
  expect(kinds()).toEqual(["mark:asha", "share:asha"]);
  await asha.press("Stop sharing…");
  await asha.press("Stop sharing");
  await asha.says("Only you see your highlights.");
  expect(space.entries()).toEqual([]);
  expect([marks(ben).length, asha.all(".study-card").length]).toEqual([0, 1]);
});

it("does not say that sharing has stopped while the connection is gone and teammates still see it", async () => {
  const { mini, p: asha } = await ashaShares();
  space.drop(true);
  await asha.press("Stop sharing…");
  await asha.press("Stop sharing");
  await vi.waitFor(() => expect(mini.toasts.at(-1)).toBe("Not connected right now. Studio can see your highlights until the connection is back, then they go away."));
  expect(asha.root.querySelector('[role="alertdialog"]')).toBeNull();
  expect(kinds()).toEqual(["mark:asha", "share:asha"]);
  await act(async () => { space.drop(false); });
  expect(space.entries()).toEqual([]);
  // Nothing goes out again by itself.
  await asha.highlight(1);
  await settle();
  expect(space.entries()).toEqual([]);
});

it("lets a viewer look and nothing more", async () => {
  await ashaShares();
  const vic = await open(fakeMini(space, personScope("Vic", viewer)));
  await vic.press("Show");
  await vic.says("You can look at your teammates' highlights here, not share your own.");
  expect([vic.button(/^Reply/), vic.button(/Share/), vic.button(/Stop sharing/)]).toEqual([undefined, undefined, undefined]);
  expect((await vic.more()).filter((x) => /[Ss]har.*highlight/.test(x))).toEqual([]);
});

it("passes over entries another person wrote in Asha's name, and puts her own back", async () => {
  const { p: asha } = await ashaShares();
  const ben = await open(fakeMini(space, personScope("Ben")));
  await ben.press("Show");
  const entry = space.entries().find((e) => e.id.startsWith("mark:"));
  await act(async () => { space.write(KEY, "mal", [{ op: "set", id: entry?.id ?? "", value: { ...(entry?.value as object), quote: "Forged words" } }, { op: "set", id: `mark:asha:x${"0".repeat(10)}`, value: entry?.value }]); });
  expect(ben.root.textContent).not.toContain("Forged words");
  await vi.waitFor(() => expect(ben.all(".team-card .study-quote").map((e) => e.textContent)).toEqual([LINES[0]]), { timeout: 4000 });
  expect(asha.root.textContent).not.toContain("Forged words");
});

it("says so when it is not connected, when it is full, and when a change is refused", async () => {
  const { p: asha, mini } = await ashaShares();
  await act(async () => { mini.collab.become("offline"); });
  await asha.says("Not connected right now. Changes are shared once the connection is back.");
  await asha.highlight(1);
  await settle();
  expect(space.entries()).toHaveLength(2);
  await act(async () => { mini.collab.become("live"); });
  await vi.waitFor(() => expect(space.entries()).toHaveLength(3), { timeout: 4000 });
  space.refuse("collab_too_large");
  await asha.highlight(2);
  await asha.says("Couldn't share your last change.");
  const tries = space.batches.length;
  space.refuse(null);
  await settle();
  expect(space.batches).toHaveLength(tries); // not over and over
  await asha.press("Try again");
  await vi.waitFor(() => expect(space.entries()).toHaveLength(4), { timeout: 4000 });
});

it("shares nothing when the first sending is refused, and says so in the question", async () => {
  const mini = fakeMini(space, personScope("Asha")), p = await open(mini);
  await p.press("More");
  await p.press(SHARE);
  space.refuse("collab_too_large");
  await p.press("Share highlights");
  await p.says("Studio has no space for these.");
  expect(space.entries()).toEqual([]);
  expect([...mini.disk.keys()].filter((k) => k.includes("teammarks"))).toEqual([]);
});

it("closes with the workspace: nothing of one shows or is sent in another", async () => {
  const { p: asha, mini } = await ashaShares();
  const next = personScope("Asha", { key: "acct_fixture/org_fixture/ws_other", workspaceId: "acct_fixture/ws_other", kind: "workspace", projectId: undefined, label: { workspace: "Sales" } });
  await act(async () => { mini.context.workspace = next.workspaceId; mini.emit("context", mini.context); mini.collab.moveTo(next); });
  await settle();
  expect(asha.root.querySelector(".team-bar")?.textContent).toBe("Only you see your highlights. Share with Sales…");
  expect(mini.collab.open()).toBeLessThanOrEqual(1);
  expect(space.entries("acct_fixture/org_fixture/ws_other")).toEqual([]);
  expect(space.entries()).toHaveLength(2);
});
