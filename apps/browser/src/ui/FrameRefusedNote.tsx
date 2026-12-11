// Flow SET-39 (Labs, `labsFrameRefused`, off by default): in place of the blank frame a site refused to be shown in, say so and
// offer the page in a new tab of the browser Mini is shown in. frameRefused.ts decides when; this only draws the note.
import { refusedHost } from "../core/frameRefused";
import { openRefusedOutside } from "../frameRefused";
import { PageNote } from "./PageNotes";

export function FrameRefusedNote({ url, onOpen = openRefusedOutside }: { url: string; onOpen?: (url: string) => void }) {
  return (
    <PageNote icon="popout" title="This site does not allow embedding" action={{ label: "Open in a new tab", run: () => onOpen(url) }}>
      {refusedHost(url)} asks browsers not to show it inside another page, so Mini can't show it here. Open it in a new tab of this browser; it stays open here too.
    </PageNote>
  );
}
