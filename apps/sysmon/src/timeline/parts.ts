// What a part of Mini is called in the record, from the id the host gives it. Only these names are kept: never an address, a file
// or a page title, which the host does not say either.
import { appName } from "../core/format";
import { safe } from "../core/report";

export const REST = "Everything else";

export function partName(id: string): string {
  const [kind = "", rest = ""] = id.split(":"), app = rest ? safe(appName(rest.split("/")[0]), "") : "";
  switch (kind) {
    case "host": return "Mini";
    case "webview": return app ? `${app} pages` : "Web pages";
    case "engine": return app || "Browser engine";
    case "service": return app ? `${app} helper` : "App helpers";
    case "terminal": return "Terminals";
    default: return "Helper programs";
  }
}
