// A page that mounts one FramePreview by hand, for src/pages/themes/themes.browser.mjs. Not part of the shipped bundle (index.html is the only entry).
import { render } from "preact";
import "@mini/kit";
import "../../src/styles.css";
import { FramePreview, type FramePreviewProps } from "../../src/pages/themes/FramePreview";
import { BUILTIN_PACKS } from "../../src/state/themePack";

const host = document.getElementById("root") ?? document.body;
Object.assign(window, { __themes: {
  packs: [{ id: "classic", name: "Mini", frame: "classic" }, ...BUILTIN_PACKS.map((p) => ({ id: p.id, name: p.name, frame: p.frame }))],
  /** Draw a preview in the page, or take it away with null. */
  mount(props: FramePreviewProps | null) { render(props ? <FramePreview {...props} /> : null, host); },
} });
