// Something to watch or to hear, where an article has its text: its picture, one button, and what its site says about it.
// It is not played here: docs/design/articles.md says why.
import { Button } from "@mini/kit";
import { useMemo } from "preact/hooks";
import { ACT, ICON, withMoments } from "../core/plays";
import type { Block, Plays } from "../core/types";
import { Blocks } from "./Blocks";
import { Picture } from "./Picture";

const NONE: Record<Plays["kind"], string> = { watch: "Its site sent no description.", hear: "Its site sent no notes." };
/** A video is wide; the picture its site sends of it often has black bars over and under. The cover of a show is a square. */
const SHAPE: Record<Plays["kind"], string> = { watch: "16 / 9", hear: "1 / 1" };
const KEPT: Record<Plays["kind"], string> = {
  watch: "The description and the picture are kept on this device. Watching needs a connection.",
  hear: "The notes and the picture are kept on this device. Listening needs a connection.",
};

export function PlaysPart({ plays, blocks, pageId, onPlay }: { plays: Plays; blocks: Block[]; /** Set when a copy is kept on this device. */ pageId?: string | undefined; onPlay: () => void }) {
  const [first, ...rest] = blocks, picture = first?.t === "img" ? first : undefined, notes = picture ? rest : blocks;
  const shown = useMemo(() => withMoments(notes, plays), [blocks, plays]);
  return (
    <>
      <div class="plays" data-kind={plays.kind}>
        {picture && <Picture block={picture} shape={SHAPE[plays.kind]} {...(pageId ? { pageId } : {})} />}
        <Button kind="primary" size="lg" icon={ICON[plays.kind]} title="Opens in the Browser" onClick={onPlay}>{ACT[plays.kind]}</Button>
        {pageId && <p>{KEPT[plays.kind]}</p>}
      </div>
      <div class="art-body notes">
        {shown.length ? <Blocks blocks={shown} {...(pageId ? { pageId } : {})} /> : <p class="plays-none">{NONE[plays.kind]}</p>}
      </div>
    </>
  );
}
