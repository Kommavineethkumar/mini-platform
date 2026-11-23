// Bot Studio's Profile tab: who the bot is, in the fields the create flow uses (name, tagline, about, avatar, greeting,
// starters), with its empty chat drawn beside them from what is in the fields right now. Nothing is written until
// Save. What is held here is only what the person changed, laid over the bot as it is: a field nobody touched follows
// the bot's record and is never written back as an older copy.
import { Button, useFieldId } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Conversation } from "../../core/types";
import type { Controller, UiState } from "../controller";
import { readBotPicture } from "../images";
import { PackExport } from "./Fleet";
import { BotFirstWordsFields, BotWhoFields } from "./IdentityFields";
import { BotWelcome } from "./Thread";
import { errText, saveErrorText } from "./actions";
import { type IdentityPatch, editIdentity, identityProblem, profileBot, profileDraft, profileSave, sameIdentity } from "./draft";

const NO_CHANGES: IdentityPatch = {};

export function ProfileTab({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  const id = useFieldId("bs-profile");
  const [patch, setPatch] = useState<IdentityPatch>(NO_CHANGES);
  // A picture that was chosen and not saved yet: shown in the preview, kept on the bot only by Save.
  const [picture, setPicture] = useState<{ file: Blob; src: string } | undefined>();
  // What was just saved, and the copy of the bot it was saved over. The fields keep showing it until this view's copy
  // of the bot has been read again, so they never fall back to the old words for a moment.
  const [held, setHeld] = useState<{ patch: IdentityPatch; conv: Conversation } | undefined>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (!held || held.conv === conv) return;
    if (patch === held.patch) setPatch(NO_CHANGES);
    setHeld(undefined);
  }, [conv, held, patch]);

  const stored = profileDraft(conv);
  const d = editIdentity(stored, patch);
  const dirty = patch !== held?.patch && (!!picture || !sameIdentity(d, stored));
  const running = !!s.sessions[conv.id]?.running;

  const edit = (p: IdentityPatch) => { setPatch((x) => ({ ...x, ...p })); setError(""); setSaved(false); };
  const choosePicture = async (file: Blob) => {
    try {
      const src = await readBotPicture(file);
      if (!alive.current) return;
      setPicture({ file, src });
      edit({ picture: true });
    } catch (e) {
      if (alive.current) setError(errText(e));
    }
  };
  const removePicture = () => { setPicture(undefined); edit({ picture: false }); };
  const discard = () => { setPatch(NO_CHANGES); setPicture(undefined); setHeld(undefined); setError(""); setSaved(false); };

  const save = async () => {
    if (busy || !dirty || running) return;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      // Read the bot again: a field nobody changed here is saved as it is now, not as it was when it was last drawn.
      const fresh = await c.store.getConversation(conv.id);
      if (!fresh?.bot) throw new Error("This bot no longer exists.");
      const was = profileDraft(fresh);
      const next = editIdentity(was, patch);
      const problem = identityProblem(next);
      if (problem) throw new Error(problem);
      const { name, identity } = profileSave(next);
      await c.saveBotProfile(conv.id, name, identity);
      if (picture) await c.setBotPicture(conv.id, picture.file);
      else if (was.picture && !next.picture) await c.clearBotPicture(conv.id);
      if (!alive.current) return;
      setHeld({ patch, conv });
      setPicture(undefined);
      setSaved(true);
    } catch (e) {
      if (alive.current) setError(saveErrorText(e, conv.title));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const view = picture ? { ...s, botPictures: { ...s.botPictures, [conv.id]: { src: picture.src } } } : s;
  return (
    <form class="bs-profile" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div class="bs-grid">
        <div class="bs-stack">
          <section class="bs-card" aria-label="Identity">
            <div class="bs-card-title">Identity</div>
            <BotWhoFields id={id} d={d} onEdit={edit} onPicture={(file) => void choosePicture(file)} onRemovePicture={removePicture} />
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
          <section class="bs-card" aria-label="Export this bot">
            <div class="bs-card-title">Export as .bot.json</div>
            <PackExport c={c} ids={[conv.id]} />
          </section>
        </div>
      </div>
      {running && <div class="muted bs-note" role="status">{conv.title} is working. Save when the run is done.</div>}
      {error && <div role="alert" class="bs-error">{error}</div>}
      {saved && !dirty && <div role="status" class="bs-ok">Saved.</div>}
      <div class="bs-savebar">
        {dirty && <span class="muted bs-unsaved" role="status">Unsaved changes</span>}
        {dirty && <Button onClick={discard} disabled={busy}>Discard changes</Button>}
        <Button kind="primary" type="submit" disabled={busy || running || !dirty} title={running ? "Wait for the current run to finish" : undefined}>{busy ? "Saving." : "Save profile"}</Button>
      </div>
    </form>
  );
}
