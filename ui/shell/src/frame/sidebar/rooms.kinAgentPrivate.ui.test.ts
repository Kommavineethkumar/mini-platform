// @vitest-environment happy-dom
// Kin, round two hundred and fifty-five (state/kinMayShow.ts `kinMayShow`): Mini's own Agent declares its sidebar rows private
// (`{"id": "shell.sidebar", "privacy": "private"}` in apps/agent/manifest.json) and marks no chat or found row otherwise. The
// sidebar draws such rows in full while only the person is looking, and as "Private chat" stand-ins (or not at all) while Mini
// is Presenting, locked, behind Glance-safe or under an org ceiling. Every Kin offer on a found row refused any row its app
// declared private, so with the real Agent none of them ever showed. Now Kin follows what the sidebar shows: an offer is made,
// and a row named, only while the row and its chat are drawn in full, never for a row or chat marked private itself, and the
// press checks again. These tests load the Agent's real `capabilities` from its manifest.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sidebarRowsPrivate } from "@mini/types";
import type { ViewItem } from "../../state/layout";
import { lockedNow, orgAudience, presenting, widgetsWhenLocked } from "../../state/audience";
import { glanceManual } from "../../state/glanceSafeStore";
import { kinMayShow } from "../../state/kinMayShow";
import { labGlance } from "../../state/labSignals";
import { labKin, resetLabsForTest } from "../../state/labs";
import { protection } from "../../state/lock";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { entries, folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { kinChatTarget, kinFileTargets, kinNoteTargets, kinPageTargets } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { foundChatOf, openFoundChat } from "./kinFoundChat";
import { foundFileMenu, foundFileOf, KIN_OPEN_FILE } from "./kinFoundFile";
import { foundNoteMenu, KIN_OPEN_NOTE } from "./kinFoundNote";
import { foundPageMenu } from "./kinFoundPage";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

/** The Agent's own manifest, as it ships. */
const here = dirname(fileURLToPath(import.meta.url));
const AGENT_MANIFEST = JSON.parse(readFileSync(resolve(here, "../../../../../apps/agent/manifest.json"), "utf8")) as { id: string; name: string; capabilities: unknown[] };

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
/** The Agent with its real capabilities (and the one view these tests need). */
const realAgent = () => ({ id: A, enabled: true, scope: { kind: "local" }, manifest: { name: AGENT_MANIFEST.name, capabilities: AGENT_MANIFEST.capabilities, views: [{ id: "main", title: "Agent", slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;

const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/queues", parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }] };
const NOTE: SbEntry = { appId: A, id: "found:r1:f1", kind: "item", title: "Queue plan", parentId: "c1", lastActiveAt: T - 350, from: [{ rel: "made", id: "c1" }], actions: [{ id: KIN_OPEN_NOTE, label: "Open in Notes" }] };
// A tab the run opened, in the Browser's pane: its menu offers the chat that found it.
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Durable queues", url: "https://example.com/queues", ownerInstance: "b", state: { active: true }, openedAt: T - 60_000, lastActiveAt: T - 50, from: [{ rel: "found", id: "c1", appId: A }] };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [realAgent(), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
  sidebarEntries.value = [CHAT, PAGE, FILE, NOTE, TAB];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("b", B)] };
  focusedId.value = "a";
  toasts.value = [];
  presenting.value = false;
  protection.value = null;
  orgAudience.value = {};
  glanceManual.value = "you";
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockResolvedValue({ done: true, opened: true });
});
afterEach(() => {
  presenting.value = false;
  protection.value = null;
  orgAudience.value = {};
  widgetsWhenLocked.value = "redact";
  glanceManual.value = "you";
  resetLabsForTest();
  __resetRoomsForTests("");
});

const live = (e: SbEntry) => must(entries.value.find((x) => x.appId === e.appId && x.id === e.id), `row ${e.title}`);
/** Everything Kin offers for the Agent's chat and its found rows, as the sidebar holds them now. */
function offers() {
  return {
    file: !!foundFileMenu(live(FILE)),
    note: !!foundNoteMenu(live(NOTE)),
    page: !!foundPageMenu(live(PAGE)),
    chat: !!foundChatOf(live(TAB)),
    palette: kinFileTargets().length + kinNoteTargets().length + kinPageTargets().length,
  };
}
const ALL = { file: true, note: true, page: true, chat: true, palette: 3 };
const NONE = { file: false, note: false, page: false, chat: false, palette: 0 };

describe("Kin with Mini's real Agent", () => {
  it("the Agent's manifest declares its sidebar rows private, and marks none of these rows itself", () => {
    expect(AGENT_MANIFEST.id).toBe(A);
    expect(AGENT_MANIFEST.capabilities).toContainEqual(expect.objectContaining({ id: "shell.sidebar", privacy: "private" }));
    expect(sidebarRowsPrivate(AGENT_MANIFEST)).toBe(true);
    for (const e of [CHAT, PAGE, FILE, NOTE]) expect(e.private).toBeUndefined();
  });

  it("while only the person is looking, the sidebar draws the chat in full and Kin offers everything for it", () => {
    labKin.value = true;
    expect(live(CHAT).title).toBe("Queues chat");
    expect(live(CHAT).redacted).toBeUndefined();
    expect(kinMayShow(live(CHAT))).toBe(true);
    expect(offers()).toEqual(ALL);
    expect(must(foundChatOf(live(TAB)), "chat").name).toBe("Queues chat");
    // With the Agent's pane in front, the palette lists the chat's page, file and note.
    expect(kinChatTarget()).toBeNull(); // the chat is itself in front, so there is no chat to go back to
    focusedId.value = "b";
    expect(must(kinChatTarget(), "palette row for the tab").chat.name).toBe("Queues chat");
  });

  it("offers nothing with the lab off", () => {
    // The found rows wait for the switch (they are not listed at all); asked for the published rows, nothing is offered either.
    expect(entries.value.some((e) => e.id.startsWith("found:"))).toBe(false);
    expect([foundFileMenu(FILE), foundNoteMenu(NOTE), foundPageMenu(PAGE), foundChatOf(TAB)]).toEqual([null, null, null, null]);
    expect(kinFileTargets().length + kinNoteTargets().length + kinPageTargets().length).toBe(0);
  });

  it("while Presenting, the chat is a stand-in on the sidebar and Kin offers and names nothing", () => {
    labKin.value = true;
    presenting.value = true;
    expect(live(CHAT).title).toBe("Private chat");
    expect(live(CHAT).redacted).toBe(true);
    expect(kinMayShow(CHAT)).toBe(false);
    expect(offers()).toEqual(NONE);
    focusedId.value = "b";
    expect(kinChatTarget()).toBeNull();
  });

  it("while Mini is locked, under an org ceiling, or behind Glance-safe, Kin offers nothing either", () => {
    labKin.value = true;
    protection.value = { state: "locked" } as never;
    expect(lockedNow.value).toBe(true);
    expect(offers()).toEqual(NONE);
    // Even when the person lets private rows show in full while locked, nothing can be pressed behind the lock.
    widgetsWhenLocked.value = "show";
    expect(live(CHAT).redacted).toBeUndefined();
    expect(offers()).toEqual(NONE);
    widgetsWhenLocked.value = "redact";
    protection.value = null;
    expect(offers()).toEqual(ALL);
    orgAudience.value = { person: "redacted" };
    expect(live(CHAT).redacted).toBe(true);
    expect(offers()).toEqual(NONE);
    orgAudience.value = { person: "hidden" };
    expect(entries.value.some((e) => e.appId === A)).toBe(false);
    expect(kinMayShow(CHAT)).toBe(false);
    expect(foundFileOf({ entry: FILE, private: false })).toBeNull();
    orgAudience.value = {};
    labGlance.value = true;
    glanceManual.value = "beside";
    expect(kinMayShow(CHAT)).toBe(false);
    expect(foundFileOf({ entry: FILE, private: false })).toBeNull();
    expect(foundChatOf(TAB)).toBeNull();
    glanceManual.value = "you";
    expect(offers()).toEqual(ALL);
  });

  it("never offers a row or a chat the Agent marked private itself", () => {
    labKin.value = true;
    sidebarEntries.value = [{ ...CHAT, private: true }, PAGE, FILE, NOTE, TAB];
    expect(foundChatOf(live(TAB))).toBeNull();
    expect(kinFileTargets()).toEqual([]);
    sidebarEntries.value = [CHAT, PAGE, { ...FILE, private: true }, NOTE, TAB];
    expect(foundFileMenu(live(FILE))).toBeNull();
    expect(kinMayShow({ ...CHAT, private: true })).toBe(false);
    expect(kinMayShow({ ...CHAT, redacted: true })).toBe(false);
    // A row of an app that declares nothing is shown in full to every audience, as before.
    presenting.value = true;
    expect(kinMayShow(TAB)).toBe(true);
  });

  it("checks again at the press: a menu drawn before Presenting came on asks the Agent nothing", async () => {
    labKin.value = true;
    const file = must(foundFileMenu(live(FILE)), "file menu");
    const note = must(foundNoteMenu(live(NOTE)), "note menu");
    const page = must(foundPageMenu(live(PAGE)), "page menu");
    const tab = live(TAB);
    presenting.value = true;
    expect(await file.open()).toBe(false);
    expect(await note.open()).toBe(false);
    expect(page.open()).toBe(false);
    expect(await openFoundChat(tab)).toBe(false);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    presenting.value = false;
    expect(await file.open()).toBe(true);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
  });
});
