// @vitest-environment happy-dom
// Journal's Everything (flow TAB-20, Journal.tsx, state/journal.ts `everythingRows`): every tab and note in the entries as
// plain rows, newest first, one per page; a press opens it; gaps and empty panes never become rows.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { everythingRows, type JournalEntry } from "../../state/journal";
import { labJournal } from "../../state/labs";
import { __resetJournalForTests, journal } from "../../state/journalStore";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { apps, winW } from "../../state/store";
import { JournalList } from "./Journal";

/** The value, or a failed test that says what was missing (no non-null assertions: the Biome ratchet). */
function must<T>(v: T | null | undefined, what = "a value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

const opened = vi.hoisted(() => [] as { url: string; appId?: string }[]);
vi.mock("../../state/openUrl", () => ({ openUrl: (url: string, appId?: string) => { opened.push({ url, appId }); return true; } }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
// A fixed midday, so "an hour ago" is still today when the suite runs just after midnight.
vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 15, 12, 0) });
const base = Date.now();
const en = (id: string, at: number, panes: JournalEntry["panes"], kind: JournalEntry["kind"] = "split"): JournalEntry => ({
  id, at, until: at + 60_000, kind, panes, sig: id, sentence: id, state: "draft",
});
const B = "dev.mini.browser";
const entries = [
  en("jr_old", base - 3_600_000, [{ app: B, view: "main", appName: "Browser", title: "Queues", address: "https://example.org/queues" }, { app: "notes", view: "main", appName: "Notes", title: "Standup" }]),
  en("jr_gap", base - 1_800_000, [], "gap"),
  en("jr_new", base - 600_000, [{ app: B, view: "main", appName: "Browser", title: "Queues again", address: "https://example.org/queues" }, { app: "editor", view: "main", appName: "Editor", title: "" }]),
];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  opened.length = 0;
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("notes", "Notes"), app("editor", "Editor")];
  __resetRoomsForTests("");
  __resetJournalForTests("");
  labJournal.value = true;
  journal.value = { ...journal.value, entries };
});
afterEach(() => { act(() => render(null, root)); root.remove(); labJournal.value = false; __resetJournalForTests(""); __resetRoomsForTests(""); });

describe("everythingRows", () => {
  it("one row per page, newest first, leaving out gaps and panes with no title or address", () => {
    const rows = everythingRows(entries);
    expect(rows.map((r) => [r.pane.title, r.entryId])).toEqual([["Queues again", "jr_new"], ["Standup", "jr_old"]]);
  });
});

describe("Everything in the Journal sidebar", () => {
  it("switches the diary to plain rows and back, and a row opens its page", () => {
    act(() => render(h(JournalList, {}), root));
    const tgl = must([...root.querySelectorAll<HTMLButtonElement>(".jr-tgl")].find((b) => b.textContent?.includes("Everything")));
    expect(tgl.getAttribute("aria-pressed")).toBe("false");
    expect(root.querySelector(".jr-list")).not.toBeNull();
    act(() => tgl.click());
    expect(tgl.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".jr-list")).toBeNull();
    const list = must(root.querySelector<HTMLElement>('ul.jr-all[aria-label="Everything in your entries, newest first"]'));
    const rows = [...list.querySelectorAll<HTMLButtonElement>(".jr-row")];
    expect(rows.map((r) => r.querySelector(".t")?.textContent)).toEqual(["Queues again", "Standup"]);
    expect(rows[0]?.querySelector(".m")?.textContent).toBe("example.org/queues");
    expect(rows[1]?.querySelector(".m")?.textContent).toBe("Notes");
    act(() => rows[0]?.click());
    expect(opened).toEqual([{ url: "https://example.org/queues", appId: B }]);
    act(() => tgl.click());
    expect(root.querySelector(".jr-all")).toBeNull();
    expect(root.querySelector(".jr-list")).not.toBeNull();
  });
});

afterAll(() => { vi.useRealTimers(); });
