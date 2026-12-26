// Flow SET-39 (the Browser's own setting `labsFrameRefused`, on by default): in place of the blank frame a site refused to be shown in,
// say so and offer a way to open it: a new tab of the browser Mini is shown in, or the engine that shows pages in full here.
// frameRefused.ts decides when; this only draws the note.
import { refusedHost } from "../core/frameRefused";
import { openRefusedOutside } from "../frameRefused";
import { PageNote } from "./PageNotes";

export function FrameRefusedNote({ url, engine, onOpen = openRefusedOutside }: { url: string; engine?: { label: string; name: string; run(): void }; onOpen?: (url: string) => void }) {
  return (
    <PageNote icon="popout" kind="frameRefused" title="This site can't be shown here" action={{ label: "Open in a new tab", run: () => onOpen(url) }} secondary={engine}>
      {refusedHost(url)} does not let itself be shown inside another page. Open it in a new tab of this browser{engine ? `, or use ${engine.name} to see it here` : ""}.
    </PageNote>
  );
}
