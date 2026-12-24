// Before a run, in a recipe's sheet: what it still needs with the press that gets it, and what it leaves behind. (What a run
// did, once it is done, is RunDid.tsx.)
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { type Recipe, appInfo } from "../core";
import type { PrivateApp } from "../privateReads";
import { leavesBehind, openAppsOf } from "../needs";
import { withInner } from "../runsAnother";
import type { ActionInfo } from "./api";
import { SwitchRow } from "./AskToRead";
import { connectModel } from "./setup";
import { useOtherRecipes } from "./useInnerRuns";

const withThe = (app: string) => (app === "dev.mini.browser" ? "the Browser" : appInfo(app).name);

/** A model that is missing, a switch that is off in an app it reads (`off`), and an app that must be open while the recipe runs. (An app that isn't here has its own row, `getApps`.) */
export function BeforeRun({ recipe, noModel, off, actions, installed }: { recipe: Recipe; noModel: boolean; off: readonly PrivateApp[]; actions: readonly ActionInfo[]; installed: ReadonlySet<string> }) {
  const open = openAppsOf(recipe, actions).filter((a) => installed.has(a));
  if (!noModel && !off.length && !open.length) return null;
  return (
    <div class="rc-apps rc-before">
      {noModel && (
        <div class="rc-app">
          <span class="rc-tile agent"><Icon name="agent" size={14} /></span>
          <span class="grow">Needs a model<span class="rc-sub">Mini's agent does part of this, with a model you choose.</span></span>
          <Button size="sm" kind="primary" onClick={connectModel}>Connect a model</Button>
        </div>
      )}
      {off.map((a, i) => <SwitchRow key={a.app} a={a} first={i === 0 && !noModel} />)}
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
  const others = useOtherRecipes(recipe);
  const words = others ? leavesBehind(withInner(recipe, (id) => others.get(id), actions), actions) : "";
  return words ? <div class="rc-leaves"><div class="lbl">What it leaves behind</div><div>{words}</div></div> : null;
}
