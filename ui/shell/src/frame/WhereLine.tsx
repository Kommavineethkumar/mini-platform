// "Dates, clock and amounts as in Germany. Change", under the first things to do: Mini worked the country out, so it says so where a wrong
// guess is one press from right. Where nothing said a country it asks for one instead.
import { LinkButton } from "@mini/kit";
import { region } from "../state/region";
import { openView } from "../state/store";

export function WhereLine() {
  const at = region.value;
  const open = () => openView({ appId: "core", viewId: "settings", params: { section: "general", row: "region" } });
  let name = "";
  try { name = at ? new Intl.DisplayNames(["en"], { type: "region" }).of(at.country) ?? "" : ""; } catch { /* the question stands */ }
  return <p class="first-run-hint">{name ? `Dates, clock and amounts as in ${name}. ` : "Dates, clock and amounts go by this computer’s language. "}<LinkButton onClick={open}>{name ? "Change" : "Choose a country"}</LinkButton></p>;
}
