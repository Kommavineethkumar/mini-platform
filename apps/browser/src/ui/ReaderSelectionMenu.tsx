// The right-click menu on words selected in Reader mode: the page's own menu does not reach here, so the same steps for a
// selection are offered on Reader's text. Only with words selected in the article; anywhere else the usual menu stays. On a
// private tab only the copies are offered, since its words are never handed to another app.
import { useEffect, useState } from "preact/hooks";
import { MenuItem, MenuSep } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import { addToNote, useAddTo } from "../readingNote";
import { copyPassage, type PassageCopy } from "../copyPassage";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, sharePageAction, type PageAction, type PageActionSource } from "../integrations";
import { quietToast } from "../live";
import { readerSelectedText } from "../readerSelection";
import { tabs } from "../state";
import { copyAndToast } from "../tabActions";
import { canAskTeamPage } from "../teamPages";
import { POINT_OUT_LABEL, askTeamPassage } from "../teamPassages";
import { Popup } from "./common";

interface Open { x: number; y: number; text: string; source: PageActionSource }

export function ReaderSelectionMenu({ tabId, isPrivate }: { tabId: string; isPrivate: boolean }) {
  const [menu, setMenu] = useState<Open | null>(null);
  useEffect(() => {
    setMenu(null);
    const onContext = (e: MouseEvent) => {
      const at = e.target as Element | null;
      if (e.defaultPrevented || !at?.closest?.(".reader") || at.closest(".hl-rail,.hl-bar,input,textarea")) return;
      const text = readerSelectedText(), source = text ? capturePageActionSource(tabId) : undefined;
      if (!text || !source) return;
      e.preventDefault();
      // The menu key gives no pointer place: open by the words.
      const r = e.clientX || e.clientY ? null : document.getSelection()?.getRangeAt(0).getBoundingClientRect();
      setMenu({ x: r ? r.left : e.clientX, y: r ? r.bottom + 6 : e.clientY, text, source });
    };
    document.addEventListener("contextmenu", onContext);
    return () => document.removeEventListener("contextmenu", onContext);
  }, [tabId]);
  const addTo = useAddTo(tabId, menu?.text);
  if (!menu) return null;
  const { text, source } = menu;
  const run = (fn: () => unknown) => {
    setMenu(null);
    if (!isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
    void fn();
  };
  const copy = (what: PassageCopy) => run(() => copyPassage(tabId, what, text, source));
  const share = (action: PageAction) => run(() => sharePageAction(tabId, action, text, source));
  return (
    <Popup label="Selected words" x={menu.x} y={menu.y} width={260} onClose={() => setMenu(null)}>
      <MenuItem icon="copy" onClick={() => run(() => copyAndToast(text, "Copied", "Couldn't copy. Select the text and copy it instead.", () => isCurrentPageActionSource(source)))}>Copy</MenuItem>
      <MenuItem icon="copy" onClick={() => copy("source")}>Copy with source</MenuItem>
      <MenuItem icon="link" onClick={() => copy("link")}>Copy link to this passage</MenuItem>
      {!isPrivate && <>
        <MenuSep />
        {addTo.note && <MenuItem icon="note" onClick={() => run(() => addToNote(tabId, text, source))}>{addTo.note}</MenuItem>}
        {addTo.table && <MenuItem icon="grid" onClick={() => run(() => addToNote(tabId, text, source, true))}>{addTo.table}</MenuItem>}
        <MenuItem icon="agent" onClick={() => share("askSelection")}>Ask the agent about the selection</MenuItem>
        <MenuItem icon="note" onClick={() => share("noteSelection")}>Save selection to Notes</MenuItem>
        <MenuItem icon="send" onClick={() => share("sendSelection")}>{SEND_TO}</MenuItem>
        {canAskTeamPage(tabs.value.tabs.find((t) => t.id === tabId)) && <MenuItem icon="share" onClick={() => run(() => askTeamPassage(tabId, text, source))}>{POINT_OUT_LABEL}</MenuItem>}
      </>}
    </Popup>
  );
}
