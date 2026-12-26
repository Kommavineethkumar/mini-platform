// One ready-made app in the gallery (ui/ReadyShelf.tsx): the app itself to try, and beside it the few choices that make it the
// person's own before it is used (core/starterChoices.ts). Every choice shows on the running app a moment later, with what was put in
// while trying it still there and the same screen open. Nothing is made until Use this app.
import { Button, Checkbox, Field, Icon, IconButton, Segmented } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Display, type Hex, isHex } from "../core/app/look";
import { DEFAULT_BLUEPRINT, draftOf } from "../core/blueprints";
import { MAX_NAME } from "../core/draftCreate";
import { type FieldWord, MAX_WORD, newWord } from "../core/fieldRows";
import { ACCENTS } from "../core/look";
import { readViews } from "../core/screens";
import { chosen, type StarterChoices, type StarterOffers, type StarterPage as Page } from "../core/starterChoices";
import type { Draft } from "../core/types";
import { usePreview } from "./usePreview";
import "./StarterPage.css";

/** What the app may do while it is tried: what every preview may, but for saving files to this computer. */
const TRY_SANDBOX = "allow-scripts allow-forms allow-modals";
/** The app is drawn at least this wide where there is room for a window of it, and as wide as the place it has on a phone. */
const ROOMY = 480, WINDOW = 760;
/** How wide it is drawn as on a phone. */
const PHONE = 390;

const FACES: readonly { value: Display; label: string }[] = [{ value: "sans", label: "Plain" }, { value: "book", label: "Book" }, { value: "rounded", label: "Round" }];

const drawn = ({ html, header }: Page): Draft => ({ ...draftOf(DEFAULT_BLUEPRINT), id: "starter.try", name: header.name, app: { html, header, turns: [], head: -1, snapshots: {} } });

/** The running app. `width`: the room it has; `waiting`: what stands there until it has drawn itself. */
export function StarterStage({ page, theme, width, waiting, said }: { page: Page; theme: "light" | "dark"; width: number; waiting: ComponentChildren; said?: string }) {
  const draft = useMemo(() => drawn(page), [page]);
  const [shown, setShown] = useState(false);
  // The screen that is open stays open through a choice: the app starts again on its first one, and is asked for this one.
  const open = useRef(""), want = useRef(""), html = useRef(page.html);
  if (html.current !== page.html) { html.current = page.html; want.current = open.current; }
  const say = useRef<(name: string) => void>(() => {});
  const p = usePreview(draft, theme, true, true, 0, undefined, {
    point: false, views: true,
    onEvent: (e) => {
      const got = readViews(e);
      if (!got) return;
      const name = got.names[got.at] ?? "", next = want.current;
      want.current = "";
      if (next && next !== name && got.names.includes(next)) say.current(next); else open.current = name;
    },
  });
  say.current = (name) => p.command("view", { name });
  const [phone, setPhone] = useState(false), small = phone && width >= ROOMY;
  const wide = small ? PHONE : width < ROOMY ? width : Math.max(width, WINDOW), scale = small ? 1 : width / wide;
  return (
    <div class="bd-try">
      <div class="bd-try-frame" data-phone={small ? "" : undefined} style={{ "--bd-try-scale": String(scale) }}>
        <iframe ref={p.frame} title={`${page.header.name}, to try`} sandbox={TRY_SANDBOX} srcDoc={p.doc} data-shown={shown ? "" : undefined}
          onLoad={() => { p.loaded(); setShown(true); }} style={{ width: `${wide}px` }} />
        {!shown && waiting}
      </div>
      <div class="bd-try-under">
        <p class="muted small" role="status">{said ?? (p.errors.length ? "Something in it stopped working. Start it again." : p.toast || "This is the app itself. What you try here is not kept.")}</p>
        {width >= ROOMY && <Segmented kind="choice" label="Size to try it in" value={phone ? "phone" : "window"} onChange={(v) => setPhone(v === "phone")} items={[{ value: "window", label: "Window" }, { value: "phone", label: "Phone" }]} />}
        <Button kind="ghost" size="sm" icon="refresh" onClick={() => { open.current = ""; p.reload(); }}>Start again</Button>
      </div>
    </div>
  );
}

const toggled = (all: readonly string[] | undefined, id: string, on: boolean): string[] => (on ? (all ?? []).filter((x) => x !== id) : [...(all ?? []), id]);

/** The words of one choice, each to type over, with one more and one less. A choice keeps two. */
function Words({ label, words, onChange }: { label: string; words: readonly FieldWord[]; onChange: (to: readonly FieldWord[]) => void }) {
  const box = useRef<HTMLFieldSetElement>(null);
  const next = useRef<string | null>(null);
  useEffect(() => { if (next.current) box.current?.querySelector<HTMLElement>(`[data-word="${CSS.escape(next.current)}"]`)?.focus(); next.current = null; });
  const add = () => { const w = newWord(); next.current = w.id; onChange([...words, w]); };
  return (
    <fieldset class="bd-own-set" ref={box}>
      <legend>{label}</legend>
      <ul class="bd-own-words">
        {words.map((w, i) => (
          <li key={w.id}>
            <input class="inp" data-word={w.id} value={w.word} maxLength={MAX_WORD} aria-label={`${label}, ${i + 1} of ${words.length}`} placeholder="A word" autocomplete="off"
              onInput={(e) => { const word = e.currentTarget.value; onChange(words.map((x) => (x.id === w.id ? { ...x, word } : x))); }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && w.word.trim()) { e.preventDefault(); if (i === words.length - 1) add(); else box.current?.querySelectorAll<HTMLElement>("[data-word]")[i + 1]?.focus(); } }} />
            {words.length > 2 && <IconButton icon="x" size={12} label={`Leave out ${w.word.trim() || "this word"}`} onClick={() => { next.current = (words[i + 1] ?? words[i - 1])?.id ?? null; onChange(words.filter((x) => x.id !== w.id)); }} />}
          </li>
        ))}
      </ul>
      <Button kind="ghost" size="sm" icon="plus" onClick={add}>Add a word</Button>
    </fieldset>
  );
}

/** The choices. The name, the colour and what it starts with are in sight; its screens, fields and words are under More choices. */
export function StarterOwn({ offers, choices, problem, onChange }: { offers: StarterOffers; choices: StarterChoices; problem?: string; onChange: (to: StarterChoices) => void }) {
  const accent = choices.accent ?? offers.accent, without = choices.without ?? [], hidden = choices.hidden ?? [];
  const own = accent !== null && accent !== offers.accent && !ACCENTS.some((s) => s.value === accent);
  const put = (part: Partial<StarterChoices>) => onChange({ ...choices, ...part });
  const pick = (v: string) => { if (isHex(v)) put({ accent: v.toLowerCase() as Hex }); };
  const left = offers.screens.length - without.length;
  const more = offers.screens.length > 0 || offers.fields.length > 0 || offers.words.length > 0;
  return (
    <section class="bd-own" aria-labelledby="bd-own-h">
      <div class="bd-own-head">
        <h3 id="bd-own-h">Make it yours</h3>
        {chosen(offers, choices) && <Button kind="ghost" size="sm" onClick={() => onChange({})}>Undo my choices</Button>}
      </div>
      <Field label="Name" value={choices.name ?? offers.name} onInput={(name) => put({ name: name.slice(0, MAX_NAME) })} />
      {offers.accent && (
        <fieldset class="bd-look-set">
          <legend class="bd-look-head">Colour</legend>
          <div class="bd-look-swatches">
            {[{ name: "The app's own colour", value: offers.accent as string }, ...ACCENTS.filter((s) => s.value !== offers.accent)].map((s) => (
              <button key={s.value} type="button" class="bd-look-swatch" aria-pressed={accent === s.value} aria-label={s.name} title={s.name} style={{ "--swatch": s.value }} onClick={() => pick(s.value)} />
            ))}
            <label class="bd-look-swatch bd-look-any" title="Any colour" data-on={own ? "true" : undefined} style={{ "--swatch": own ? accent : "var(--fill2)" }}>
              {!own && <Icon name="plus" size={14} />}
              <input type="color" aria-label="Any colour" value={accent ?? offers.accent} onInput={(e) => pick(e.currentTarget.value)} />
            </label>
          </div>
        </fieldset>
      )}
      <div class="bd-own-set">
        <p class="bd-own-label">Headings</p>
        <Segmented kind="choice" label="Headings" value={choices.display ?? offers.display} onChange={(display) => put({ display })} items={[...FACES]} />
      </div>
      {offers.examples && (
        <div class="bd-own-set">
          <p class="bd-own-label">Start with</p>
          <Segmented kind="choice" label="Start with" value={choices.empty ? "empty" : "examples"} onChange={(v) => put({ empty: v === "empty" })}
            items={[{ value: "examples", label: "A few examples" }, { value: "empty", label: "Nothing in it" }]} />
        </div>
      )}
      {more && (
        <details class="bd-own-more">
          <summary>More choices</summary>
          {offers.screens.length > 0 && (
            <fieldset class="bd-own-set">
              <legend>Screens</legend>
              {offers.screens.map((s) => { const on = !without.includes(s.id); return <Checkbox key={s.id} size="sm" label={s.name} checked={on} disabled={on && left === 1} onChange={(to) => put({ without: toggled(without, s.id, to) })} />; })}
            </fieldset>
          )}
          {offers.fields.map((t) => (
            <fieldset key={t.many} class="bd-own-set">
              <legend>What it keeps of {t.many}</legend>
              {t.fields.map((f) => <Checkbox key={f.key} size="sm" label={f.label} checked={!hidden.includes(f.key)} onChange={(to) => put({ hidden: toggled(hidden, f.key, to) })} />)}
            </fieldset>
          ))}
          {offers.words.map((w) => <Words key={w.key} label={w.label} words={choices.words?.[w.key] ?? w.words} onChange={(to) => put({ words: { ...choices.words, [w.key]: to } })} />)}
        </details>
      )}
      <p class="bd-own-wrong" role="status">{problem ?? ""}</p>
    </section>
  );
}
