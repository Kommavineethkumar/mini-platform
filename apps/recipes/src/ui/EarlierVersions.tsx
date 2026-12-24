// "Earlier versions" in a recipe's editor (../versions.ts): folded, and there only when there is one. "Use this version" puts
// its words in the editor and saves nothing, so they can be read first, and one press goes back to what was there.
import { Button } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { type Recipe, appInfo, deviceTzOffset } from "../core";
import { pastWhen } from "../recentlyDeleted";
import { type EarlierVersion, inWords } from "../versions";
import { api } from "./api";

const byWhom = (by: string) => (by === "agent" ? " by the agent" : by.startsWith("app:") ? ` by ${appInfo(by.slice(4)).name}` : "");
export const versionName = (v: EarlierVersion, now: number): string =>
  v.replaced ? `Before the change ${pastWhen(v.replaced.at, deviceTzOffset(), now)}${byWhom(v.replaced.by)}` : "As it came with Mini";

export function EarlierVersions({ recipe, disabled, onUse }: { recipe: Recipe; disabled: boolean; onUse: (recipe: Recipe, name: string) => void }) {
  const [list, setList] = useState<EarlierVersion[]>([]);
  useEffect(() => {
    let live = true;
    // Not readable: the editor is as it is for a recipe with no earlier version.
    Promise.resolve().then(() => api.versions(recipe)).then((l) => { if (live) setList(l); }, () => undefined);
    return () => { live = false; };
  }, [recipe]);
  if (!list.length) return null;
  const now = Date.now();
  return (
    <details class="rc-more">
      <summary>Earlier versions<span class="rc-sub">{list.length}</span></summary>
      <ul class="rd">
        {list.map((v) => {
          const name = versionName(v, now);
          return (
            <li key={v.replaced?.at ?? 0}>
              <span class="rd-main">
                <span class="rd-t">{name}</span>
                <span class="rc-sub">Different from now: {inWords(v.differs)}</span>
              </span>
              <Button size="sm" label={`Use this version: ${name}`} disabled={disabled} onClick={() => onUse(v.recipe, name)}>Use this version</Button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
