// Whether a page is served from this computer. Labs: Open the code for this part (../partcode).
import { parseUrl } from "./url";

/** A page served from this computer: the kind a person is building. An address on the network is somebody's site. */
export function onThisComputer(address: string | undefined): boolean {
  const u = address ? parseUrl(address) : null;
  if (!u || !/^https?:$/.test(u.protocol)) return false;
  const h = u.host.replace(/:\d+$/, "").toLowerCase();
  return h === "localhost" || h.endsWith(".localhost") || h === "[::1]" || h === "0.0.0.0" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}
