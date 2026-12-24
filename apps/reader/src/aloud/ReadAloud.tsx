// Read aloud (Labs), fetched the first time it starts: the bar that holds it, and the mark on the words being spoken. The bar
// owns the voice (speaker.ts): it starts as the bar mounts and is silenced as the bar goes, whatever took it away.
//
// A view that is hidden goes on reading, since listening while doing something else is what it is for. It ends when the shell
// lets the view go. Nothing here announces what is spoken: a screen reader would talk over the voice.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Popover, Segmented, Select, useExit } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { UnitBox } from "../labs/passage";
import type { ModelPage } from "../reading/model";
import type { DocState, ReaderSession } from "../session";
import type { PageScrollerHandle } from "../view/PageScroller";
import type { DrawnPage } from "../view/PageView";
import { engineOf } from "./engine";
import { LINE, linesInFlow, linesOnPage } from "./marks";
import type { Passage } from "./passages";
import { keepPrefs, readPrefs, type AloudPrefs } from "./prefs";
import { AloudSpeaker, RATES } from "./speaker";
import type { AloudApi, Run } from "./useReadAloud";
import { useKeepUp } from "./useKeepUp";
import { languageName, primary } from "./voices";

interface MarkProps { page: Pick<ModelPage, "blocks"> | undefined; at: Passage; onPlaced(): void }

/** The words being spoken, over their drawn page. */
export function SpokenOnPage({ drawn, page, at, onPlaced }: MarkProps & { drawn: DrawnPage }) {
  const [lines, setLines] = useState<UnitBox[]>([]);
  const { text } = drawn;
  useLayoutEffect(() => { setLines(linesOnPage(drawn, page, at)); }, [text, page, at]);
  useLayoutEffect(onPlaced, [lines]);
  return <div class="aloud-marks" aria-hidden="true">{lines.map((l, i) => <i key={i} class={LINE} style={{ left: `${l.x * 100}%`, top: `${l.y * 100}%`, width: `${l.w * 100}%`, height: `${l.h * 100}%` }} />)}</div>;
}

/** The same in the reading view: laid over the article, which itself is not touched, so a selection in it stays. */
export function SpokenInFlow({ stage, page, at, onPlaced }: MarkProps & { stage: { current: HTMLElement | null } }) {
  const [lines, setLines] = useState<UnitBox[]>([]);
  useLayoutEffect(() => {
    const el = stage.current, article = el?.querySelector(".reflow");
    if (!el || !article) return;
    const measure = () => setLines(linesInFlow(el, page, at));
    measure();
    const size = new ResizeObserver(measure);
    size.observe(article);
    return () => size.disconnect();
  }, [page, at]);
  useLayoutEffect(onPlaced, [lines]);
  return <div class="aloud-marks in-flow" aria-hidden="true">{lines.map((l, i) => <i key={i} class={LINE} style={{ left: `${l.x}px`, top: `${l.y}px`, width: `${l.w}px`, height: `${l.h}px` }} />)}</div>;
}

export interface ReadAloudProps {
  api: AloudApi;
  run: Run;
  session: ReaderSession;
  s: DocState;
  stage: { current: HTMLElement | null };
  pages: { current: PageScrollerHandle | null };
  view: "page" | "reflow";
  layout: string;
  observe(page: number): void;
  tell(text: string): void;
}

const person = () => (typeof navigator === "undefined" ? "en" : navigator.language || "en");
/** The language the PDF names for itself, when it does and says so soon. */
async function namedLanguage(session: ReaderSession): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), 500); });
  const read = (async () => (await session.doc?.getMetadata?.())?.info?.Language)().catch(() => undefined);
  try { return await Promise.race([read, late]); } finally { clearTimeout(timer); }
}

export function ReadAloud({ api, run, session, s, stage, pages, view, layout, observe, tell }: ReadAloudProps) {
  const speaker = useRef<AloudSpeaker | null>(null), prefs = useRef<AloudPrefs>({ rate: 1, voices: {} });
  const [, paint] = useState(0);
  const root = useRef<HTMLElement>(null), options = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useExit(root);

  useEffect(() => {
    let over = false, sp: AloudSpeaker | null = null;
    const ours = () => session.state.generation === run.generation && session.state.status === "ready";
    const silence = () => { over = true; sp?.dispose(); };
    // Heard from the session itself, before the view has drawn again: not a word after the PDF is gone.
    const offSession = session.subscribe(() => { if (!ours()) silence(); });
    void Promise.all([readPrefs(), namedLanguage(session)]).then(([kept, named]) => {
      if (over || !ours()) return;
      prefs.current = kept;
      sp = speaker.current = new AloudSpeaker({
        engine: engineOf(window), from: run, named, person: person(), rate: kept.rate, kept: (lang) => prefs.current.voices[primary(lang)],
        source: () => {
          const st = session.state;
          return ours() ? { model: st.model ?? st.preview, pages: st.pages, textless: st.textless, failed: st.textFailed } : { model: null, pages: run.page, textless: false };
        },
      });
      sp.subscribe(() => {
        const now = speaker.current?.state;
        if (!now || over) return;
        if (now.phase === "ended") { tell("That was the end of the PDF."); api.stop(); return; }
        api.show(now.at);
        paint((n) => n + 1);
      });
      sp.start();
    });
    window.addEventListener("pagehide", silence);
    let offLife: unknown;
    try { offLife = mini.on("lifecycle", ({ state }) => { if (state === "discarding") { silence(); api.stop(); } }); } catch { /* an older shell */ }
    return () => {
      silence();
      speaker.current = null;
      offSession();
      window.removeEventListener("pagehide", silence);
      if (typeof offLife === "function") offLife();
    };
  }, []);
  useEffect(() => { speaker.current?.poke(); }, [s.model, s.preview, s.textless]);
  // Opened from the More menu, which hands the keyboard back to its button: the next press is most often Pause.
  useEffect(() => { root.current?.querySelector<HTMLElement>("[data-play]")?.focus({ preventScroll: true }); }, []);

  // The bar grows with a message or the way back. Notices, and a panel over a narrow pane, stand clear of it as it is now.
  useLayoutEffect(() => {
    const el = root.current, reader = el?.closest<HTMLElement>(".reader");
    if (!el || !reader) return;
    const measure = () => { if (el.offsetHeight > 0) reader.style.setProperty("--aloud-bar-h", `${el.offsetHeight}px`); };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    return () => { size.disconnect(); reader.style.removeProperty("--aloud-bar-h"); };
  }, []);

  const now = speaker.current?.state, at = now?.at ?? null, phase = now?.phase ?? "waiting";
  const keep = useKeepUp({ at, stage, pages, view, observe, layout, jumps: session.gotoSeq, page: () => session.state.page });
  api.placed.current = keep.placed;
  api.quiet.current = phase === "speaking" && !keep.away;
  useEffect(() => () => { api.placed.current = null; api.quiet.current = false; }, []);

  const stop = () => { api.stop(); stage.current?.focus({ preventScroll: true }); };
  const reading = phase === "speaking" || phase === "waiting";
  const label = (page: number) => (s.model ?? s.preview)?.pages[page - 1]?.label || String(page);
  const line = now?.problem || now?.note || (phase !== "waiting" ? "" : s.model || s.preview || s.textless ? "Getting ready…" : `Reading the text… ${s.extracted} of ${s.pages} pages`);
  const voices = menu ? speaker.current?.voices() ?? [] : [];
  const savePrefs = (next: AloudPrefs) => { prefs.current = next; keepPrefs(next); };
  const closeMenu = () => { setMenu(null); options.current?.focus({ preventScroll: true }); };
  const openMenu = () => {
    const b = options.current?.getBoundingClientRect();
    if (b) setMenu(menu ? null : { x: Math.max(8, Math.min(b.right - MENU, innerWidth - MENU - 8)), y: b.top - 6 });
  };

  return (
    <section ref={root} class="aloud-bar" aria-label="Read aloud" data-mini-region="read-aloud" data-mini-region-label="Read aloud"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.repeat || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.stopPropagation();
        stop();
      }}>
      {line && <p class="aloud-say" role={now?.problem ? "alert" : "status"}>{line}</p>}
      {keep.away && at && <Button size="sm" icon="reader" onClick={() => { keep.back(); root.current?.querySelector<HTMLElement>("[data-play]")?.focus({ preventScroll: true }); }}>Back to where it is reading</Button>}
      <div class="aloud-keys">
        <button type="button" class="tool plain" aria-label="Back one sentence" title="Back one sentence" onClick={() => speaker.current?.move(-1)}><Icon name="left" size={16} /></button>
        <button type="button" class="tool plain aloud-play" data-play="" aria-label={reading ? "Pause" : phase === "paused" ? "Resume" : "Play"} title={reading ? "Pause" : phase === "paused" ? "Resume" : "Play"}
          onClick={() => { if (reading) speaker.current?.pause(); else speaker.current?.play(); }}><Icon name={reading ? "pause" : "play"} size={16} /></button>
        <button type="button" class="tool plain" aria-label="Forward one sentence" title="Forward one sentence" onClick={() => speaker.current?.move(1)}><Icon name="right" size={16} /></button>
        <span class="aloud-at">{at ? `Page ${label(at.page)}` : `Page ${label(run.page)}`}</span>
        <button ref={options} type="button" class="tool plain aloud-speed" aria-label={`${now?.rate ?? 1}× speed, and voice`} title="Speed and voice" aria-haspopup="dialog" aria-expanded={menu !== null} onClick={openMenu}>{now?.rate ?? 1}×</button>
        <Button size="sm" title="Stop reading aloud (Esc)" onClick={stop}>Stop</Button>
      </div>
      {menu && now && (
        <Popover x={menu.x} y={menu.y} width={MENU} up role="dialog" label="Speed and voice" onClose={closeMenu}>
          <div class="aloud-options">
            <span class="aloud-head" aria-hidden="true">Speed</span>
            <Segmented kind="choice" label="Speed" value={String(now.rate)} items={RATES.map((r) => ({ value: String(r), label: `${r}×` }))}
              onChange={(v) => { speaker.current?.setRate(Number(v)); savePrefs({ ...prefs.current, rate: Number(v) }); }} />
            {voices.length > 1 && <Select label="Voice" value={now.voice} options={voices.map((v) => ({ value: v.voiceURI, label: `${v.name} (${languageName(v.lang, person())})` }))}
              onChange={(uri) => {
                speaker.current?.setVoice(uri);
                // Kept for its own language only: a French voice tried on an English PDF is not the voice for English ones.
                const v = voices.find((x) => x.voiceURI === uri), lang = primary(now.lang);
                if (v && primary(v.lang) === lang) savePrefs({ ...prefs.current, voices: { ...prefs.current.voices, [lang]: uri } });
              }} />}
            <p class="aloud-hint">Only voices on this computer are used. The PDF's words are never sent to an online voice.</p>
          </div>
        </Popover>
      )}
    </section>
  );
}
const MENU = 280;
