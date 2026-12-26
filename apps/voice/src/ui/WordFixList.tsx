// "Words it gets wrong": the offer to remember a correction, above Recent, and the list with a line to add one, in Settings. In a team's
// workspace the list there has two parts, the person's own and the ones the team shares, and one of theirs can be shared.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, Icon, IconButton, Skeleton, Toggle, Waiting, SETTLE_SM, personActed, settle, useListMotion } from "@mini/kit";
import { cleanFix, shareProblem, type TeamWord } from "../core/teamWords";
import { FIX_TEXT_MAX, FIXES_MAX, wordKey, type WordFix } from "../core/wordFixes";
import { useKeepFocus } from "@mini/kit/src/keepFocus";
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
    if (done) onClose(`Voice will write “${fix.to}” from now on. Change this in Voice settings.`);
    else setProblem(done === false ? `Voice keeps ${FIXES_MAX} words. Remove one in Voice settings first.` : FAILED);
  };
  return (
    <section ref={box} class="fix-offer" aria-label="Remember this correction">
      <p role="status">Always write “{fix.to}” when Voice hears “{fix.from}”?</p>
      <div class="btns"><Button size="sm" disabled={busy} onClick={() => void keep()}>Always do this</Button><Button size="sm" kind="ghost" onClick={() => onClose("")}>Not now</Button></div>
      {problem && <p class="fix-problem" role="alert">{problem}</p>}
    </section>
  );
}

export function WordFixSettings({ fixes, team: t }: { fixes: WordFixes; /** The words the team shares; left out in a person's own workspace. */ team?: TeamWords }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState("");
  const [sharing, setSharing] = useState<WordFix | null>(null);
  const form = useRef<HTMLFormElement>(null), words = useRef<HTMLUListElement>(null);
  useListMotion(words, fixes.list.map((f) => f.from));
  const id = useId();
  // Its Share button went when it was shared, so the keyboard goes to what is left in its row.
  const [done, setDone] = useState<WordFix | null>(null);
  useEffect(() => { if (done && (!document.activeElement || document.activeElement === document.body)) form.current?.closest("section")?.querySelector<HTMLElement>(`[data-heard="${CSS.escape(done.from)}"] button`)?.focus(); }, [done]);
  const team = t?.canWrite ? t.team : null;
  // The question names one team: it does not go on over another.
  useLayoutEffect(() => setSharing(null), [t?.team]);
  /** Shared already, by anyone, for this heard word: mine can go again with a new spelling. */
  const canShare = (f: WordFix) => { const s = t?.list.find((w) => wordKey(w.from) === wordKey(cleanFix(f).from)); return !!team && (!s || (s.mine && s.to !== cleanFix(f).to)); };
  const share = (f: WordFix) => { const why = shareProblem(cleanFix(f)); setMsg(why ?? ""); if (!why) setSharing(cleanFix(f)); };
  const focus = () => form.current?.querySelector("input")?.focus();
  const add = async () => {
    if (!from.trim() || !to.trim()) return;
    setMsg("");
    const done = await fixes.add({ from, to }).catch(() => null);
    if (!done) { setMsg(done === null ? FAILED : from.trim() === to.trim() ? "Those are the same." : `Voice keeps ${FIXES_MAX} words. Remove one first.`); return; }
    setMsg(`Added “${to.trim()}”.`); setFrom(""); setTo("");
    focus();
  };
  const remove = async (f: WordFix) => {
    setMsg("");
    if (!(await fixes.remove(f.from).catch(() => false))) { setMsg(FAILED); return; }
    // What was removed waits in the boxes: Add puts it back, or it can be corrected first.
    setFrom(f.from); setTo(f.to);
    setMsg(`Removed “${f.from}”. Press Add to put it back.`);
    focus();
  };
  return (
    <section class="word-fixes" aria-labelledby={`${id}-h`}>
      <h4 id={`${id}-h`}>Words it gets wrong</h4>
      <p class="sub">When Voice hears one of these, it writes your word instead. {t ? "Yours are only for you, unless you share one." : "They stay in Mini until you remove them."}</p>
      {t && <h5 id={`${id}-own`}>Yours</h5>}
      {fixes.list.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul ref={words} role="list" aria-labelledby={t ? `${id}-own` : undefined}>{fixes.list.map((f) => (
          <li key={f.from} data-flip-key={f.from} data-heard={cleanFix(f).from}><Pair {...f} />{canShare(f) && <Button size="sm" kind="ghost" label={`Share “${f.to}”`} onClick={() => share(f)}>Share</Button>}<IconButton icon="x" label={`Remove “${f.from}”`} onClick={() => void remove(f)} /></li>
        ))}</ul>
      )}
      <form ref={form} onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input class="inp" aria-label="When Voice hears" placeholder="When it hears" value={from} maxLength={FIX_TEXT_MAX} onInput={(e) => { setFrom(e.currentTarget.value); setMsg(""); }} />
        <input class="inp" aria-label="Write this instead" placeholder="Write this" value={to} maxLength={FIX_TEXT_MAX} onInput={(e) => { setTo(e.currentTarget.value); setMsg(""); }} />
        <Button size="sm" type="submit" disabled={!from.trim() || !to.trim()}>Add</Button>
      </form>
      <p class="fix-said" role="status">{msg}</p>
      {t && <Shared t={t} own={fixes.list} id={id} />}
      {sharing && team && <ShareWord fix={sharing} name={team.name} noun={team.noun} share={() => team.share(sharing)} onClose={(ok) => { setSharing(null); if (ok) { setDone(sharing); setMsg(team.status() === "offline" ? `“${sharing.to}” goes to everyone in ${team.name} when you are back online.` : `“${sharing.to}” is shared with everyone in ${team.name}.`); } }} />}
    </section>
  );
}

const FEW = 8;

/** What the team shares, with who shared each. Every word in it was written by somebody else, and is drawn as text and nothing else. */
function Shared({ t, own, id }: { t: TeamWords; own: readonly WordFix[]; id: string }) {
  const [all, setAll] = useState(false);
  const [msg, setMsg] = useState("");
  const root = useRef<HTMLDivElement>(null), words = useRef<HTMLUListElement>(null);
  const name = t.team?.name, rows = all ? t.list : t.list.slice(0, FEW);
  useListMotion(words, rows.map((w) => w.key), { ready: t.phase === "open" });
  // The row goes with the button that was pressed: the keyboard goes to the one in its place.
  useKeepFocus(root, ({ at }) => { const left = root.current?.querySelectorAll<HTMLElement>("li button") ?? []; return left[Math.min(at, left.length - 1)] ?? root.current?.querySelector<HTMLElement>("h5"); }, { rows: "li" });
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
      <h5 id={`${id}-team`} tabIndex={-1}>{name ? `Shared with ${name}` : "Shared with your team"}</h5>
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
