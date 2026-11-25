// The fields a bot's identity is written in, wherever it is written: who it is (name, tagline, about, avatar) and its
// first words (greeting, starters). The create flow shows them on two of its steps and Bot Studio's Profile tab shows
// both, so a bot is described the same way before and after it exists. They hold no state: every change goes out as
// a patch to the identity they were given.
import { Button, botLook } from "@mini/kit";
import { BOT_HUES } from "@mini/types";
import { BOT_LIMITS, BOT_NAME_MAX } from "../../core/bot-limits";
import { newBotSeed } from "../bot";
import type { IdentityDraft, IdentityPatch } from "./draft";

const STARTER_SLOTS = Array.from({ length: BOT_LIMITS.starters }, (_, i) => i);

interface FieldsProps {
  /** Prefix of the fields' ids: the name field is `${id}-name`, and so on. */
  id: string;
  d: IdentityDraft;
  onEdit: (patch: IdentityPatch) => void;
}

interface WhoProps extends FieldsProps {
  /** A picture file was chosen. The caller reads and keeps it, and says it has one in `d.picture`. */
  onPicture: (file: Blob) => void;
  onRemovePicture: () => void;
}

/** Who the bot is: its name, its tagline, a short about text, and its avatar (artwork, colour, mark, or a picture). */
export function BotWhoFields({ id, d, onEdit, onPicture, onRemovePicture }: WhoProps) {
  const hue = d.hue ?? botLook(d.seed).hue;
  const choose = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = ""; // the same file can be chosen again after it is removed
    if (file) onPicture(file);
  };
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
        <div class="bot-create-row">
          <Button size="sm" icon="refresh" onClick={() => onEdit({ seed: newBotSeed(), hue: undefined })}>Shuffle</Button>
          <label class="bot-create-inline" for={`${id}-hue`}>Colour</label>
          <input id={`${id}-hue`} class="bot-create-hue" type="range" aria-label="Avatar colour" min={0} max={BOT_HUES - 1} step={1} value={hue} onInput={(e) => onEdit({ hue: Number(e.currentTarget.value) })} />
        </div>
        <div class="bot-create-row">
          <label class="bot-create-inline" for={`${id}-glyph`}>Mark</label>
          <input id={`${id}-glyph`} class="inp bot-create-glyph" aria-label="Avatar mark" value={d.glyph} placeholder="A letter or emoji" onInput={(e) => onEdit({ glyph: e.currentTarget.value })} />
        </div>
        <div class="bot-create-row">
          <label class="bot-create-inline" for={`${id}-picture`}>Picture</label>
          <input id={`${id}-picture`} class="bot-create-file" type="file" accept="image/*" aria-label="Avatar picture" onChange={(e) => choose(e.currentTarget)} />
          {d.picture && <Button size="sm" onClick={onRemovePicture}>Remove picture</Button>}
        </div>
        <div class="muted bot-create-hint">{d.picture ? "The picture is shown in place of the drawn face." : "A picture of your own replaces the drawn face. It is cut square and kept small."}</div>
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
          <input key={i} class="inp" aria-label={`Starter ${i + 1}`} value={d.starters[i] ?? ""} maxLength={BOT_LIMITS.starter} placeholder={i === 0 ? "Summarize what changed today" : ""} onInput={(e) => setStarter(i, e.currentTarget.value)} />
        ))}
      </fieldset>
    </>
  );
}
