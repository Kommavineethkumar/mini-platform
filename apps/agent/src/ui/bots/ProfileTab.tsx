// Bot Studio's Profile tab: who the bot is, in the fields the create flow uses (name, tagline, about, avatar, greeting,
// starters), with its empty chat drawn beside them from what is in the fields right now. Nothing is written until
// Save. What is held here is only what the person changed, laid over the bot as it is: a field nobody touched follows
// the bot's record and is never written back as an older copy.
import { useFieldId } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Conversation } from "../../core/types";
import type { Controller, UiState } from "../controller";
import { readBotPicture } from "../images";
import { PackExport } from "./Fleet";
import { BotHistory } from "./History";
import { BotFirstWordsFields, BotWhoFields } from "./IdentityFields";
import { SaveBar } from "./SaveBar";
import { BotWelcome } from "./Thread";
import { errText } from "./actions";
import { type IdentityPatch, editIdentity, identityProblem, profileBot, profileDraft, profileSave, sameIdentity } from "./draft";
import { useDraft, useUnsavedMark } from "./useDraft";

const NO_CHANGES: IdentityPatch = {};

export function ProfileTab({ c, s, conv, onDirty }: { c: Controller; s: UiState; conv: Conversation; onDirty: (unsaved: boolean) => void }) {
  const id = useFieldId("bs-profile");
  const { draft: patch, waiting, change, discard: dropDraft, save: write, busy, error, setError, saved, alive } = useDraft<IdentityPatch>(conv, NO_CHANGES);
  // A picture that was chosen and not saved yet: shown in the preview, kept on the bot only by Save.
  const pictureRead = useRef(0);
  const pictureReading = useRef(false);
  const [readingPicture, paintReadingPicture] = useState(false);
  const setReadingPicture = (reading: boolean) => { pictureReading.current = reading; paintReadingPicture(reading); };
  const retirePictureRead = () => { pictureRead.current++; setReadingPicture(false); };
  const [picture, setPicture] = useState<{ file?: Blob; src: string } | undefined>();

  const stored = profileDraft(conv);
  const d = editIdentity(stored, patch);
  const dirty = waiting && (!!picture || !sameIdentity(d, stored));
  const running = !!s.sessions[conv.id]?.running;
  useUnsavedMark(dirty || readingPicture, onDirty);

  const edit = (p: IdentityPatch) => change((x) => ({ ...x, ...p }));
  const choosePicture = async (file: Blob) => {
    const chosen = ++pictureRead.current;
    setReadingPicture(true);
    setError("");
    try {
      const src = await readBotPicture(file);
      if (!alive.current || pictureRead.current !== chosen) return;
      setPicture({ file, src });
      edit({ picture: true, drawn: false });
    } catch (e) {
      if (alive.current && pictureRead.current === chosen) setError(errText(e));
    } finally {
      if (alive.current && pictureRead.current === chosen) setReadingPicture(false);
    }
  };
  const removePicture = () => { retirePictureRead(); setPicture(undefined); edit({ picture: false, drawn: false }); };
  /** An icon drawn for this bot takes the place of a picture that was chosen, and is kept by Save like one. */
  const chooseDrawing = (src: string) => { retirePictureRead(); setPicture({ src }); edit({ picture: true, drawn: true, glyph: "" }); };
  const draw = (wish: string, signal: AbortSignal) => c.drawBotIcon({ name: d.name, role: conv.botRole, tagline: d.tagline, instructions: conv.botInstructions, wish, hue: d.hue }, { model: conv.botModel, signal });
  const discard = () => { retirePictureRead(); dropDraft(); setPicture(undefined); };

  const save = async () => {
    if (busy || pictureReading.current || !dirty || running) return;
    await write(async () => {
      // Read the bot again: a field nobody changed here is saved as it is now, not as it was when it was last drawn.
      const fresh = await c.store.getConversation(conv.id);
      if (!fresh?.bot) throw new Error("This bot no longer exists.");
      const was = profileDraft(fresh);
      const next = editIdentity(was, patch);
      const problem = identityProblem(next);
      if (problem) throw new Error(problem);
      const { name, identity } = profileSave(next);
      await c.saveBotProfile(conv.id, name, identity);
      if (picture?.file) await c.setBotPicture(conv.id, picture.file);
      else if (picture) await c.setDrawnBotIcon(conv.id, picture.src);
      else if (was.picture && !next.picture) await c.clearBotPicture(conv.id);
      // This save can finish after the author has picked a different picture.
      setPicture((current) => current === picture ? undefined : current);
    });
  };

  const view = picture ? { ...s, botPictures: { ...s.botPictures, [conv.id]: { src: picture.src } } } : s;
  return (
    <form class="bs-profile" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div class="bs-grid">
        <div class="bs-stack">
          <section class="bs-card" aria-label="Identity">
            <div class="bs-card-title">Identity</div>
            <BotWhoFields id={id} d={d} role={conv.botRole ?? ""} draw={s.models.length ? draw : undefined} onDrawn={chooseDrawing} onEdit={edit} onPicture={(file) => void choosePicture(file)} onRemovePicture={removePicture} />
          </section>
          <section class="bs-card" aria-label="First words">
            <div class="bs-card-title">First words</div>
            <BotFirstWordsFields id={id} d={d} onEdit={edit} />
          </section>
        </div>
        <div class="bs-stack">
          <section class="bot-create-preview" aria-label="Preview">
            <div class="lbl">Its chat, before the first message</div>
            <BotWelcome s={view} conv={profileBot(conv, d)} locked onSend={() => undefined} />
          </section>
          <BotHistory c={c} conv={conv} versions={s.botHistory[conv.id]} running={running} />
          <section class="bs-card" aria-label="Export this bot">
            <div class="bs-card-title">Export as .bot.json</div>
            <PackExport c={c} ids={[conv.id]} />
          </section>
        </div>
      </div>
      {readingPicture && <div class="muted bs-note" role="status">Reading the selected picture…</div>}
      <SaveBar title={conv.title} label="Save profile" waiting={dirty || readingPicture} busy={busy} saveBlocked={readingPicture}
        running={running} saved={saved ? "Saved." : undefined} error={error} onDiscard={discard} />
    </form>
  );
}
