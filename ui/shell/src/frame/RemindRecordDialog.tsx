// When this person hears that a shared record of a made app is due (docs/design/made-app-due-dates.md). Whoever the record names hears
// on the day without asking. The choice here is this person's own, on every device of theirs, and nobody else's reminders change.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Radio, Skeleton } from "@mini/kit";
import type { Lead } from "@mini/sdk/recordDue";
import { remindersOf, type RemindersOf, setLead } from "../state/recordDue";
import { closeRemind, remindSheet } from "../state/recordDueOpen";
import { toast } from "../state/store";
import "./remindRecord.css";

const CHOICES: readonly { lead: Lead; label: string; done: string }[] = [
  { lead: 0, label: "On the day", done: "Mini reminds you on the day." },
  { lead: 1, label: "The day before", done: "Mini reminds you the day before." },
  { lead: 7, label: "A week before", done: "Mini reminds you a week before." },
  { lead: -1, label: "Don't remind me", done: "Mini does not remind you of this." },
];
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const listed = (all: readonly string[]): string => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);

/** Who hears on the day without having asked. */
export function hearsLine({ hears, mine }: Pick<RemindersOf, "hears" | "mine">, me: string | undefined): string {
  const others = hears.filter((p) => p.id !== me).map((p) => p.name.split(" ")[0] || p.name);
  if (!others.length) return mine ? "Mini reminds you, and nobody else." : "Only you are told what you choose here.";
  const some = others.length > 3 ? [...others.slice(0, 2), `${others.length - 2} others`] : others;
  return mine ? `Mini reminds you and ${listed(some)}. Your choice changes only your own reminder.` : `Mini reminds ${listed(some)} on the day. You can be reminded too.`;
}

export function RemindRecordDialog() {
  const it = remindSheet.value;
  return it ? <Remind key={`${it.scope.key} ${it.app} ${it.key}`} it={it} /> : null;
}

function Remind({ it }: { it: NonNullable<typeof remindSheet.value> }) {
  const [read, setRead] = useState<RemindersOf | null>(), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [pick, setPick] = useState<Lead>(), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setFailed(false);
    remindersOf(it.scope, it.app, it.key).then((r) => { if (live.current) setRead(r); }, () => { if (live.current) setFailed(true); });
  }, [turn]);
  const lead = pick ?? read?.lead, open = CHOICES.filter((c) => !read?.over.includes(c.lead) || c.lead === lead);
  /** Every time to be reminded at has gone by: there is nothing left to choose. */
  const late = !!read && CHOICES.every((c) => c.lead === -1 || read.over.includes(c.lead));

  const save = async () => {
    if (busy || lead === undefined || !read) return;
    if (lead === read.lead) { closeRemind(); return; }
    setBusy(true); setError(undefined);
    try {
      await setLead(it.scope, it.app, it.key, lead);
      toast(CHOICES.find((c) => c.lead === lead)?.done ?? "", { icon: "bell" });
      if (live.current) closeRemind();
    } catch (e) {
      const why = e instanceof Error && e.message ? e.message : "Mini could not keep that. Try again.";
      if (live.current) { setError(why); setBusy(false); } else toast(why, { icon: "warn" });
    }
  };

  return (
    <Dialog width={420} title={read ? `Reminders for ${read.title}` : "Reminders"} sub={read ? `${capital(listed(read.dues))}.` : undefined} onClose={closeRemind} footer={<>
      <Button onClick={closeRemind} disabled={busy}>{read && !late ? "Cancel" : "Close"}</Button>
      {read && !late && <Button kind="primary" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>}
    </>}>
      {failed ? (
        <Empty icon="warn" title="Mini could not read this" sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : read === undefined ? (
        <div class="remind-wait" role="status" aria-label="Reading its dates"><Skeleton width="70%" /><Skeleton /><Skeleton width="80%" /></div>
      ) : !read ? (
        <Empty icon="cal" title="Nothing is due here" sub="It has no date ahead, or its work is finished. Put a date in, and you can be reminded of it." />
      ) : late ? (
        <p class="remind-who">It is too late to be reminded for this date. Move the date, and you can choose again.</p>
      ) : <>
        <p class="remind-who">{hearsLine(read, it.scope.self?.id)}</p>
        <fieldset class="remind-when" disabled={busy}>
          <legend class="lbl">When you are reminded</legend>
          {open.map((c) => <Radio key={c.lead} name="remind-lead" checked={lead === c.lead} disabled={busy} label={c.label} onChange={() => { setPick(c.lead); setError(undefined); }} />)}
        </fieldset>
        {read.here && <p class="remind-who">You can only look in this workspace, so Mini keeps this on this computer.</p>}
      </>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
