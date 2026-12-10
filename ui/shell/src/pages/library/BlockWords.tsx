// LIB-23 (labs.libblocked): the words a blocked or yanked app's card and detail sheet show (pages/library/blockLine.ts).
import type { BlockLine } from "./blockLine";

/** Who blocked or yanked it and when, the admin's note when one is sent, and what it means for a copy here. */
export function BlockWords({ block, id, sheet }: { block: BlockLine; id?: string; sheet?: boolean }) {
  return (
    <p id={id} class={`lib-block${sheet ? " lib-block-sheet" : ""}`} data-block-line data-kind={block.kind} role={sheet ? "status" : undefined}>
      <b>{block.who}</b>{block.note && <> <q>{block.note}</q></>} {block.line}
    </p>
  );
}
