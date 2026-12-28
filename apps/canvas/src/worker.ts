// Headless actions of Canvas. Runs in the host's QuickJS runtime. The board kits on this device (kits.ts), and the widget that shows what is on the canvas, read from the
// same `storage.kv` keys the app writes through its collab room (see widgets.ts). It never reads or writes the shared room's server.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { offerData, type OffersData } from "@mini/sdk/offerData";
import { liveRoomHere } from "@mini/sdk/teamCopy";
import { datesInRange, datesRefused, mayReadDates, parseDatesInput, type DateItem, type DatesInput, type DatesList } from "@mini/sdk/dates";
import { COLLAB_LIMITS, collabScopeKey } from "@mini/types";
import { isTeamWorkspace } from "@mini/types/workspace";
import type { LinkedItem } from "@mini/sdk/linked";
import { isPageLinksActor, type PageLinks } from "@mini/sdk/page-links";
import type { BoardKit } from "@mini/boardkit";
import type { LauncherAnswer } from "@mini/types";
import { chatBoard } from "./chatBoard";
import { chatRooms, goneKey } from "./chatGone";
import { copiesWhere, type CopiesWhere } from "./copiesWhere";
import { type BrokenKit, type KitStore, listKits, mayRemoveKit, removeKit, saveKit, useKit } from "./kits";
import { linkedBoards } from "./linkedBoards";
import { type MoveActions, moveActions } from "./move/steps";
import { placeOf } from "./links";
import { docOf, timelineDates } from "./timelineDates";
import type { KeptActions } from "@mini/sdk/kept";
import { keptBoards, usedInBoards } from "./usedIn";
import { boardPageLinks } from "./pageLinks";
import { addBoardNotes, letInBoard, letInBoardCards, listAgentBoards, summarizeAgentBoard, undoBoardNotes } from "./agentBoards";
import { READ_CAP, boardPrefixes, boardsFound, boardsWidget, ownBoards, ownBoardsKey, summarizeBoard, teamBoards, teamListKey, type Board, type BoardKind, type CanvasWidget } from "./widgets";

export type CanvasActions = KeptActions<"canvas"> & {
  "canvas.widget.boards.v1": { input: Record<string, never> | undefined; output: CanvasWidget };
  "canvas.launcher.boards.v1": { input: { query?: string }; output: LauncherAnswer };
  "canvas.page.links.v1": { input: Record<string, never> | undefined; output: PageLinks };
  "canvas.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "canvas.board.forget.v1": { input: { session: string }; output: { forgotten: boolean } };
  "canvas.meeting.ready.v1": { input: Record<string, never> | undefined; output: { on: boolean } };
  "canvas.dates.list.v1": { input: DatesInput; output: DatesList };
  "canvas.copies.where.v1": { input: { kind: "note" | "table" | "file"; ref: string }; output: CopiesWhere };
  "canvas.kit.save.v1": { input: { kit: unknown; use?: boolean }; output: { saved: boolean; id?: string; problems?: string[] } };
  "canvas.kit.list.v1": { input: { inUse?: boolean } | undefined; output: { kits: BoardKit[]; using: string | null; broken?: BrokenKit[] } };
  "canvas.kit.use.v1": { input: { id?: string | null } | undefined; output: { using: string | null } };
  "canvas.kit.remove.v1": { input: { id: string }; output: { removed: boolean } };
  "canvas.boards.list.v1": { input: unknown; output: Awaited<ReturnType<typeof listAgentBoards>> };
  "canvas.boards.cards.v1": { input: unknown; output: Awaited<ReturnType<typeof listAgentBoards>> };
  "canvas.board.summary.v1": { input: unknown; output: Awaited<ReturnType<typeof summarizeAgentBoard>> };
  "canvas.notes.add.v1": { input: unknown; output: Awaited<ReturnType<typeof addBoardNotes>> };
  "canvas.notes.undo.v1": { input: unknown; output: Awaited<ReturnType<typeof undoBoardNotes>> };
};

const kitStore = (ctx: WorkerCtx): KitStore => ({
  get: async (key) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? undefined,
  set: (key, value) => ctx.cap("storage.kv", "set", { key, value }),
  remove: (key) => ctx.cap("storage.kv", "delete", { key }),
  keys: async (prefix) => ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((k) => k.startsWith(prefix)),
});

/** The most keys one `deleteMany` takes. */
const DELETE_MAX = 500;

/** Everything this device keeps of a deleted chat's board: the board, the live board's books for it and its kept moments. */
async function forgetChatBoard(ctx: WorkerCtx, board: string): Promise<boolean> {
  let forgotten = false;
  for (const prefix of chatRooms(board)) {
    const keys = ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((k) => k.startsWith(prefix));
    for (let i = 0; i < keys.length; i += DELETE_MAX) await ctx.cap("storage.kv", "deleteMany", { keys: keys.slice(i, i + DELETE_MAX) });
    forgotten ||= keys.length > 0;
  }
  await ctx.cap("storage.kv", "set", { key: goneKey(board), value: Date.now() }); // a pane that still shows it may write it again
  return forgotten;
}

/** The first entries of a board, by id: one `getPrefix`, or one `get` each on a host without it. */
async function readEntries(ctx: WorkerCtx, prefix: string, keys: readonly string[]): Promise<{ ids: string[]; values: unknown[] }> {
  const first = keys.slice(0, READ_CAP);
  const ids = first.map((k) => k.slice(prefix.length));
  if (!first.length) return { ids, values: [] };
  try {
    const rows = (await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: READ_CAP }))?.entries;
    if (Array.isArray(rows)) return { ids: rows.map((r) => r.key.slice(prefix.length)), values: rows.map((r) => r.value ?? null) };
  } catch { /* one get per entry */ }
  return { ids, values: await Promise.all(first.map(async (key) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null)) };
}

async function readBoards(ctx: WorkerCtx): Promise<Board[]> {
  const listed = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: "collab/v1/" });
  const keys = listed?.keys ?? [];
  const out: Board[] = [];
  const add = async (kind: BoardKind, room: string, own?: { id: string; title: string; at: number }) => {
    const entries = `${room}/e/`;
    const entryKeys = keys.filter((k) => k.startsWith(entries));
    if (own && !entryKeys.length) return;
    const { ids, values } = await readEntries(ctx, entries, entryKeys);
    const board = summarizeBoard(kind, values, entryKeys.length, ids);
    // A board too large to read whole was changed when it was last opened, at the latest that is known.
    out.push(own ? { ...board, editedAt: board.capped ? Math.max(board.editedAt ?? 0, own.at) : board.editedAt, own: { id: own.id, title: own.title } } : board);
  };
  const places = boardPrefixes(keys).slice(0, 4), teams = places.filter((p) => p.kind !== "personal");
  for (const { prefix, kind } of places) await add(kind, `${prefix}/canvas`);
  // The team's other boards, by the names on its list. A press goes right to one while there is only one team it can be of.
  for (const { prefix, kind } of teams) {
    const list = teamListKey(prefix), listKeys = keys.filter((k) => k.startsWith(list));
    if (!listKeys.length) continue;
    const { ids, values } = await readEntries(ctx, list, listKeys);
    for (const b of teamBoards(ids, values)) {
      const entries = `${prefix}/${b.id}/e/`, entryKeys = keys.filter((k) => k.startsWith(entries));
      if (!entryKeys.length) continue;
      const read = await readEntries(ctx, entries, entryKeys);
      out.push({ ...summarizeBoard(kind, read.values, entryKeys.length, read.ids), team: { id: b.id, title: b.title, here: teams.length === 1 } });
    }
  }
  // The person's own boards, by the names they gave them. Without the list the shared ones are still shown.
  const mine = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: ownBoardsKey(ctx.context.workspace) }).then((r) => ownBoards(r?.value), () => []);
  for (const b of mine) await add("personal", `collab/v1/p/${b.id}`, b);
  return out;
}

/** Own boards whose timelines are read, the ones opened last. */
const DATED_BOARDS = 12;
/** The rooms of the place in front: the board of the workspace or project, unless it was closed to this person, and their own boards. */
async function roomsHere(ctx: WorkerCtx): Promise<{ at: string; board: string | null }[]> {
  const { account, org, workspace, project } = ctx.context;
  let shared: string | null = "collab/v1/p/canvas";
  if (isTeamWorkspace(ctx.context)) {
    const at = account ? `collab/v1/t/${collabScopeKey(project ? "project" : "workspace", { account, ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}) })}/canvas` : null;
    shared = at && (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: `${at}/access-removed` }))?.value !== true ? at : null;
  }
  const own = ownBoards((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: ownBoardsKey(workspace) }))?.value, DATED_BOARDS);
  return [...(shared ? [{ at: shared, board: null }] : []), ...own.map((b) => ({ at: `collab/v1/p/${b.id}`, board: b.id }))];
}
/** What stands on the timelines of those boards, with where a press on each opens it. */
async function datesHere(ctx: WorkerCtx): Promise<DateItem[]> {
  const place = placeOf(ctx.context), rooms = await roomsHere(ctx);
  const all = await Promise.all(rooms.map(async ({ at, board }) => {
    const prefix = `${at}/e/`, rows = (await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: COLLAB_LIMITS.roomEntries }))?.entries ?? [];
    return timelineDates(docOf(rows.map((r) => r.key.slice(prefix.length)), rows.map((r) => r.value)), board, place);
  }));
  return all.flat();
}

export default defineWorker<CanvasActions & MoveActions & OffersData>({
  ...moveActions,
  async "canvas.widget.boards.v1"(_input, ctx) {
    return boardsWidget(await readBoards(ctx));
  },
  /** `page.links` v1: which boards name a web page, for the Browser acting for the person and nobody else (pageLinks.ts). */
  async "canvas.page.links.v1"(_input, ctx) {
    if (!isPageLinksActor(ctx.actor, ctx.task)) return { items: [] };
    return boardPageLinks(ctx);
  },
  /** `linked.items` v1: what a board is called, for links between items of different apps (linkedBoards.ts). */
  async "canvas.linked.items.v1"(input, ctx) { return linkedBoards(input, ctx); },
  /** The boards the person made in this workspace, by name, for the launcher. */
  async "canvas.launcher.boards.v1"(_input, ctx) {
    return boardsFound(await kitStore(ctx).get(ownBoardsKey(ctx.context.workspace)));
  },
  /** The Agent deleted a chat or a bot: its board goes too. Only the Agent app itself may ask, never an agent's run or another app. */
  async "canvas.board.forget.v1"(input, ctx) {
    const actor = ctx.actor as { kind?: unknown; appId?: unknown } | undefined;
    if (actor?.kind !== "app" || actor.appId !== "dev.mini.agent") throw Object.assign(new Error("Only the Agent forgets a chat's board, when the chat is deleted."), { code: "forbidden" });
    const board = chatBoard(input?.session);
    if (!board) throw Object.assign(new Error("session must be a chat's id"), { code: "invalid_input" });
    return { forgotten: await forgetChatBoard(ctx, board) };
  },
  // `kept.items` (usedIn.ts): your boards, and which of them hold something from a page or PDF, for Notes' own panel and nobody else.
  async "canvas.kept.list.v1"(input, ctx) { return keptBoards(input, ctx); },
  async "canvas.kept.about.v1"(input, ctx) { return usedInBoards(input, ctx); },
  /** Whether a press on "Open its board" in Schedule would open one here (meetingFrames.ts): the Labs switch, and nothing about any board. */
  async "canvas.meeting.ready.v1"(_input, ctx) { return { on: ctx.settings?.labsBoardTime === true }; },
  /** The days on the timelines, for the person's Schedule and nobody else. With the switch off there are none. */
  async "canvas.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input);
    return { icon: "note", dates: ctx.settings?.labsBoardTime === true ? datesInRange(await datesHere(ctx), range) : [] };
  },
  /** Which boards a note or a file is on (copiesWhere.ts): for the app that owns it and the person alone, with "Boards as notes, tables and files" (Labs) on. */
  async "canvas.copies.where.v1"(input, ctx) { return copiesWhere(input, ctx); },
  async "canvas.kit.save.v1"(input, ctx) { return saveKit(kitStore(ctx), input?.kit, input?.use === true); },
  async "canvas.kit.list.v1"(input, ctx) { return listKits(kitStore(ctx), input?.inUse === true); },
  async "canvas.kit.use.v1"(input, ctx) { return useKit(kitStore(ctx), input?.id); },
  async "canvas.kit.remove.v1"(input, ctx) {
    if (!mayRemoveKit(ctx.actor, ctx.task)) throw Object.assign(new Error("Only you, Canvas, or Builder can remove a board kit."), { code: "forbidden" });
    return removeKit(kitStore(ctx), input?.id);
  },
  async "canvas.boards.list.v1"(input, ctx) { letInBoard(ctx, ctx.task); return listAgentBoards(ctx, input); },
  async "canvas.boards.cards.v1"(input, ctx) { letInBoardCards(ctx, ctx.task); return listAgentBoards(ctx, input); },
  async "canvas.board.summary.v1"(input, ctx) { letInBoard(ctx, ctx.task); return summarizeAgentBoard(ctx, input); },
  async "canvas.notes.add.v1"(input, ctx) { letInBoard(ctx, ctx.task); return addBoardNotes(ctx, input, Date.now(), Math.random); },
  async "canvas.notes.undo.v1"(input, ctx) { letInBoard(ctx, ctx.task); return undoBoardNotes(ctx, input, Date.now()); },
  ...offerData({
    async boards(ctx) {
      // Only personal boards on this device are offered; team boards and board content stay private.
      if (ctx.context.account) return [];
      const boards = await readBoards(ctx);
      return boards
        .filter((b) => b.kind === "personal")
        .map((b) => ({
          id: b.own?.id ?? "main",
          title: b.own?.title || "Main board",
          shapes: b.shapes,
          frames: b.frames,
          editedAt: b.editedAt ?? null,
        }));
    },
    async kits(ctx) {
      const listed = await listKits(kitStore(ctx), false);
      return listed.kits.map((k) => ({
        id: k.id,
        name: k.name,
        active: k.id === listed.using,
        objects: k.objects?.length ?? 0,
        scenes: k.scenes?.length ?? 0,
      }));
    },
    async "team-boards"(ctx) {
      if (!ctx.context.account) return [];
      const kind: BoardKind = ctx.context.project ? "project" : "workspace";
      const rows: { id: string; title: string; shapes: number; frames: number; editedAt: number | null }[] = [];
      const main = await liveRoomHere(ctx, "canvas", () => null);
      if (main) {
        const s = summarizeBoard(kind, main.entries.map((e) => ({ value: e.value, at: e.at })), main.entries.length, main.entries.map((e) => e.id));
        rows.push({ id: "canvas", title: kind === "project" ? "Project board" : "Team board", shapes: s.shapes, frames: s.frames, editedAt: s.editedAt ?? null });
      }
      const listed = await liveRoomHere(ctx, "canvas.boards", () => null);
      if (listed) {
        const extras = teamBoards(listed.entries.map((e) => e.id), listed.entries.map((e) => ({ value: e.value, at: e.at })), 20);
        for (const b of extras) {
          const room = await liveRoomHere(ctx, b.id, () => null);
          if (!room) continue;
          const s = summarizeBoard(kind, room.entries.map((e) => ({ value: e.value, at: e.at })), room.entries.length, room.entries.map((e) => e.id));
          rows.push({ id: b.id, title: b.title, shapes: s.shapes, frames: s.frames, editedAt: s.editedAt ?? null });
        }
      }
      return rows;
    },
  }),
});
