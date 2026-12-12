// Minimal browser fixture for the real Shell restoration component; it makes no Host calls.
import { render } from "preact";
import { ResumeStrip } from "./ResumeStrip";
import { politeText } from "../state/announce";
import { emptyLayout } from "../state/layout";
import { noteRestore } from "../state/restoreFocus";
import { focusedId, layout, resumeInfo } from "../state/store";

const id = "fixture-browser";
layout.value = { ...emptyLayout(), items: [{ id, appId: "dev.mini.browser", viewId: "main", slot: "pane" }] };
focusedId.value = id;
resumeInfo.value = { paneNames: ["Browser"], pendingRequests: 0 };
render(<ResumeStrip />, document.querySelector("#resume")!);
const typed: string[] = [];
let announcedAtFirstKey: boolean | undefined;
document.querySelector("#draft")!.addEventListener("keydown", event => {
  if (!event.isTrusted) return;
  announcedAtFirstKey ??= !!politeText.value;
  typed.push((event as KeyboardEvent).key);
});
Object.assign(window, {
  restoreFixture: {
    begin: () => noteRestore("Restored 1 pane: Browser."),
    announcement: () => politeText.value,
    trustedKeys: () => typed,
    announcedAtFirstKey: () => announcedAtFirstKey,
    addPane: () => {
      const pane = document.createElement("iframe");
      pane.dataset.item = id;
      pane.title = "Restored Browser";
      pane.srcdoc = '<!doctype html><input aria-label="Pane input">';
      document.body.append(pane);
    },
  },
});
