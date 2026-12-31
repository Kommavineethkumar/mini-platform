// The words Voice gets wrong: the offer to remember a correction, above Recent, and the list with a line to add one, under "Words and
// snippets" (words/WordsPage.tsx). In a team's workspace the list there has two parts, the person's own and the ones the team shares, and one of theirs can be shared.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, Icon, IconButton, Skeleton, Toggle, Waiting, SETTLE_SM, personActed, settle, useListMotion } from "@mini/kit";
import { cleanFix, shareProblem, type TeamWord } from "../core/teamWords";
import { FIX_TEXT_MAX, FIXES_MAX, wordKey, type WordFix } from "../core/wordFixes";
import { useKeepFocus } from "@mini/kit/src/keepFocus";
import { TERMS_MAX, withoutTerm, withTerm } from "../words/lexicon";
import type { Say } from "../words/say";
import type { Words } from "../words/useWords";
import type { TeamWords, WordFixes } from "./useWordFixes";

const FAILED = "That could not be saved. Try again.";
const problem = (e: unknown) => (e as Error).message || "That did not go through. Try again.";
/** What is heard and what is written instead, each cut short when there is no room. */
const Pair = ({ from, to }: WordFix) => <><span class="ell" title={from}>{from}</span><Icon name="right" size={12} /><span class="sr-only"> becomes </span><b class="ell" title={to}>{to}</b></>;

/** After the person corrected one name: keep that for next time? Nothing is kept unless they say so. */
export function FixOffer({ fix, onKeep, onClose }: { fix: WordFix; onKeep: (fix: WordFix) => Promise<boolean>; onClose: (said: string) => void }) {
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (box.current && personActed()) settle(box.current, SETTLE_SM); }, []);
  const keep = async () => {
    if (busy) return;
    setBusy(true); setProblem("");
    const done = await onKeep(fix).catch(() => null);
    setBusy(false);
    if (done) onClose(`Voice will write “${fix.to}” from now on. Change this in Voice settings, under Words and snippets.`);
    else setProblem(done === false ? `Voice keeps ${FIXES_MAX} words. Remove one in Voice settings, under Words and snippets.` : FAILED);
  };
  return (
    <section ref={box} class="fix-offer" aria-label="Remember this correction">
      <p role="status">Always write “{fix.to}” when Voice hears “{fix.from}”?</p>
      <div class="btns"><Button size="sm" disabled={busy} onClick={() => void keep()}>Always do this</Button><Button size="sm" kind="ghost" onClick={() => onClose("")}>Not now</Button></div>
      {problem && <p class="fix-problem" role="alert">{problem}</p>}
    </section>
  );
}

interface Row { from: string; to: string; /** Only a spelling: nothing is said about how it is heard. */ term?: true }

/** The person's own words, with a line to add one, and the ones their team shares. */
export function WordFixSettings({ fixes, team: t, taught, find = "", service = "", heard, say }: {
  fixes: WordFixes; /** The words the team shares; left out in a person's own workspace. */ team?: TeamWords;
  /** Names and terms that are only to be spelled their way. */ taught?: Words;
  find?: string;
  /** Who gets a recording to write it down, or "". */ service?: string;
  /** Something just said that is to be written another way; `n` counts, so the same word can come twice. */ heard?: { from: string; n: number };
  /** Where the page says what was done, with its Undo. */ say?: Say;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [was, setWas] = useState<Row | null>(null);
  const [said, setSaid] = useState<{ text: string; undo?: () => Promise<unknown> } | null>(null);
  const [all, setAll] = useState(false);
  const [sharing, setSharing] = useState<WordFix | null>(null);
  const form = useRef<HTMLFormElement>(null), words = useRef<HTMLUListElement>(null);
  const tell: Say = say ?? ((text, undo) => setSaid({ text, ...(undo ? { undo } : {}) }));
  const setMsg = (text: string) => { if (text || !say) setSaid(text ? { text } : null); else setSaid(null); };
  const q = find.trim().toLowerCase();
  const own: Row[] = [...fixes.list, ...(taught?.now.terms ?? []).map((x): Row => ({ from: "", to: x, term: true }))];
  const found = q ? own.filter((r) => `${r.from} ${r.to}`.toLowerCase().includes(q)) : own, rows = all || q ? found : found.slice(0, MANY);
  const keyOf = (r: Row) => (r.term ? `= ${r.to}` : r.from);
  useListMotion(words, rows.map(keyOf));
  const id = useId();
  // Its Share button went when it was shared, so the keyboard goes to what is left in its row.
  const [done, setDone] = useState<WordFix | null>(null);
  useEffect(() => { if (done && (!document.activeElement || document.activeElement === document.body)) form.current?.closest("section")?.querySelector<HTMLElement>(`[data-heard="${CSS.escape(done.from)}"] [data-act="remove"] button`)?.focus(); }, [done]);
  const team = t?.canWrite ? t.team : null;
  // The question names one team: it does not go on over another.
  useLayoutEffect(() => setSharing(null), [t?.team]);
  /** Shared already, by anyone, for this heard word: mine can go again with a new spelling. */
  const canShare = (f: Row) => { const s = t?.list.find((w) => wordKey(w.from) === wordKey(cleanFix(f).from)); return !f.term && !!team && (!s || (s.mine && s.to !== cleanFix(f).to)); };
  const share = (f: WordFix) => { const why = shareProblem(cleanFix(f)); setMsg(why ?? ""); if (!why) setSharing(cleanFix(f)); };
  const focus = (n = 0) => { const el = form.current?.querySelectorAll("input")[n]; el?.focus(); el?.select(); };
  useEffect(() => { if (!heard?.n) return; setWas(null); setFrom(heard.from); setTo(heard.from); setMsg(""); requestAnimationFrame(() => focus(1)); }, [heard?.n]);
  // The row goes with the button that was pressed: the keyboard goes to the one in its place.
  useKeepFocus(words, ({ at }) => { const left = words.current?.querySelectorAll<HTMLElement>("li") ?? []; return left[Math.min(at, left.length - 1)]?.querySelector<HTMLElement>('[data-act="remove"] button') ?? form.current?.querySelector("input"); }, { rows: "li" });
  const putTerm = (term: string) => taught?.change((now) => { const next = withTerm(now.terms, term); return next && { terms: next }; }) ?? Promise.resolve(false);
  const dropTerm = (term: string) => taught?.change((now) => ({ terms: withoutTerm(now.terms, term) })) ?? Promise.resolve(false);
  const stop = () => { setWas(null); setFrom(""); setTo(""); };
  const add = async () => {
    const heardAs = from.trim(), write = to.trim();
    if (!write || (!heardAs && !taught)) return;
    setMsg("");
    const asTerm = !!taught && (!heardAs || heardAs === write);
    try {
      const ok = asTerm ? await putTerm(write) : await (was && !was.term && fixes.replace ? fixes.replace(was.from, { from, to }) : fixes.add({ from, to }));
      if (!ok) { setMsg(heardAs === write ? "Those are the same." : `Voice keeps ${asTerm ? TERMS_MAX : FIXES_MAX} words. Remove one first.`); return; }
      if (was?.term && (!asTerm || wordKey(was.to) !== wordKey(write))) await dropTerm(was.to);
      if (was && !was.term && asTerm) await fixes.remove(was.from);
    } catch { setMsg(FAILED); return; }
    tell(was ? `Changed to “${write}”.` : `Added “${write}”.`); stop();
    focus();
  };
  const remove = async (f: Row) => {
    setMsg("");
    if (!(await (f.term ? dropTerm(f.to) : fixes.remove(f.from)).catch(() => false))) { setMsg(FAILED); return; }
    if (was && keyOf(was) === keyOf(f)) stop();
    tell(`Removed “${f.term ? f.to : f.from}”.`, () => (f.term ? putTerm(f.to) : fixes.add({ from: f.from, to: f.to })));
  };
  const undo = async () => { const back = said?.undo; if (!back) return; try { await back(); setSaid({ text: "Put back." }); } catch { setSaid({ text: FAILED, undo: back }); } };
  const hint = async (on: boolean) => { if (!(await taught?.change(() => ({ hint: on })).catch(() => false))) setMsg(FAILED); };
  return (
    <section class="word-fixes" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>{taught ? "Names and terms" : "Words it gets wrong"}</h3>
      <p class="sub">{taught ? "Voice spells these your way, also when it hears something close." : "When Voice hears one of these, it writes your word instead."} {t ? "Yours are only for you, unless you share one." : "They stay in Mini until you remove them."}</p>
      <form ref={form} class={was ? "changing" : ""} onSubmit={(e) => { e.preventDefault(); void add(); }} onKeyDown={(e) => { if (was && e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); stop(); focus(); } }}>
        <input class="inp" aria-label="When Voice hears" placeholder={taught ? "When it hears (optional)" : "When it hears"} value={from} maxLength={FIX_TEXT_MAX} onInput={(e) => { setFrom(e.currentTarget.value); setMsg(""); }} />
        <Icon name="right" size={12} />
        <input class="inp" aria-label="Write this instead" placeholder="Write this" value={to} maxLength={FIX_TEXT_MAX} onInput={(e) => { setTo(e.currentTarget.value); setMsg(""); }} />
        <Button size="sm" kind={to.trim() ? "primary" : ""} type="submit" disabled={!to.trim() || (!taught && !from.trim())}>{was ? "Save" : "Add"}</Button>
        {was && <Button size="sm" kind="ghost" onClick={() => { stop(); focus(); }}>Cancel</Button>}
      </form>
      <p class="fix-said"><span role="status">{said?.text ?? ""}</span>{said?.undo && <Button size="sm" kind="ghost" icon="undo" onClick={() => void undo()}>Undo</Button>}</p>
      {t && <h4 id={`${id}-own`}>Yours</h4>}
      {rows.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul ref={words} role="list" class="wx-list" aria-labelledby={t ? `${id}-own` : `${id}-h`}>{rows.map((f) => (
          <li key={keyOf(f)} data-flip-key={keyOf(f)} data-heard={f.term ? undefined : cleanFix(f).from}>
            <div class="wx-word">{f.term ? <b class="ell" title={f.to}>{f.to}</b> : <Pair {...f} />}</div>
            {canShare(f) && <Button size="sm" kind="ghost" label={`Share “${f.to}”`} onClick={() => share(f)}>Share</Button>}
            {taught && <IconButton icon="edit" label={`Change “${f.term ? f.to : f.from}”`} onClick={() => { setWas(f); setFrom(f.from); setTo(f.to); setMsg(""); requestAnimationFrame(() => focus(1)); }} />}
            <span data-act="remove"><IconButton icon="x" label={`Remove “${f.term ? f.to : f.from}”`} onClick={() => void remove(f)} /></span>
          </li>
        ))}</ul>
      )}
      <span class="sr-only" role="status">{!q || !own.length ? "" : found.length ? `${found.length} ${found.length === 1 ? "word" : "words"} found` : `None of your words has “${find.trim()}”.`}</span>
      {q && own.length > 0 && !found.length && <p class="sub wx-none">None of your words has “{find.trim()}”.</p>}
      {taught && !own.length && <p class="sub wx-none">None yet. Add the people, products and places you talk about: “Priya Sharma”, “Kubernetes”.</p>}
      {!q && found.length > MANY && <Button size="sm" kind="ghost" icon={all ? "up" : "down"} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${found.length - MANY} more`}</Button>}
      {taught && service && (own.length > 0 || taught.now.hint) && (
        <div class="wx-hint"><div><b id={`${id}-hint`}>Tell {service} these words</b><p class="sub">Your names and terms go to {service} with each recording, so it hears them right the first time. Snippets never go.</p></div><Toggle on={taught.now.hint} label={`Send your names and terms to ${service} with each recording`} onChange={(on) => void hint(on)} /></div>
      )}
      {t && <Shared t={t} own={fixes.list} id={id} />}
      {sharing && team && <ShareWord fix={sharing} name={team.name} noun={team.noun} share={() => team.share(sharing)} onClose={(ok) => { setSharing(null); if (ok) { setDone(sharing); setMsg(team.status() === "offline" ? `“${sharing.to}” goes to everyone in ${team.name} when you are back online.` : `“${sharing.to}” is shared with everyone in ${team.name}.`); } }} />}
    </section>
  );
}

/** How many of the person's own are shown before "Show more". */
const MANY = 12;
const FEW = 8;

/** What the team shares, with who shared each. Every word in it was written by somebody else, and is drawn as text and nothing else. */
function Shared({ t, own, id }: { t: TeamWords; own: readonly WordFix[]; id: string }) {
  const [all, setAll] = useState(false);
  const [msg, setMsg] = useState("");
  const root = useRef<HTMLDivElement>(null), words = useRef<HTMLUListElement>(null);
  const name = t.team?.name, rows = all ? t.list : t.list.slice(0, FEW);
  useListMotion(words, rows.map((w) => w.key), { ready: t.phase === "open" });
  // The row goes with the button that was pressed: the keyboard goes to the one in its place.
  useKeepFocus(root, ({ at }) => { const left = root.current?.querySelectorAll<HTMLElement>("li button") ?? []; return left[Math.min(at, left.length - 1)] ?? root.current?.querySelector<HTMLElement>("h4"); }, { rows: "li" });
  const act = async (run: () => Promise<void>, done: string) => { setMsg(""); try { await run(); setMsg(done); } catch (e) { setMsg(problem(e)); } };
  const row = (w: TeamWord) => {
    const mine = own.some((f) => wordKey(f.from) === wordKey(w.from)), off = t.isOff(w);
    const state = w.waiting ? "Waiting to send" : w.mine ? "" : mine ? "Yours is used for you" : off ? "Off for you" : "";
    return (
      <li key={w.key} data-flip-key={w.key}>
        <div class="fix-words"><div><Pair {...w} /></div><p class="sub">Shared by {w.mine ? "you" : <bdi>{w.by}</bdi>}{state && ` · ${state}`}</p></div>
        {w.mine ? t.canWrite && <Button size="sm" kind="ghost" label={`Stop sharing “${w.to}”`} onClick={() => void act(async () => t.team?.stop(w.key), t.status === "offline" ? `“${w.to}” stops being shared when you are back online.` : `“${w.to}” is no longer shared.`)}>Stop sharing</Button>
          : !mine && <Toggle on={!off} label={`Use “${w.to}” for “${w.from}” when I talk`} onChange={(on) => void act(() => t.setOff(w, !on).catch(() => { throw new Error(FAILED); }), "")} />}
      </li>
    );
  };
  return (
    <div ref={root} class="fix-team">
      <h4 id={`${id}-team`} tabIndex={-1}>{name ? `Shared with ${name}` : "Shared with your team"}</h4>
      {t.phase === "opening" && <Waiting class="fix-wait" aria-label="Loading shared words" role="status"><Skeleton width="48%" height={12} /><Skeleton width="30%" /></Waiting>}
      {t.phase === "failed" && <Banner tone="warn" action={<Button size="sm" onClick={t.retry}>Try again</Button>}>Your team's words could not be opened. Your own still work.</Banner>}
      {t.phase === "open" && (
        <>
          <p class="sub">{t.status === "access-removed" ? `You no longer have access to the words in ${name}.`
            : rows.length === 0 ? "Nothing yet. A name or term that is shared here is written right for everyone."
            : "Voice uses these for everyone here, after your own."}{t.status !== "access-removed" && !t.canWrite && ` To share one, ask someone who manages the ${t.team?.noun}.`}</p>
          {t.status === "offline" && <p class="sub" role="status">You are offline. This is what was here last.</p>}
        </>
      )}
      {rows.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul ref={words} role="list" aria-labelledby={`${id}-team`}>{rows.map(row)}</ul>
      )}
      {t.list.length > FEW && <Button size="sm" kind="ghost" icon={all ? "up" : "down"} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${t.list.length - FEW} more`}</Button>}
      <p class="fix-said" role="status">{msg}</p>
    </div>
  );
}

/** The two words exactly as they go, and where. Nothing has left this device before Share. */
function ShareWord({ fix, name, noun, share, onClose }: { fix: WordFix; name: string; noun: string; share: () => Promise<void>; onClose: (done: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try { await share(); } catch (e) { setErr(problem(e)); setBusy(false); return; }
    onClose(true);
  };
  return (
    <Dialog width={420} title={`Share with everyone in ${name}?`} onClose={() => onClose(false)}
      footer={<><Button onClick={() => onClose(false)}>Cancel</Button><Button kind="primary" disabled={busy} busy={busy} onClick={() => void go()}>Share with the {noun}</Button></>}>
      <dl class="fix-share"><dt>When Voice hears</dt><dd>{fix.from}</dd><dt>it writes</dt><dd><b>{fix.to}</b></dd></dl>
      <p class="fix-share-note">This is all that goes, with your name. You can stop sharing it at any time.</p>
      {err && <Banner tone="danger">{err}</Banner>}
    </Dialog>
  );
}
