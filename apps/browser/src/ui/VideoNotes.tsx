// Notes on a video (Labs, `labsVideoNotes`; docs/design/video-notes.md): the panel beside the page, or under it in a narrow pane. One
// box and a list, a quiet row for the video, and the way to Notes. What a page says (its title, its captions) is drawn as text.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, IconButton, MenuItem, MenuSep, Select } from "@mini/kit";
import { clock } from "../core/player";
import type { Tab } from "../core/types";
import { hostOf } from "../core/url";
import { BACK_S, NOTE_MAX, SPEEDS, noteAt, notesFor, ownPage, fileOf, type VideoNote, type VideoPage } from "../core/videoNotes";
import {
  addPicture, addQuote, changeNote, chooseVideo, copyNotes, dropPicture, dropQuote, goTo, keepDraft, loadPicture, playOrPause, putInNotes, removeNotes, setPauseToWrite, setSpeed, skip, stepLoop, videoDrafts, videoIndex, videoPages, videoPictures, videoSending, videoViews, writeDraft,
  type VideoView,
} from "../videoNotes";
import { closeVideoNotes } from "../videoNotesGate";
import { Popup } from "./common";
import "./VideoNotes.css";

/** With nothing found this long after the panel opened, it says so. */
const LOOK_MS = 4000;

export function VideoNotes({ tab, onLeave, onOpen }: { tab: Tab; onLeave(): void; onOpen(url: string): void }) {
  const v = videoViews.value[tab.id], page = v ? videoPages.value[v.k] : undefined, box = useRef<HTMLTextAreaElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [others, setOthers] = useState(false), [late, setLate] = useState(false);
  const ready = !!page && !!(v?.now ?? v?.last);
  useEffect(() => { const t = setTimeout(() => setLate(true), LOOK_MS); return () => clearTimeout(t); }, [v?.k]);
  useEffect(() => { if (ready && !others) box.current?.focus(); }, [ready, others]);
  const close = () => { closeVideoNotes(tab.id); onLeave(); };
  const it = v?.now ?? v?.last ?? null;
  const notes = v && page ? notesFor(page.notes, it && { src: fileOf(it.src), len: it.len }, v.list.map((x) => ({ src: fileOf(x.src), len: x.len }))) : [];
  const rows = videoIndex.value.pages.filter((r) => r.k !== v?.k);
  return (
    <aside class="vn" aria-label="Notes on this video" data-mini-region="video-notes" data-mini-region-label="Notes on this video"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !menu && !videoDrafts.peek()[tab.id]) { e.preventDefault(); e.stopPropagation(); if (others) setOthers(false); else close(); } }}>
      <div class="vn-head">
        {others && <IconButton icon="left" label="Back to this video" onClick={() => setOthers(false)} />}
        <h2>{others ? "Other videos" : "Notes"}</h2>
        {!others && (ready || rows.length > 0) && <IconButton icon="more" label="More for these notes" haspopup="menu" active={!!menu} onClick={(e) => { const r = (e.currentTarget as Element).getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 250, y: r.bottom + 4 }); }} />}
        <IconButton icon="x" label="Close notes" onClick={close} />
      </div>
      {others ? <ul class="vn-others">{rows.map((r) => (
        <li key={r.k}><button type="button" class="vn-other" onClick={() => { setOthers(false); onOpen(r.url); }}><span>{r.title || hostOf(r.url)}</span><span class="vn-dim">{hostOf(r.url)} · {r.n === 1 ? "1 note" : `${r.n} notes`}</span></button></li>
      ))}</ul>
        : ready && v && page ? <Video v={v} page={page} notes={notes} box={box} />
          : v?.frame ? <Framed frame={v.frame} onOpen={onOpen} />
            : <p class="vn-none" role="status">{late ? "There's no video longer than three minutes on this page now. If it hasn't loaded yet, play it." : "Looking for the video…"}</p>}
      {menu && <Popup label="More for these notes" x={menu.x} y={menu.y} width={250} onClose={() => setMenu(null)}>
        {ready && <MenuItem icon="pause" check={videoIndex.value.pause === true} onClick={() => { setMenu(null); void setPauseToWrite(!videoIndex.peek().pause); }}>Pause the video while I write</MenuItem>}
        {notes.length > 0 && v && <MenuItem icon="copy" onClick={() => { setMenu(null); void copyNotes(v.k); }}>Copy these notes</MenuItem>}
        {rows.length > 0 && <MenuItem icon="list" onClick={() => { setMenu(null); setOthers(true); }}>Other videos with notes…</MenuItem>}
        {notes.length > 0 && v && <><MenuSep /><MenuItem icon="trash" danger onClick={() => { setMenu(null); void removeNotes(v.k, notes.map((n) => n.id)); }}>{notes.length === 1 ? "Delete this note" : `Delete these ${notes.length} notes`}</MenuItem></>}
      </Popup>}
    </aside>
  );
}

/** A video that plays in a frame from another site: what works, and the way to where it does. */
function Framed({ frame, onOpen }: { frame: string; onOpen(url: string): void }) {
  const own = ownPage(frame), host = hostOf(own ?? frame);
  return (
    <div class="vn-none">
      <p>This video plays inside a part of the page that belongs to {host}. Mini can't see its time there, so notes, speed and repeat don't work here.</p>
      {own ? <><p>They do on the video's own page.</p><Button kind="primary" size="sm" onClick={() => onOpen(own)}>Open it on {host}</Button></> : <p>If the video has a page of its own, open that.</p>}
    </div>
  );
}

function Video({ v, page, notes, box }: { v: VideoView; page: VideoPage; notes: VideoNote[]; box: RefObject<HTMLTextAreaElement> }) {
  const it = v.now ?? v.last, d = videoDrafts.value[v.tabId], fresh = notes.length ? page.notes.filter((n) => !n.sent).length : 0;
  const here = v.now && noteAt(notes, v.now.at), sending = videoSending.value === v.k;
  if (!it) return null;
  const has = !!d && (!!d.text.trim() || !!d.quote || !!d.picture);
  const refocus = () => box.current?.focus();
  return <>
    {v.list.length > 1 && <div class="vn-which"><ChipGroup label="Which video">{v.list.map((x, i) => <Chip key={x.n} size="sm" pressed={x.n === it.n} onClick={() => chooseVideo(v.tabId, x.n)}>{`Video ${i + 1}, ${clock(x.len)}`}</Chip>)}</ChipGroup></div>}
    <div class="vn-write" data-on={d ? "" : undefined}>
      {d?.at !== undefined && <span class="vn-stamp num">{clock(d.at)}</span>}
      <textarea ref={box} rows={2} maxLength={NOTE_MAX} aria-label="Write a note" placeholder={notes.length ? "Write a note" : "Write a note. It keeps the time."} value={d?.text ?? ""}
        onInput={(e) => writeDraft(v.tabId, e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) void keepDraft(v.tabId); } }} />
      {d?.quote && <div class="vn-part"><q>{d.quote}</q><IconButton icon="x" size={13} label="Leave out the quote" onClick={() => { dropQuote(v.tabId); refocus(); }} /></div>}
      {d?.picture && <div class="vn-part"><img src={d.picture} alt="The video at this moment" /><IconButton icon="x" size={13} label="Leave out the picture" onClick={() => { dropPicture(v.tabId); refocus(); }} /></div>}
      <div class="vn-row">
        {!d?.picture && <Button size="sm" kind="ghost" icon="image" title="Keep a picture of the video at this moment" disabled={!v.now} onClick={() => void addPicture(v.tabId).then(refocus)}>Picture</Button>}
        {v.said && !d?.quote && <Button size="sm" kind="ghost" icon="chat" title="Add the sentence from the video's captions" disabled={!v.now} onClick={() => void addQuote(v.tabId).then(refocus)}>What was said</Button>}
        <span class="vn-gap" />
        {has && <Button size="sm" kind="primary" busy={!!d?.busy} onClick={() => void keepDraft(v.tabId).then(refocus)}>Save</Button>}
      </div>
    </div>
    <Line v={v} notes={notes} len={it.len} at={it.at} />
    {notes.length > 0 ? <ol class="vn-list">{notes.map((n) => <Note key={n.id} n={n} v={v} here={n.id === here} />)}</ol>
      : <p class="vn-none">{v.private ? "Notes in a private tab go when you close it." : "Your notes stay on this device and are here when you come back."}</p>}
    <div class="vn-foot">
      {/* Above the row, so the button for the next press stays where the first one was. */}
      {!v.now && <p class="vn-dim" role="status">Something shorter is playing there now, maybe an advert. Your video's controls come back with it.</p>}
      {v.loop && <p class="vn-dim" role="status">{v.loop.b === undefined ? `From ${clock(v.loop.a)}. Press again where the part ends.` : `Repeating ${clock(v.loop.a)} to ${clock(v.loop.b)}`}</p>}
      <div class="vn-row vn-quiet">
        <IconButton icon={v.now?.on ? "pause" : "play"} label={v.now?.on ? "Pause" : "Play"} disabled={!v.now} onClick={() => void playOrPause(v.tabId)} />
        <Button size="sm" kind="ghost" icon="rotate-left" label={`Back ${BACK_S} seconds`} title={`Back ${BACK_S} seconds`} disabled={!v.now} onClick={() => void skip(v.tabId, -BACK_S)}>{BACK_S} s</Button>
        <Select ariaLabel="Speed" value={String(speedNow(it.rate))} options={speeds(it.rate)} disabled={!v.now} onChange={(r) => void setSpeed(v.tabId, Number(r))} width={66} />
        <Button size="sm" kind="ghost" icon="sync" disabled={!v.now} pressed={v.loop ? true : undefined} title={loopHelp(v.loop)} onClick={() => void stepLoop(v.tabId)}>{loopWords(v.loop)}</Button>
      </div>
      {!v.private && page.notes.length > 0 && <Button size="sm" icon="note" busy={sending} onClick={() => void putInNotes(v.k)}>{!page.noteId ? "Put in Notes" : fresh ? `Add ${fresh} new to Notes` : "Open in Notes"}</Button>}
    </div>
  </>;
}
const speedNow = (r: number) => Math.round(r * 100) / 100;
const speeds = (rate: number) => [...new Set([...SPEEDS, speedNow(rate)])].sort((a, b) => a - b).map((r) => ({ value: String(r), label: `${r}×` }));
const loopWords = (l: VideoView["loop"]) => (!l ? "Repeat a part" : l.b === undefined ? "End it here" : "Stop repeating");
const loopHelp = (l: VideoView["loop"]) => (!l ? "Press where the part begins, then where it ends" : undefined);

/** Where the video is, where the notes are, and the part that repeats. Only to look at: the list says the same in words. */
function Line({ v, notes, len, at }: { v: VideoView; notes: readonly VideoNote[]; len: number; at: number }) {
  const pct = (s: number) => `${Math.min(100, (s / len) * 100)}%`;
  return (
    <div class="vn-line" aria-hidden="true">
      <span class="vn-gone" style={{ transform: `scaleX(${Math.min(1, at / len)})` }} />
      {v.loop?.b !== undefined && <span class="vn-loop" style={{ left: pct(v.loop.a), width: pct(v.loop.b - v.loop.a) }} />}
      {notes.map((n) => <i key={n.id} style={{ left: pct(n.at) }} />)}
    </div>
  );
}

function Note({ n, v, here }: { n: VideoNote; v: VideoView; here: boolean }) {
  const [text, setText] = useState<string | null>(null), field = useRef<HTMLTextAreaElement>(null), row = useRef<HTMLLIElement>(null);
  const picture = n.picture ? videoPictures.value[n.id] : undefined;
  useEffect(() => { if (n.picture && !picture) void loadPicture(n.id); }, [n.id, n.picture]);
  useEffect(() => { if (text !== null) { field.current?.focus(); field.current?.setSelectionRange(text.length, text.length); } }, [text !== null]);
  const done = async (save: boolean) => {
    if (save && text !== null && text !== n.text && !(await changeNote(v.k, n.id, text))) return;
    setText(null);
    requestAnimationFrame(() => row.current?.querySelector<HTMLElement>(".vn-time")?.focus());
  };
  return (
    <li ref={row} aria-current={here ? "true" : undefined}>
      <button type="button" class="vn-time num" aria-label={`Go to ${clock(n.at)}`} title={`Go to ${clock(n.at)}`} onClick={() => void goTo(v.tabId, n)}>{clock(n.at)}</button>
      <div class="vn-body">
        {text === null ? n.text && <p>{n.text}</p> : <>
          <textarea ref={field} class="inp" rows={3} maxLength={NOTE_MAX} aria-label={`Change the note at ${clock(n.at)}`} value={text} onInput={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void done(true); } else if (e.key === "Escape") { e.preventDefault(); void done(false); }
            }} />
          <div class="vn-row"><Button size="sm" onClick={() => void done(true)}>Save</Button><Button size="sm" kind="ghost" onClick={() => void done(false)}>Cancel</Button></div>
        </>}
        {n.quote && <q>{n.quote}</q>}
        {picture && <img src={picture} alt={`The video near ${clock(n.at)}`} loading="lazy" />}
      </div>
      {text === null && <div class="vn-acts">
        <IconButton icon="edit" size={13} label={`${n.text ? "Change" : "Add words to"} the note at ${clock(n.at)}`} onClick={() => setText(n.text)} />
        <IconButton icon="trash" size={13} label={`Delete the note at ${clock(n.at)}`} onClick={() => void removeNotes(v.k, [n.id])} />
      </div>}
    </li>
  );
}
