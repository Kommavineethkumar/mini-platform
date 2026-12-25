// Whether a thing can be bought, from the words a shop's page shows and from what its own data says. Pure.
//
// A false "it is back" is the mistake that costs a person the most, so when the page and its data disagree the answer is "unknown",
// and nobody is told anything.

import { nativeStock, SIZE_WORDS } from "./stockWords";
import { plainDigits } from "../../core/letters";

/** in: can be bought. low: a few left. out: not now. preorder: can be ordered before it is there. store: only in a shop. ended: never again. */
export type StockState = "in" | "low" | "out" | "preorder" | "store" | "ended" | "unknown";
export interface Stock {
  state: StockState;
  /** "Only 2 left". */
  left?: number;
  /** The page's own words for it. Untrusted. */
  quote?: string;
}
/** It can be bought and sent now. */
export const buyable = (s: StockState): boolean => s === "in" || s === "low";

const DATA: Record<string, StockState> = {
  instock: "in", onlineonly: "in", madetoorder: "in", limitedavailability: "low", outofstock: "out", soldout: "out", backorder: "out", reserved: "out", preorder: "preorder", presale: "preorder", instoreonly: "store", discontinued: "ended",
  available: "in", availablefororder: "in", unavailable: "out", oos: "out", pending: "out",
};
/** From schema.org or a page's meta tags: "https://schema.org/InStock", "in stock", "oos". */
export const dataStock = (v: unknown): StockState | undefined => (typeof v === "string" && v.length < 200 ? DATA[v.replace(/^.*[/#]/, "").toLowerCase().replace(/[^a-z]/g, "")] : undefined);

const OUT = /\b(?:(?:currently|temporarily|now|this item is|is)\s+)?(?:out[- ]of[- ]stock|sold[- ]out|unavailable)\b|\bnot (?:currently )?(?:available|in stock)\b|\bcoming soon\b|\bback in stock soon\b|ausverkauft|vergriffen|(?:derzeit |aktuell |zurzeit |momentan )?nicht (?:mehr )?(?:lieferbar|verfügbar|vorrätig|auf lager)|en rupture|rupture de stock|épuisé(?:e|s|es)?|indisponible|\bagotad[oa]s?\b|sin stock|no disponible|esaurit[oaie]|non disponibile|uitverkocht|niet (?:op voorraad|leverbaar|beschikbaar)|esgotad[oa]s?|indisponível|slutsåld|slut i lager|udsolgt|utsolgt|wyprzedan|vyprodáno|^complet$|victime de son succès|\bfuera de stock\b|\bsin existencias\b|\bfora de stock\b|\bsem estoque\b/iu;
const ENDED = /\bno longer (?:available|sold|made)\b|\bdiscontinued\b|nicht mehr erhältlich|n['’]est plus (?:disponible|vendu)|définitivement épuisé|n['’]est plus (?:commercialisé|fabriqué|produit)|ya no está disponible|ya no se (?:fabrica|vende)|descatalogad|discontinuad|descontinuad|fuori produzione|non più (?:disponibile|in produzione)|fora de (?:linha|catálogo)|niet meer (?:leverbaar|verkrijgbaar)|uit het assortiment|uit productie|(?:produkt|artikel) (?:wurde )?eingestellt|nicht mehr (?:hergestellt|produziert)/iu;
/** The button of a page with nothing to sell. */
const ASK = /^(?:(?:e-?mail|notify|tell|remind) me(?: when| if)?(?: (?:it'?s |back |in )*(?:available|in stock|back))?|get notified|join (?:the )?wait ?list|waitlist(?: me)?|add to wait ?list|benachrichtigen(?:,? wenn .{0,20})?|benachrichtig(?:e|t) mich.{0,40}|informier(?:e|t) mich.{0,40}|(?:me prévenir|m['’](?:avertir|alerter)|prévenez-moi|alertez-moi|prévenir-moi).{0,40}|(?:avísame|avisarme|notifícame).{0,40}|(?:avvisami|avvertimi|avvisatemi).{0,40}|(?:avise-me|me avise|avisar-me|avisa-me).{0,40}|(?:mail (?:mij|me)|waarschuw (?:mij|me)|stuur (?:mij|me) een (?:mail|bericht)|laat (?:het )?(?:mij|me) weten).{0,40})[.!]?$/iu;
const LEFT = /(?:only|just|last|hurry,?|nur noch|noch|plus que|il ne reste que|solo quedan?|quedan|solo|nog(?: maar)?|ultim[ei]|restam)\s+(\d{1,3})\s*(?:left|remaining|pieces?|items?|units?|in stock|pairs?|stück|stk|verfügbar|auf lager|en stock|articles?|exemplaires?|unidades?|pezzi|disponibil[ie]|op voorraad|stuks|unidade)|\b(\d{1,3})\s+(?:left(?: in stock)?|in stock|remaining|auf lager|en stock|op voorraad)\b|(?:nur noch|plus que|il ne reste (?:plus )?que|(?:solo|sólo) quedan?|quedan solo|restam (?:apenas|só)|só restam|nog maar|ne restano solo|solo)\s+(\d{1,3})\s*(?:unidades?|unidade|rimast[iae](?: in magazzino)?|places?|entradas|plätze|plaatsen|posti|lugares)?[.!]*$/iu;
const FEW = /\b(?:few|limited)\s+(?:left|pieces? left|items? left|stock|remaining|quantity)\b|\bselling fast\b|\balmost gone\b|\blow (?:in )?stock\b|wenige (?:verfügbar|auf lager)|nur noch wenige|derniers? (?:articles?|exemplaires?)|últimas unidades|ultimi pezzi|laatste (?:stuks|kaarten|tickets|plaatsen|exemplaren)|dernières (?:places|pièces)|derniers billets|últimas (?:entradas|plazas|vagas)|últimos (?:ingressos|bilhetes|lugares)|ultimi (?:posti|biglietti)|letzte (?:plätze|karten|tickets|exemplare|stücke)|rest(?:plätze|karten)\b/iu;
const IN = /^(?:currently |usually )?(?:in[- ]stock|available(?: now)?|ready to ship)\b|\b(?:is|are|item) in stock\b|^(?:sofort |ab |auf |an )?lager(?:nd)?\b|sofort (?:lieferbar|verfügbar)|\ban lager\b|\bauf lager\b|\ben stock\b|^disponible\b|^disponibile\b|\bop voorraad\b|\bem estoque\b|^i lager\b|^på lager\b|^skladem\b|^(?:sofort |wieder )?verfügbar$|^il reste des (?:places|billets)|^disponível\b|disponibilità immediata|^direct leverbaar|^pronta entrega\b|^op voorraad/iu;
const BUY = /^(?:add (?:item )?to (?:cart|bag|basket|trolley|my bag)|buy (?:it )?now|buy|order now|in den (?:warenkorb|einkaufswagen)|jetzt kaufen|ajouter au panier|acheter|añadir (?:al carrito|a la cesta)|comprar(?: ahora| agora)?|agregar al carrito|aggiungi al carrello|acquista|in (?:winkelwagen|mijn winkelmand(?:je)?)|adicionar ao carrinho|lägg i (?:varukorgen|varukorg)|(?:tickets?|karten|jetzt tickets?) kaufen|jetzt bestellen|kaufen|in den warenkorb legen|réserver (?:mes|des|vos) (?:billets|places)|acheter (?:maintenant|des billets|mes billets)|comprar (?:entradas|ingressos|bilhetes|já|boletos)|añadir a la bolsa|acquista (?:ora|subito|(?:i )?biglietti)|compra ora|colocar no carrinho|adicionar à sacola|bestel (?:nu|tickets|kaarten)|koop (?:nu|tickets|kaarten)|nu (?:kopen|bestellen)|(?:tickets|kaarten) (?:kopen|bestellen)|toevoegen aan winkelwagen)[.!]?$/iu;
/** The same button on a line with others: "S M L Add to cart". */
const BUY_AMONG = /(?<!\p{L})(?:add (?:item )?to (?:cart|bag|basket|trolley)|in den (?:warenkorb|einkaufswagen)|ajouter au panier|añadir al carrito|aggiungi al carrello|in winkelwagen)(?!\p{L})/iu;
const buys = (line: string): boolean => BUY.test(line) || nativeStock(line)?.is === "buy" || (line.length <= 80 && BUY_AMONG.test(line));
const PREORDER = /^(?:pre-?order(?: now)?|(?:jetzt )?vorbestellen|précommander(?: maintenant)?|reservar|(?:comprar en )?preventa|preordina(?: ora)?|(?:comprar (?:na|em) )?pré-venda|(?:nu )?pre-?orderen)[.!]?$/iu;
/** Not about whether the thing itself can be bought. */
const ELSE = /pick-?up|collect|cash on delivery|\bcod\b|\bemi\b|exchange|pin ?code|postcode|in[- ]store|this store|nearby|showroom|filiale|abhol|magasin|boutique|retrait|tienda|recogida|sucursal|negozio|ritiro|\bloja\b|retirada|filiaal|\bwinkel\b|afhalen|ophalen|gift ?wrap|express|same[- ]day|coupon|offer|variant sold out|review|size guide|notify me of|new posts/iu;
/** "XS - Sold out", "Size 9 (out of stock)": about one size. */
const ONE = new RegExp(String.raw`^(?:size|größe|taille|talla|taglia|tamanho|maat|uk|us|eu|${SIZE_WORDS})?\s*:?\s*([\p{L}\p{N}][\p{L}\p{N}.,/ "”]{0,18}?)\s*(?:[-–—:|(,]|\bis\b|(?<=\s)(?=sold|out of|in stock|only|unavailable|not |notify|ausverkauft|nicht|épuisé|agotad|esaurit|uitverkocht))\s*([^()]{3,40}?)\)?$`, "iu");

export interface SeenStock {
  /** What the page says in so many words. */
  said: Stock | null;
  /** There is a button that buys it. */
  buy: boolean;
  /** Sizes the page itself says something about. */
  sizes: { name: string; state: StockState; left?: number }[];
}

const SIZE_NAME = /^(?:(?:size|uk|us|eu|it|fr)\s*)?(?:\d{1,3}(?:[.,]\d)?(?:\s?(?:cm|mm|ml|l|kg|g|gb|tb|y|m|"))?|\d{0,2}x{0,4}[sl]|m|one size|free size|small|medium|large|x-?large|king|queen|single|double|\d{1,2}\s?[-/]\s?\d{1,2}(?:\s?y(?:ears)?)?)$/iu;
/** "XS", "9.5", "EU 42", "128 GB": the name of a size. */
export const isSize = (name: string): boolean => name.length <= 24 && SIZE_NAME.test(name);
/** Words that say whether something can be bought, about one line. */
function stateOf(line: string): Stock | null {
  const native = nativeStock(line);
  if (native && native.is !== "buy" && native.is !== "ask" && native.is !== "preorder") return { state: native.is, ...(native.left ? { left: native.left } : {}) };
  if (ENDED.test(line)) return { state: "ended" };
  if (OUT.test(line)) return { state: "out" };
  const left = LEFT.exec(line), n = left ? Number(left[1] ?? left[2] ?? left[3]) : Number.NaN;
  if (n === 0) return { state: "out" };
  if (n > 0) return n <= 20 ? { state: "low", left: n } : { state: "in" };
  if (FEW.test(line)) return { state: "low" };
  return IN.test(line) ? { state: "in" } : null;
}

/** The line is about buying the thing: a button, or whether it is there. */
export const aboutStock = (raw: string): boolean => { const line = plainDigits(raw); return line.length <= 110 && (buys(line) || nativeStock(line) !== null || ASK.test(line) || PREORDER.test(line) || (!ELSE.test(line) && stateOf(line) !== null)); };

/** What the lines about the thing itself say. The caller leaves out menus and what is sold beside it. */
export function seenStock(lines: readonly string[]): SeenStock {
  const said: Stock[] = [], sizes = new Map<string, SeenStock["sizes"][number]>();
  let buy = false, ask = false, pre = false;
  for (const raw of lines) {
    if (raw.length > 110) continue;
    const line = plainDigits(raw), native = nativeStock(line)?.is;
    if (buys(line)) { buy = true; continue; }
    if (PREORDER.test(line) || native === "preorder") { pre = true; continue; }
    if (ASK.test(line) || native === "ask") { ask = true; continue; }
    if (ELSE.test(line)) continue;
    const one = ONE.exec(line), name = one?.[1]?.trim() ?? "";
    if (one && SIZE_NAME.test(name) && !/^(?:one|free) size$/iu.test(name)) { const s = stateOf(one[2] ?? "") ?? (ASK.test((one[2] ?? "").trim()) ? { state: "out" as const } : null); if (s) { sizes.set(name.toLowerCase(), { name, state: s.state, ...(s.left ? { left: s.left } : {}) }); continue; } }
    const s = stateOf(line);
    if (s) said.push({ ...s, quote: raw });
  }
  const out = said.find((s) => s.state === "ended") ?? said.find((s) => s.state === "out"), low = said.find((s) => s.left) ?? said.find((s) => s.state === "low"), yes = said.find((s) => s.state === "in");
  let state: Stock | null = null;
  // Words both ways, or "sold out" beside a button that buys: this page can't say.
  if (out) state = yes || low || buy ? { state: "unknown", ...(out.quote ? { quote: out.quote } : {}) } : out;
  else if (low) state = low;
  else if (yes) state = yes;
  else if (pre && !buy) state = { state: "preorder" };
  else if (ask && !buy) state = { state: "out" };
  return { said: state, buy, sizes: [...sizes.values()] };
}

/** One answer from the page's words and its data. They have to agree on the one thing that matters: whether it can be bought. */
export function settleStock(data: StockState | undefined, seen: SeenStock): Stock {
  const said = seen.said;
  if (!data) return said ?? { state: seen.buy ? "in" : "unknown" };
  if (!said) return { state: data };
  if (said.state === "unknown") return buyable(data) && seen.buy ? { state: data } : { state: "unknown", ...(said.quote ? { quote: said.quote } : {}) };
  if (buyable(data) === buyable(said.state)) return said.state === "in" && data === "low" ? { ...said, state: "low" } : said;
  return { state: "unknown", ...(said.quote ? { quote: said.quote } : {}) };
}
