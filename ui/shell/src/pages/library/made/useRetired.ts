// Whether an app that is not shared in the open place any more was retired there. Asked only when its page finds nothing in the catalogue.
import { useEffect, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { catalogVersion } from "../../../state";
import { keepChanged } from "../../../state/keepApp";
import { retiredHere, type RetiredApp } from "../keepModel";
import { contextKey } from "../savedCatalog";

export type Gone = { is: "looking" } | { is: "no" } | { is: "retired"; entry: RetiredApp };

export function useRetired(id: string, tree: ContextsTree | null | undefined, missing: boolean): Gone {
  const key = missing ? `${tree?.active ? contextKey(tree.active) : ""} ${id}` : "", news = catalogVersion.value + keepChanged.value;
  const [got, setGot] = useState<{ key: string; gone: Gone }>({ key: "", gone: { is: "looking" } });
  useEffect(() => {
    if (!key) return;
    let live = true;
    const say = (entry?: RetiredApp) => { if (live) setGot({ key, gone: entry ? { is: "retired", entry } : { is: "no" } }); };
    // A Portal that cannot say is read as "not shared here", which is as true.
    retiredHere(tree).then((all) => say(all.find((e) => e.packageId === id)), () => say());
    return () => { live = false; };
  }, [key, news]);
  return !missing ? { is: "no" } : got.key === key ? got.gone : { is: "looking" };
}
