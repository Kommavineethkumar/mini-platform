// Review and commit (Labs, `labsCommit`), the part under the list: the message, the one button, and what is between this branch and
// the one it is sent to. It holds what is typed itself, so the list is not drawn again with every key.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, formatShortcut, Kbd, Spinner } from "@mini/kit";
import { lazyModule } from "../lazy";
import { basename } from "../paths";
import type { CommitHost, CommitState, Earlier, Going } from "./job";
import { apartOf, asChanged, buttonWord, type Change, commitsWord, FIRST_LINE, heldBy, longFirstLine, tidyMessage } from "./model";
import { suggestMessage } from "./suggest";
import { splitTrouble } from "./trouble";
import { Told } from "./Told";

/** The model's part loads with the first press of it. */
const LazySuggest = lazyModule(() => import("./ModelMessage").then((m) => m.Suggest));

interface Props {
  host: CommitHost;
  s: CommitState;
  chosen: readonly Change[];
  going: readonly Going[];
  unsaved: readonly string[];
  /** Where the box above says what is wrong with the message, when a check said so. */
  broke?: string;
  box: RefObject<HTMLTextAreaElement>;
  /** The press of the button, for the shortcut that works in the whole view. */
  go: { current: () => void };
  onSave(path: string): void;
  onDone(): void;
  /** The line over the button (CheckLine.tsx). */
  children?: ComponentChildren;
}

export function Maker({ host, s, chosen, going, unsaved, broke, box, go: press, onSave, onDone, children }: Props) {
  const { fixing } = s, [text, setText] = useState(host.message());
  const [need, setNeed] = useState(false);
  /** Where the up arrow has got to, and the text it put there: an edit ends it. */
  const [past, setPast] = useState<{ list: Earlier[]; i: number; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  /** A text from the model: whose it is, and what stood there before it, or the text itself when the person wrote on meanwhile. */
  const [told, setTold] = useState<{ by: string; mine: string } | { by: string; waits: string } | null>(null);
  const id = useId(), now = useRef(text), idea = fixing ? "" : suggestMessage(chosen);
  /** The text in the box when the model was asked: only that one is written over. */
  const asked = useRef("");
  now.current = text;
  // A message git suggests, or one of another branch or commit, comes from the job.
  useEffect(() => host.subscribe(() => { const t = host.message(); if (t !== now.current) { setText(t); setPast(null); setTold(null); setNeed(false); } }), [host]);
  const put = (v: string) => { now.current = v; setText(v); setNeed(false); host.setMessage(v); };

  const late = chosen.filter((c) => unsaved.includes(c.path)).map((c) => c.path), half = going.filter((g) => g.picks);
  /** Its parts are counted on disk: with edits on top they would be other ones. */
  const first = half.find((g) => unsaved.includes(g.path))?.path;
  const same = fixing && !chosen.length && tidyMessage(text) === tidyMessage(s.last?.message ?? "");
  const held = first ? `${basename(first)} has edits that are not saved, and only parts of it are ticked. Save it, then look at its parts again.` : fixing ? (same ? "Tick what to add, or change the message." : "") : heldBy(s.changes, chosen.length, s.doing);
  const nothing = !chosen.length && s.doing !== "merge" && !fixing;
  const go = () => {
    if ((s.busy && s.busy !== "putting") || held || nothing) return;
    if (!text.trim()) { setNeed(true); box.current?.focus(); return; }
    setAsking(false); setTold(null); setPast(null);
    void host.commit(going, text).then((made) => { if (made) onDone(); });
  };
  press.current = go;

  const walk = async (by: 1 | -1) => {
    const list = past?.list ?? await host.earlier().catch(() => [] as Earlier[]), i = (past?.i ?? -1) + by;
    if (!past && now.current.trim()) return; // typed meanwhile
    if (i < 0) { setPast(null); put(""); return; }
    const e = list[i];
    if (!e) return;
    put(e.text);
    setPast({ list, i, text: e.text });
    // The rest of a longer message comes a moment later, unless it was changed or passed by then.
    void e.full?.().then((whole) => { if (now.current === e.text && whole !== e.text) { put(whole); setPast((p) => (p?.i === i ? { ...p, text: whole } : p)); } }, () => {});
  };
  const keys = (e: KeyboardEvent) => {
    if (e.isComposing || e.shiftKey || e.altKey) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { if (e.repeat) return; e.preventDefault(); e.stopPropagation(); go(); return; }
    if (e.metaKey || e.ctrlKey) return;
    const walking = past && past.text === text;
    if (e.key === "ArrowUp" && (walking || !text)) { e.preventDefault(); void walk(1); }
    else if (e.key === "ArrowDown" && walking) { e.preventDefault(); void walk(-1); }
  };

  const hint = need && !text.trim() ? "Write what changed and why, in a line or two." : held && (s.changes.length || fixing) ? held
    : late.length ? `${late.length === 1 ? `${basename(late[0] ?? "")} has` : `${late.length} of these files have`} edits that are not saved. A commit takes files as they are on disk, so they are saved first. To leave the edits out, untick the file.` : "";
  const long = longFirstLine(text), working = s.busy === "saving" || s.busy === "committing";
  const aside = told && "waits" in told ? <Button size="sm" kind="ghost" onClick={() => { const { by, waits } = told; setTold({ by, mine: now.current }); put(waits); }}>Use the suggestion</Button>
    : told ? <><span>Written by {told.by}.</span>{told.mine.trim() && <Button size="sm" kind="ghost" onClick={() => { put(told.mine); setTold(null); box.current?.focus(); }}>Put mine back</Button>}</>
    : past && past.text === text ? <span>An earlier message, {past.i + 1} of {past.list.length}</span>
    : long ? <span title={`Most lists of commits show the first ${FIRST_LINE} characters. Put the rest under an empty line.`}>First line {long}, best up to {FIRST_LINE}</span>
    : !text && s.head && !fixing ? <span><Kbd>↑</Kbd> earlier messages</span> : null;
  const secret = asChanged(chosen).filter((c) => c.secret).length;

  return (
    <div class="gc-make">
      {fixing && <div class="gc-send"><span>Adding to the last commit{s.last?.subject ? <>, <b>{s.last.subject}</b></> : ""}</span><Button size="sm" disabled={!!s.busy} onClick={() => { host.fix(false); box.current?.focus(); }}>Cancel</Button></div>}
      {asking && <LazySuggest secret={secret} patch={() => host.patchOf(going)} earlier={async () => (await host.earlier()).map((e) => e.text.split("\n", 1)[0] ?? "")}
        onClose={() => { setAsking(false); box.current?.focus(); }}
        onText={(t, by) => { setAsking(false); setPast(null); if (now.current === asked.current) { setTold({ by, mine: now.current }); put(t); box.current?.focus(); } else setTold({ by, waits: t }); }} />}
      <textarea ref={box} class="inp gc-msg" rows={3} aria-label="Commit message" aria-describedby={[`${id}-a`, hint && id, broke].filter(Boolean).join(" ")} aria-invalid={(need && !text.trim()) || broke ? true : undefined} placeholder={idea ? `What changed, and why. For example: ${idea}` : "What changed, and why"} value={text} readOnly={working}
        onInput={(e) => { const v = e.currentTarget.value; if (told && !("waits" in told) && !v) setTold(null); put(v); }} onKeyDown={keys} />
      <div class="gc-aside"><span id={`${id}-a`} class="gc-aside-l" role="status">{aside}</span>
        {chosen.length > 0 && !asking && <Button size="sm" kind="ghost" icon="wand" disabled={working} onClick={() => { asked.current = now.current; setTold(null); setAsking(true); }}>Suggest a message</Button>}</div>
      {hint && <p id={id} class={`gc-hint${need && !text.trim() ? " need" : ""}`} role="status">{hint}{first && <> <Button size="sm" onClick={() => onSave(first)}>Save it</Button></>}</p>}
      {children}
      <div class="gc-go">
        <Button kind={asking ? undefined : "primary"} disabled={!!s.busy || !!held || nothing} onClick={go}>
          {working ? <><Spinner label="" color="currentColor" /> {s.busy === "saving" ? "Saving…" : "Committing…"}</> : <><span class="gc-go-w">{buttonWord(chosen.length, late.length, s.doing, half.length, fixing)}</span><Kbd silent>{formatShortcut("Mod+Enter")}</Kbd></>}
        </Button>
      </div>
    </div>
  );
}

/** What is only here, or only there. Sending and getting reach another computer, so each is only ever its own press. */
export function Apart({ host, s }: { host: CommitHost; s: CommitState }) {
  if (!s.branch || !s.head || s.doing || s.remote === "none") return null;
  const apart = apartOf(s);
  if (s.busy === "getting") return <div class="gc-send" role="status"><span class="gc-wait"><Spinner label="" /> Looking at what is newer…</span></div>;
  if (!s.upstream) return <div class="gc-send"><span>This branch is only on this computer.</span><Button size="sm" disabled={!!s.busy} onClick={() => void host.send()}>{s.busy === "sending" ? "Sending…" : "Send this branch"}</Button></div>;
  if (!apart) return null;
  // Said once: a send or a get that ran into it says the same words.
  if (apart.kind === "split") return s.said?.trouble?.kind === "split" ? null : <div class="gc-answer"><p><span>{splitTrouble(apart.ahead, apart.behind, s.upstream).text}</span></p><Told trouble={splitTrouble(apart.ahead, apart.behind, s.upstream)} /></div>;
  const n = commitsWord(apart.n);
  return apart.kind === "send"
    ? <div class="gc-send"><span>{n} only on this computer.</span><Button size="sm" disabled={!!s.busy} onClick={() => void host.send()}>{s.busy === "sending" ? "Sending…" : `Send ${n}`}</Button></div>
    : <div class="gc-send"><span>{apart.n.toLocaleString("en-US")} newer {apart.n === 1 ? "commit" : "commits"} to get first.</span><Button size="sm" title={`From ${s.upstream}`} disabled={!!s.busy} onClick={() => void host.get()}>{`Get ${n}`}</Button></div>;
}
