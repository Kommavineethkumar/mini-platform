// The launch card's share sheet (Labs, launchCard.ts): the card is ready the moment it opens, worked out from the
// session; a person can rename it, change the pitch and the colour, then Post to Launches. Posting puts it on the
// Launches shelf of this workspace (a room of the workspace, so only people who can open it see it) and the card lifts
// off the sheet, then settles back with the words saying where it went. Nothing here leaves Mini.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, Field, LinkButton, motionLevel, TextArea, useCollabRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import { draftOf, launchCardLab, launchId, launchOf, launchText, LAUNCHES_ROOM, PITCH_MAX, TONE_NAME, TONES, validLaunch, type Draft, type Launch, type Tone } from "./launchCard";
import { LaunchView } from "./LaunchView";
import { LIMITS, recapDay, type Entry, type Item, type Kind, type Person } from "./model";
import { copyText, explain, ME, useRoom } from "./rooms";
import "./launch.css";

/** Creative's own `labsLaunchCard` setting, followed live. */
export function useLaunchCardLab(): boolean {
  const [on, setOn] = useState(() => { try { return launchCardLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (x) => setOn(launchCardLab(x))); } catch { return undefined; } }, []);
  return on;
}

export const LAUNCH_SHEET_TITLE = "Make a launch card";
/** Longer than the lift itself (twice --dur-slow plus --dur-enter): only a missed animation end waits for it. */
const LIFT_SAFETY_MS = 1200;

/** Where the card goes, in words: a team workspace by its name, a personal one on this device. */
export function shelfPlace(scope: { kind: string; label: { workspace: string; project?: string } } | null | undefined): string {
  if (!scope) return "";
  if (scope.kind === "personal") return "This workspace is on this device, so only you will see it.";
  return `Everyone in ${scope.label.project ?? scope.label.workspace} sees it on Creative's Home.`;
}

type Phase = "edit" | "lifting" | "posted";

export function LaunchSheet({ session, title, kind, entries, me, host, hidden = false, day, onClose }: {
  session: string; title: string; kind: Kind; entries: readonly Entry<Item>[]; me: Person;
  /** Whoever hosted the live session, if it ran live: first in the credits. */
  host?: Person | null;
  /** The votes are hidden: the card names no picks yet. */
  hidden?: boolean;
  /** When the session ran (its live start), else now. */
  day: number;
  onClose: () => void;
}) {
  const { room, error: openError } = useRoom<Launch>(LAUNCHES_ROOM, validLaunch);
  const rs = useCollabRoom<Launch, unknown>(room);
  const id = launchId(session);
  const posted = rs.entries.find((e) => e.id === id)?.value;
  // The card is worked out once, as the sheet opens; the session going on behind the sheet does not rewrite what the
  // person is editing.
  const start = useMemo(() => draftOf({ title, kind, entries: [...entries], me: me.id, host, hidden }), []);
  const [draft, setDraft] = useState<Draft>(() => start);
  const [phase, setPhase] = useState<Phase>("edit");
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /** The last post replaced a card that was already on the shelf. */
  const [updated, setUpdated] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // The lift ends on its own animation; this only makes sure the words come even if the frame missed it.
  useEffect(() => {
    if (phase !== "lifting") return;
    const t = setTimeout(() => setPhase((p) => (p === "lifting" ? "posted" : p)), LIFT_SAFETY_MS);
    return () => clearTimeout(t);
  }, [phase]);
  const set = (patch: Partial<Draft>) => { setDraft({ ...draft, ...patch }); setPhase("edit"); setSaid(null); };

  const preview = launchOf(draft, { session, kind, day, by: me, at: 0 });
  const readOnly = !!room && rs.readOnly;
  const place = shelfPlace(room?.scope);

  const post = async () => {
    if (!room || busy || readOnly) return;
    setBusy(true);
    setSaid(null);
    const full = motionLevel() === "full";
    const again = !!posted;
    if (full) setPhase("lifting");
    try {
      await room.update(id, { ...preview, by: posted?.by ?? room.scope.self ?? ME, at: Date.now() });
      if (!alive.current) return;
      setUpdated(again);
      if (!full) setPhase("posted");
      setSaid({ ok: true, text: again ? "The card on the Launches shelf is updated." : "On the Launches shelf." });
    } catch (e) {
      if (!alive.current) return;
      setPhase("edit");
      setSaid({ ok: false, text: `The card could not be posted: ${explain(e)}` });
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const copy = async () => {
    const ok = await copyText(launchText(preview, recapDay(day)), () => alive.current);
    if (alive.current) setSaid({ ok, text: ok ? "Copied as text." : "Could not copy." });
  };

  const done = phase === "posted";
  return (
    <Dialog title={LAUNCH_SHEET_TITLE} sub="A card for this session that credits everyone who took part." class="creative-launch" width={780} onClose={onClose}
      footer={<>
        <span class={`launch-said${said && !said.ok ? " bad" : ""}`} role="status">{said?.text ?? ""}</span>
        <span class="grow" />
        <Button icon="copy" onClick={() => { void copy(); }}>Copy as text</Button>
        {done ? <Button kind="primary" onClick={onClose}>Done</Button>
          : <Button kind="primary" icon="send" busy={busy} disabled={!room || readOnly || busy} onClick={() => { void post(); }}>{posted ? "Update the card" : "Post to Launches"}</Button>}
      </>}>
      <div class="launch-sheet">
        <div class="launch-form">
          {openError && <Banner tone="danger">{openError}</Banner>}
          <Field label="Title" value={draft.title} onInput={(v) => set({ title: v.slice(0, LIMITS.title) })} placeholder={title} />
          <TextArea label="One-line pitch" value={draft.pitch} rows={2} maxLength={PITCH_MAX} onInput={(v) => set({ pitch: v.replace(/\s*\n\s*/g, " ") })}
            hint={`${draft.pitch.length}/${PITCH_MAX}. A line that helps people decide to open it.`} />
          <fieldset class="launch-tones">
            <legend>Colour</legend>
            <div class="launch-swatches" role="radiogroup" aria-label="Colour" onKeyDown={(e) => {
              // One Tab stop for the colours; the arrows move between them and choose, as in any radio group.
              const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
              if (step === 0) return;
              e.preventDefault();
              const next = TONES[(TONES.indexOf(draft.tone) + step + TONES.length) % TONES.length] as Tone;
              set({ tone: next });
              (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-tone="${next}"]`)?.focus();
            }}>
              {TONES.map((t: Tone) => (
                <button key={t} type="button" role="radio" aria-checked={draft.tone === t} tabIndex={draft.tone === t ? 0 : -1} data-tone={t}
                  aria-label={TONE_NAME[t]} title={TONE_NAME[t]} class={`launch-swatch ${kind} tone-${t}`} onClick={() => set({ tone: t })} />
              ))}
            </div>
          </fieldset>
          <section class="launch-credit-list" aria-label="Credits">
            <h4>Credits</h4>
            {draft.credits.length === 0 ? <p class="muted">Nobody has added a card yet.</p> : (
              // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
              <ul aria-label="Credits" tabIndex={0}>
                {draft.credits.map((c) => <li key={c.id}><span class="launch-credit-name">{c.name}</span><span class="muted">{c.role}</span></li>)}
                {draft.more > 0 && <li class="muted">{`And ${draft.more} more`}</li>}
              </ul>
            )}
            <p class="muted launch-credit-note">Worked out from who wrote, voted and reacted. Everyone stays on it.</p>
          </section>
        </div>
        <div class="launch-preview">
          <p class="launch-preview-head">On the Launches shelf</p>
          <div class={`launch-stage ${phase}`} onAnimationEnd={(e) => { if (phase === "lifting" && e.animationName === "creative-launch-lift") setPhase("posted"); }}>
            <LaunchView l={preview} me={me.id} mark={done ? (updated ? "Updated" : "Posted") : undefined} />
          </div>
          <p class="muted launch-where">{readOnly ? <>You can look at this workspace's Launches, but not post to them. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></> : place}</p>
          {hidden && <p class="muted launch-where">The votes are hidden, so the card names no picks yet.</p>}
        </div>
      </div>
    </Dialog>
  );
}
