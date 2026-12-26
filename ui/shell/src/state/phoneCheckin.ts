// "Check-in" on the paired phone (docs/design/collaboration-framework.md, "Who is here"), the shell's part: a check-in for the project in
// front, drafted and posted by the Check-ins app on this computer. Published in this shell's Remote state (state/remoteSync.ts). The
// phone's part is apps/remote/src/checkinpad.ts and ui/CheckinCard.tsx.
//
// A press counts only for the project the phone was shown, and what it posts goes to that project whatever is in front by then. While
// Mini is locked the phone gets nothing, and no press counts.
import { computed, signal } from "@preact/signals";
import type { Context } from "@mini/types";
import { parseCheckinWire, readDraft, type CheckinDigest, type CheckinDraft, type CheckinLast, type CheckinWire } from "../../../../apps/remote/src/checkinpad";
import { HostError, api, explain } from "../api/client";
import { lockedNow } from "./audience";
import { activeTeamScope } from "./itemDiscussions";
import { CHECKIN_APP } from "./labs";
import { appById, contexts, contextFor } from "./store";

/** Presses remembered, so a retried or doubled command from the phone acts once. */
const SEEN_MAX = 64;
/** The phone waits for the draft: a slow board must not keep it from writing. */
const DRAFT_MS = 15_000;
const seen: string[] = [];

// Ids on the wire are made up here: nothing of the project or the person is in them, and one from before a reload fits nothing.
const born = Math.random().toString(36).slice(2, 10);
const ids = new Map<string, string>();
function idFor(key: string): string {
  const id = ids.get(key) ?? `${born}-${ids.size + 1}`;
  ids.set(key, id);
  return id;
}

const drafted = signal<{ key: string; draft: CheckinDraft } | null>(null);
/** What came of the last press, for the project it was pressed in. */
const pressed = signal<{ key: string; last: CheckinLast } | null>(null);

/** The project the person can check in to now, while Check-ins is there and Mini is not locked. */
const project = computed<{ key: string; where: string; context: Context } | null>(() => {
  const scope = activeTeamScope.value, act = contexts.value?.active;
  if (!act || !scope?.self || scope.kind !== "project" || !scope.capabilities.canWrite || lockedNow.value || !appById.value.get(CHECKIN_APP)?.enabled) return null;
  return { key: scope.key, where: scope.label.project ?? "", context: contextFor(act) };
});

/** What the paired phone gets, or null where there is no project to check in to. */
export const phoneCheckinDigest = computed<CheckinDigest | null>(() => {
  const p = project.value;
  return p && {
    v: 1, place: idFor(p.key), where: p.where,
    draft: drafted.value?.key === p.key ? drafted.value.draft : null,
    last: pressed.value?.key === p.key ? pressed.value.last : null,
  };
});

type Said = Omit<CheckinLast, "cmd">;
const no = (why: string): Said => ({ ok: false, say: why });

async function draft(key: string, context: Context): Promise<Said> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const r = await Promise.race([
      api.invoke({ action: "checkin.draft.v1", input: {}, context }),
      new Promise<null>((done) => { timer = setTimeout(() => done(null), DRAFT_MS); }),
    ]);
    const got = r?.status === "ok" && r.output && typeof r.output === "object" ? readDraft({ ...r.output, from: (r.output as { summary?: unknown }).summary }) : null;
    if (!got) return no("Your tasks could not be read. You can still write it yourself.");
    drafted.value = { key, draft: got };
    return { ok: true, say: "" };
  } catch { return no("Your tasks could not be read. You can still write it yourself."); } finally { clearTimeout(timer); }
}

/** The check-in that last failed: the same words to the same project keep its key, so one that did arrive is not posted twice. */
let failed: { what: string; key: string } | null = null;
/** The host kept that this key's call ran before, and how it ended ("Retry key" in docs/CONTRACT.md). */
const ranBefore = (e: unknown): { reason?: string; outcome?: string } | null => {
  const x = e as { code?: string; detail?: { reason?: string; outcome?: string } } | null;
  return x?.code === "conflict" && x.detail && typeof x.detail === "object" ? x.detail : null;
};

async function post(p: { key: string; where: string; context: Context }, w: CheckinWire & { press: "post" }): Promise<Said> {
  const input = { done: w.done, next: w.next, blockers: w.blockers, health: w.health }, what = JSON.stringify([p.key, input]);
  let key = failed?.what === what ? failed.key : `phone-checkin-${w.cmd}`;
  const once = async (): Promise<unknown> => {
    try {
      const r = await api.invoke({ action: "checkin.post.v1", input, context: p.context, idempotencyKey: key });
      return r.status === "ok" ? null : r.status === "denied" ? r.error : new Error("Mini asks on your computer first.");
    } catch (e) { return e ?? new Error("Try again."); }
  };
  let wrong = await once();
  // It ran and failed for certain: that key will never run again, so the same words need a new one.
  if (failed?.key === key && ranBefore(wrong)?.outcome === "error") { key = `phone-checkin-${w.cmd}`; wrong = await once(); }
  const before = ranBefore(wrong);
  if (!wrong || before?.outcome === "ok") {
    failed = null;
    if (drafted.peek()?.key === p.key) drafted.value = null;
    return { ok: true, say: `Posted${p.where ? ` to ${p.where}` : ""}.` };
  }
  failed = { what, key };
  if (before?.reason === "in_progress" || before?.reason === "outcome_unknown") return no("It may have been posted. Look in Check-ins before you post it again.");
  return no(`Not posted. ${explain(wrong instanceof Error ? wrong : new HostError(400, wrong as ConstructorParameters<typeof HostError>[1]))}`);
}

/** A press from the paired phone (`focus_app core/checkin`, which the host marked as from one). */
export async function takeCheckinFromPhone(params: unknown): Promise<void> {
  const w = parseCheckinWire(params);
  if (!w || seen.includes(w.cmd)) return;
  seen.push(w.cmd);
  if (seen.length > SEEN_MAX) seen.shift();
  const p = project.peek();
  if (!p) return;
  const last = w.place !== idFor(p.key) ? no("Another project is open on your computer now. Check where it goes, and try again.")
    : w.press === "draft" ? await draft(p.key, p.context) : await post(p, w);
  pressed.value = { key: p.key, last: { cmd: w.cmd, ...last } };
}

/** Test hook. */
export function __resetPhoneCheckinForTests(): void { drafted.value = null; pressed.value = null; failed = null; seen.length = 0; ids.clear(); }
