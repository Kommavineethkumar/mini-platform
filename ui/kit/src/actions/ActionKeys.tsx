// "Keyboard shortcuts": the keys of everything an app lists (model.ts), as this computer writes them, so a new action's key is in
// it by itself.
import { Fragment, type ComponentChildren } from "preact";
import { Dialog, Kbd } from "../components";
import { formatShortcut } from "../platform";
import { type Action, type ActionGroup, keyRows } from "./model";
import "./actions.css";

export function ActionKeys({ actions, groups, onClose, children }: { actions: readonly Action[]; groups: readonly ActionGroup[]; onClose: () => void; /** A choice about the keys, above them. */ children?: ComponentChildren }) {
  return (
    <Dialog title="Keyboard shortcuts" width={480} onClose={onClose}>
      <div class="act-shortcuts">
        {children}
        {keyRows(actions, groups).map((g) => <Fragment key={g.name}>
          <h3>{g.name}</h3>
          <dl>{g.rows.map((r) => <Fragment key={r.does}><dt>{r.does}</dt><dd>{r.keys.map((k) => <Kbd key={k}>{formatShortcut(k)}</Kbd>)}</dd></Fragment>)}</dl>
        </Fragment>)}
      </div>
    </Dialog>
  );
}
