// "Keyboard shortcuts" in More: the Editor's keys, as this computer writes them, and the one choice about them: what Tab does.
import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { Dialog, Kbd } from "@mini/kit/src/components";
import { formatShortcut, isApplePlatform } from "@mini/kit/src/platform";
import { EDIT_KEYS, type KeyRow } from "./list";
import "./keys.css";

export function ShortcutsDialog({ tabLeaves, more, onTab, onClose }: { /** The keys of features that are turned on, on top of the usual ones. */ more?: readonly KeyRow[];  /** Tab moves on to the next control now, instead of indenting. */ tabLeaves: boolean; onTab: () => void; onClose: () => void }) {
  const [leaves, setLeaves] = useState(tabLeaves);
  const apple = isApplePlatform();
  return (
    <Dialog title="Keyboard shortcuts" width={480} onClose={onClose}>
      <div class="ed-keys">
        <label class="ed-keys-tab"><input type="checkbox" checked={leaves} onChange={() => { onTab(); setLeaves(!leaves); }} />Tab leaves the code instead of indenting</label>
        {[...EDIT_KEYS, ...(more?.length ? [["Turned on in Labs", more] as const] : [])].map(([group, rows]) => <Fragment key={group}>
          <h3>{group}</h3>
          <dl>{rows.map((r) => <Fragment key={r.does}><dt>{r.does}</dt><dd>{((apple && r.mac) || r.keys).split(" ").map((k) => <Kbd key={k}>{formatShortcut(k)}</Kbd>)}</dd></Fragment>)}</dl>
        </Fragment>)}
      </div>
    </Dialog>
  );
}
