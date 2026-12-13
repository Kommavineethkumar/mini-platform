// The project brief: one note a project writes together (handoff Prompt 31).
//
// Editing model, and why it is the smallest one that keeps the promise. The brief is a `mini.collab` room of its own
// ("notes.brief") whose entries are SECTIONS (a heading and its body) and whose arrangement key "order" lists them.
// Two people editing different sections write different entries, so neither can overwrite the other. Every section
// write names the version it was made on (`ifSeq`) and the text it started from (`base`); the portal merges
// non-overlapping line changes within one section and refuses the rest as a conflict. Nothing here is
// character-level co-editing: overlapping edits to one section are never merged by guesswork.
//
// A refused edit is not lost. Whatever the room gives back in a `conflict` event (a same-section clash after a
// reconnect, or a write refused because the writer's access was revoked while it waited in the offline queue) is kept
// as a DRAFT on this device only, until its author compares it with the shared text and recovers or discards it.
//
// Personal notes never pass through here. A personal note reaches the brief only through `initializeSharedBrief`, which the UI
// calls after the person confirms who will see it.
import { MiniApiError, type CollabRoom } from "@mini/sdk";
import type { CollabDoc, CollabPeer, CollabScope } from "@mini/types";
import { MAX_TEXT, scanLines } from "./core";

export const BRIEF_ROOM = "notes.brief";
/** One section is one room entry. A brief's text must fit, section by section, in the portal's entry limit. */
export const BRIEF_ENTRY_BYTES = 64 * 1024;
export const MAX_HEADING = 200;
export const MAX_SECTIONS = 100;

export interface Section { id: string; heading: string; body: string }
/** "order": the section ids, top to bottom. */
export type BriefArrangement = string[];
export type BriefRoom = CollabRoom<Section, BriefArrangement>;

/** Refuse anything in the room that is not a section, so a bad write from a peer cannot break the brief. */
export function validSection(id: string, value: unknown): string | null {
  const s = value as Partial<Section> | null;
  if (!s || typeof s !== "object") return "a section is an object";
  if (s.id !== id) return "the section id must match its key";
  if (typeof s.heading !== "string" || s.heading.length > MAX_HEADING) return "the section heading is missing or too long";
  if (typeof s.body !== "string" || s.body.length > MAX_TEXT) return "the section text is missing or too long";
  return null;
}

/** The sections in the shared order; any the order does not list yet follow, oldest first. */
export function orderedSections(room: Pick<BriefRoom, "entries" | "arrangement">): Section[] {
  const entries = room.entries().filter((e) => validSection(e.id, e.value) === null);
  const order = room.arrangement().order;
  const listed = Array.isArray(order) ? order : [];
  const at = (id: string) => { const i = listed.indexOf(id); return i < 0 ? listed.length : i; };
  return entries.sort((a, b) => at(a.id) - at(b.id) || a.seq - b.seq).map((e) => e.value);
}

const HEADING = /^#{1,6}\s+(.*)$/;

/** Cut a markdown note into sections at its headings outside fenced code. Text before the first heading becomes a section with no heading. */
export function splitSections(text: string): { heading: string; body: string }[] {
  const out: { heading: string; lines: string[] }[] = [];
  for (const { text: line, code } of scanLines(text.replace(/\r\n?/g, "\n"))) {
    const m = code ? null : HEADING.exec(line);
    if (m) out.push({ heading: (m[1] ?? "").trim(), lines: [] });
    else if (out.length) out[out.length - 1]!.lines.push(line);
    else out.push({ heading: "", lines: [line] });
  }
  return out
    .map((s) => ({ heading: s.heading, body: s.lines.join("\n").replace(/^\n+|\n+$/g, "") }))
    .filter((s) => s.heading || s.body);
}

/** The brief as one markdown note again (for copying out, or a personal copy). */
export function joinSections(sections: readonly Pick<Section, "heading" | "body">[]): string {
  return sections.map((s) => (s.heading ? `## ${s.heading}\n\n${s.body}` : s.body).trimEnd()).join("\n\n");
}

export const sectionId = (now = Date.now(), rnd = Math.random): string => `s_${now.toString(36)}${Math.floor(rnd() * 36 ** 6).toString(36).padStart(6, "0")}`;

/** Who else is editing `sectionId` right now (from presence; never stored). */
export const editorsOf = (peers: readonly CollabPeer[], id: string): CollabPeer[] => peers.filter((p) => p.editing === id);

// ---- Line comparison for a draft against the shared text ----

export type DiffLine = { kind: "same" | "mine" | "theirs"; text: string };

/** A line diff (longest common subsequence). Drafts are a section long, so the quadratic table is small. */
export function diffLines(mine: string, theirs: string): DiffLine[] {
  const a = mine.split("\n"), b = theirs.split("\n");
  if (a.length * b.length > 4_000_000) return [...a.map((text) => ({ kind: "mine" as const, text })), ...b.map((text) => ({ kind: "theirs" as const, text }))];
  const n = a.length, m = b.length, w = m + 1;
  const len = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = a[i] === b[j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ kind: "same", text: a[i]! }); i++; j++; }
    else if (len[(i + 1) * w + j]! >= len[i * w + j + 1]!) out.push({ kind: "mine", text: a[i++]! });
    else out.push({ kind: "theirs", text: b[j++]! });
  }
  while (i < n) out.push({ kind: "mine", text: a[i++]! });
  while (j < m) out.push({ kind: "theirs", text: b[j++]! });
  return out;
}

// ---- Drafts: refused edits, kept on this device ----

/** Why a draft was kept. `conflict`: someone changed the same lines first. `denied`: the portal refused the writer. */
export type DraftReason = "conflict" | "denied";
export interface Draft {
  sectionId: string;
  heading: string;
  /** The author's text, exactly as it was refused. */
  body: string;
  /** The shared section when the draft was kept (null: it was deleted). */
  theirs: { heading: string; body: string; seq: number; by: string } | null;
  reason: DraftReason;
  savedAt: number;
}

/** The slice of `mini.kv` the drafts need (device-local, per workspace). */
export interface DraftKv {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix?: string): Promise<string[]>;
}

function validDraft(v: unknown): v is Draft {
  const d = v as Partial<Draft> | null;
  return !!d && typeof d.sectionId === "string" && typeof d.heading === "string" && typeof d.body === "string" && (d.reason === "conflict" || d.reason === "denied") && typeof d.savedAt === "number";
}

/** Drafts of one brief (one scope key), stored under `notes.brief.drafts/<scope>/<section>`. Never sent anywhere. */
export function draftStore(kv: DraftKv, scopeKey: string) {
  const prefix = `notes.brief.drafts/${encodeURIComponent(scopeKey)}/`;
  const key = (id: string) => prefix + encodeURIComponent(id);
  return {
    async list(): Promise<Draft[]> {
      const out: Draft[] = [];
      for (const k of await kv.list(prefix)) { const d = await kv.get(k); if (validDraft(d)) out.push(d); }
      return out.sort((a, b) => a.savedAt - b.savedAt);
    },
    get: async (id: string): Promise<Draft | undefined> => { const d = await kv.get(key(id)); return validDraft(d) ? d : undefined; },
    /** A later refusal of the same section replaces the earlier draft only when it carries newer text of the author's. */
    put: (d: Draft) => kv.set(key(d.sectionId), d),
    remove: (id: string) => kv.delete(key(id)),
  };
}
export type DraftStore = ReturnType<typeof draftStore>;

// ---- The brief over a room ----

export type SaveResult = { ok: true; merged: boolean; pending?: true } | { ok: false; draft: Draft };

const sameText = (a: Pick<Section, "heading" | "body">, b: Pick<Section, "heading" | "body">) => a.heading === b.heading && a.body === b.body;
const shared = (e: { value: Section; seq: number; by: string } | undefined): Draft["theirs"] => (e ? { heading: e.value.heading, body: e.value.body, seq: e.seq, by: e.by } : null);

/**
 * The calls the brief UI makes. Edits go through `save(id, next, base)`: `base` is the section as the editor first
 * showed it, so a stale edit is merged (here, or by the portal) or kept as a draft, never written over someone else's.
 */
export function briefSession(room: BriefRoom, drafts: DraftStore, now = () => Date.now()) {
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((cb) => { try { cb(); } catch (e) { console.error("[notes] brief listener failed", e); } });
  /** Sections whose refusal is handled by the caller (a recovery in progress), not by the conflict listener. */
  const settling = new Set<string>();
  const reason = (): DraftReason => (room.capabilities.canWrite ? "conflict" : "denied");

  async function keep(id: string, mine: Pick<Section, "heading" | "body"> | undefined, why: DraftReason): Promise<Draft | null> {
    if (!mine || typeof mine.heading !== "string" || typeof mine.body !== "string") return null;
    const draft: Draft = { sectionId: id, heading: mine.heading, body: mine.body, theirs: shared(room.get(id)), reason: why, savedAt: now() };
    await drafts.put(draft);
    changed();
    return draft;
  }
  const appendToOrder = async (id: string) => {
    const order = room.arrangement().order;
    if (room.capabilities.canArrange && !(Array.isArray(order) && order.includes(id))) await room.arrange({ order: [...orderedSections(room).map((s) => s.id).filter((x) => x !== id), id] });
  };

  // Every refusal of one of our writes arrives here, including ones from the offline queue after a reconnect and ones
  // refused because this person's access was revoked while they waited.
  const offConflict = room.subscribe("conflict", (e) => { if (!settling.has(e.id)) void keep(e.id, e.mine, reason()); });
  const offAccess = room.subscribe("access", () => changed());

  return {
    room,
    sections: () => orderedSections(room),
    onDraftsChanged(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    drafts: () => drafts.list(),

    /** Say which section this person is editing (null: none). Others see it in presence. */
    focus(id: string | null) { room.setPresence({ editing: id }); },
    editors: (id: string) => editorsOf(room.presence(), id),

    /** Keep text on this device only, even if the shared section reappears before the click. */
    async keepLocal(id: string, next: Pick<Section, "heading" | "body">) {
      await keep(id, { heading: next.heading.slice(0, MAX_HEADING), body: next.body }, reason());
    },

    /** Write a section the editor started from `base` (undefined: a new section). */
    async save(id: string, next: Pick<Section, "heading" | "body">, base: Section | undefined): Promise<SaveResult> {
      const mine = { heading: next.heading.slice(0, MAX_HEADING), body: next.body };
      const cur = room.get(id);
      if (cur && sameText(cur.value, mine)) return { ok: true, merged: false, ...(base && cur.pending ? { pending: true } : {}) };
      try {
        let saved: Section;
        let pending = false;
        if (!base) {
          saved = (await room.update(id, { id, ...mine }, { ifSeq: 0 })).value;
          await appendToOrder(id);
        } else if (!cur) {
          // Deleted by someone while this person was editing it: nothing to merge into.
          const draft = await keep(id, mine, reason());
          return { ok: false, draft: draft! };
        } else if (cur.pending) {
          // An earlier edit of this section still waits (offline): the room chains this one on that edit's base.
          await room.batch([{ op: "set", id, value: { id, ...mine }, base }]);
          const projected = room.get(id);
          saved = projected?.value ?? { id, ...mine };
          pending = projected?.pending === true;
        } else {
          // Merges against what this device has seen; the portal merges again against anything it has not seen yet.
          const result = await room.patch(id, mine, base);
          saved = result.value;
          pending = result.pending === true;
        }
        return { ok: true, merged: !sameText(saved, mine), ...(pending ? { pending: true } : {}) };
      } catch (e) {
        const draft = await keep(id, mine, reason());
        if (draft) return { ok: false, draft };
        throw e;
      }
    },

    /** A new, empty section after `afterId` (or at the end). */
    async add(heading = "", afterId?: string): Promise<string> {
      const order = orderedSections(room).map((s) => s.id);
      if (order.length >= MAX_SECTIONS) throw new Error(`A brief holds at most ${MAX_SECTIONS} sections.`);
      const id = sectionId(now());
      const at = afterId ? order.indexOf(afterId) + 1 : 0;
      order.splice(at > 0 ? at : order.length, 0, id);
      await room.batch([{ op: "set", id, value: { id, heading: heading.slice(0, MAX_HEADING), body: "" }, ifSeq: 0 }, ...(room.capabilities.canArrange ? [{ op: "arr" as const, key: "order", value: order }] : [])]);
      return id;
    },

    /** Delete only the shared revision the person reviewed. An unconditional order write could still apply on refusal. */
    async remove(id: string, reviewedSeq: number): Promise<boolean> {
      const cur = room.get(id);
      if (room.status !== "live" || !room.capabilities.canWrite || !cur || cur.pending || cur.seq !== reviewedSeq) return false;
      // orderedSections ignores missing IDs. Leave the order alone; the next arrangement can omit the deleted ID.
      await room.remove(id, { ifSeq: reviewedSeq });
      return true;
    },

    async move(id: string, by: -1 | 1): Promise<"moved" | "boundary" | "missing"> {
      const order = orderedSections(room).map((s) => s.id);
      const i = order.indexOf(id), j = i + by;
      if (i < 0) return "missing";
      if (j < 0 || j >= order.length) return "boundary";
      [order[i], order[j]] = [order[j]!, order[i]!];
      await room.arrange({ order });
      return "moved";
    },

    /**
     * Settle the version the author compared. "Mine" replaces it, "both" keeps it before the draft, and "theirs"
     * discards the local draft. A different shared version must be compared before it can be changed.
     */
    async recover(id: string, choice: "mine" | "both" | "theirs", compared?: Draft): Promise<SaveResult> {
      const draft = await drafts.get(id);
      if (!draft) return { ok: true, merged: false };
      if (choice !== "theirs" && room.status !== "live") return { ok: false, draft };
      if (compared && (compared.savedAt !== draft.savedAt || !sameText(compared, draft))) {
        changed();
        return { ok: false, draft };
      }
      if (choice === "theirs") { await drafts.remove(id); changed(); return { ok: true, merged: false }; }
      const cur = room.get(id);
      const reviewed = (compared ?? draft).theirs;
      const latest = shared(cur);
      const matches = reviewed && latest ? reviewed.seq === latest.seq && sameText(reviewed, latest) : !reviewed && !latest;
      if (!matches) {
        const refreshed: Draft = { ...draft, theirs: latest, reason: reason(), savedAt: now() };
        await drafts.put(refreshed);
        changed();
        return { ok: false, draft: refreshed };
      }
      const value: Section = choice === "both" && cur
        ? { id, heading: cur.value.heading, body: `${cur.value.body}\n\n---\n\n${draft.body}` }
        : { id, heading: draft.heading, body: draft.body };
      settling.add(id);
      try {
        await room.update(id, value, { ifSeq: cur?.seq ?? 0 });
        await appendToOrder(id);
      } catch {
        const again: Draft = { ...draft, theirs: shared(room.get(id)), reason: reason(), savedAt: now() };
        await drafts.put(again);
        changed();
        return { ok: false, draft: again };
      } finally {
        settling.delete(id);
      }
      await drafts.remove(id);
      changed();
      return { ok: true, merged: false };
    },

    close() { offConflict(); offAccess(); listeners.clear(); },
  };
}
export type BriefSession = ReturnType<typeof briefSession>;

/** Make a personal note's text the project brief. Only on an empty brief: sharing never overwrites shared text. */
export function briefShareProblem(parts: readonly Pick<Section, "heading">[]): string | null {
  const count = parts.length;
  if (!count) return "The note is empty.";
  if (count > MAX_SECTIONS) return `This note has too many sections (${count}). A project brief supports up to ${MAX_SECTIONS}. Nothing will be shared.`;
  const longHeading = parts.findIndex(part => part.heading.length > MAX_HEADING);
  if (longHeading >= 0) return `Section ${longHeading + 1}’s heading is too long. Shorten it to ${MAX_HEADING} characters or fewer. Nothing will be shared.`;
  return null;
}

export async function shareAsBrief(room: BriefRoom, text: string, now = () => Date.now()): Promise<{ count: number; confirmed: boolean }> {
  if (!room.capabilities.canWrite) throw new Error("You cannot write to this project's brief.");
  if (room.entries().length) throw new Error("This project already has a brief. Open it and add your text there.");
  const parts = splitSections(text);
  const problem = briefShareProblem(parts);
  if (problem) throw new Error(problem);
  let t = now();
  const ids = parts.map(() => sectionId(t++));
  await room.batch([
    ...parts.map((p, i) => ({ op: "set" as const, id: ids[i]!, value: { id: ids[i]!, heading: p.heading, body: p.body }, ifSeq: 0 })),
    ...(room.capabilities.canArrange ? [{ op: "arr" as const, key: "order", value: ids }] : []),
  ]);
  // The collaboration room can resolve a batch after queuing it locally, before the project can see it.
  const confirmed = ids.every((id, i) => {
    const entry = room.get(id);
    return entry && !entry.pending && sameText(entry.value, parts[i]!);
  });
  return { count: parts.length, confirmed };
}

export class BriefShareRefused extends Error {}
export type BriefPublisher = (room: BriefRoom, text: string) => Promise<{ count: number; confirmed: boolean }>;

/** First briefs are online-only: an ordinary room batch cannot enforce an empty brief across devices. */
export async function initializeSharedBrief(
  room: BriefRoom, text: string, currentScope: () => CollabScope | undefined,
  request: (method: "GET" | "POST", path: string, body?: unknown) => Promise<unknown>,
): ReturnType<BriefPublisher> {
  const scope = room.scope;
  const id = scope.kind === "project" ? scope.projectId : scope.workspaceId;
  const writer = scope.self?.id;
  const stillHere = () => {
    const current = currentScope();
    return !!current && room.status !== "closed" && room.status !== "access-removed" &&
      current.key === scope.key && current.account === scope.account && current.orgId === scope.orgId &&
      current.workspaceId === scope.workspaceId && current.projectId === scope.projectId && current.self?.id === writer;
  };
  const refuse = (reason: string) => new BriefShareRefused(`${reason} Nothing was shared.`);
  if (scope.kind === "personal" || !id || !writer || !scope.account || !scope.orgId || !stillHere()) {
    throw refuse("The reviewed project or account changed.");
  }
  if (!room.capabilities.canWrite) throw refuse("You no longer have write access to this brief.");
  if (room.status !== "live") throw refuse("Go online before sharing a first brief.");
  if (room.entries().length) throw refuse("This project already has a brief.");
  const parts = splitSections(text);
  const problem = briefShareProblem(parts);
  if (problem) throw new BriefShareRefused(problem);
  const now = Date.now();
  const sections = parts.map((part, i) => ({ ...part, id: sectionId(now + i) }));
  const path = `/api/v1/collab/${scope.kind}/${encodeURIComponent(id)}/${BRIEF_ROOM}`;
  const query = new URLSearchParams({ account: scope.account, org: scope.orgId });
  try {
    const receipt = await request("POST", `${path}/notes-brief-initialize-v1?${query}`, { sections }) as
      { head?: unknown; applied?: unknown; rejected?: unknown } | null;
    const { head, applied, rejected } = receipt ?? {};
    // The versioned route commits exactly these ordered section operations, optionally followed by their arrangement.
    if (stillHere() && typeof head === "number" && Number.isSafeInteger(head) &&
        Array.isArray(applied) && applied.length >= sections.length && applied.length <= sections.length + 1 &&
        head >= applied.length && Array.isArray(rejected) && rejected.length === 0 &&
        applied.every((entry, i) => entry?.i === i && entry.seq === head - applied.length + i + 1)) {
      return { count: sections.length, confirmed: true };
    }
  } catch (error) {
    if (error instanceof MiniApiError) {
      if (error.status === 404) throw refuse("This version of Mini or Portal does not support sharing a first brief.");
      if (error.status === 409) throw refuse("The first brief could not be created. Open the project brief to check its current contents.");
      if (error.status === 401 || error.status === 403) throw refuse("You no longer have write access to this brief.");
      if (error.status === 400 || error.status === 413) throw refuse("The brief does not fit the sharing limits.");
    }
  }
  let confirmed = false;
  // Without a complete receipt, check the exact entries once. Never resend this operation.
  if (stillHere()) {
    try {
      const doc = await request("GET", `${path}?${query}`) as Partial<CollabDoc<Section, BriefArrangement>> | null;
      confirmed = stillHere() && doc?.v === 1 && doc.room === BRIEF_ROOM && sections.every(section => {
        const entry = doc.entries?.[section.id];
        return !!entry && !("tomb" in entry) && entry.by === writer && Number.isSafeInteger(entry.seq) &&
          entry.seq > 0 && entry.value?.id === section.id && sameText(entry.value, section);
      });
    } catch { /* A failed read cannot prove the write. */ }
  }
  return { count: sections.length, confirmed };
}
