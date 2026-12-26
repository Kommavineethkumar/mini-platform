import { useMemo, useState } from "preact/hooks";
import { Banner, Button, Dialog, ErrorNote } from "@mini/kit";
import { freeTitle, pageLinks, type Page } from "../core/notebook";
import { countWords, secretInPage } from "../core/teamPages";

interface Props {
  page: Page;
  /** The team's name. */
  team: string;
  /** The pages it shares now. */
  shared: Page[];
  onShare(title: string): Promise<void>;
  onClose(): void;
}

/** Says what a copy is and what goes with it, before anything leaves this device. */
export function ShareCopy({ page, team, shared, onShare, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const own = page.title.trim() || "Untitled";
  const title = freeTitle(shared, own);
  const dead = pageLinks(page).filter((l) => l.toLowerCase() !== own.toLowerCase() && !shared.some((p) => p.title.trim().toLowerCase() === l.toLowerCase()));
  const secret = useMemo(() => secretInPage(page), [page]);
  const share = async () => {
    setBusy(true);
    setError("");
    try { await onShare(title); } catch (e) { setError(e instanceof Error ? e.message : "The page could not be shared. Try again."); setBusy(false); }
  };
  return (
    <Dialog title="Share a copy" width={440} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || !!secret} onClick={() => void share()}>Share the copy</Button></>}>
      <div class="sf-share">
        <p class="sf-p" data-tells>Everyone in {team} can read and change the copy. Your own page stays private, and later changes to it are not shared.</p>
        <dl class="sf-goes">
          <dt>Shared</dt><dd>The title “{title}” and {countWords(page.snippets)}, as written</dd>
          <dd>Your name, as the person who shared it</dd>
          <dt>Not shared</dt><dd>Results, and the files your scripts read</dd>
        </dl>
        {title !== own && <p class="sf-muted">{team} already has a page called “{own}”, so the copy gets a number.</p>}
        {dead.length > 0 && <p class="sf-muted">{dead.length === 1 ? `The link to “${dead[0]}” leads` : `${dead.length} links lead`} nowhere there until {dead.length === 1 ? "that page is" : "those pages are"} shared too.</p>}
        {secret && <Banner tone="danger" role="alert">{secret}</Banner>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
