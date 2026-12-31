// The team's boards that somebody took off the list (useBoards.ts): the notice with Undo is gone after a moment, and only for whoever
// pressed it. Nothing on such a board was deleted, so anyone who may edit can put it back from here.
import { agoInline, Button, Dialog } from "@mini/kit";
import type { TeamBoard } from "./teamBoards";

export function RemovedBoards({ boards, me, back, close }: { boards: readonly TeamBoard[]; me: string | undefined; back: (board: TeamBoard) => void; close: () => void }) {
  const by = (b: TeamBoard) => (b.gone ? `Removed by ${b.gone.id === me ? "you" : b.gone.name.trim() || "someone"}, ${agoInline(b.gone.at)}` : "");
  return (
    <Dialog title="Removed team boards" sub="Everything on them was kept. Put one back and the whole team has it again." width={440} onClose={close} footer={<Button onClick={close}>Close</Button>}>
      {!boards.length && <p class="removed-none">Every board is back on the team’s list.</p>}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
      <ul class="removed-boards" role="list">
        {boards.map((b) => (
          <li key={b.id}>
            <span class="removed-words"><span class="removed-name" title={b.title}>{b.title}</span><span class="removed-by">{by(b)}</span></span>
            <Button size="sm" title={`Put “${b.title}” back`} onClick={() => back(b)}>Put back</Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
