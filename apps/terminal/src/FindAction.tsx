// "Find any action" in Terminal (F1), and its "Keyboard shortcuts": the kit's lists (@mini/kit/src/actions) over what App.tsx says
// can be done now, with the Labs of Terminal that are off and answer what was typed. Loaded with the first press.
import { mini } from "@mini/sdk";
import { ActionKeys } from "@mini/kit/src/actions/ActionKeys";
import { ActionPicker } from "@mini/kit/src/actions/ActionPicker";
import type { Action } from "@mini/kit/src/actions/model";
import { keepUses } from "@mini/kit/src/actions/uses";
import { settings } from "../manifest.json";
import { GROUPS } from "./actionGroups";

const APP = "dev.mini.terminal";
const uses = keepUses(() => mini.kv);

export function FindAction({ actions, on, onClose, home }: { actions: readonly Action[]; /** Whether a switch of Terminal's own settings is on. */ on: (key: string) => boolean; onClose: () => void; home: () => void }) {
  const others = actions.filter((a) => a.id !== "find.action"); // it is open
  const labs = settings.filter((s) => s.key.startsWith("labs") && !on(s.key)).map((s) => ({ key: s.key, name: s.title.replace(/^Labs: /, ""), about: s.description ?? "" }));
  return <ActionPicker actions={others} groups={GROUPS} uses={uses} labs={labs} onClose={onClose} home={home}
    onLab={(lab) => { mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: `lab-${APP}/${lab.key}` } }); }} />;
}
export const Shortcuts = ({ actions, onClose }: { actions: readonly Action[]; onClose: () => void }) => <ActionKeys actions={actions} groups={GROUPS} onClose={onClose} />;
