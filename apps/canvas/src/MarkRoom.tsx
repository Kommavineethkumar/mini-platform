// Room for the marks that already stand under a shape (a task, a planned time), so that what comes below them never lies over them:
// one unseen pill for each row, the size of a real one at any text size or pointer. It is part of the lower mark's own wrapper, so
// the draw loop places both with one move and nothing is measured.
import "./madeMark.css";

export function MarkRoom({ rows }: { rows: number }) {
  return <>{Array.from({ length: rows }, (_, i) => <span key={i} class="made-mark task-mark mark-room" aria-hidden="true"><svg width={12} height={12} /><span>&nbsp;</span></span>)}</>;
}
