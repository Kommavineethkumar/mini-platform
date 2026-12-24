// "Keyboard shortcuts" in More: the Editor's keys, as this computer writes them.
import { Fragment } from "preact";
import { Dialog, Kbd } from "@mini/kit/src/components";
import { formatShortcut, isApplePlatform } from "@mini/kit/src/platform";
import { EDIT_KEYS } from "./list";
import "./keys.css";

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const apple = isApplePlatform();
  return (
    <Dialog title="Keyboard shortcuts" width={480} onClose={onClose}>
      <div class="ed-keys">
        {EDIT_KEYS.map(([group, rows]) => <Fragment key={group}>
          <h3>{group}</h3>
          <dl>{rows.map((r) => <Fragment key={r.does}><dt>{r.does}</dt><dd>{((apple && r.mac) || r.keys).split(" ").map((k) => <Kbd key={k}>{formatShortcut(k)}</Kbd>)}</dd></Fragment>)}</dl>
        </Fragment>)}
      </div>
    </Dialog>
  );
}
