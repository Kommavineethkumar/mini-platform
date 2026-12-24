// @vitest-environment happy-dom
// Round one hundred and eighty-seven: a search in the Trust ledger that finds nothing in the list on screen says what the other
// list holds for it ("Nothing under Yeses matches “notes”. 2 blocks do.") with one press to that list, which lands the keyboard
// on its first row; when neither list has a match it offers Clear search, which puts the keyboard back in the search field.
// It only changes what is shown: nothing is struck, restored or stored.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { SUMMARY_SAY_MS, TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";

const DAY = 86_400_000;
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const line = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  // Round two hundred and thirty-two: the tab and the search are remembered per place; each test starts with nothing picked.
  forgetLedgerPicks();
  lines = [
    line(),
    line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, decision: "deny", kind: "delete", action: "notes.delete.v1", where: "*", whereLabel: "Anywhere" }),
    line({ id: "rule:r3", ref: { store: "rule", id: "r3" }, decision: "ask", kind: "share", action: "notes.share.v1", where: "*", whereLabel: "Anywhere" }),
  ];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (orgNameOf: (id: string) => string | undefined = () => undefined) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf, reload: () => {}, toast: vi.fn() }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const search = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
const typeSearch = (v: string) => act(() => { const el = search(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const note = () => root.querySelector<HTMLElement>(".tl-elsewhere");
const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const tab = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === label);
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")].map((r) => r.querySelector(".tl-sentence")?.textContent ?? "");
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";

describe("a search that finds nothing in the list on screen", () => {
  it("says the blocks it finds, and Show Blocked lands on the first of them", async () => {
    await mount();
    typeSearch("notes");
    await flush();
    expect(rows()).toEqual([]);
    // Round two hundred and thirty-five: the words beside the button are no longer a status line of their own (a screen reader
    // heard them at every key); they are hidden from screen readers and an unseen polite twin says them once typing pauses.
    expect(must(note()).getAttribute("role")).toBeNull();
    expect(must(note()).querySelector(".muted")?.getAttribute("aria-hidden")).toBe("true");
    expect(must(note()).textContent).toContain("Nothing under Allowed matches “notes”. 2 rules do.");
    expect(root.textContent).not.toContain("Nothing matches.");
    act(() => { must(button("Show Blocked")).click(); });
    await flush();
    expect(tab("Blocked")?.getAttribute("aria-selected")).toBe("true");
    expect(search().value).toBe("notes");
    expect(rows()).toHaveLength(2);
    expect(rows().every((s) => /notes/i.test(s))).toBe(true);
    expect(note()).toBeNull();
    expect(said()).toBe("Showing 2 rules that match “notes”.");
    expect(document.activeElement).toBe(root.querySelector("li.tl-row:not(.static)"));
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("says the yes it finds from Blocks, and Show Allowed lands on it", async () => {
    await mount();
    act(() => { must(tab("Blocked")).click(); });
    await flush();
    typeSearch("mini-docs");
    await flush();
    expect(must(note()).textContent).toContain("Nothing under Blocked matches “mini-docs”. 1 permission does.");
    act(() => { must(button("Show Allowed")).click(); });
    await flush();
    expect(tab("Allowed")?.getAttribute("aria-selected")).toBe("true");
    expect(rows()).toHaveLength(1);
    expect(said()).toBe("Showing 1 permission that matches “mini-docs”.");
    expect(document.activeElement?.id).toBe("tl-line-rule_r1");
  });

  it("offers Clear search when neither list has a match, and puts the keyboard back in the search field", async () => {
    await mount();
    typeSearch("northwind");
    await flush();
    expect(must(note()).textContent).toContain("Nothing under Allowed or Blocked matches “northwind”.");
    expect(button("Show Blocked")).toBeUndefined();
    act(() => { must(button("Clear search")).click(); });
    await flush();
    expect(search().value).toBe("");
    expect(tab("Allowed")?.getAttribute("aria-selected")).toBe("true");
    expect(rows()).toHaveLength(1);
    expect(said()).toBe("Search cleared.");
    expect(document.activeElement).toBe(search());
  });

  it("shows nothing new while the list on screen has a match, or with no search", async () => {
    await mount();
    expect(note()).toBeNull();
    typeSearch("mini");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(note()).toBeNull();
    typeSearch("   ");
    await flush();
    expect(note()).toBeNull();
  });

  it("keeps the empty Permissions words for a ledger with no permissions and no search", async () => {
    lines = lines.filter((l) => l.decision !== "allow");
    await mount();
    expect(note()).toBeNull();
    expect(root.textContent).toContain("Nothing yet");
    typeSearch("notes");
    await flush();
    expect(must(note()).textContent).toContain("Nothing under Allowed matches “notes”. 2 rules do.");
  });
});

// Round one hundred and ninety-six: the search reads the words a row is shown under and with, who set it (an organisation's name
// in its group's heading) and its source chip, so a word the person can read on the screen is never "nothing matches".
describe("a search for who set a line or its source chip", () => {
  const org = (o: Partial<HostTrustLine> = {}) => line({
    id: "rule:o1", ref: { store: "rule", id: "o1" }, source: "org", action: "sheets.*", where: "*", whereLabel: "Anywhere",
    locked: { orgId: "org_1" }, revocable: "admin-only", expiresAt: null, ...o,
  });
  const task = line({ id: "task:t1", ref: { store: "request", id: "t1" }, source: "task", kind: "send", action: "mail.send.v1", where: "*", whereLabel: "Anywhere" });
  const headings = () => [...root.querySelectorAll<HTMLElement>(".tl-groups h4.tl-who")].map((x) => x.firstChild?.textContent?.trim() ?? "");

  it("finds an organisation's line by its name, under its heading", async () => {
    lines = [...lines, org()];
    await mount((id) => (id === "org_1" ? "Northwind" : undefined));
    typeSearch("northwind");
    await flush();
    expect(note()).toBeNull();
    expect(root.textContent).not.toContain("Nothing under Allowed or Blocked");
    expect(rows()).toHaveLength(1);
    expect(headings()).toEqual(["Set by Northwind"]);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("finds a task's line by its Task chip, and no other", async () => {
    lines = [...lines, task];
    await mount();
    typeSearch("Task");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(must(root.querySelector("li.tl-row:not(.static) .tl-chip")).textContent).toBe("Task");
    expect(note()).toBeNull();
  });

  it("says an organisation's block holds the name when searched for under Allowed, and Show Blocked lands on it", async () => {
    lines = [...lines, org({ decision: "deny", kind: "delete", action: "files.delete.v1", expiresAt: Date.now() + 20 * DAY })];
    await mount((id) => (id === "org_1" ? "Northwind" : undefined));
    typeSearch("northwind");
    await flush();
    expect(must(note()).textContent).toContain("Nothing under Allowed matches “northwind”. 1 rule does.");
    act(() => { must(button("Show Blocked")).click(); });
    await flush();
    expect(rows()).toHaveLength(1);
    expect(headings()).toEqual(["Set by Northwind"]);
    expect(said()).toBe("Showing 1 rule that matches “northwind”.");
    expect(document.activeElement?.id).toBe("tl-line-rule_o1");
  });
});

// Round two hundred and five: the search reads every chip a row shows, not only its source: the scope it was given for (This
// conversation, This MCP session), the channel (via MCP), Given and its end (Struck 3 min ago, Ended ... It asks again.). The
// session's id is the chip's tip only, so a search never reads it. It only changes what a search finds.
describe("a search for the other chips on a row", () => {
  const guest = line({
    id: "req:q1", ref: { store: "request", id: "q1" }, source: "task", who: { kind: "external", name: "Claude Code" }, kind: "edit",
    action: "notes.create.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "task", label: "" }, endsWith: "task",
    expiresAt: Date.now() + 3_600_000, via: "mcp", session: { id: "mcp_s1", startedAt: Date.now() - 600_000, endsAt: Date.now() + 3_600_000 },
  });
  const struck = line({ id: "rule:s1", ref: { store: "rule", id: "s1" }, action: "sheets.write.v1", status: "revoked", revokedAt: Date.now() - 3 * 60_000 });
  const chips = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static) .tl-chip")].map((c) => c.textContent ?? "");

  it("finds a guest's line by via MCP and its session chip, and the chips stay as before", async () => {
    lines = [...lines, guest];
    await mount();
    typeSearch("via mcp");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(note()).toBeNull();
    expect(chips().slice(0, 3)).toEqual(["Task", "This MCP session", "via MCP"]);
    expect(must(root.querySelector<HTMLElement>('li.tl-row:not(.static) .tl-chip[title="mcp_s1"]')).textContent).toBe("This MCP session");
    expect(chips().some((c) => /^Given /.test(c))).toBe(true);
    typeSearch("MCP session");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("never finds a line by its session's id", async () => {
    lines = [...lines, guest];
    await mount();
    typeSearch("mcp_s1");
    await flush();
    expect(rows()).toEqual([]);
    expect(must(note()).textContent).toContain("Nothing under Allowed or Blocked matches “mcp_s1”.");
  });

  it("finds a struck line by its end chip, with its Restore one press away", async () => {
    lines = [...lines, struck];
    await mount();
    typeSearch("removed");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(chips().at(-1)).toMatch(/^Removed /);
    expect(button("Restore")).toBeTruthy();
    expect(restore).not.toHaveBeenCalled();
  });

  it("finds a line by the Given chip it shows", async () => {
    await mount();
    const given = must(chips().find((c) => /^Given /.test(c)));
    typeSearch(given);
    await flush();
    expect(rows().length).toBeGreaterThan(0);
    expect(note()).toBeNull();
  });
});

// Round two hundred and twenty-three: while a search has matches, the summary line counts them and names the struck and ended
// ones, which come after the live ones in the sort picked; the words for what the other list holds name them too. It only
// changes what is said: nothing is struck, restored or stored.
describe("a search that matches struck or ended lines", () => {
  const struck = line({ id: "rule:s1", ref: { store: "rule", id: "s1" }, action: "editor.move.v1", givenAt: Date.now() - 3_600_000, status: "revoked", revokedAt: Date.now() - 3 * 60_000 });
  const ended = line({ id: "rule:e1", ref: { store: "rule", id: "e1" }, action: "editor.share.v1", givenAt: Date.now() - DAY, expiresAt: Date.now() - 3_600_000, status: "ended" });
  const summaryText = () => root.querySelector(".tl-summary")?.textContent ?? "";
  const rowIds = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")].map((r) => r.id);
  const sortBy = (value: string) => act(() => {
    const el = must(root.querySelector<HTMLSelectElement>('select[aria-label="Sort"]'));
    el.value = value; el.dispatchEvent(new Event("change", { bubbles: true }));
  });

  it("counts the matches, names the struck and ended ones and lists them after the live one", async () => {
    lines = [...lines, struck, ended];
    await mount();
    expect(summaryText()).toBe("1 permission");
    typeSearch("editor");
    await flush();
    expect(summaryText()).toBe("3 permissions match “editor”, 1 of them removed and 1 ended.");
    // Ends soonest among them too: the line that ended comes before the struck one, whose end is still ahead.
    expect(rowIds()).toEqual(["tl-line-rule_r1", "tl-line-rule_e1", "tl-line-rule_s1"]);
    sortBy("newest");
    await flush();
    expect(rowIds()).toEqual(["tl-line-rule_r1", "tl-line-rule_s1", "tl-line-rule_e1"]);
    expect(summaryText()).toBe("3 permissions match “editor”, 1 of them removed and 1 ended.");
    typeSearch("editor.move");
    await flush();
    expect(summaryText()).toBe("1 permission matches “editor.move”. It was removed.");
    expect(button("Restore")).toBeTruthy();
    typeSearch("");
    await flush();
    expect(summaryText()).toBe("1 permission");
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("says only the count when every match is live, and keeps Rules below under Blocked", async () => {
    await mount();
    typeSearch("mini-docs");
    await flush();
    expect(summaryText()).toBe("1 permission matches “mini-docs”.");
    act(() => { must(tab("Blocked")).click(); });
    typeSearch("notes");
    await flush();
    expect(summaryText()).toBe("2 rules match “notes”. Change them in Rules below.");
  });

  it("names a struck block found from Permissions, and once Show Blocked is pressed", async () => {
    lines = [line({ id: "rule:b1", ref: { store: "rule", id: "b1" }, decision: "deny", kind: "delete", action: "notes.purge.v1", where: "*", whereLabel: "Anywhere", status: "revoked", revokedAt: Date.now() - 60_000 })];
    await mount();
    typeSearch("purge");
    await flush();
    expect(must(note()).textContent).toContain("Nothing under Allowed matches “purge”. 1 rule does. It was removed.");
    act(() => { must(button("Show Blocked")).click(); });
    await flush();
    expect(said()).toBe("Showing 1 rule that matches “purge”. It was removed.");
    expect(summaryText()).toBe("1 rule matches “purge”. It was removed. Change them in Rules below.");
    expect(restore).not.toHaveBeenCalled();
  });
});

// Round two hundred and thirty-five: the words a search that finds nothing says (Nothing under Yeses matches “notes”. 2 blocks do.)
// are shown at once beside their button, but what a screen reader hears comes from an unseen polite live region that waits for a
// pause in typing, as the summary line's does since round two hundred and thirty-two; a press is heard at once.
describe("the words for a search that finds nothing, while the person types", () => {
  const heard = () => root.querySelector(".tl-elsewhere-said")?.textContent ?? "";
  const typeSlowly = async (word: string) => {
    for (let i = 1; i <= word.length; i++) { typeSearch(word.slice(0, i)); await flush(60); }
  };

  it("says them once typing pauses, never the words for a part of the word, from the same region", async () => {
    await mount();
    const region = must(root.querySelector<HTMLElement>(".tl-elsewhere-said"));
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.getAttribute("aria-atomic")).toBe("true");
    expect(heard()).toBe("");
    const said: string[] = [];
    const watch = new MutationObserver(() => { said.push(heard()); });
    watch.observe(region, { childList: true, characterData: true, subtree: true });
    // Typed key by key, the words beside the button follow each key at once; the region waits for the pause.
    await typeSlowly("notes");
    expect(must(note()).textContent).toContain("Nothing under Allowed matches “notes”. 2 rules do.");
    expect(heard()).toBe("");
    await flush(SUMMARY_SAY_MS + 50);
    expect(heard()).toBe("Nothing under Allowed matches “notes”. 2 rules do.");
    expect(root.querySelector(".tl-elsewhere-said")).toBe(region);
    watch.disconnect();
    // Only the settled words were put in the region: nothing for "n", "no", "not" or "note".
    expect(said.filter((t) => t)).toEqual(["Nothing under Allowed matches “notes”. 2 rules do."]);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("goes quiet at once on a press that shows the matches", async () => {
    await mount();
    typeSearch("notes");
    await flush(SUMMARY_SAY_MS + 50);
    expect(heard()).toBe("Nothing under Allowed matches “notes”. 2 rules do.");
    act(() => { must(button("Show Blocked")).click(); });
    await flush();
    expect(note()).toBeNull();
    expect(heard()).toBe("");
    expect(said()).toBe("Showing 2 rules that match “notes”.");
  });

  it("says a press that leaves nothing at once: Permissions pressed with a search standing", async () => {
    await mount();
    act(() => { must(tab("Blocked")).click(); });
    typeSearch("notes");
    await flush(SUMMARY_SAY_MS + 50);
    expect(heard()).toBe("");
    act(() => { must(tab("Allowed")).click(); });
    await flush();
    expect(heard()).toBe("Nothing under Allowed matches “notes”. 2 rules do.");
  });
});
