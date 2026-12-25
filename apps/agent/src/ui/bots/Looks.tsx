// A bot that looks around by itself, on screen: the terms it offers in its chat with Start, the sheet that changes or quiets it,
// what it brought as cards in its chat, and everything the bots brought on the Bots page. Nothing here decides anything: each
// press is the person's, and an answer goes to the bot as their own message.
import { Button, Chip, Disclosure, Icon, IconButton, LinkButton, Radio, RadioGroup, Select, Sheet, useFieldId } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { type BotLooks, isQuiet, localClock, LOOK_APPS, LOOK_LIMITS, looksDraft, looksOf } from "../../core/bot-looks";
import { type BotJob, jobNow } from "../../core/bot-jobs";
import type { BotUpdate } from "../../core/bot-updates";
import type { Conversation } from "../../core/types";
import { BotFace } from "../BotFace";
import { money, noModelWords } from "../backgroundWords";
import { whenText } from "../bot";
import { toast, toastError } from "../common";
import { copyText } from "../copy";
import type { Controller, UiState } from "../controller";
import { errText } from "./actions";
import { APP_WORDS, appsWords, clock, comesLine, costLine, dayLine, hoursLine, jobLine, levelLine, lookedWords, lookLine, modelLine, turnWords, waitingOf } from "./lookWords";
import { botByline, botName } from "./Thread";

const offsetNow = () => -new Date().getTimezoneOffset();
const EVERY_MS = 20_000;

/** Reads what the bots brought when a view of them opens, and again while it is on screen: the background worker has no way to tell a view. */
export function useBotLooks(c: Controller, s: UiState, on = true): void {
  const stamp = s.convs.filter((x) => x.bot).map((x) => x.id).join("|");
  const models = s.models.length;
  useEffect(() => {
    if (!on || !stamp) return;
    const read = () => { if (typeof document !== "undefined" && document.visibilityState !== "hidden") void c.loadBotLooks(); };
    read();
    const t = setInterval(read, EVERY_MS);
    window.addEventListener("focus", read);
    return () => { clearInterval(t); window.removeEventListener("focus", read); };
  }, [on, stamp, models]);
}

/** A press that saves something: the button waits, and a failure is said once. */
function useSaving(c: Controller): [boolean, (what: string, fn: () => Promise<unknown>) => Promise<boolean>] {
  const [busy, setBusy] = useState(false);
  return [busy, async (what, fn) => {
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (e) {
      toastError(c, `${what}: ${errText(e)}`);
      return false;
    } finally {
      setBusy(false);
    }
  }];
}

// ---------------------------------------------------------------- the first meeting

/** What the bot would do by itself, in its own words, and the one press that lets it. Shown in its chat until the person chose. */
export function LookOffer({ c, s, conv, onChange }: { c: Controller; s: UiState; conv: Conversation; onChange: () => void }) {
  const v = s.botLooks;
  const [busy, save] = useSaving(c);
  if (!v?.loaded || looksOf(conv.botLooks) || conv.botLooks) return null;
  const terms = c.offerBotLooks();
  const name = botName(conv);
  const row = (k: string, text: string) => <div class="look-row"><dt>{k}</dt><dd>{text}</dd></div>;
  return (
    <section class="look-offer" aria-label={`How ${name} would work for you`}>
      <div class="look-offer-say">{terms ? "I can keep an eye on things for you and come to you when something matters. This is how I'd do it." : "I can keep an eye on things for you, once there's a model I may use for it."}</div>
      <div class="look-card">
        {terms ? (
          <dl>
            {row("I look at", appsWords(terms))}
            {row("When", hoursLine(terms))}
            {row("By myself", levelLine(terms))}
            {row("I'll come to you", comesLine(terms))}
            {row("What it costs", costLine(v.models.find((m) => m.key === terms.model), v.capUsd))}
          </dl>
        ) : <div class="look-none">{noModelWords.none_known} Looking around needs one with a known price of $6 or less per million tokens in and out together.</div>}
        <div class="look-foot">
          {terms && <Button kind="primary" disabled={busy} busy={busy} onClick={() => void save(`${name} could not start`, () => c.saveBotLooks(conv.id, terms))}>Start</Button>}
          <Button disabled={busy} onClick={() => void save("That could not be saved", () => c.onlyWhenAsked(conv.id))}>Only when I ask</Button>
          {terms && <LinkButton onClick={onChange}>Change something first</LinkButton>}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- what it brought

const SOURCE_APPS: Record<string, { app: string; label: string }> = {
  notes: { app: "dev.mini.notes", label: "Notes" }, tasks: { app: "dev.mini.teamboard", label: "Tasks" }, schedule: { app: "dev.mini.schedule", label: "Schedule" },
};

/** One update: what it means, why, what is ready, and what the person can answer. */
export function UpdateCard({ c, conv, u, locked }: { c: Controller; conv: Conversation; u: BotUpdate; locked?: boolean }) {
  const [busy, save] = useSaving(c);
  const name = botName(conv);
  const off = busy || !!locked;
  const later = () => save("That could not be saved", async () => toast(c, `${name} will bring it back ${whenText(await c.laterBotUpdate(conv.id, u.id))}.`));
  const less = () => save("That could not be saved", async () => {
    await c.lessLikeThis(conv.id, u);
    toast(c, `Got it. ${name} won't bring up things like this. You can take that back under How ${name} works.`);
  });
  return (
    <article class="look-update" data-update={u.id} aria-label={u.title}>
      <h3 class="look-update-title">{u.title}</h3>
      <p class="look-update-why">{u.why}</p>
      <div class="look-card">
        {u.ready && (
          <div class="look-ready">
            <div class="look-ready-head"><span>{u.ready.title}<span class="muted"> · not sent</span></span><Button size="sm" icon="copy" onClick={() => void copyText(u.ready?.text ?? "").then((ok) => toast(c, ok ? "Copied" : "It could not be copied"))}>Copy</Button></div>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
            {/* biome-ignore lint/a11y/useSemanticElements: a named box to scroll, not a section of the page */}
            <div class="look-ready-text" role="group" aria-label={u.ready.title} tabIndex={0}>{u.ready.text}</div>
          </div>
        )}
        <div class="look-foot">
          {u.answers.map((a, i) => <Button key={a} kind={i === 0 ? "primary" : undefined} disabled={off} onClick={() => void save("It was not sent", () => c.answerBotUpdate(conv.id, u, a))}>{a}</Button>)}
          <Button disabled={off} onClick={() => void later()}>Later</Button>
          <LinkButton disabled={off} onClick={() => void save("That could not be saved", () => c.doneBotUpdate(conv.id, u.id))}>I'll handle it</LinkButton>
        </div>
      </div>
      <div class="look-under">
        {u.from.map((f) => {
          const app = SOURCE_APPS[f.app];
          return app ? <LinkButton key={f.app + f.title} tone="muted" onClick={() => c.mini.ui.openView({ app: app.app, view: "main", slot: "pane", newInstance: true })} title={`Open ${app.label}`}>{app.label}: {f.title}</LinkButton> : <span key={f.title} class="muted">{f.title}</span>;
        })}
        <span class="look-gap" />
        {u.useful ? <span class="muted">Thanks, noted</span> : <>
          <span class="muted">Worth telling you?</span>
          <LinkButton disabled={off} onClick={() => void save("That could not be saved", () => c.usefulBotUpdate(conv.id, u.id))}>Yes</LinkButton>
          <LinkButton disabled={off} onClick={() => void less()}>Less like this</LinkButton>
        </>}
      </div>
    </article>
  );
}

/** A longer job: its steps, whose turn it is, and the press that stops it. The plan is changed by saying so in the chat. */
function JobCard({ c, conv, job }: { c: Controller; conv: Conversation; job: BotJob }) {
  const [busy, save] = useSaving(c);
  const now = jobNow(job);
  return (
    <section class="look-card look-job" aria-label={`Job: ${job.title}`}>
      <div class="look-job-head"><div><h3 class="look-update-title">{job.title}</h3><div class="muted">{jobLine(job)}</div></div>
        <Button size="sm" kind="ghost" label={`Stop: ${job.title}`} disabled={busy} onClick={() => void save("It could not be stopped", async () => { await c.stopBotJob(conv.id, job.id); toast(c, `${botName(conv)} stopped. What it got ready is still here.`); })}>Stop</Button></div>
      <Disclosure title="Steps" defaultOpen={now?.who === "you"}>
        <ol class="look-steps">{job.steps.map((st, i) => {
          const at = st === now;
          return (
            <li key={`${i}:${st.text}`} data-state={st.done ? "done" : at ? st.who : "ahead"} aria-current={at ? "step" : undefined}>
              <span class="look-step-dot" aria-hidden="true">{st.done ? <Icon name="check" size={12} /> : at && st.who === "you" ? <Icon name="hand" size={12} /> : at && st.who === "wait" ? <Icon name="clock" size={12} /> : null}</span>
              <span><span class="look-step-t">{st.text}</span>{st.done && <span class="sr-only"> (done)</span>}{(st.note || at) && <span class="look-step-n">{st.note || turnWords(st)}</span>}</span>
            </li>
          );
        })}</ol>
      </Disclosure>
    </section>
  );
}

const BECAME: Record<BotUpdate["state"], string> = { done: "Done", dropped: "Not needed", later: "Later", new: "" };

/** At the end of a bot's chat: what it brought and is still open, what it is doing about looking now, and what became of the rest. */
export function LookThread({ c, s, conv, locked }: { c: Controller; s: UiState; conv: Conversation; locked?: boolean }) {
  const l = looksOf(conv.botLooks);
  const v = s.botLooks?.byId[conv.id];
  const now = Date.now();
  const looking = !!s.botLooks?.looking.includes(conv.id);
  const waiting = waitingOf(v, now);
  const earlier = (v?.updates ?? []).filter((u) => !waiting.includes(u) && u.showAt <= now).slice(0, 12);
  const words = v?.state ? lookedWords(v.state.last, l) : "";
  const first = !!l && !looking && !waiting.length && !!words && !!v?.state && now - v.state.lastAt < 10 * 60_000 && now - l.startedAt < 10 * 60_000;
  const jobs = (v?.jobs ?? []).filter((j) => j.state === "going");
  if (!looking && !waiting.length && !earlier.length && !first && !jobs.length) return null;
  return (
    <div class="look-thread">
      {earlier.length > 0 && (
        <Disclosure title={`Told you before (${earlier.length})`} class="look-earlier">
          <ul>{earlier.map((u) => <li key={u.id}><span>{u.title}</span><span class="muted">{u.state === "later" ? `Back ${whenText(u.backAt, now)}` : BECAME[u.state]}</span></li>)}</ul>
        </Disclosure>
      )}
      {jobs.map((j) => <JobCard key={j.id} c={c} conv={conv} job={j} />)}
      {waiting.map((u) => (
        <div class="look-said" key={u.id}><BotFace s={s} bot={conv} size="sm" still /><UpdateCard c={c} conv={conv} u={u} locked={locked} /></div>
      ))}
      {looking && <div class="look-said" role="status"><BotFace s={s} bot={conv} size="sm" /><div class="muted">Looking around in {l ? appsWords(l) : "your apps"}…</div></div>}
      {first && <div class="look-said" role="status"><BotFace s={s} bot={conv} size="sm" still /><div>{words}{l && (v?.state?.last === "looked" || v?.state?.last === "not_worth" || v?.state?.last === "nothing_new") ? " I'll keep an eye on it, and come to you when something changes that." : ""}</div></div>}
    </div>
  );
}

// ---------------------------------------------------------------- how it works for you

const HOURS = Array.from({ length: 25 }, (_, h) => h * 60);
const LIMITS: { value: string; label: string }[] = [{ value: "", label: "No limit: whenever it matters" }, ...[1, 2, 3, 5, 10].map((n) => ({ value: String(n), label: n === 1 ? "Once a day" : `${n} times a day` }))];
const CAPS = [0.1, 0.25, 0.5, 1, 2, 5];
type Level = BotLooks["level"] | "ask";

/** Until tomorrow: the start of the next day here; the bot's own hours still hold after it. */
const tomorrow = (now: number) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); };

export function LookSheet({ c, s, conv, onClose, onSettings }: { c: Controller; s: UiState; conv: Conversation; onClose: () => void; onSettings: (tab?: "triggers") => void }) {
  const saved = looksOf(conv.botLooks);
  const offer = c.offerBotLooks();
  const v = s.botLooks;
  const [d, setD] = useState<BotLooks | undefined>(saved ?? looksDraft(conv.botLooks) ?? offer);
  const [level, setLevel] = useState<Level>(saved?.level ?? (conv.botLooks ? "ask" : "prepare"));
  const [say, setSay] = useState("");
  const [busy, save] = useSaving(c);
  const id = useFieldId("look");
  // the models are read after the sheet can open: what may be offered then is what it starts from
  useEffect(() => { if (!d && offer) setD(offer); }, [!!offer]);
  const name = botName(conv);
  const now = Date.now();
  const mine = v?.byId[conv.id]?.state;
  const edit = (p: Partial<BotLooks>) => setD((x) => (x ? { ...x, ...p } : x));
  const same = (a: BotLooks, b: BotLooks) => JSON.stringify([a.level, a.model, a.apps, a.days, a.from, a.to, a.perDay ?? null]) === JSON.stringify([b.level, b.model, b.apps, b.days, b.from, b.to, b.perDay ?? null]);
  const next = d && level !== "ask" ? { ...d, level } : undefined;
  const changed = level === "ask" ? !!saved || !conv.botLooks : !!next && (!saved || !same(saved, next));
  const problem = next && !next.apps.length ? "Choose at least one app." : next && next.from >= next.to ? "The hours end before they start." : next && !next.model ? noModelWords.not_chosen : "";
  const model = v?.models.find((m) => m.key === d?.model);
  const apply = () => save("That could not be saved", async () => {
    if (level === "ask") await c.onlyWhenAsked(conv.id);
    // quiet and what they said are their own presses below, saved at once: a newer copy of them wins over this draft's
    else if (next) await c.saveBotLooks(conv.id, { ...next, ...(saved?.told ? { told: saved.told } : {}), ...(saved?.quiet ? { quiet: saved.quiet } : {}) });
    onClose();
  });
  const quiet = (until: number | null | undefined) => void save("That could not be saved", () => c.quietBot(conv.id, until));
  const off = level === "ask";
  const lastOf = mine?.last;
  const schedules = (conv.botTriggers ?? []).filter((t) => t.kind === "schedule" && t.enabled).length;
  return (
    <Sheet title={`How ${name} works for you`} sub={botByline(conv)} width={480} onClose={onClose}
      footer={<><Button onClick={() => onSettings()}>All settings</Button><span class="look-gap" />{saved && <Button disabled={busy} onClick={() => { void c.lookNow(conv.id); onClose(); }}>Look now</Button>}
        <Button kind="primary" disabled={busy || !changed || !!problem} busy={busy} onClick={() => void apply()}>{off || saved ? "Save" : "Start"}</Button></>}>
      <div class="look-sheet">
        {saved && (
          <div class="look-quiet" role="group" aria-label="Quiet for now">
            {isQuiet(saved, now)
              ? <><span>{lookLine(saved, v?.byId[conv.id], { looking: false, now, offset: offsetNow() })}</span><Button size="sm" disabled={busy} onClick={() => quiet(undefined)}>Look again</Button></>
              : <><span>Quiet for now</span><Button size="sm" disabled={busy} onClick={() => quiet(now + 3_600_000)}>1 hour</Button><Button size="sm" disabled={busy} onClick={() => quiet(tomorrow(now))}>Until tomorrow</Button><Button size="sm" disabled={busy} onClick={() => quiet(null)}>Until I say</Button></>}
          </div>
        )}
        <RadioGroup class="look-levels" label={`What ${name} does by itself`}>
          <Radio name={`${id}-level`} checked={off} onChange={() => setLevel("ask")} label="Only when I ask" sub="It answers you, and runs what you schedule." />
          <Radio name={`${id}-level`} checked={level === "tell"} disabled={!d} onChange={() => setLevel("tell")} label="Looks, and tells me" sub="It says what it found, and leaves the rest to you." />
          <Radio name={`${id}-level`} checked={level === "prepare"} disabled={!d} onChange={() => setLevel("prepare")} label="Looks, and gets things ready" sub="Also drafts, lists and comparisons, kept in its chat until you use them. Sending, paying and changing things still ask you." />
        </RadioGroup>
        {!d && <p class="look-none">{noModelWords.none_known} Looking around needs one with a known price of $6 or less per million tokens in and out together.</p>}
        {d && !off && (
          <>
            <div class="look-field"><span class="lbl" id={`${id}-apps`}>It looks at</span>
              <div class="look-chips" role="group" aria-labelledby={`${id}-apps`}>{LOOK_APPS.map((a) => <Chip key={a} pressed={d.apps.includes(a)} onClick={() => edit({ apps: LOOK_APPS.filter((x) => (x === a ? !d.apps.includes(a) : d.apps.includes(x))) })}>{APP_WORDS[a]}</Chip>)}</div></div>
            <div class="look-hours">
              <Select label="Days" value={d.days} options={[{ value: "weekdays", label: "Weekdays" }, { value: "every", label: "Every day" }]} onChange={(days) => edit({ days })} />
              <Select label="From" value={String(d.from)} options={HOURS.slice(0, 24).map((h) => ({ value: String(h), label: clock(h) }))} onChange={(x) => edit({ from: Number(x) })} />
              <Select label="To" value={String(d.to)} options={HOURS.slice(1).map((h) => ({ value: String(h), label: clock(h) }))} onChange={(x) => edit({ to: Number(x) })} />
            </div>
            {problem && <div role="alert" class="bs-error">{problem}</div>}
          </>
        )}
        <div class="look-quiet"><span>{schedules ? `Runs on ${schedules === 1 ? "a schedule" : `${schedules} schedules`} you set` : "At a set time, too"}</span><Button size="sm" onClick={() => onSettings("triggers")}>{schedules ? "Change" : "Add a schedule"}</Button></div>
        {saved && (
          <div class="look-field"><span class="lbl">What you've told it</span>
            {!!saved.told?.length && <ul class="look-told">{saved.told.map((t) => <li key={t.text}><span>{t.text}</span><IconButton icon="x" size={13} label={`Forget: ${t.text}`} disabled={busy} onClick={() => void save("That could not be saved", () => c.untellBot(conv.id, t.text))} /></li>)}</ul>}
            <form class="look-say" onSubmit={(e) => { e.preventDefault(); if (say.trim()) void save("That could not be saved", async () => { await c.tellBot(conv.id, say); setSay(""); }); }}>
              <input class="inp" aria-label={`Tell ${name} what to look for, or leave out`} placeholder="Only the launch, no lunch plans" maxLength={LOOK_LIMITS.toldText} value={say} onInput={(e) => setSay(e.currentTarget.value)} />
              <Button type="submit" disabled={busy || !say.trim()}>Add</Button>
            </form>
          </div>
        )}
        <Disclosure title="More options" defaultOpen={d?.perDay !== undefined || lastOf === "limit" || lastOf === "no_model"}>
          <div class="look-more">
            {d && !off && <>
              <Select label="It comes to you" value={d.perDay === undefined ? "" : String(d.perDay)} options={LIMITS} onChange={(x) => setD((cur) => { if (!cur) return cur; const { perDay: _was, ...rest } = cur; return x ? { ...rest, perDay: Number(x) } : rest; })} />
              <Select label="Model" value={d.model} hint={modelLine(model)} options={[...(model ? [] : [{ value: d.model, label: "Not available" }]), ...(v?.models ?? []).map((m) => ({ value: m.key, label: m.label }))]} onChange={(m) => edit({ model: m })} />
            </>}
            <div class="look-field">
              <Select label="AI all your bots may use a day" value={String(v?.capUsd ?? 0)} options={[...new Set([...CAPS, v?.capUsd ?? 0])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: n > 0 ? money(n) : "None" }))} onChange={(x) => void save("The limit could not be saved", () => c.setBackgroundCap(Number(x)))}
                hint={v?.usedUsd === undefined ? undefined : `${money(v.usedUsd)} used today${mine?.day === localClock(now, offsetNow()).day && mine.usd > 0 ? `, ${money(mine.usd)} of it by ${name}` : ""}. Mini's other background AI shares it.`} />
            </div>
          </div>
        </Disclosure>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- the Bots page

/** What every bot brought, newest first, above the bots themselves; and the one press that quiets them all. */
export function ForYou({ c, s, bots, onOpen }: { c: Controller; s: UiState; bots: readonly Conversation[]; onOpen: (id: string) => void }) {
  const v = s.botLooks;
  const [busy, save] = useSaving(c);
  const now = Date.now();
  if (!v?.loaded) return null;
  const rows = bots.flatMap((b) => waitingOf(v.byId[b.id], now).map((u) => ({ b, u }))).sort((a, b) => b.u.showAt - a.u.showAt);
  const looking = bots.filter((b) => looksOf(b.botLooks));
  const paused = looking.length > 0 && looking.every((b) => isQuiet(looksOf(b.botLooks)!, now) && looksOf(b.botLooks)!.quiet?.until === null);
  if (!rows.length && !looking.length) return null;
  const day = dayLine(v, localClock(now, offsetNow()).day);
  return (
    <section class="look-foryou" aria-label="For you">
      <div class="look-foryou-head">
        <div><h3 class="look-foryou-t">{rows.length ? "For you" : paused ? "All quiet" : "Nothing needs you"}</h3>{day && <div class="muted">{day}</div>}</div>
        {looking.length > 0 && <Button size="sm" kind="ghost" icon={paused ? "play" : "pause"} disabled={busy} onClick={() => void save("That could not be saved", () => c.quietAllBots(paused ? undefined : null))}>{paused ? "Let them look again" : "Pause all"}</Button>}
      </div>
      {rows.length > 0 && (
        <ul class="look-card">
          {rows.map(({ b, u }) => (
            <li key={u.id} class="look-for">
              <BotFace s={s} bot={b} size="md" />
              <button type="button" class="look-for-open" onClick={() => onOpen(b.id)}><b>{u.title}</b><span>{u.ready ? `${botName(b)} got this ready: ${u.ready.title}` : u.why}</span></button>
              <Button size="sm" kind="primary" label={`Open: ${u.title}`} onClick={() => onOpen(b.id)}>{u.ready ? "Read it" : "Open"}</Button>
              <Button size="sm" kind="ghost" label={`Later: ${u.title}`} disabled={busy} onClick={() => void save("That could not be saved", async () => toast(c, `${botName(b)} will bring it back ${whenText(await c.laterBotUpdate(b.id, u.id))}.`))}>Later</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The header's line and button for a bot: how it stands on looking around, and the sheet that changes it. */
export function LookButton({ s, conv, onOpen }: { s: UiState; conv: Conversation; onOpen: () => void }) {
  if (!s.botLooks?.loaded) return null;
  const l = looksOf(conv.botLooks);
  const line = lookLine(l, s.botLooks.byId[conv.id], { looking: s.botLooks.looking.includes(conv.id), now: Date.now(), offset: offsetNow() });
  return <Button size="sm" kind="ghost" class="look-btn" haspopup="dialog" label={`How ${botName(conv)} works for you. ${line}`} onClick={onOpen}><Icon name={l && !isQuiet(l, Date.now()) ? "eye" : "pause"} size={14} /><span class="look-btn-line">{line}</span></Button>;
}
