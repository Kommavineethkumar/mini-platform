import { useState } from "preact/hooks";
import { Banner, Button, Dialog, ErrorNote, Field } from "@mini/kit";
import type { Tool } from "../core/session";
import { ABOUT_MOST, entryOf, secretIn, type TeamView, type ViewEntry } from "../core/teamViews";
import type { TeamViews } from "../teamViews";
import { CodeView } from "./BasicViews";
import { useKeptText } from "./hooks";

interface Props {
  tool: Tool;
  book: TeamViews;
  /** The team's name. */
  team: string;
  /** The version the team has now. */
  was?: TeamView;
  /** There are edits in the editor that are not saved. */
  unsaved: boolean;
  onShare(view: Pick<ViewEntry, "title" | "about" | "source">): Promise<void>;
  onClose(): void;
}

/** Shows exactly what goes to the team, before anything leaves this device: what is drawn here is what is sent. */
export function ShareView({ tool, book, team, was, unsaved, onShare, onClose }: Props) {
  const [kept, setAbout] = useKeptText(book, `about:${tool.id}`);
  const [typed, setTyped] = useState(!!kept);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const about = typed ? kept : was?.about ?? "";
  const goes = entryOf({ title: tool.title, about, source: tool.source }, "");
  const secret = secretIn(goes);
  const share = async () => {
    setBusy(true);
    setError("");
    try { await onShare(goes); setAbout(""); } catch (e) { setError(e instanceof Error ? e.message : "The view could not be shared. Try again."); setBusy(false); }
  };
  return (
    <Dialog title={was ? "Share the new version" : `Share “${goes.title}”`} width={560} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || !!secret} onClick={() => void share()}>{was ? "Share the new version" : "Share the view"}</Button></>}>
      <div class="sf-share">
        <p class="sf-p">Everyone in {team} can read this view and add a copy of it to their own. {was ? "Copies they have stay as they are until they take the new version." : "Your own view stays yours, and later changes to it go only when you share them."}</p>
        <Field label="What it shows (optional)" value={about} onInput={(v) => { setTyped(true); setAbout(Array.from(v).slice(0, ABOUT_MOST).join("")); }} disabled={busy} />
        <dl class="sf-goes">
          <dt>Shared</dt><dd>The name “{goes.title}” and the script below, as it is</dd>
          <dd>Your name, as the person who shared it</dd>
          <dt>Not shared</dt><dd>What you look at with it</dd>
          {!!tool.changes?.length && <dd>The changes you made to it by talking</dd>}
          {unsaved && <dd>Edits you have not saved yet</dd>}
        </dl>
        <div class="sf-script"><CodeView kind="code" source={goes.source} /></div>
        {secret && <Banner tone="danger" role="alert">{secret}</Banner>}
        {book.status === "offline" && <p class="sf-muted" role="status">You are offline. It goes to the team when you are back online.</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
