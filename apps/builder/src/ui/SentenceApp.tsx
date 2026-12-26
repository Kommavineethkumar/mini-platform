// "From sentence to app" (Labs, Builder setting `labsSentenceApp`, off by default). Left: one sentence, and "What I heard": the
// sentence again with each phrase that made something marked, and each phrase Builder could not make marked with its reason. Right:
// the app as that sentence made it, part by part, with its real running preview under it. Hover or focus a phrase and the parts it
// produced light; hover or focus a part and the words that produced it light. Publish… opens one review sheet: what the app can
// touch, in the install review's own words, and who gets it. Nothing is written, opened or sent until Submit. The logic is in
// core/sentenceApp.ts; the app is made the way "Draft with Agent" makes it.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, ErrorNote, Icon, Pill, Sheet } from "@mini/kit";
import { blueprint } from "../core/blueprints";
import { stoppedLine } from "../core/accessTaken";
import { badFolder, writeAppFolder } from "../core/exportFolder";
import { scaffoldFiles, slugify } from "../core/generate";
import {
  EXAMPLES, audiences, couldNotMake, exportFolder, formApp, litBy, normalizeSentence, phrasesFor, readSentence, segments, touchLines,
  type Ask, type Audience, type Formed, type Part, type PartKind, type Reading,
} from "../core/sentenceApp";
import type { Draft } from "../core/types";
import { canExport, validateDraft } from "../core/validate";
import { zipFiles } from "../core/zip";
import type { FsApi, FsState } from "./Ship";
import { download } from "./useDownload";

const ICON: Record<PartKind, string> = { page: "window", widget: "layers", command: "zap", skill: "wand", schedule: "clock", alert: "bell", bot: "agent", touch: "check", action: "play" };

/** What is lit right now: a phrase (and the parts it made), or a part (and the words that made it). */
type Lit = { phrase: number } | { part: string } | null;

export function SentenceApp({ draft, ask, fs, fsState, onApply, onPublished, onClose, preview, save = download, onTaken }: {
  draft: Draft;
  ask: Ask | null;
  fs: FsApi | null;
  fsState: FsState;
  /** Open the made app in Builder. Resolves false when the project changed under it. */
  onApply: (next: Draft, base: Draft) => Promise<boolean>;
  /** Submit went through: what was done, in one sentence. */
  onPublished: (said: string) => void;
  onClose: () => void;
  /** Builder's live preview for a draft. */
  preview?: (d: Draft) => ComponentChildren;
  /** Hand over a file (the .zip when files cannot be written). */
  save?: (name: string, bytes: Uint8Array) => void;
  /** A Submit found the workspace folder taken back (the host refused a write), so the studio stops offering it. */
  onTaken?: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [formed, setFormed] = useState<Formed | null>(null);
  const [lit, setLit] = useState<Lit>(null);
  const [sheet, setSheet] = useState(false);
  const seq = useRef(0);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus(); }, []);

  const reading = useMemo<Reading | null>(() => (formed ? readSentence(formed.sentence, formed.draft, formed.plan) : null), [formed]);

  const form = async (words: string) => {
    const said = words.trim();
    if (!said || busy) return;
    const mine = ++seq.current;
    setBusy(true); setLit(null); setSheet(false);
    const next = await formApp(said, draft, ask);
    if (seq.current !== mine) return;
    setFormed(next);
    setBusy(false);
  };
  const close = () => { seq.current += 1; onClose(); };

  const litParts = new Set<string>(!reading || !lit ? [] : "phrase" in lit ? (reading.phrases[lit.phrase]?.parts ?? []) : [lit.part]);
  const litPhrases = new Set<number>(!reading || !lit ? [] : "phrase" in lit ? [lit.phrase] : phrasesFor(reading, lit.part));
  const missed = reading ? couldNotMake(reading) : [];
  const edited = !!formed && formed.sentence !== normalizeSentence(text);
  const canPublish = !!formed && !busy && !edited;

  return (
    <section class="sa" aria-label="From sentence to app" onKeyDown={(e) => { if (e.key === "Escape" && !sheet && !e.isComposing && e.keyCode !== 229) close(); }}>
      <div class="sa-say">
        <div class="ph">
          <h2 class="cap-t">From a sentence</h2>
          <span class="grow" />
          <button type="button" class="btn sm" onClick={close}>Use the form instead</button>
        </div>
        <form class="stack" onSubmit={(e) => { e.preventDefault(); void form(text); }}>
          <label class="lbl" for="sa-in">Describe it in one sentence</label>
          <textarea id="sa-in" ref={box} class="inp sa-in" rows={3} maxLength={600} value={text} placeholder={EXAMPLES[0]?.text}
            onInput={(e) => { setText(e.currentTarget.value); setSheet(false); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); void form(text); } }} />
          <fieldset class="row-gap sa-ex">
            <legend class="sr">Examples</legend>
            {EXAMPLES.map((x) => (
              <button key={x.label} type="button" class="btn sm" aria-pressed={text === x.text} disabled={busy}
                onClick={() => { setText(x.text); void form(x.text); }}>{x.label}</button>
            ))}
          </fieldset>
          <div class="row-gap">
            <button type="submit" class="btn primary" disabled={!text.trim() || busy}>{busy ? "Forming…" : "Form it"}</button>
            <button type="button" class="btn" disabled={!canPublish} onClick={() => setSheet(true)}>Publish…</button>
          </div>
          {edited && !busy && <p class="muted small" role="status">Form the edited sentence before publishing.</p>}
          <p class="muted small">{ask ? "Mini's agent picks the blueprint when Agent is installed; otherwise Builder reads the sentence itself." : "Builder reads the sentence itself and starts from one of its blueprints."} Nothing changes in your project until you publish.</p>
        </form>

        <p class="sr" role="status" aria-live="polite">{busy ? "Forming the app" : formed ? `Formed ${formed.draft.name}` : ""}</p>
        {formed && reading && (
          <section class="sa-heard" aria-label="What I heard">
            <h3 class="cap-t">What I heard</h3>
            <p class="sa-sentence">
              {segments(formed.sentence, reading.phrases).map((s, i) => {
                const n = s.phrase;
                const p = n === undefined ? undefined : reading.phrases[n];
                if (n === undefined || !p) return <span key={i}>{s.text}</span>;
                const made = p.parts.length > 0;
                return (
                  <button key={i} type="button" class={`sa-w${made ? "" : " miss"}`} data-lit={litPhrases.has(n) ? "true" : "false"}
                    aria-label={made ? `${p.text}: made ${p.parts.length === 1 ? "one part" : `${p.parts.length} parts`}` : `${p.text}: not made. ${p.missing}`}
                    onMouseEnter={() => setLit({ phrase: n })} onMouseLeave={() => setLit(null)} onFocus={() => setLit({ phrase: n })} onBlur={() => setLit(null)}>
                    {s.text}
                  </button>
                );
              })}
            </p>
            <p class="muted small" data-source={formed.plan.source}>{formed.note} It starts from {blueprint(formed.plan.blueprint).title} because {formed.plan.why}.</p>
            {missed.length > 0 && (
              <div class="sa-miss">
                <h4 class="cap-t">What Builder could not make</h4>
                <ul aria-label="What Builder could not make">
                  {missed.map((p) => <li key={p.start}><b>“{p.text}”</b> <span class="muted">{p.missing}</span></li>)}
                </ul>
              </div>
            )}
          </section>
        )}
      </div>

      <div class="sa-app">
        {formed && reading
          ? <AppParts draft={formed.draft} reading={reading} lit={litParts} title={blueprint(formed.plan.blueprint).title}
              onLight={(id) => setLit(id ? { part: id } : null)} preview={preview} />
          : <p class="muted pad">{busy ? "Forming…" : "Your app forms here as soon as you press Form it."}</p>}
      </div>

      {sheet && canPublish && formed && (
        <ReviewSheet base={draft} formed={formed} fs={fs} fsState={fsState} onApply={onApply} save={save} onTaken={onTaken}
          onDone={(said) => { setSheet(false); onPublished(said); }} onCancel={() => setSheet(false)} />
      )}
    </section>
  );
}

const GROUPS: { title: string; kinds: PartKind[] }[] = [
  { title: "What you see", kinds: ["alert", "page", "widget", "command", "schedule", "skill", "bot"] },
  { title: "What it does", kinds: ["action"] },
  { title: "What it can touch", kinds: ["touch"] },
];

/** The app as the sentence made it, part by part. Parts appear one after another (at once with Reduce Motion). */
function AppParts({ draft, reading, lit, title, onLight, preview }: {
  draft: Draft; reading: Reading; lit: Set<string>; title: string; onLight: (id: string | null) => void; preview?: (d: Draft) => ComponentChildren;
}) {
  const order = new Map(reading.parts.map((p, i) => [p.id, i]));
  const unasked = new Set(reading.unasked);
  // Each part is a button so a keyboard reaches it: focus (or a press) lights the words that made it, as hover does.
  const row = (p: Part) => (
    <li key={p.id} style={{ "--i": order.get(p.id) ?? 0 }} class="sa-li">
      <button type="button" class={`sa-part k-${p.kind}`} data-part={p.id} data-lit={lit.has(p.id) ? "true" : "false"} data-asked={unasked.has(p.id) ? "false" : "true"}
        onMouseEnter={() => onLight(p.id)} onMouseLeave={() => onLight(null)} onFocus={() => onLight(p.id)} onBlur={() => onLight(null)} onClick={() => onLight(p.id)}>
        <span class="ico" aria-hidden="true"><Icon name={ICON[p.kind]} size={13} /></span>
        <span class="txt"><b>{p.label}</b>{p.detail && <span class="muted">{p.detail}</span>}<span class="sr">. {litBy(reading, p.id)}</span></span>
        {unasked.has(p.id) && <span class="muted small sa-from">with {title}</span>}
      </button>
    </li>
  );
  return (
    <section class="sa-win" aria-label="Your app">
      <div class="sa-bar"><Icon name="window" size={13} /><b class="ell">{draft.name}</b><span class="grow" /><span class="muted small num">{draft.version} · not published</span></div>
      <p class="muted small sa-desc">{draft.description}</p>
      {GROUPS.map((g) => {
        const ps = reading.parts.filter((p) => g.kinds.includes(p.kind));
        return ps.length ? (
          <div key={g.title}>
            <h4 class="cap-t">{g.title}</h4>
            <ul class="sa-parts" aria-label={g.title}>{ps.map(row)}</ul>
          </div>
        ) : null;
      })}
      <p class="muted small">Hover a word to see what it made; hover a part to see the words that made it. Parts marked “with {title}” came with the blueprint.</p>
      {preview && (
        <details class="sa-try" open>
          <summary>Try it: running now</summary>
          {preview(draft)}
        </details>
      )}
    </section>
  );
}

/** One review sheet: what it can touch, who gets it, and Submit. Nothing happens before Submit. */
function ReviewSheet({ base, formed, fs, fsState, onApply, save, onDone, onCancel, onTaken }: {
  base: Draft; formed: Formed; fs: FsApi | null; fsState: FsState; onApply: (next: Draft, base: Draft) => Promise<boolean>;
  save: (name: string, bytes: Uint8Array) => void; onDone: (said: string) => void; onCancel: () => void; onTaken?: () => void;
}) {
  const d = formed.draft;
  const writable = fsState === "ready" && !!fs;
  const folder = exportFolder(d);
  const options = audiences(d, { folder: writable ? folder : null });
  const [who, setWho] = useState<Audience>("me");
  const [working, setWorking] = useState(false);
  const [replace, setReplace] = useState(false);
  const [stale, setStale] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A Submit whose write the person's revoke stopped part-way (core/accessTaken.ts): what it left, and that nothing was opened.
  const [stopped, setStopped] = useState<string | null>(null);
  const state = useRef(fsState);
  state.current = fsState;
  const lines = touchLines(d);
  const errors = useMemo(() => validateDraft(d).filter((i) => i.severity === "error"), [d]);
  const ok = canExport(errors) && !badFolder(folder);
  const chosen = options.find((o) => o.id === who) ?? options[0];

  const submit = async () => {
    if (!ok || working || !chosen?.available) return;
    setWorking(true); setError(null); setStopped(null);
    try {
      const files = scaffoldFiles(d);
      let said: string;
      if (writable) {
        const r = await writeAppFolder(fs, folder, files, replace, () => state.current === "taken");
        if (r.status === "exists") { setReplace(true); setWorking(false); return; }
        if (r.status === "stopped") { setStopped(stoppedLine(r)); setReplace(false); setWorking(false); onTaken?.(); return; }
        said = `Wrote ${r.n} files to ${r.folder}/. Next: pnpm install, then build it (see README.md).`;
      } else {
        save(`${slugify(d.name)}.zip`, zipFiles(files, slugify(d.name)));
        said = `Saved ${slugify(d.name)}.zip. Unpack it into the Mini repository's apps/ folder and build it (see README.md).`;
      }
      if (!(await onApply(d, base))) { setStale(said); setWorking(false); return; }
      onDone(`${d.name} is open in Builder, for you only. ${said}`);
    } catch (e) {
      setError((e as Error).message || "Could not publish it.");
      setWorking(false);
    }
  };

  return (
    <Sheet title={`Publish ${d.name} ${d.version}`} sub="One sheet. Nothing is written or sent until you press Submit." onClose={working ? undefined : onCancel} scrim width={520}
      footer={(
        <div class="row-gap">
          <span class="grow" />
          <button type="button" class="btn" disabled={working} onClick={onCancel}>Cancel</button>
          <button type="button" class="btn primary" disabled={!ok || working || !chosen?.available} onClick={() => void submit()}>{working ? "Submitting…" : replace ? "Replace and submit" : "Submit"}</button>
        </div>
      )}>
      <div class="stack sa-sheet">
        <section aria-label="What it can touch">
          <h3 class="cap-t">What it can touch</h3>
          {lines.length === 0 ? <p class="muted">Nothing. It asks for no permissions.</p> : (
            <ul class="rv">
              {lines.map((l) => (
                <li key={l.id}>
                  <Icon name={l.sensitive ? "warn" : "check"} size={13} />
                  <span class="txt">
                    <b>{l.sentence}</b>
                    <span class="muted">{l.reason || "No reason given"}{l.asks ? "" : " · granted without a prompt"}</span>
                  </span>
                  {l.sensitive && <Pill kind="warn">Look closely</Pill>}
                </li>
              ))}
            </ul>
          )}
          <p class="muted small">Mini still asks whoever installs it, in these same words.</p>
        </section>
        <fieldset class="sa-who">
          <legend class="cap-t">Who gets it</legend>
          {options.map((o) => (
            <label key={o.id} class={`sa-opt${o.available ? "" : " off"}`}>
              <input type="radio" name="sa-who" value={o.id} checked={who === o.id} disabled={!o.available || working} onChange={() => setWho(o.id)} />
              <span class="txt"><b>{o.label}</b><span class="muted small">{o.why}</span></span>
            </label>
          ))}
        </fieldset>
        {errors.length > 0 && <Banner class="note" tone="warn" role="status">Fix these in Builder first: {errors.map((e) => e.message).join(" ")}</Banner>}
        {replace && <Banner class="note" tone="warn" role="alert">{folder}/ already has a manifest.json. Press Replace and submit to write over it.</Banner>}
        {stale && <Banner class="note" tone="warn" role="status">{stale} The project you had open changed while this sheet was open, so {d.name} was not opened in Builder. Close the sheet and form it again to open it.</Banner>}
        {stopped && <Banner class="note" tone="warn" role="status" icon="lock" attrs={{ "data-access-stopped": "" }}>{stopped} Nothing was opened in Builder. Submit again to save it as a .zip instead.</Banner>}
        <ErrorNote error={error} />
      </div>
    </Sheet>
  );
}
