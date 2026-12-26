// "Use something else": what of a dish can be swapped, how much of the other thing it takes, and what of that is at home.
import { Badge, Button, Dialog, ErrorNote } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { DishOut } from "./answers";
import { call, words } from "./api";
import { isBasic } from "./food";
import { isHome } from "./pantry";
import { Words } from "./parts";
import { swapsFor } from "./swaps";

interface Known { avoid: string[]; things: { name: string }[]; basics: string[] }

/** `dish`: as it is shown, for as many people and in the measures they picked. */
export function SwapsDialog({ dish, onClose }: { dish: DishOut; onClose: () => void }) {
  const [known, setKnown] = useState<Known | null>(null), [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    Promise.all([call("cookbook.avoid.get.v1", {}), call("cookbook.pantry.get.v1", {}), call("cookbook.basics.get.v1", {})])
      .then(([a, p, b]) => { if (live) setKnown({ avoid: a.items, things: p.things, basics: b.items }); }, (e: unknown) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, []);
  const have = (item: string): boolean => item === "water" || (!!known && (isBasic(item, known.basics) || isHome(item, known.things)));
  // Only once something is written down as at home can a thing be missing there. What is missing comes first.
  const tells = !!known?.things.length;
  const rows = known ? dish.ingredients.map((i, n) => ({ i, n, swaps: swapsFor(i, known.avoid), out: tells && !have(i.item) })).filter((r) => r.swaps.length).sort((a, b) => Number(b.out) - Number(a.out) || a.n - b.n) : [];
  return (
    <Dialog title="Use something else" sub={`What can stand in when something for ${dish.name} has run out.`} width={480} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <ErrorNote error={error} />
      {known && rows.length === 0 && <p class="muted">Nothing here has a swap that fits what you leave out.</p>}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      {rows.length > 0 && <ul role="list" class="swaps">
        {rows.map(({ i, n, swaps, out }) => (
          <li key={n}>
            <h3><Words>{i.text}</Words>{out && <> <Badge>Not at home</Badge></>}</h3>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul role="list">{swaps.map((s) => <li key={s.text}><span>{s.text}{tells && s.items.every(have) && <> <Badge kind="ok">At home</Badge></>}</span>{s.allergy && <span class="small swap-allergy">{`${s.allergy}.`}</span>}{s.note && <span class="muted small">{s.note}</span>}</li>)}</ul>
          </li>
        ))}
      </ul>}
      {rows.length > 0 && <p class="muted small">Cooking for someone with an allergy? Read the packet too: makes differ.</p>}
    </Dialog>
  );
}
