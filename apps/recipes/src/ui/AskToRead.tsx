// Before a run, and where a routine is set up: a step reads what an app gives to recipes only once the person turned that on there
// (../privateReads.ts). The yes is that app's own setting, pressed there by the person: Recipes says what to turn on and opens it.
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { type Recipe, appInfo } from "../core";
import { type PrivateApp, privateAppsOf } from "../privateReads";

export const openSwitch = (a: Pick<PrivateApp, "app" | "row">) => mini.ui.openView({ app: "core", view: "library", params: { appId: a.app, section: "settings", row: a.row } });

const NONE: PrivateApp[] = [];
/** The apps whose switch is off. None while it is not known, or when the app is not here: that has a row of its own. */
export function useSwitchesOff(recipe: Pick<Recipe, "steps">): PrivateApp[] {
  const [off, setOff] = useState<PrivateApp[]>(NONE);
  const apps = privateAppsOf(recipe), key = apps.map((a) => a.app).join(" ");
  useEffect(() => {
    if (!key) { setOff(NONE); return; }
    let live = true;
    const isOff = (a: PrivateApp) => mini.call<{ on?: unknown }>(a.allowed, {}).then((r) => r?.on === false, () => false);
    const look = () => { if (!document.hidden) void Promise.all(apps.map(isOff)).then((is) => { if (live) setOff(apps.filter((_, i) => is[i])); }); };
    look();
    // Back from the app's settings: the question goes once the answer is yes.
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => { live = false; window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [key]);
  return off;
}

/** One row of what a run still needs. `first`: it is the next step, so it has the screen's one primary button. */
export const SwitchRow = ({ a, first }: { a: PrivateApp; first: boolean }) => (
  <div class="rc-app rc-switch">
    <span class="rc-tile"><Icon name={appInfo(a.app).icon} size={14} /></span>
    <span class="grow">{a.needs}<span class="rc-sub">{a.say}</span></span>
    <Button size="sm" kind={first ? "primary" : ""} onClick={() => openSwitch(a)}>{a.button}</Button>
  </div>
);

/** The same where a routine is set up: until it is on, each run stops there and says so in its history. */
export function AskToRead({ recipe }: { recipe: Pick<Recipe, "steps"> }) {
  return <>{useSwitchesOff(recipe).map((a) => (
    <div class="rc-group" key={a.app}>
      <div class="cap">{a.needs}</div>
      <div class="rc-sub">{a.say} Until then each run stops there and writes nothing.</div>
      <div><Button size="sm" onClick={() => openSwitch(a)}>{a.button}</Button></div>
    </div>
  ))}</>;
}
