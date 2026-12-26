// Fill in your details (Labs, `labsDetails`; docs/design/fill-details.md): what a field on a page asks for. Pure. The page says how
// a field is marked (its `autocomplete`, name, label and hint), never what is in it, and this turns that into one of the few kinds
// Mini keeps, into "never" for what Mini doesn't keep and won't fill, or into nothing. Page words are only ever compared here.
export type Kind =
  | "name" | "given" | "middle" | "family" | "family2" | "nameReading" | "givenReading" | "familyReading"
  | "company" | "email" | "tel" | "telCode" | "telNational" | "telPart"
  | "address" | "line1" | "line2" | "line3" | "house" | "district" | "city" | "region" | "postcode" | "postcity" | "country";

/** A field as the page describes it (core/detailsPage.ts checks every one). */
export interface PageField {
  i: number;
  tag: "input" | "select" | "textarea";
  type: string;
  /** `autocomplete`, `name` and `id`, what labels it, its own hint. */
  auto: string; name: string; id: string; label: string; hint: string;
  /** The longest text the field takes; 0 when it does not say. */
  max: number;
  /** Its form (-1: in none), and the caption of the part of the form it is in. */
  form: number; caption: string;
  /** Something is in it already (never what), it has focus, the person can see it without scrolling, it can't be used yet. */
  has: boolean; focus: boolean; seen: boolean; off: boolean;
  /** A list's choices, and which one it says now. */
  options?: { value: string; text: string }[]; at?: number;
}

const ASCII: Record<string, string> = { "ß": "ss", "ı": "i", "ł": "l", "ø": "o", "æ": "ae", "œ": "oe", "đ": "d", "ð": "d", "þ": "th" };
/** Words to compare: lower case, no accents on Latin letters, `firstName` and `first_name[0]` both as "first name". */
export function plainWords(s: string): string {
  return s.normalize("NFKC").replace(/([\p{Ll}])(\p{Lu})/gu, "$1 $2").replace(/(\p{Ll})(\d)/gu, "$1 $2").toLowerCase()
    .replace(/[\u00c0-\u024f\u1e00-\u1eff]/g, (c) => ASCII[c] ?? c.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))
    .replace(/i\u0307/g, "i").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
}

/** Passwords, cards, accounts, birth dates, numbers a state gives, sex and gender: never kept, never filled. */
const NEVER = new RegExp([
  "pass ?word|passwd|\\bpwd\\b|passwort|kennwort|mot de passe|contrasena|\\bsenha\\b|wachtwoord|\\bhaslo\\b|\\bsifre|parola|losenord|passphrase",
  "\\bcv[vc]\\b|\\bcsc\\b|security (code|question|answer)|card ?(number|no|num|holder|code|type)|name (on|as on|as it appears on)( the| your)? card|name on account|\\bcc ?(num|name|exp|csc|type|no)|credit ?card|debit ?card|\\bexpir|kreditkarte|kartennummer|karteninhaber|carte (bancaire|de credit)|numero de (la )?(carte|tarjeta)|tarjeta|cartao|carta di credito|kart numara|numer karty",
  "\\biban\\b|\\bbic\\b|\\bswift\\b|sort code|routing|account ?(number|no|num|holder)|bank|kontonummer|kontoinhaber|numero de cuenta|numero di conto",
  "birth|\\bdob\\b|\\bbday\\b|geburt|naissance|nacimiento|nascimento|nascita|geboorte|urodz|\\bdogum|fodels|fodsel",
  "gender|\\bsex\\b|\\bsexe\\b|\\bsexo\\b|geschlecht|\\bgenero\\b|\\bsesso\\b|geslacht|\\bplec\\b|cinsiyet",
  "\\bssn\\b|social (security|insurance)|national insurance|\\bnino\\b|passport|passeport|pasaporte|passaporte|reisepass|paspoort|paszport|pasaport|ausweis|driv(er|ing)s? ?s? licen|national id|identity|\\bid (card|number|no)\\b|\\b(dni|nif|nie|cpf|cnpj|curp|rfc|pesel|nip|bsn|tckn|tc kimlik|aadhaa?r|gstin?|siret|siren)\\b|\\bpan (card|number|no)\\b|\\btax\\b|\\bvat\\b|\\btva\\b|steuer|\\bust id|partita iva|codice fiscale|\\bfiscal\\b|kimlik|personnummer|cedula",
  "nationality|citizenship|staatsangehorig|nationalite|nacionalidad|nacionalidade|cittadinanza|nationaliteit|obywatelstwo|uyruk|maiden|mothers? s? ?name",
  "one time|\\botp\\b|verification|verify code|(sms|access|auth|login) code|captcha|\\bpin\\b(?! ?code)",
  "парол|номер карт|рожден|паспорт|\\s?инн$|снилс|гражданств",
  "パスワード|暗証|生年月日|誕生日|性別|カード(番号|名義)|クレジット|口座|マイナンバー|認証|国籍|密码|密碼|身份证|身分證|生日|出生|性别|銀行|银行|卡号|卡號|验证码|驗證碼|护照|護照|国籍|비밀번호|생년월일|주민등록|성별|카드|계좌|여권|인증|국적",
].join("|"), "u");
/** Not a detail of the person's, though it may share a word with one. */
const OTHER = /\bsearch\b|coupon|promo|voucher|\bgift\b|discount|referr?al|comment|\bmessage\b|\bnotes?\b|instruction|subject|nick ?name|user ?name|user ?id|benutzername|login|domain|web ?site|\burl\b|job|position|occupation|salutation|honorific|anrede|civilite|\bfax\b|\bext(ension)?\b|\bage\b|quantity|marital|estado civil|(address|phone|adress) ?(type|name|title|label|book)|(file|project|event|product|pet|school|display|company size) ?name|how did you|ニックネーム|クーポン|備考|ご要望|ファックス|用户名|备注|敬称/u;

/** The kinds by the words that name them, the narrow ones first: the first that fits is the one. */
const KINDS: readonly [Kind, RegExp][] = [
  ["email", /\be ?mail|\bmail\b|correo|courriel|\be ?posta\b|\bepost\b|\bpoczt[ay]\b|почт[аы]|メール|mail ?アドレス|邮箱|郵箱|电子邮件|電子郵件|이메일|메일/u],
  ["telCode", /(country|dial(l?ing)?|calling|phone|tel|mobile|intl) ?(country ?)?(code|prefix)|landesvorwahl|landervorwahl|indicatif|prefijo|prefixo|prefisso|landnummer|kierunkowy|код страны|国番号|国際番号|区号|區號|국가번호/u],
  ["telPart", /area ?code|\bvorwahl\b|市外局番|市内局番|加入者番号|(phone|tel|mobile)( ?(number|no))? ?[1-4]$/u],
  ["tel", /phone|\btel\b|telef|teleph|\bmobil|\bcell|celular|celulare|cellulare|\bmovil|portable|\bhandy|\bgsm\b|whats ?app|kom(o|ó)rk|\bcep tel|телефон|電話|携帯|电话|手机|手機|전화|휴대폰|연락처/u],
  ["familyReading", /(姓(?!名)|氏(?!名)|苗字).*(カナ|かな|フリガナ|ふりがな|読み)|セイ|(last|family|sei) ?(name ?)?(kana|furigana|phonetic|ruby)|(kana|furigana|phonetic) ?(last|family|sei)/u],
  ["givenReading", /名.*(カナ|かな|フリガナ|ふりがな|読み)|メイ(?![ンル])|(first|given|mei) ?(name ?)?(kana|furigana|phonetic|ruby)|(kana|furigana|phonetic) ?(first|given|mei)/u],
  ["nameReading", /(お?名前|氏名).*(カナ|かな|フリガナ|ふりがな|読み)|^(フリガナ|ふりがな|カナ)|\b(full ?)?name ?(kana|furigana)|\bfurigana\b|^kana$/u],
  ["postcity", /(\bplz\b|zip|post(al)? ?code|postleitzahl|code postal|postcode).*(\bort\b|city|town|stadt|ville|plaats)/u],
  ["postcode", /\bzip|post(al)? ?code|\bpostcode|\bplz\b|postleitzahl|code postal|codigo postal|cod postal|codice postale|\bcep\b|\bcap\b|^postal$|kod pocztowy|posta kodu|postnummer|\bpostnr\b|\bpin ?code|eircode|индекс|郵便番号|邮编|郵遞區號|邮政编码|우편번호/u],
  ["family2", /segundo apellido|second (last|sur) ?name|apellido (2|materno)|apellido materno/u],
  ["company", /company(?! ?(address|phone|city|street|zip|post))|organi[sz]ation|\bbusiness|\bfirma\b|\bfirmen|unternehmen|entreprise|\bsociete\b|\bempresa\b|compania|azienda|ragione sociale|\bbedrijf|\bsirket|foretag|компан|организац|会社|法人|公司|单位名|회사|상호/u],
  ["country", /\bcountry\b|\bland\b|\bpays\b|\bpais\b|\bpaese\b|\bnazione\b|\bkraj\b|\bulke\b|стран|^国$|国名|国家|國家|国 ?地域|居住国|국가|나라/u],
  ["line2", /address ?(line ?)?2|\bline ?2\b|adresse ?2|street ?2|apartment|\bapt\b|\bsuite\b|\bunit\b|\bfloor\b|\bflat\b|adresszusatz|zusatz|complement|\bpiso\b|\bpuerta\b|\binterno\b|toevoeging|mieszkani|\bdaire\b|lagenhet|building name|квартир|офис|住所 ?2|建物|マンション|ビル|部屋|门牌|상세 ?주소/u],
  ["line3", /address ?(line ?)?3|\bline ?3\b|adresse ?3|住所 ?3/u],
  ["line1", /address ?(line ?)?1|\bline ?1\b|adresse ?1|street ?1/u],
  ["line1", /(stra(ss|ß)e|\bstr\b|street|straat|\brue\b|ulica|\bvia\b|calle|\brua\b).*(\bnr\b|nummer|number|\bno\b|numer|numero|civico)/u],
  ["house", /house ?(number|no|num|nr)|hausnummer|hausnr|\bnr\b|huisnummer|building (number|no)|street number|numero civico|\bcivico\b|numero de (voie|rue|casa|la calle)|numero (exterior|ext)|^numero$|^num$|numer (domu|budynku)|kapi no|bina no|номер дома|^дом$/u],
  ["district", /district|neighbou?rhood|\bbairro\b|\bbarrio\b|\bcolonia\b|\bilce\b|\bmahalle|\bquartier\b|\bward\b|stadtteil|^район|市辖区|^区$|区县|區\b|구$/u],
  ["region", /\bstate\b|province|provincia|provincie|\bprov\b|\bregion\b|regione|regiao|\bcounty\b|bundesland|kanton|canton|departement|\bestado\b|\buf\b|wojewodztwo|\beyalet\b|^il( sec\w*)?$|prefecture|territory|emirate|област|регион|^край|都道府県|^県|省|^州|시도|광역시/u],
  ["city", /\bcity\b|\btown\b|suburb|locality|\bort\b|\bstadt\b|wohnort|\bville\b|\bcommune\b|ciudad|localidad|poblacion|municipio|cidade|\bcitta\b|\bcomune\b|\bstad\b|plaats|\bmiasto\b|miejscowosc|\bsehir|postort|poststed|\bgemeinde\b|город|населенн|市区町村|市町村|郡市区|城市|^市|시군구|도시/u],
  ["middle", /middle ?(name|initial)|^mi$|second name|additional name|zweiter vorname|deuxieme prenom|segundo nombre|otchestvo|отчество/u],
  ["name", /(vor|first).*(und|and|&).*(nach|last|sur)|nombre.*apellido|nome.*(cognome|sobrenome)|prenom.*\bnom\b|\bnom\b.*prenom|imie.*nazwisko|\bad\b.*soyad|фио|имя.*фамили|фамили.*имя/u],
  ["family", /last ?name|sur ?name|family ?name|\blname\b|nachname|familienname|zuname|nom de famille|apellido|sobrenome|\bapelido\b|cognome|achternaam|nazwisko|soyad|efternamn|etternavn|\bsei\b|фамили|姓(?!名)|苗字|^성$|^성씨/u],
  ["given", /first ?name|given ?name|fore ?name|\bfname\b|vorname|prenom|nombre de pila|primeiro nome|voornaam|\bimie\b|\bfornamn\b|\bfornavn\b|\bmei\b|^имя$|^名$|^名 | 名$/u],
  ["line1", /\bstreet|stra(ss|ß)e|\bstr\b|\brue\b|\bcalle\b|^via\b|indirizzo|\brua\b|logradouro|endereco|straat|\bulica\b|\badres\b|address|adresse\b|direccion|domicilio|\bsokak|\bcadde|\bgata\b|gatuadress|\badress\b|\baddr\b|улиц|адрес|住所|番地|町名|丁目|地址|街道|주소|도로명/u],
  ["name", /\bname\b|\bnom\b|\bnombre\b|\bnome\b|\bnaam\b|\bnamn\b|\bnavn\b|^ad$|\bad(iniz)?\b|имя|お?名前|氏名|姓名|^名称$|收货人|收件人|성명|이름|받는 ?사람/u],
];

const TOKENS: Record<string, Kind | "never" | "other"> = {
  name: "name", "given-name": "given", "additional-name": "middle", "family-name": "family", organization: "company", email: "email",
  tel: "tel", "tel-country-code": "telCode", "tel-national": "telNational", "tel-area-code": "telPart", "tel-local": "telPart", "tel-local-prefix": "telPart", "tel-local-suffix": "telPart",
  "street-address": "address", "address-line1": "line1", "address-line2": "line2", "address-line3": "line3", "address-level3": "district", "address-level2": "city", "address-level1": "region",
  "postal-code": "postcode", country: "country", "country-name": "country",
  sex: "never", bday: "never", "one-time-code": "never", "new-password": "never", "current-password": "never",
  username: "other", nickname: "other", "honorific-prefix": "other", "honorific-suffix": "other", "organization-title": "other", "tel-extension": "other", "address-level4": "other", url: "other", photo: "other", impp: "other", language: "other",
};
const READING: Partial<Record<Kind, Kind>> = { name: "nameReading", given: "givenReading", family: "familyReading" };

/** What the field asks for: a kind, "never", or null when it is none of Mini's business. */
export function kindOf(f: Pick<PageField, "tag" | "type" | "auto" | "name" | "id" | "label" | "hint">): Kind | "never" | null {
  if (f.type === "password") return "never";
  const label = plainWords(f.label), own = plainWords(`${f.name} ${f.id}`), hint = plainWords(f.hint);
  const tokens = f.auto.toLowerCase().split(/\s+/).filter(Boolean);
  // What the person would read as a card, a birth date or an ID number is one, whatever the page marks it as.
  if (tokens.some((t) => /^(cc-|bday-|transaction-)/.test(t)) || [label, own, hint].some((s) => NEVER.test(s))) return "never";
  if (!/^(text|email|tel|number|textarea|select-one|)$/.test(f.type)) return null;
  const known = tokens.at(-1) === "webauthn" ? tokens.at(-2) : tokens.at(-1);
  const said = known && Object.hasOwn(TOKENS, known) ? TOKENS[known] : undefined;
  if (said) return said === "other" || tokens.some((t) => t === "fax" || t === "pager") ? null : said;
  if (OTHER.test(label) || (!label && (OTHER.test(own) || OTHER.test(hint)))) return null;
  // A numbered address line says so in its own name more surely than its label, which often lists examples.
  const line = /addr(ess)?e? ?(line ?)?([123])\b/.exec(own);
  if (line) return line[3] === "1" ? "line1" : line[3] === "2" ? "line2" : "line3";
  let kind = match(label);
  const byName = OTHER.test(own) ? null : match(own);
  // "Name" over a box the page calls `company_name`, or a reading over the same words: the narrower one.
  if (kind === "name" && (byName === "company" || byName === "given" || byName === "family" || byName === "middle")) kind = byName;
  if (kind === "nameReading" && (byName === "familyReading" || byName === "givenReading")) kind = byName;
  if (kind && READING[kind] && /kana|furigana|phonetic|yomi/.test(own)) kind = READING[kind] ?? kind;
  kind ??= byName ?? match(hint);
  if (!kind && f.type === "email") return "email";
  if (!kind && f.type === "tel" && !hint && !label) return null;
  if (kind === "line1" && f.tag === "textarea") return "address";
  // A list is never a full name or an email.
  if (kind && f.tag === "select" && !/^(country|region|city|district|telCode|postcode|line1)$/.test(kind)) return null;
  return kind;
}
const match = (s: string): Kind | null => (s ? KINDS.find(([, re]) => re.test(s))?.[0] ?? null : null);

const BILL = /billing|bill to|rechnung|factur|fattur|fatura|faktur|faturamento|счет|счёт|плательщ|請求|账单|帳單|청구/u;
const SHIP = /shipping|delivery|ship to|liefer|livraison|entrega|envio|spedizione|consegna|bezorg|verzend|dostaw|teslimat|leverans|достав|配送|お届け|届け先|发货|收货|收貨|送货|배송|수령/u;
/** The part of the form a field belongs to: what the page marks, then its own name, then the caption over it. */
export function partOf(f: Pick<PageField, "auto" | "name" | "id" | "label" | "caption">): string {
  const tokens = f.auto.toLowerCase().split(/\s+/), own = tokens.find((t) => t.startsWith("section-")) ?? "";
  if (tokens.includes("billing")) return `${own}:bill`;
  if (tokens.includes("shipping")) return `${own}:ship`;
  for (const s of [`${f.name} ${f.id}`, f.label, f.caption]) {
    const w = plainWords(s), bill = BILL.test(w), ship = SHIP.test(w);
    if (bill !== ship) return `${own}:${bill ? "bill" : "ship"}`;
  }
  return own ? `${own}:` : "";
}
