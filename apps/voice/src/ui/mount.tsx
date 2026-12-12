import "@mini/kit";
import { render } from "preact";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";
import { Main } from "./Main";
import "../styles.css";

export function mountUi(root: HTMLElement, host: Host, settings: { current: VoiceSettings }) {
  render(<Main host={host} settings={settings} />, root);
}
