// "Find any action" in the Editor (F1): the kit's list (@mini/kit/src/actions) over what App.tsx says can be done now, and at its
// end the Labs of the Editor that are off and answer what was typed. Loaded with the first press.
import { mini } from "@mini/sdk";
import { ActionPicker } from "@mini/kit/src/actions/ActionPicker";
import type { Action } from "@mini/kit/src/actions/model";
import { keepUses } from "@mini/kit/src/actions/uses";
import { settings } from "../../manifest.json";
import { GROUPS } from "../keys/list";
import { labSwitchOn } from "../labSwitch";

const APP = "dev.mini.editor";
const uses = keepUses(() => mini.kv);

export function FindAction({ actions, onClose, home }: { actions: readonly Action[]; onClose: () => void; home: () => void }) {
  const others = actions.filter((a) => a.id !== "find.action"); // it is open
  const labs = settings.filter((s) => s.key.startsWith("labs") && !labSwitchOn(s.key)).map((s) => ({ key: s.key, name: s.title.replace(/^Labs: /, ""), about: s.description ?? "" }));
  return <ActionPicker actions={others} groups={GROUPS} uses={uses} labs={labs} onClose={onClose} home={home}
    onLab={(lab) => { mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: `lab-${APP}/${lab.key}` } }); }} />;
}
