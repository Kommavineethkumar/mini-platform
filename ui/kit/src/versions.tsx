// Choosing between versions of the same text: two places changed it before either had caught up, so both are kept and the
// person keeps one. One line and one press; the versions open in a dialog, each shown whole (a long one scrolls on its own).
// Closing keeps them all, to choose later.
import { useState } from "preact/hooks";
import { Button, Dialog } from "./components";

export interface TextVersion {
  /** Where it is from: "Shown now", "From Launch canvas". */
  label: string;
  text: string;
}

export function VersionsPrompt({ line, press, title, sub, versions, before, onKeep }: {
  line: string; press: string; title: string; sub?: string; versions: readonly TextVersion[];
  /** Runs before the versions open (save what is being typed); false leaves them closed. */
  before?: () => boolean | Promise<boolean>;
  /** The version kept, by its place in `versions`. */
  onKeep: (index: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const show = async () => { if (!before || await before()) setOpen(true); };
  const close = () => setOpen(false);
  return (
    <>
      <span class="versions-line" role="status">{line}</span>
      <Button size="sm" haspopup="dialog" onClick={() => void show()}>{press}</Button>
      {open && (
        <Dialog title={title} sub={sub} width={520} onClose={close} footer={<Button onClick={close}>Decide later</Button>}>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          <ul class="versions" role="list">
            {versions.map((v, i) => (
              <li key={i}>
                <div class="versions-head"><span>{v.label}</span><Button size="sm" label={`Keep this version: ${v.label}`} onClick={() => { close(); onKeep(i); }}>Keep this version</Button></div>
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long version scrolls, so the keyboard must reach it */}
                <blockquote class="versions-text" tabIndex={0} aria-label={v.label}>{v.text.trim() ? v.text : <em>No words</em>}</blockquote>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}
