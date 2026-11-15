import { MenuItem } from "@mini/kit";
import { sharePageAction, type PageAction } from "../integrations";

export function PageActions({ tabId, selection, onDone }: { tabId: string; selection?: string; onDone(): void }) {
  const run = (action: PageAction) => { onDone(); void sharePageAction(tabId, action, selection); };
  return <>
    <MenuItem icon="agent" onClick={() => run("askPage")}>Ask Agent about Page</MenuItem>
    <MenuItem icon="file" onClick={() => run("notePage")}>Save Page to Notes</MenuItem>
    <MenuItem icon="play" onClick={() => run("recipe")}>Run Recipe on Page…</MenuItem>
    {(selection === undefined || !!selection) && <>
      <MenuItem icon="agent" onClick={() => run("askSelection")}>Ask Agent about Selection</MenuItem>
      <MenuItem icon="file" onClick={() => run("noteSelection")}>Save Selection to Notes</MenuItem>
      <MenuItem icon="code" onClick={() => run("editor")}>Open Selection in Editor</MenuItem>
      {(!selection || selection.length <= 2000) && <MenuItem icon="play" onClick={() => run("speak")}>Read Selection Aloud</MenuItem>}
    </>}
  </>;
}
