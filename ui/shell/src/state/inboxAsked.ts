// The questions with answers that the reader asked and that are open ("Waiting on others", frame/InboxGiven.tsx): read when the
// inbox is open, again when somebody picks, and closed from there. Nothing here rings or counts on the bell. The rules are in
// inboxAskedLogic.ts.
import { computed, effect, signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { HostError, api, explain } from "../api/client";
import { announce } from "./announce";
import { readCoreRoom, writeCoreRoom, type CoreOp } from "./coreRooms";
import { inboxItems, inboxOpen, inboxTeam, openItem } from "./inbox";
import { parseAsked, type AskedQuestion } from "./inboxAskedLogic";
import { teamOfRow } from "./itemDiscussions";
import { askId, askValue, parsePickSlot, resultWords, tallyOf, tidyOps } from "./itemQuestionLogic";
import { CORE } from "./layout";
import { selfWindowId } from "./runtimeBus";
import { eventTaps, toast } from "./store";

const read = signal<{ team: string; list: AskedQuestion[] }>({ team: "", list: [] });
const teamKey = (t: { account: string; org: string } | null): string => (t ? `${t.account}|${t.org}` : "");
/** Of the team the inbox shows. */
export const inboxAsked = computed(() => (read.value.team === teamKey(inboxTeam.value) ? read.value.list : []));

let asked = 0;
/** What was there stays when it cannot be read. A Portal that does not have this list yet answers that it does not know the path. */
export async function refreshAsked(): Promise<void> {
  const team = inboxTeam.peek();
  if (!team) return;
  const seq = ++asked;
  try {
    const r = await api.portal<unknown>(team.account, "GET", `orgs/${encodeURIComponent(team.org)}/conversations/questions`, undefined, { cache: "no-store" });
    if (seq === asked) read.value = { team: teamKey(team), list: parseAsked(r, team.account, team.org, team.orgName, Date.now()) };
  } catch { /* as it was */ }
}

/** Somebody picked an answer, somewhere in this team. */
function onEvent(ev: MiniEvent): void {
  const target = ev.target as { id?: unknown } | undefined;
  if (inboxOpen.peek() && ev.type === "portal.collab.ops" && target?.id === `${CORE}/picks` && ev.account === inboxTeam.peek()?.account) void refreshAsked();
}

let wired = false;
/** Safe to call again. */
export function wireAsked(): void {
  if (wired) return;
  wired = true;
  eventTaps.add(onEvent);
  effect(() => { if (inboxOpen.value && inboxTeam.value && inboxItems.value) void refreshAsked(); });
}

export const openAsked = (a: AskedQuestion): void => openItem(a.item);

/** Closes a question as it stands on the Portal now, and says what came of it. Null when done, else why not. */
export async function closeAsked(a: AskedQuestion): Promise<string | null> {
  const scope = teamOfRow(a.item), { m, q } = a;
  if (!scope?.capabilities.canWrite) return "You can read this discussion but not write in it.";
  const write = (ops: CoreOp[]) => writeCoreRoom(scope, "picks", `inbox-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100), ops);
  const slots = async () => ((await readCoreRoom(scope, "picks"))?.entries ?? []).map(parsePickSlot);
  try {
    // First, so that nothing that does not count is left when it is closed. It is no reason not to close.
    const tidy = tidyOps(await slots(), Date.now(), { m, q });
    if (tidy.length) await write(tidy.slice(0, 50)).catch(() => null);
    const { people, until } = tallyOf(m, q, await slots(), Date.now());
    if (!(await write([{ op: "set", id: askId(m.id), value: askValue(m, { people }, until) }]))?.applied.length) return "Not closed. Try again.";
    const undo = async () => {
      const back = await write([{ op: "set", id: askId(m.id), value: askValue(m, undefined, until && until > Date.now() ? until : undefined) }]).catch(() => null);
      if (back?.applied.length) announce("The question is open again."); else toast("Not opened again. Open the item to try once more.", { icon: "warn" });
      void refreshAsked();
    };
    toast(resultWords(q, tallyOf(m, q, await slots().catch(() => []), Date.now())), { action: "Undo", undo: true, onAction: () => void undo() });
    read.value = { ...read.peek(), list: read.peek().list.filter((x) => x.m.id !== m.id) };
    void refreshAsked();
    return null;
  } catch (e) {
    return e instanceof HostError && e.status > 0 && e.status < 500 ? `Not closed. ${explain(e)}` : "Mini cannot reach your team right now. Try again when you are connected.";
  }
}
