// The headings of a table in the languages that Outlook and other address books write them in when they are not used in English:
// German, French, Spanish, Portuguese, Italian and Dutch. Each is turned into the English one that csv.ts knows, and only when it is
// none already, so a file in English is read as before. What is in neither is left out and counted there, never guessed. Pure.
import { fold } from "./keys";

const pairs = (english: string, list: string): [string, string][] => list.split(", ").map((w) => [w, english]);

/** Whole headings, without accents. */
const WHOLE = new Map<string, string>([
  // "Name" beside "Vorname", and "Nome" beside "Cognome": csv.ts tells which half of a name it is.
  ...pairs("name", "nom, nombre, nome, naam, nom complet, nombre completo, nome completo, vollstandiger name, volledige naam, ragione sociale"),
  ...pairs("first name", "vorname, prenom, primer nombre, primeiro nome, voornaam, nome proprio"),
  ...pairs("middle name", "weitere vornamen, zweiter vorname, deuxieme prenom, segundo nombre, segundo nome, secondo nome, tweede voornaam"),
  ...pairs("last name", "nachname, familienname, nom de famille, apellido, apellidos, sobrenome, apelido, cognome, achternaam"),
  ...pairs("nickname", "spitzname, surnom, apodo, soprannome, bijnaam"),
  ...pairs("company", "firma, unternehmen, organisation, societe, entreprise, empresa, organizacion, compania, organizacao, azienda, societa, organizzazione, bedrijf"),
  ...pairs("job title", "beruf, stellenbezeichnung, fonction, poste, puesto, cargo, ocupacion, ocupacao, posizione, qualifica, professione, functie"),
  ...pairs("notes", "notiz, notizen, bemerkung, bemerkungen, anmerkungen, remarque, remarques, notas, nota, observacoes, observaciones, note, notities, opmerkingen"),
  ...pairs("birthday", "geburtstag, geburtsdatum, anniversaire, date de naissance, cumpleanos, fecha de nacimiento, aniversario, data de nascimento, compleanno, data di nascita, verjaardag, geboortedatum"),
  ...pairs("tags", "kategorie, kategorien, categorie, categories, categoria, categorias, etiquetas, categorieen"),
  ...pairs("website", "webseite, internetseite, site web, page web, sitio web, pagina web, sito web"),
  ...pairs("spouse", "ehepartner, partner in, conjoint, conjointe, conyuge, conjuge, coniuge, echtgenoot"),
]);
/** One word of a heading that has more: "Telefon geschäftlich", "Téléphone (bureau)", "Correo electrónico 2". */
const WORD = new Map<string, string>([
  ...pairs("phone", "telefon, telefonnummer, rufnummer, telephone, tel, telefono, telefone, telefoon, telefoonnummer, numero"),
  ...pairs("mobile", "handy, handynummer, mobil, mobiltelefon, mobilnummer, portable, movil, celular, telemovel, cellulare, mobiel, gsm"),
  ...pairs("fax", "telefax, faxnummer, telecopie"),
  ...pairs("email", "mail, mailadresse, emailadresse, courriel, messagerie, correo, posta"),
  ...pairs("work", "geschaftlich, arbeit, buro, dienstlich, bureau, professionnel, professionnelle, travail, trabajo, oficina, trabalho, comercial, lavoro, ufficio, werk, zakelijk"),
  ...pairs("home", "privat, zuhause, domicile, personnel, personnelle, prive, casa, particular, residencial, abitazione, personale, thuis"),
  ...pairs("other", "andere, sonstige, weitere, autre, otro, otra, outro, outra, altro, overige"),
  ...pairs("address", "adresse, anschrift, direccion, endereco, morada, indirizzo, adres"),
  ...pairs("street", "strasse, rue, calle, rua, via, straat"),
  ...pairs("city", "ort, stadt, ville, ciudad, cidade, localidade, citta, plaats, stad"),
  ...pairs("region", "bundesland, provincia, estado, regione, provincie"),
  ...pairs("postal code", "postleitzahl, plz, cp, cap, cep, postcode"),
  ...pairs("country", "land, pays, pais, paese"),
]);
const SMALL = new Set("de del des du d da do di la le el il der die das van electronico eletronico electronique elettronica".split(" "));
const LABELS = new Set(["work", "home", "other", "mobile", "fax"]), PLACES = new Set(["address", "street", "city", "region", "postal code", "country"]);

/** The English heading, or null when no word of it is known here. `key` is one that csv.ts made (`headingKey`). */
export function inEnglish(key: string): string | null {
  const plain = fold(key), whole = WHOLE.get(plain);
  if (whole) return whole;
  const words = plain.split(" ").filter((w) => !SMALL.has(w)), said = words.map((w) => WORD.get(w));
  if (!said.some(Boolean)) return null;
  const out = said.map((w, i) => w ?? words[i] ?? "");
  // "Straße geschäftlich" is "Business Street" in English: the label goes first. And an address for mail is no place.
  if (out.includes("email")) return out.filter((w) => w !== "address").join(" ");
  if (out.some((w) => PLACES.has(w))) out.sort((a, b) => Number(LABELS.has(b)) - Number(LABELS.has(a)));
  return out.join(" ");
}
