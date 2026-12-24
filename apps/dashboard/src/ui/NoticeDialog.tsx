// Writing a notice for everyone, or changing one's own: the words, until when, and a link when there is one. What is typed and
// left stays for the next time in the same workspace, and never follows the person to another one.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Select, TextArea } from "@mini/kit";
import { DAYS_MAX, TEXT_MAX, dayValue, endOfDay, noticesNow, untilChoices, untilOf, type Until } from "../core/notices";
import { addressProblem, teamAddress } from "../core/teamLinks";
import { plain } from "../core/teamToday";
import { notices } from "../noticesState";
import { modal, useStore } from "./ctx";
import { LinkField, useSameTeam } from "./teamSheet";

type Bad = "text" | "day" | "url" | null;
/** How many characters may be left before they are counted. */
const COUNT_FROM = 40;

export function NoticeDialog({ id }: { /** One's own notice to change (its entry's id). */ id?: string }) {
  const store = useStore();
  const team = useMemo(() => notices(store), [store]);
  useEffect(() => team.hold(), [team]);
  const now = store.minute.value, opened = useMemo(() => team.time(), [team]);
  const find = () => noticesNow(team.rows.peek() ?? [], team.time()).find((n) => n.id === id);
  // The notice as it was when this opened: what is saved is decided against it.
  const [was, setWas] = useState(() => (id ? find() : undefined));
  const [form, setForm] = useState(() => {
    const kept = id ? null : team.draft.peek();
    return { text: was?.text ?? kept?.text ?? "", until: (was ? "day" : "tomorrow") as Until, day: dayValue(was ? was.until - 1 : endOfDay(opened, 1) - 1), url: was?.url ?? kept?.url ?? "" };
  });
  const [problem, setProblem] = useState<{ what: Bad; why: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const saved = useRef(false);
  useSameTeam(team, saved, "The workspace changed, so your notice was not put up.", !id || !!was);

  const set = (v: Partial<typeof form>) => { setForm({ ...form, ...v }); setProblem(null); };
  const focus = (what: Exclude<Bad, null>) => box.current?.querySelector<HTMLElement>(what === "text" ? "textarea" : `[name="notice-${what}"]`)?.focus();
  const refuse = (what: Exclude<Bad, null>, why: string) => { setProblem({ what, why }); focus(what); };
  const close = (keep: boolean) => {
    if (!id && !saved.current) team.draft.value = keep && (form.text.trim() || form.url.trim()) ? { text: form.text, url: form.url } : null;
    modal.value = null;
  };
  const save = async () => {
    if (busy) return;
    const text = plain(form.text, TEXT_MAX), at = team.time();
    if (!text) return refuse("text", "Write the notice first.");
    // A notice that keeps its last day keeps its moment, also when it was written in another time zone.
    const until = was && form.until === "day" && form.day === dayValue(was.until - 1) && was.until > at ? was.until : untilOf(form.until, form.day, at);
    if (until === null) return refuse("day", `Choose a day from today to ${new Date(endOfDay(at, DAYS_MAX) - 1).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.`);
    const url = form.url.trim() ? teamAddress(form.url) : undefined;
    if (url === null) return refuse("url", addressProblem(form.url));
    setBusy(true); setProblem(null);
    const v = { text, until, ...(url ? { url } : {}) };
    const why = await (was ? team.edit(was, v) : team.put(v));
    setBusy(false);
    if (why) { setProblem({ what: null, why }); setWas((w) => (w ? find() ?? w : w)); return; }
    saved.current = true;
    close(false);
  };

  const full = id ? null : team.noRoom(), left = TEXT_MAX - form.text.length;
  const title = id ? "Change your notice" : "Put up a notice";
  if (full && !saved.current && !busy) return (
    <Dialog title={title} width={440} onClose={() => close(true)} footer={<Button kind="primary" onClick={() => close(true)}>Close</Button>}><p class="nd-say">{full}</p></Dialog>
  );
  const err = (what: Bad) => (problem?.what === what ? problem.why : undefined);
  return (
    <Dialog title={title} width={480} onClose={() => close(true)}
      sub={id ? "New words or another link ask everyone for Got it again." : `Everyone in ${team.place()} sees it at the top of their Dashboard. You see who presses Got it.`}
      footer={<><Button kind="ghost" onClick={() => close(false)}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy} onClick={() => void save()}>{id ? "Save" : "Put it up"}</Button></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only listens for ⌘↵ in the boxes inside it */}
      <div class="nd" ref={box} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing && !e.repeat) { e.preventDefault(); void save(); } }}>
        <TextArea label="Notice" rows={3} maxLength={TEXT_MAX} value={form.text} placeholder="Office closed on Friday" error={err("text")} hint={left <= COUNT_FROM ? `${left} characters left` : undefined} onInput={(text) => set({ text })} />
        <div class="nd-until">
          <Select label="Show it until" value={form.until} options={untilChoices(now)} onChange={(until) => set({ until })} />
          {form.until === "day" && <Field label="Last day" name="notice-day" type="date" value={form.day} error={err("day")} onInput={(v) => set({ day: v })} />}
        </div>
        <LinkField name="notice-url" value={form.url} error={err("url")} onInput={(url) => set({ url })} onEnter={() => void save()} />
        {problem && problem.what === null && <p class="nd-problem" role="alert">{problem.why}</p>}
        {team.offline.value && <p class="nd-say" role="status">{`You are offline. ${id ? "Your change is sent" : "Your notice goes up"} when Mini is back online.`}</p>}
      </div>
    </Dialog>
  );
}
