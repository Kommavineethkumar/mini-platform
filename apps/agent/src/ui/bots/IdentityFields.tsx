// The fields a bot's identity is written in, wherever it is written: who it is (name, tagline, about, avatar) and its
// first words (greeting, starters). The create flow shows them on two of its steps and Bot Studio's Profile tab shows
// both, so a bot is described the same way before and after it exists. They hold no state: every change goes out as
// a patch to the identity they were given.
import { Button, FilePicker, Range, botLook, botMark } from "@mini/kit";
import { BOT_HUES, botIconFor } from "@mini/types";
import { BOT_LIMITS, BOT_NAME_MAX } from "../../core/bot-limits";
import { newBotSeed } from "../bot";
import type { IdentityDraft, IdentityPatch } from "./draft";
import { IconFields, type IconFieldsProps } from "./IconFields";

const STARTER_SLOTS = Array.from({ length: BOT_LIMITS.starters }, (_, i) => i);

interface FieldsProps {
  /** Prefix of the fields' ids: the name field is `${id}-name`, and so on. */
  id: string;
  d: IdentityDraft;
  onEdit: (patch: IdentityPatch) => void;
}

interface WhoProps extends FieldsProps, Pick<IconFieldsProps, "role" | "draw" | "onDrawn" | "later"> {
  /** A picture file was chosen. The caller reads and keeps it, and says it has one in `d.picture`. */
  onPicture: (file: Blob) => void;
  onRemovePicture: () => void;
}

/** Who the bot is: its name, its tagline, a short about text, and its avatar (one of Mini's icons or one drawn for it, its colour, a mark, or a picture). */
export function BotWhoFields({ id, d, role, onEdit, onPicture, onRemovePicture, draw, onDrawn, later }: WhoProps) {
  const { hue } = botMark(d.seed, d.hue, d.icon || botIconFor({ seed: d.seed, title: d.name, role, tagline: d.tagline }));
  const pickIcon = (icon: string) => { if (d.picture) onRemovePicture(); onEdit({ icon, glyph: "" }); };
  const shuffle = () => { const seed = newBotSeed(); onEdit({ seed, hue: botLook(seed).hue }); };
  return (
    <>
      <div class="bot-create-field">
        <label class="lbl" for={`${id}-name`}>Name</label>
        <input id={`${id}-name`} class="inp" aria-label="Bot name" aria-required="true" value={d.name} maxLength={BOT_NAME_MAX} placeholder="Scout" onInput={(e) => onEdit({ name: e.currentTarget.value })} />
      </div>
      <div class="bot-create-field">
        <label class="lbl" for={`${id}-tagline`}>Tagline</label>
        <input id={`${id}-tagline`} class="inp" value={d.tagline} maxLength={BOT_LIMITS.tagline} placeholder="One line on what it does" onInput={(e) => onEdit({ tagline: e.currentTarget.value })} />
      </div>
      <div class="bot-create-field">
        <label class="lbl" for={`${id}-about`}>About</label>
        <textarea id={`${id}-about`} class="inp" rows={3} value={d.about} maxLength={BOT_LIMITS.about} placeholder="A short paragraph for its profile (optional)" onInput={(e) => onEdit({ about: e.currentTarget.value })} />
      </div>
      <fieldset class="bot-create-group">
        <legend class="lbl">Avatar</legend>
        <IconFields id={id} d={d} role={role} onIcon={pickIcon} draw={draw} onDrawn={onDrawn} later={later} />
        <div class="bot-create-row">
          <span class="bot-create-inline" aria-hidden="true">Colour</span>
          <Range ariaLabel="Avatar colour" min={0} max={BOT_HUES - 1} step={1} value={hue} showValue={false} onInput={(v) => onEdit({ hue: v })} />
          <Button size="sm" icon="refresh" onClick={shuffle}>Shuffle</Button>
        </div>
        <div class="bot-create-row">
          <label class="bot-create-inline" for={`${id}-glyph`}>Mark</label>
          <input id={`${id}-glyph`} class="inp bot-create-glyph" aria-label="Avatar mark" value={d.glyph} placeholder="A letter or emoji" onInput={(e) => onEdit({ glyph: e.currentTarget.value })} />
        </div>
        <div class="bot-create-row">
          <span class="bot-create-inline" aria-hidden="true">Picture</span>
          <FilePicker accept="image/*" ariaLabel="Avatar picture" buttonLabel="Choose picture" onFiles={(files) => { if (files[0]) onPicture(files[0]); }} />
          {d.picture && <Button size="sm" onClick={onRemovePicture}>{d.drawn ? "Remove drawing" : "Remove picture"}</Button>}
        </div>
        <div class="muted bot-create-hint">{d.drawn ? "The icon drawn for this bot is shown. Choose one of the icons above to go back to it." : d.picture ? "The picture is shown in place of the icon." : "A picture of your own replaces the icon. It is cut square and kept small."}</div>
      </fieldset>
    </>
  );
}

/** The bot's first words: what it says in an empty chat, and the things to ask it that are offered there as buttons. */
export function BotFirstWordsFields({ id, d, onEdit }: FieldsProps) {
  const setStarter = (i: number, value: string) => {
    const next = STARTER_SLOTS.map((j) => (j === i ? value : d.starters[j] ?? ""));
    while (next.length && !next[next.length - 1]?.trim()) next.pop();
    onEdit({ starters: next });
  };
  return (
    <>
      <div class="bot-create-field">
        <label class="lbl" for={`${id}-greeting`}>Greeting</label>
        <textarea id={`${id}-greeting`} class="inp" rows={3} value={d.greeting} maxLength={BOT_LIMITS.greeting} placeholder="What it says in an empty chat." onInput={(e) => onEdit({ greeting: e.currentTarget.value })} />
      </div>
      <fieldset class="bot-create-group">
        <legend class="lbl">Starters</legend>
        <div class="muted bot-create-hint">Things to ask it, offered as buttons in an empty chat.</div>
        {STARTER_SLOTS.map((i) => (
          <input key={i} class="inp" aria-label={`Starter ${i + 1}`} value={d.starters[i] ?? ""} maxLength={BOT_LIMITS.starter} placeholder={i === 0 ? "Summarise what changed today" : "Another thing to ask (optional)"} onInput={(e) => setStarter(i, e.currentTarget.value)} />
        ))}
      </fieldset>
    </>
  );
}
