// Read aloud: the two choices of the bar. The speeds, and the voices of this computer by language, the note's own first, each with
// "Try", which has it say a few words of its own (never the note's: an online voice would send them).
import { Icon, Popover, Segmented } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { RATES } from "./prefs";
import { groupVoices, type VoiceGroup, type VoiceLike } from "./voices";

export interface At { left: number; right: number; top: number }
/** The menu ends where its button does, and stays on the page. */
const placed = (at: At, width: number) => ({ x: Math.max(8, Math.min(at.right - width, window.innerWidth - width - 8)), y: at.top });
const RATE_ITEMS = RATES.map((r) => ({ value: String(r), label: <bdi dir="ltr">{r}×</bdi> }));

export function SpeedMenu({ at, rate, onRate, onClose }: { at: At; rate: number; onRate: (rate: number) => void; onClose: () => void }) {
  const width = Math.min(328, window.innerWidth - 16);
  return (
    <Popover {...placed(at, width)} width={width} up role="dialog" label="Speed" onClose={onClose}>
      <div class="aloud-menu">
        <span class="aloud-head" aria-hidden="true">Speed</span>
        <Segmented kind="choice" label="Speed" value={String(rate)} items={RATE_ITEMS} onChange={(v) => onRate(Number(v))} />
      </div>
    </Popover>
  );
}

/** With more voices than this there is a field to find one. */
const MANY = 12;
export function VoiceMenu({ at, voices, lang, person, chosen, trying, onTry, onVoice, onClose }: {
  at: At; voices: readonly VoiceLike[]; lang: string; person: string; chosen: VoiceLike | null; trying: string;
  onTry: (v: VoiceLike) => void; onVoice: (v: VoiceLike) => void; onClose: () => void;
}) {
  const width = Math.min(328, window.innerWidth - 16);
  const groups = useMemo(() => groupVoices(voices, lang, person), [voices.length, lang, person]);
  const first = groups.filter((g) => g.first), rest = groups.filter((g) => !g.first);
  const [all, setAll] = useState(!first.length || rest.some((g) => g.rows.some((r) => r.voice.voiceURI === chosen?.voiceURI)));
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const shown: VoiceGroup<VoiceLike>[] = q
    ? groups.flatMap((g) => { const rows = g.name.toLowerCase().includes(q) ? g.rows : g.rows.filter((r) => `${r.name} ${r.sub}`.toLowerCase().includes(q)); return rows.length ? [{ ...g, rows }] : []; })
    : all ? groups : first;
  const online = shown.some((g) => g.rows.some((r) => r.online));
  const flat = shown.flatMap((g) => g.rows), on = flat.some((r) => r.voice.voiceURI === chosen?.voiceURI);
  const keys = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step || !(e.target instanceof HTMLElement) || !e.target.closest(".aloud-row")) return;
    const radios = [...(list.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])], own = e.target.closest(".aloud-row")?.querySelector<HTMLElement>('[role="radio"]');
    e.preventDefault();
    radios[(radios.indexOf(own as HTMLElement) + step + radios.length) % radios.length]?.focus();
  };
  return (
    <Popover {...placed(at, width)} width={width} up role="dialog" label="Voice" onClose={onClose}>
      <div class="aloud-menu aloud-voices">
        <span class="aloud-head" aria-hidden="true">Voice</span>
        {voices.length > MANY && <input class="inp" type="search" aria-label="Find a voice" placeholder="Find a voice or a language" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />}
        <div ref={list} class="aloud-list" role="radiogroup" aria-label="Voice" onKeyDown={keys}>
          {shown.map((g) => (
            // biome-ignore lint/a11y/useSemanticElements: the voices of one language under its name; a fieldset would restyle the rows
            <div key={g.lang} role="group" aria-label={g.name}>
              <div class="aloud-lang" aria-hidden="true">{g.name}</div>
              {g.rows.map((r) => {
                const uri = r.voice.voiceURI, is = uri === chosen?.voiceURI, plays = trying === uri;
                return (
                  <div key={uri} class="aloud-row" data-on={is ? "" : undefined}>
                    {/* biome-ignore lint/a11y/useSemanticElements: a row with a name and where it is from, with the keys of radios above */}
                    <button type="button" role="radio" aria-checked={is} tabIndex={is || (!on && r === flat[0]) ? 0 : -1} onClick={() => onVoice(r.voice)}>
                      <span class="aloud-tick" aria-hidden="true">{is && <Icon name="check" size={13} />}</span>
                      <span class="aloud-name">{r.name}</span>{r.sub && <span class="aloud-sub">{r.online && <Icon name="cloud" size={11} />}{r.sub}</span>}
                    </button>
                    <button type="button" class="aloud-try" aria-label={plays ? `Stop trying ${r.name}` : `Try ${r.name}`} onClick={() => onTry(r.voice)}><Icon name={plays ? "stop" : "play"} size={11} />{plays ? "Stop" : "Try"}</button>
                  </div>
                );
              })}
            </div>
          ))}
          {!shown.length && <p class="aloud-hint">{q ? "No voice by that name." : "No voices."}</p>}
        </div>
        {!q && !all && rest.length > 0 && <button type="button" class="aloud-more" onClick={() => setAll(true)}>Voices for other languages<Icon name="down" size={12} /></button>}
        <p class="aloud-hint">{online ? "Voices on this computer keep the note here. An online voice sends the words it reads to its maker." : "These voices work on this computer. The note stays here."}</p>
      </div>
    </Popover>
  );
}
