// The ways to answer a shared deck's cards together, in one place: now, at a set time, or each in one's own time.
import { Button, Dialog, ListRow } from "@mini/kit";
import { moveRows } from "@mini/kit/src/rowStops";

export type Way = { key: string; icon: "play" | "clock" | "cal"; title: string; sub: string; go: () => void };

export function Together({ name, ways, onClose }: { name: string; ways: readonly Way[]; onClose: () => void }) {
  return (
    <Dialog title="Answer cards together" sub={name} width={440} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="rows mini-home-list" aria-label="Ways to answer together" onKeyDown={moveRows}>
        {ways.map((w) => <li key={w.key}><ListRow size="lg" wrap icon={w.icon} title={w.title} sub={w.sub} data-col="open" onClick={w.go} /></li>)}
      </ul>
    </Dialog>
  );
}
