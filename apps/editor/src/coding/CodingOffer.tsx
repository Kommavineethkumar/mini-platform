// One quiet line where no file is open, the first time the folder is a code project and none of Mini's coding extras is on. It turns
// nothing on: its button opens the Coding set in Settings, and either button ends it for good, in every workspace.
import { Button } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { fsx } from "../files";
import { codingOn, openCodingSet } from "./set";

const PROJECT = new Set(["package.json", "Cargo.toml", "pyproject.toml", "go.mod"]);

/** Answered in this window already, also where the answer could not be kept. */
let ended = false;
/** The Editor's own setting `codingOffer`: one answer for every workspace. Until the settings are here there is nothing to say. */
const open = (): boolean => { try { return !ended && !!mini.settings && mini.settings.codingOffer !== false; } catch { return false; } };

/** `entries`: what the top folder holds. `.git` is not among them (files.ts), so it is asked for only when no other file says it. */
export function CodingOffer({ entries }: { entries: readonly { name: string }[] }) {
  const now = () => open() && !codingOn();
  const [offer, setOffer] = useState(now), [git, setGit] = useState(false);
  useEffect(() => { const off = mini.on("settings", () => setOffer(now())); setOffer(now()); return off; }, []);
  const known = entries.some((e) => PROJECT.has(e.name)), ask = offer && !known && entries.length > 0;
  useEffect(() => {
    if (!ask) { setGit(false); return; }
    let live = true;
    void fsx.stat(".git").then((s) => { if (live) setGit(s.exists === true); }, () => {});
    return () => { live = false; };
  }, [ask, entries]);
  if (!offer || !(known || git)) return null;
  const end = () => { ended = true; setOffer(false); void mini.updateSettings({ codingOffer: false }).catch((e) => console.warn("[editor] could not keep that the coding extras were offered", e)); };
  return (
    <div class="coding-offer" role="note" aria-label="Coding extras">
      <p>This looks like a code project. Turn on Mini's coding extras?</p>
      <span><Button size="sm" onClick={() => { end(); openCodingSet(); }}>See coding extras</Button><Button size="sm" kind="ghost" onClick={end}>Not now</Button></span>
    </div>
  );
}
