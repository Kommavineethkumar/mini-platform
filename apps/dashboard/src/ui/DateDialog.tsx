// Adding a date for the team, or changing one: what it is called, the day, and a link when there is one. What is typed for a new
// date and left stays for the next time in the same workspace, and never follows the person to another one.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field } from "@mini/kit";
import { DAYS_MAX, FULL, TITLE_MAX, dayProblem, dayShown, daysLeft, leftWords, mayBe, whoDid } from "../core/dates";
import { addressProblem, teamAddress } from "../core/teamLinks";
import { plain } from "../core/teamToday";
import { teamDates } from "../teamDatesState";
import { modal, useStore } from "./ctx";
import { LinkField, useSameTeam } from "./teamSheet";

type Bad = "title" | "day" | "url";

export function DateDialog({ id }: { /** The date to change (its key). */ id?: string }) {
  const store = useStore();
  const team = useMemo(() => teamDates(store), [store]);
  useEffect(() => team.hold(), [team]);
  const now = store.minute.value;
  const find = () => (id ? team.list(team.time()).find((d) => d.key === id) : undefined);
  // The date as it was when this opened: what is saved is decided against it. Undefined: a new one, or one that is gone by now.
  const [was, setWas] = useState(find);
  const [form, setForm] = useState(() => {
    const from = id ? was : team.draft.peek();
    return { title: from?.title ?? "", day: from?.day ?? "", url: from?.url ?? "" };
  });
  const [problem, setProblem] = useState<{ what: Bad | null; why: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), saved = useRef(false), opened = useRef(!id || !!was);
  useSameTeam(team, saved, "The workspace changed, so your date was not saved.", opened.current);
  useEffect(() => { if (!opened.current) store.say("Someone just removed this date.", "warn"); }, []);

  const set = (v: Partial<typeof form>) => { setForm({ ...form, ...v }); setProblem(null); };
  const refuse = (what: Bad, why: string) => { setProblem({ what, why }); box.current?.querySelector<HTMLElement>(`[name="date-${what}"]`)?.focus(); };
  const close = (keep: boolean) => {
    if (!id && !saved.current) team.draft.value = keep && (form.title.trim() || form.day || form.url.trim()) ? form : null;
    modal.value = null;
  };
  const save = async () => {
    if (busy) return;
    const title = plain(form.title, TITLE_MAX);
    if (!title) return refuse("title", "Give the date a name first.");
    if ([...form.title.trim()].length > TITLE_MAX) return refuse("title", `Keep the name to ${TITLE_MAX} characters.`);
    // A date that keeps its day may be yesterday's already.
    if (form.day !== was?.day && !mayBe(form.day, team.time())) return refuse("day", dayProblem(team.time()));
    const url = form.url.trim() ? teamAddress(form.url) : undefined;
    if (url === null) return refuse("url", addressProblem(form.url));
    setBusy(true); setProblem(null);
    const v = { title, day: form.day, ...(url ? { url } : {}) };
    const why = await (was ? team.edit(was, v) : team.add(v));
    setBusy(false);
    if (why) { setProblem({ what: null, why }); setWas(find()); return; }
    saved.current = true;
    close(false);
  };

  const title = was ? "Change this date" : "Add a date for the team";
  if (!was && !saved.current && !busy && team.full(now)) return (
    <Dialog title={title} width={440} onClose={() => close(true)} footer={<Button kind="primary" onClick={() => close(true)}>Close</Button>}><p class="nd-say">{FULL}</p></Dialog>
  );
  const err = (what: Bad) => (problem?.what === what ? problem.why : undefined), left = daysLeft(form.day, now);
  const counts = left !== null && left >= -1 && left <= DAYS_MAX ? `${dayShown(form.day, now, true)}, ${leftWords(left)}` : undefined;
  return (
    <Dialog title={title} width={440} onClose={() => close(true)}
      sub={`${was ? `${whoDid(was, team.me(), now)} ` : ""}Everyone in ${team.place()} sees it on their Dashboard, and members can change it.`}
      footer={<><Button kind="ghost" onClick={() => close(false)}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy} onClick={() => void save()}>{was ? "Save" : "Add"}</Button></>}>
      <div class="nd" ref={box}>
        <Field label="Name" name="date-title" value={form.title} placeholder="Release 2.4" error={err("title")} onInput={(v) => set({ title: v })} onEnter={() => void save()} />
        <Field label="Day" name="date-day" type="date" value={form.day} error={err("day")} hint={counts} onInput={(day) => set({ day })} onEnter={() => void save()} />
        <LinkField name="date-url" value={form.url} error={err("url")} onInput={(url) => set({ url })} onEnter={() => void save()} />
        {problem && problem.what === null && <p class="nd-problem" role="alert">{problem.why}</p>}
        {team.offline.value && <p class="nd-say" role="status">{`You are offline. ${was ? "Your change" : "The date"} is sent when Mini is back online.`}</p>}
      </div>
    </Dialog>
  );
}
