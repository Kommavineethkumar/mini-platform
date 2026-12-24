// A tiny tea shop that lives inside Tests, so a person can try everything without an address of their own and without the
// internet. `.test` names are kept free for this (RFC 6761): no site can ever have one, and nothing sent here leaves Tests.
import { hostOf, readQuery, splitUrl } from "./address";
import { parseJson } from "./json";
import { newCollection, newReq } from "./request";
import { type Collection, type Path, type Wire, type WireAnswer, newId } from "./types";
import { placeOf } from "./json";

export const PRACTICE_HOST = "teashop.test";
export const isPractice = (url: string): boolean => hostOf(url).toLowerCase() === PRACTICE_HOST;

const TEAS = [
  { id: 1, name: "Assam", price: 4.5, inStock: true, tags: ["black", "strong"] },
  { id: 2, name: "Sencha", price: 6, inStock: true, tags: ["green"] },
  { id: 3, name: "Rooibos", price: 3.75, inStock: false, tags: ["no caffeine"] },
];

/** The shop's answers. Orders are kept while this view is open. */
export function practiceShop(): (w: Wire) => WireAnswer {
  const orders = new Map<string, { id: string; tea: string; count: number; total: number; status: string }>();
  let next = 1041;
  return (w) => {
    const { path } = splitUrl(w.url), say = (status: number, body: unknown, more: Record<string, string> = {}): WireAnswer => ({ status, url: w.url, headers: { "content-type": "application/json", server: "tea-shop", ...more }, body: JSON.stringify(body, null, 2), elapsedMs: 9 + (w.url.length % 23), redirects: [] });
    const parts = path.split("/").filter(Boolean);
    if (parts[0] === "teas" && parts.length === 1 && w.method === "GET") {
      const tag = readQuery(w.url).find((q) => q.name === "tag")?.value;
      const teas = tag ? TEAS.filter((t) => t.tags.includes(tag)) : TEAS;
      return say(200, { count: teas.length, teas });
    }
    if (parts[0] === "teas" && parts.length === 2 && w.method === "GET") {
      const tea = TEAS.find((t) => String(t.id) === parts[1]);
      return tea ? say(200, tea) : say(404, { error: "There is no such tea." });
    }
    if (parts[0] === "orders" && parts.length === 1 && w.method === "POST") {
      const order = parseJson(w.body ?? "")?.value as { tea?: unknown; count?: unknown } | null | undefined;
      const tea = TEAS.find((t) => t.name === order?.tea), count = Number(order?.count ?? 1);
      if (!tea || !(count > 0)) return say(422, { error: "Name a tea we sell, and how many." });
      const id = `T-${next++}`, made = { id, tea: tea.name, count, total: tea.price * count, status: "brewing" };
      orders.set(id, made);
      return say(201, made, { location: `/orders/${id}` });
    }
    if (parts[0] === "orders" && parts.length === 2) {
      const order = orders.get(parts[1] ?? "");
      if (!order) return say(404, { error: "There is no such order." });
      if (w.method === "DELETE") { orders.delete(order.id); return { status: 204, url: w.url, headers: { server: "tea-shop" }, body: "", elapsedMs: 8, redirects: [] }; }
      return say(200, order);
    }
    return say(404, { error: "The tea shop has /teas and /orders." });
  };
}

/** Four requests that show sending, checks, a value kept for the next request, and one check that does not hold. */
export function practiceSet(): Collection {
  const at = (...path: Path) => ({ on: "body" as const, path, at: placeOf(path) }), id = () => newId("k");
  return newCollection("Tea shop", [
    newReq({ name: "See the teas", url: `https://${PRACTICE_HOST}/teas`, checks: [{ id: id(), on: "status", op: "is", value: "200" }, { id: id(), ...at("teas"), op: "atLeast", value: "3" }] }),
    newReq({ name: "Order some tea", method: "POST", url: `https://${PRACTICE_HOST}/orders`, body: { kind: "json", text: '{\n  "tea": "Sencha",\n  "count": 2\n}', fields: [] },
      checks: [{ id: id(), on: "status", op: "is", value: "201" }, { id: id(), ...at("total"), op: "is", value: "12", kind: "number" }], keeps: [{ id: newId("v"), name: "order", path: ["id"], at: "$.id" }] }),
    newReq({ name: "Look up the order", url: `https://${PRACTICE_HOST}/orders/{{order}}`, checks: [{ id: id(), ...at("status"), op: "is", value: "ready", kind: "text" }] }),
    newReq({ name: "Cancel the order", method: "DELETE", url: `https://${PRACTICE_HOST}/orders/{{order}}`, checks: [{ id: id(), on: "status", op: "is", value: "204" }] }),
  ]);
}
