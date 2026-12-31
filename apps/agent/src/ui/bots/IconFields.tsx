// Choosing a bot's icon, and having a new one drawn: Mini's own set in a grid, and one line to say what else it should be. Nothing here
// saves: a choice goes out as a patch, a drawing as a picture, and the form they sit in keeps them or not.
import { BOT_ICON_NAMES, Button, botIconUrl, botMark } from "@mini/kit";
import { botIconFor } from "@mini/types";
import { useEffect, useRef, useState } from "preact/hooks";
import type { DrawnBotIcon } from "../../core/bot-icon";
import type { IdentityDraft } from "./draft";

export interface IconFieldsProps {
  id: string;
  d: IdentityDraft;
  /** The bot's role, which with its name and tagline says which icon goes with it. */
  role: string;
  onIcon: (name: string) => void;
  /** Draws one, with what the person asked for. Left out where there is no model to ask. */
  draw?: ((wish: string, signal: AbortSignal) => Promise<DrawnBotIcon>) | undefined;
  onDrawn: (src: string) => void;
  /** The bot does not exist yet, and gets an icon drawn once it does unless the person chooses one: said here, since it asks their model. */
  later?: boolean | undefined;
}

export function IconFields({ id, d, role, onIcon, draw, onDrawn, later }: IconFieldsProps) {
  const worn = botMark(d.seed, d.hue, d.icon || botIconFor({ seed: d.seed, title: d.name, role, tagline: d.tagline }));
  const on = d.picture || d.glyph.trim() ? undefined : worn.icon;
  const [wish, setWish] = useState("");
  const [note, setNote] = useState("");
  const [drawing, setDrawing] = useState(false);
  const call = useRef<AbortController | undefined>(undefined);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => () => call.current?.abort(), []);

  const go = async () => {
    if (call.current) { call.current.abort(); return; }
    if (!draw) return;
    const ac = new AbortController();
    call.current = ac;
    setDrawing(true);
    setNote("");
    const out = await draw(wish, ac.signal);
    if (call.current !== ac) return;
    call.current = undefined;
    // Closed meanwhile: there is no form left to put it in.
    if (!grid.current?.isConnected) return;
    setDrawing(false);
    if (out.ok) { onDrawn(out.src); setNote(`Drawn. ${later === undefined ? "Save the profile" : "Create the bot"} to keep it, or choose one above.`); }
    else setNote(out.message);
  };
  const move = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = Math.max(0, BOT_ICON_NAMES.indexOf(on ?? "morning"));
    const next = BOT_ICON_NAMES[(at + step + BOT_ICON_NAMES.length) % BOT_ICON_NAMES.length];
    if (!next) return;
    onIcon(next);
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-bot-icon="${next}"]`)?.focus());
  };

  return (
    <>
      <div ref={grid} class="bot-icon-grid" role="radiogroup" aria-label="Icon" onKeyDown={move}>
        {BOT_ICON_NAMES.map((name, i) => (
          <button key={name} type="button" role="radio" aria-checked={on === name} aria-label={ICON_WORDS[name] ?? name} title={ICON_WORDS[name] ?? name} data-bot-icon={name}
            tabIndex={on === name || (!on && i === 0) ? 0 : -1} onClick={() => onIcon(name)}>
            <img src={botIconUrl(name, on === name ? worn.hue : d.hue)} alt="" width={28} height={28} draggable={false} />
          </button>
        ))}
      </div>
      <div class="bot-create-row">
        <input id={`${id}-wish`} class="inp bot-create-goal" aria-label="What the icon should be" value={wish} maxLength={200} placeholder="A kettle with steam (optional)" disabled={drawing}
          onInput={(e) => { setWish(e.currentTarget.value); setNote(""); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!drawing) void go(); } }} />
        <Button size="sm" icon={drawing ? undefined : "wand"} disabled={!draw} onClick={() => void go()}>{drawing ? "Stop" : "Draw a new icon"}</Button>
      </div>
      <div class="muted bot-create-hint" role="status">
        {drawing ? "Drawing… Mini looks at it and fixes it before you see it." : note || (draw ? `${later ? "Leave it, and your AI model draws one once the bot is made" : "Your AI model draws one for this bot"}, in two to four requests.` : "Add a model in Settings › Agent › Models to have one drawn. You can choose one of Mini's icons above.")}
      </div>
    </>
  );
}

/** What each icon is called, for a tooltip and a screen reader. */
const ICON_WORDS: Readonly<Record<string, string>> = {
  morning: "Sunrise", triage: "Sorted cards", watcher: "Monitor", research: "Magnifying glass", reviewer: "Brackets", watchdog: "Watchdog", docs: "Pages", release: "Megaphone", incident: "Siren", standup: "Two voices",
  wren: "Wren", tally: "Ledger", ode: "Ink pot", mail: "Envelope", calendar: "Calendar", chat: "Speech bubble", tasks: "Checklist", home: "House", shop: "Shopping bag", learn: "Book", health: "Heart", camera: "Camera",
  kitchen: "Cooking pot", garden: "Plant", web: "Planet", chart: "Bars", lock: "Padlock", weather: "Cloud", travel: "Suitcase", music: "Headphones", code: "Window", pip: "Little robot", puff: "Puff", bloom: "Flower", drop: "Drop",
};
