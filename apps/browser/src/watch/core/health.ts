// Whether what came back is the page at all. A watch must never take an error page, a robot check, a sign-in form or half a page for
// news, and must never go quiet about a page it cannot read. Pure. What is said about it, and when, is core/trouble.ts.
import { looksSignedIn } from "../../core/lookAgain";
import { sizeOf, wordsOn } from "./page";
import { readShopText, sells } from "./shop";
import type { Memory, ProblemCode, Reading } from "./types";

/** An answer that is no page, by its number. */
export function statusProblem(status: number): ProblemCode | null {
  if (status >= 200 && status < 300) return null;
  if (status === 404 || status === 410) return "gone";
  if (status === 401) return "sign_in";
  if (status === 407) return "offline"; // the network's own gate, not the site
  if (status === 408) return "slow";
  if (status === 429) return "slow_down";
  return status >= 500 ? "site_error" : "refused";
}

/** A plain request that brought no answer: what the host said of it (`net.fetch`, crates/mini-caps/src/net.rs). */
export function errorProblem(e: { code?: string; message?: string; detail?: { reason?: string } } | null | undefined): ProblemCode {
  const code = e?.code ?? "", words = e?.message ?? "";
  if (code === "timeout") return "slow";
  if (code === "forbidden") return "not_public";
  if (e?.detail?.reason === "certificate") return "unsafe";
  if (/larger than/.test(words)) return "too_large";
  if (/no such address|failed to lookup address|dns error/i.test(words)) return "no_site";
  if (code === "upstream_error" || code === "invalid_input") return "offline";
  return /^capability_|^denied|^request_/.test(code) ? "not_allowed" : "mini_error";
}

/** Below this many words a page is a shell its script has yet to fill, a robot check, or nothing. */
const FEW = 25;
/** A page with more words than this is a page, also when it speaks of errors or sign-ins. */
const NOTICE = 150;
const HUMAN = /just a moment|verify(ing)? (that )?you('| a)re (a )?human|are you a (robot|human)|checking (your|if the site)|unusual traffic|captcha|security check|pardon our interruption/i;
/** The same said by a page in another language, where its wording is known: docs/design/watch-languages.md. */
const HUMAN_ELSE = /kein roboter|dass sie ein mensch sind|sicherheitsüberprüfung|vous êtes (?:un )?humain|pas un robot|vérification de sécurité|no soy un robot|eres (?:un )?humano|(?:comprobación|verificación) de seguridad|non sono un robot|(?:sei|sia) (?:un essere )?uman[oa]|verifica di sicurezza|não sou um robô|(?:é|você é) humano|verificação de segurança|geen robot|een mens bent|beveiligingscontrole|रोबोट नहीं हूं|रोबोट नहीं हूँ|आप इंसान हैं|सुरक्षा जांच|আমি রোবট নই|நான் ரோபோ அல்ல|నేను రోబోట్ కాదు|मी रोबोट नाही|હું રોબોટ નથી|میں روبوٹ نہیں/iu;
const REFUSED_ELSE = /zugriff (?:verweigert|nicht gestattet)|accès (?:refusé|interdit)|acceso denegado|accesso negato|acesso negado|toegang geweigerd|एक्सेस अस्वीकृत|पहुंच अस्वीकृत/iu;
const SCRIPT_ELSE = /javascript (?:ist |est |está |è |is )?(?:deaktiviert|erforderlich|désactivé|requis|nécessaire|desactivado|deshabilitado|disabilitato|desativado|desabilitado|uitgeschakeld|vereist|सक्षम)|(?:aktivieren sie(?: bitte)?|activer|activez|activa|active|habilit[ae]r?|abilitare|abilita|attiva|ative|ativar|schakel) (?:le |el |o |il )?javascript|जावास्क्रिप्ट/iu;
const GONE_ELSE = /existiert nicht|nicht mehr verfügbar|page non trouvée|n['’]existe (?:pas|plus)|no encontrad[ao]|no existe|non trovat[ao]|non esiste|não encontrad[ao]|não existe|niet gevonden|bestaat niet|(?:पेज|पृष्ठ) नहीं मिला|पान सापडले नाही|(?:পেজ|পৃষ্ঠা)(?:টি)? পাওয়া যায়নি|பக்கம் (?:கிடைக்கவில்லை|காணப்படவில்லை)|పేజీ (?:కనుగొనబడలేదు|దొరకలేదు)|પેજ મળ્યું નથી|ಪುಟ ಕಂಡುಬಂದಿಲ್ಲ|പേജ് കണ്ടെത്തിയില്ല|ਪੰਨਾ ਨਹੀਂ ਮਿਲਿਆ|صفحہ نہیں ملا/iu;
const DOWN_ELSE = /vorübergehend nicht (?:verfügbar|erreichbar)|dienst nicht verfügbar|(?:site|page) en maintenance|service (?:temporairement )?indisponible|en mantenimiento|servicio (?:temporalmente )?no disponible|in manutenzione|servizio (?:temporaneamente )?non disponibile|em manutenção|serviço (?:temporariamente )?indisponível|tijdelijk niet (?:beschikbaar|bereikbaar)|रखरखाव (?:चल रहा|के लिए बंद)|सेवा उपलब्ध नहीं/iu;
const REFUSED = /access (is |to this page (has been )?)?denied|request blocked|enable (javascript|cookies)/i;
const SCRIPT_ONLY = /(enable|requires?|needs?|turn on|without) (your )?javascript|javascript (is )?(disabled|required|not enabled)/i;
// What a page's own name says when a site answers "200, all well" to a page that is not there, or while it is being worked on.
const GONE = /\b(404|410)\b|\b(page|item|listing|product|article|content) (was |is |could )?(not|no longer|cannot|can't) (be )?(found|available|exist)|\bnot found\b|\bno longer (exists|available)\b|nicht gefunden|introuvable|no encontrada|non trovata|não encontrada/i;
const DOWN = /\b50[0234]\b|\b(down for|under|scheduled) maintenance\b|\btemporarily unavailable\b|\bservice unavailable\b|\bbad gateway\b|\binternal server error\b|wartungsarbeiten/i;

/** A line that is only there until the page is: "Loading…", "Please wait". The whole line, whatever dots, bars or per cents stand around it. Two of the words mean something else without their dots (a shop, a download). */
const LOADING = /^[\s\p{P}\p{S}\d]*(?:(?:still |now )?loading(?: (?:page|content|data|results|your \p{L}+))?|please wait|one moment(?: please)?|hang on|wird geladen|l[äa]dt|(?:einen )?moment bitte|bitte warten|chargement(?: en cours)?|veuillez patienter|cargando|(?:por favor,? )?espere(?: por favor)?|caricamento(?: in corso)?|attendere(?: prego)?|carregando|a carregar|(?:por favor,? )?aguarde|laden(?=\s*(?:…|\.\.))|(?:even geduld|een ogenblik)(?: a\.?u\.?b| alstublieft)?|लोड हो रहा है|(?:कृपया )?प्रतीक्षा करें|(?:कृपया )?रुकें|ஏற்றுகிறது|ஏற்றப்படுகிறது|(?:தயவுசெய்து )?காத்திருக்கவும்|లోడ్ అవుతోంది|লোড হচ্ছে|लोड होत आहे|読み込み中(?:です)?|ロード中|(?:正在)?加载中?|(?:正在)?載入中?|로딩 ?중|불러오는 중(?:입니다)?|(?:идёт |идет )загрузка|загрузка(?=\s*(?:…|\.\.))|подождите)[\s\p{P}\p{S}\d]*$/iu;
/** A small shop's page can be a name, a price and a button, and that is all of it. The price has to stand on the page: one that is only in its data says nothing of whether the page is drawn. */
function showsPrice(r: Reading): boolean {
  if (!sells(readShopText(r))) return false;
  const seen = readShopText({ ...r, data: [], shop: { ...r.shop, meta: {} } });
  return !!seen.price || seen.choices.length > 0;
}
/** Whether a page may have more to show in a moment: a line of it says so, or it holds next to nothing. Of a page watched for one part (`whole` false), little may be all there is. */
export const mayFill = (r: Reading, url: string, whole: boolean): boolean => saysLoading(r.lines) || (whole ? wordsOn(r.lines, FEW) < FEW : readingProblem(r, url) === "empty");
const saysLoading = (lines: readonly string[]): boolean => lines.some((l) => l.length < 80 && LOADING.test(l.normalize("NFC")));

interface At { host: string; path: string; front: boolean }
const at = (url: string): At | null => {
  try {
    const u = new URL(url), path = u.pathname.replace(/\/(index\.[a-z]+)?$/i, "").toLowerCase();
    // "/en" and "/de-at" are front pages too.
    return { host: u.hostname.replace(/^www\./, ""), path, front: !u.search && /^(\/[a-z]{2}([-_][a-z]{2})?)?$/.test(path) };
  } catch { return null; }
};

/** How much of the page as it was is still on it: 0 none of its lines, 1 all of them. */
export function stillThere(before: readonly string[], now: readonly string[]): number {
  const was = new Set(before), is = new Set(now);
  return was.size ? [...was].filter((l) => is.has(l)).length / was.size : 0;
}

/**
 * What is wrong with a page that did arrive, or null when it is fine to judge. `before` is the page as it was at the last good check:
 * most of it still there is the page, whatever else is on it, and none of it at another address is another page.
 */
export function readingProblem(r: Reading, asked = r.url, before?: Memory): ProblemCode | null {
  const kept = before && before.via === r.via && before.lines.length ? stillThere(before.lines, r.lines) : undefined;
  if (kept !== undefined && kept >= 0.9) return null;
  const from = at(asked), to = at(r.url), went = !!from && !!to && (from.host !== to.host || from.path !== to.path);
  if (r.check === "page") return "human_check";
  if (went && looksSignedIn(r.url) && !looksSignedIn(asked)) return "sign_in";
  // From a page to the site's front page: how many shops say that it is gone.
  if (went && from.host === to.host && to.front && !from.front && from.path.length > 3) return "gone";
  // Only an address that used to stay where it was can move. "Latest post" leads to another page every time, and that is news.
  const was = before?.url ? at(before.url) : null, stayed = !!was && was.host === from?.host && was.path === from.path;
  if (went && kept !== undefined && kept < 0.5 && stayed) return "moved";
  const words = wordsOn(r.lines, 400), title = r.title.normalize("NFC"), all = `${title}\n${r.lines.slice(0, 40).join("\n")}`.normalize("NFC");
  if (r.password && (words < NOTICE || looksSignedIn(r.url))) return "sign_in";
  if (words < 120 && (HUMAN.test(all) || HUMAN_ELSE.test(all) || (r.check === "box" && (words < FEW || (kept !== undefined && kept < 0.3))))) return "human_check";
  if (words < 120 && (REFUSED.test(all) || REFUSED_ELSE.test(all)) && !SCRIPT_ONLY.test(all) && !SCRIPT_ELSE.test(all)) return "refused";
  if (words < NOTICE) {
    if (GONE.test(r.title) || GONE_ELSE.test(title)) return "gone";
    if (DOWN.test(r.title) || DOWN_ELSE.test(title)) return "site_error";
  }
  if (words === 0 || (words < FEW && (SCRIPT_ONLY.test(`${all}\n${r.extra.join("\n")}`) || SCRIPT_ELSE.test(`${all}\n${r.extra.join("\n")}`) || saysLoading(r.lines) || (r.via === "fetch" && !showsPrice(r))))) return "empty";
  return null;
}

/**
 * Problems of a plain request that opening the page may get past: the page needs its scripts, or lets only a browser in. A check that
 * you are human is not among them: Mini leaves it to the person.
 */
export const worthOpening = (p: ProblemCode): boolean => p === "empty" || p === "refused" || p === "sign_in";

/**
 * Far less on the page than last time: half loaded, a notice in its place, or truly emptied. A second look decides. Also when it was read
 * in another way than last time: what is kept of it now is what the next look is held against.
 */
export function muchLess(before: Memory | undefined, now: Reading): boolean {
  if (!before) return false;
  const was = sizeOf(before.lines);
  return was >= 300 && sizeOf(now.lines) < was * 0.25;
}

const LASTING: ReadonlySet<ProblemCode> = new Set<ProblemCode>(["gone", "moved", "sign_in", "human_check", "refused", "unsafe", "too_large", "not_a_page", "part_gone", "table_gone", "not_public", "never_kept", "blocked", "not_allowed", "no_model"]);
/** Problems that stay until the person does something. The others pass by themselves, or don't. */
export const lasting = (p: ProblemCode): boolean => LASTING.has(p);
