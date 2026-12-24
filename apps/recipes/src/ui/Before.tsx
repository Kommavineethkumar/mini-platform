// Before a run, in a recipe's sheet: what it still needs with the press that gets it, and what it leaves behind. (What a run
// did, once it is done, is RunDid.tsx.)
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { type Recipe, appInfo } from "../core";
import { leavesBehind, openAppsOf } from "../needs";
import type { ActionInfo } from "./api";
import { connectModel } from "./setup";

const withThe = (app: string) => (app === "dev.mini.browser" ? "the Browser" : appInfo(app).name);

/** A model that is missing, and an app that must be open while the recipe runs. (An app that isn't here has its own row, `getApps`.) */
export function BeforeRun({ recipe, noModel, actions, installed }: { recipe: Recipe; noModel: boolean; actions: readonly ActionInfo[]; installed: ReadonlySet<string> }) {
  const open = openAppsOf(recipe, actions).filter((a) => installed.has(a));
  if (!noModel && !open.length) return null;
  return (
    <div class="rc-apps rc-before">
      {noModel && (
        <div class="rc-app">
          <span class="rc-tile agent"><Icon name="agent" size={14} /></span>
          <span class="grow">Needs a model<span class="rc-sub">Mini's agent does part of this, with a model you choose.</span></span>
          <Button size="sm" kind="primary" onClick={connectModel}>Connect a model</Button>
        </div>
      )}
      {open.map((a) => (
        <div class="rc-app" key={a}>
          <span class="rc-tile"><Icon name={appInfo(a).icon} size={14} /></span>
          <span class="grow">Keep {withThe(a)} open while it runs</span>
          <Button size="sm" onClick={() => mini.ui.openView({ app: a, view: "main", slot: "pane" })}>Open {withThe(a)}</Button>
        </div>
      ))}
    </div>
  );
}

/** "What it leaves behind", once the host's list says enough to tell. */
export function Leaves({ recipe, actions }: { recipe: Recipe; actions: readonly ActionInfo[] }) {
  const words = leavesBehind(recipe, actions);
  return words ? <div class="rc-leaves"><div class="lbl">What it leaves behind</div><div>{words}</div></div> : null;
}
