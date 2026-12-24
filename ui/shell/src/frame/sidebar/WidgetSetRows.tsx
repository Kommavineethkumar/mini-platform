// The person's sets of widgets as menu rows (state/mySets.ts), in a sidebar widget's own menu: the one that shows is ticked, and the
// widgets there now can be kept as one more.
import { MenuItem, MenuSep } from "@mini/kit";
import { showingSet } from "../../state/mySets";
import { canKeepNow, keptNow, setAsk, setsFull, setWhenWords, shownNow, showSet } from "../../state/mySetsStore";
import { openCore } from "../../state/store";
import { mySets } from "../../state/widgets";

export function WidgetSetRows({ onDone }: { onDone: () => void }) {
  const s = mySets.value;
  const showing = showingSet(s, shownNow());
  const keep = canKeepNow() && !keptNow() && !setsFull(s);
  return (
    <>
      {s.sets.map((x) => {
        const on = showing?.set.id === x.id;
        return (
          <MenuItem key={x.id} icon="layers" check={on} sub={on && showing?.changed ? "Changed since you kept it" : x.when ? setWhenWords(x.when) : undefined}
            onClick={() => { onDone(); if (!on || showing?.changed) showSet(x.id); }}>{x.name}</MenuItem>
        );
      })}
      {s.sets.length > 0 && <MenuSep />}
      {keep && <MenuItem icon="plus" onClick={() => { onDone(); setAsk.value = { kind: "keep" }; }}>Keep these as a set…</MenuItem>}
      {s.sets.length > 0 && <MenuItem icon="grid" onClick={() => { onDone(); openCore("widgets"); }}>Open widget gallery</MenuItem>}
    </>
  );
}
