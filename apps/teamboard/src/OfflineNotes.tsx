// What a team board says and shows without a connection (offlineBoard.ts): that it is the board as of some time, how many changes
// wait here, which cards they are on, and what a teammate changed first, with both sides to pick from.
import { createContext } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, Button, Icon } from "@mini/kit";
import type { BoardData, FieldDef, Milestone } from "./core";
import { NOTHING_WAITS, type OfflineBoard, type OfflineNow, type Refusal } from "./offlineBoard";
import { milestoneTitle, riskLabel, shortDay } from "./plan";
import "./offline.css";

/** The tasks with changes or comments that are only on this device so far. */
export const WaitingHere = createContext<ReadonlySet<string>>(NOTHING_WAITS.marked);

/** On a card and in the table, for as long as something of the task waits. */
export function WaitingMark({ taskId }: { taskId: string }) {
  return useContext(WaitingHere).has(taskId) ? <span class="offline-mark" title="Kept on this device, and sent when the connection is back"><Icon name="cloudoff" size={12} />Not sent</span> : null;
}

export function useOfflineNow(board: OfflineBoard | null): OfflineNow {
  const [now, setNow] = useState<OfflineNow>(board?.now() ?? NOTHING_WAITS);
  useEffect(() => {
    setNow(board?.now() ?? NOTHING_WAITS);
    return board?.subscribe(() => setNow(board.now()));
  }, [board]);
  const waiting = now.count;
  // Mini counts them with what the rooms keep: in the pill, and when the app closes.
  useEffect(() => {
    if (!board || !waiting) return;
    const tell = (n: number) => { try { mini.collab?.keeps?.("tasks", n); } catch { /* not hosted */ } };
    tell(waiting);
    return () => tell(0);
  }, [board, waiting]);
  return now;
}

const changes = (n: number) => `${n} ${n === 1 ? "change" : "changes"}`;
export const timeOf = (at: number) => {
  const d = new Date(at), time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
};
/** The line over a board that is not the Portal's newest. */
export const offlineLine = (at: number, waiting: number, offline: boolean, cut = 0): string =>
  `This is the board as of ${timeOf(at)}${cut ? `, without its ${cut === 1 ? "oldest finished task" : `${cut} oldest finished tasks`}` : ""}. ${!offline ? "Mini is still asking for the newest."
    : waiting ? `${changes(waiting)} ${waiting === 1 ? "waits" : "wait"} here and ${waiting === 1 ? "is" : "are"} sent when the connection is back.`
    : "What you add or change is kept here and sent when the connection is back."}`;

export function OfflineNote({ at, waiting, offline, cut, trying, onTry }: { at: number; waiting: number; offline: boolean; cut: number; trying: boolean; onTry: () => void }) {
  return (
    <div class="tb-since">
      <Banner icon="cloudoff" title={offline ? "You are offline" : "No answer yet"} role="status" action={<Button size="sm" disabled={trying} onClick={onTry}>{trying ? "Trying…" : "Try now"}</Button>}>
        {offlineLine(at, waiting, offline, cut)}
      </Banner>
    </div>
  );
}

export const FIELD: Record<string, string> = { title: "the title", notes: "the notes", column: "where it stands", assignee: "who has it", due: "the due date", milestoneId: "the milestone", labels: "the labels", risk: "the risk", fields: "its details" };
/** A value the way the board shows it. */
export function valueSaid(field: string, value: unknown, data: Pick<BoardData, "board" | "people">, milestones: readonly Milestone[], defs: readonly FieldDef[], label?: string): string {
  if (field === "fields") return Object.entries((value ?? {}) as Record<string, unknown>).map(([id, v]) => `${defs.find((d) => d.id === id)?.name ?? "Detail"}: ${plain(v, data)}`).join(", ") || "Empty";
  if (field === "column") return data.board.columns.find((c) => c.id === value)?.name ?? "A column that is gone";
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length)) return field === "assignee" ? label ?? "Nobody" : field === "due" ? "No date" : "Empty";
  if (field === "due") return shortDay(String(value));
  if (field === "milestoneId") return milestoneTitle([...milestones], String(value)) ?? "A milestone that is gone";
  if (field === "risk") return riskLabel(value as never) || String(value);
  return plain(value, data, label);
}
function plain(v: unknown, data: Pick<BoardData, "people">, label?: string): string {
  if (v === null || v === undefined || v === "") return "Empty";
  if (Array.isArray(v)) return v.map((x) => plain(x, data)).join(", ") || "Empty";
  if (typeof v === "object") return String((v as { name?: unknown }).name ?? "Something else");
  const s = String(v), person = data.people.find((p) => s === p.id || s.endsWith(`user:${p.id}`) || s.endsWith(`/${p.id}`));
  return person?.name ?? label ?? (s.includes("@") || !s.includes(":") ? s : s.split(/[/:]/).at(-1) ?? s);
}
/** The words worth keeping of a change that has nowhere to go. */
const wordsOf = (r: Refusal): string => {
  if (r.say) return r.say.words.text;
  if (r.field) return typeof r.mine === "string" && (r.field === "notes" || r.field === "title") ? r.mine : "";
  const from = r.add ?? r.patch;
  return [from?.title, from?.notes].filter((x) => typeof x === "string" && x.trim()).join("\n\n");
};

/** What was not taken: a teammate was first, or the Portal said no. One row each, until the person has said what to do. */
export function RefusedNote({ refused, data, milestones, defs, busy, onMine, onDismiss, onOpen }: {
  refused: readonly Refusal[]; data: BoardData; milestones: readonly Milestone[]; defs: readonly FieldDef[]; busy: string | null;
  onMine: (r: Refusal) => void; onDismiss: (r: Refusal) => void; onOpen: (id: string) => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (r: Refusal) => {
    const no = () => mini.ui.toastError("Could not copy. Select the words and copy them.");
    if (!navigator.clipboard?.writeText) no(); else navigator.clipboard.writeText(wordsOf(r)).then(() => setCopied(r.id), no);
  };
  const clash = refused.every((r) => r.field);
  return (
    <div class="tb-pad offline-refused">
      <section aria-label="Changes that were not sent" class="gate">
        <div class="cap">{clash ? "Changed by someone else while you were offline" : `${changes(refused.length)} made offline ${refused.length === 1 ? "was" : "were"} not sent`}</div>
        <ul class="move-list">{refused.map((r) => {
          const there = r.task && data.tasks.find((t) => t.id === r.task), title = (there && there.title) || r.title, long = wordsOf(r);
          return (
            <li key={r.id}>
              <div class="offline-what">
                {there ? <button type="button" class="offline-task" onClick={() => onOpen(there.id)}>{title}</button> : <b>{title}</b>}
                {r.field ? <>
                  <span class="muted">: {FIELD[r.field] ?? "a detail"}</span>
                  <dl class="offline-sides">
                    <div><dt>On the board now</dt><dd>{valueSaid(r.field, r.theirs, data, milestones, defs)}</dd></div>
                    <div><dt>Yours</dt><dd>{valueSaid(r.field, r.mine, data, milestones, defs, r.mineLabel)}</dd></div>
                  </dl>
                </> : <p class="gate-p muted">{r.say ? `Your comment. ${r.why}` : r.why}</p>}
              </div>
              <span class="offline-acts">
                {!r.out && (r.field || r.add || there) && <Button size="sm" disabled={busy !== null} label={`${r.field ? "Use yours" : "Try again"}: ${title}`} onClick={() => onMine(r)}>{r.field ? "Use yours" : "Try again"}</Button>}
                {long && <Button size="sm" kind="ghost" label={`Copy your words: ${title}`} onClick={() => copy(r)}>{copied === r.id ? "Copied" : "Copy yours"}</Button>}
                <Button size="sm" kind="ghost" disabled={busy !== null} label={`${r.field ? "Keep what is there" : "Forget it"}: ${title}`} onClick={() => onDismiss(r)}>{r.field ? "Keep what is there" : "Forget it"}</Button>
              </span>
            </li>
          );
        })}</ul>
      </section>
    </div>
  );
}
