// How private matters are said in Italian (private-words.ts). Lower case, no accents.
import type { PrivateWords } from "../languages/shared";
import { LEFT_OUT, LOOKED_UP } from "./es";

export const private_: PrivateWords = {
  matters: {
    health: "dentist[aei]|odontoiatr\\p{L}*|ortodonzi\\p{L}*|medic[oi]|dottoressa|ospedal[ei]|(?:visita|visite|certificato|certificati|esame|esami|controllo|referto) (?:medic[oaih]\\p{L}*|specialistic\\p{L}*)|chirurg(?:o|a|ia|hi|ico)|psicolog[oa]|psicologi|psicoterap\\p{L}*|psichiatr\\p{L}*|terapist[aei]|fisioterap\\p{L}*|ginecolog\\p{L}*|dermatolog\\p{L}*|oncolog\\p{L}*|cardiolog\\p{L}*|urolog\\p{L}*|pediatr[aei]|oculist[aei]|analisi del sangue|esami del sangue|prelievo del sangue|ecografi[ae]|radiografi[ae]|risonanza magnetica|biopsi[ae]|colonscopia|chemioterapia|chemio|radioterapia|gravidanza|incinta|aborto|farmaci|antidepressiv[oi]|ricetta medica|depressione|tumore|diagnosi|(?:congedo|permesso) per malattia|in malattia|procreazione assistita",
    pay: "stipendi[oi]?|bust[ae] paga|cedolin[oi]|(?:il|un|del|mio|rata) mutuo|mutuo (?:casa|prima casa|ipotecario)|ipotec[ah]e?|(?<!in )prestit[oi]|debiti(?! tecnic)|indebitat[oaie]|pignorament[oi]|bancarotta|cattivo pagatore|rosso in banca",
    law: "avvocat[oaie]|avvocatessa|divorzi[oa]?|divorziare|separazione (?:legale|consensuale|giudiziale)|affidamento (?:dei figli|condiviso|esclusivo)|assegno di mantenimento|udienza|causa (?:legale|civile)|eredita|testamento|(?:domanda|richiesta) di visto|permesso di soggiorno",
    job: "colloqui(?:o)? (?:di lavoro|di selezione|presso|in(?! (?:diretta|video|inglese)))|offert[ae] di lavoro|(?:mia|mie) (?:candidatura|dimissioni)|dimissioni|licenziament[oi]|licenziat[oaie]|cassa integrazione|(?:periodo|mesi) di preavviso|cacciatore di teste|disoccupazione|naspi|lettera di richiamo",
    home: "funeral[ei]|veglia funebre|onoranze funebri|sepoltura|terapia di coppia|consulenza (?:matrimoniale|di coppia)",
  },
  loose: "licenziament\\p{L}*|medic[oi]|dottoressa|ospedal[ei]|diagnosi|eredita",
  secret: "parola d'ordine|parola d'accesso|codice (?:di |d'|del |dell'|della )?(?:accesso|porta|portone|allarme|cancello)|pin",
  plain: "il lo la i gli le un uno una e ed o di del dello della dei degli delle a ad al allo alla ai agli alle da dal dalla in nel nella con su sul sulla per tra fra che non mio mia miei mie tuo tua riunione riunioni appuntamento appuntamenti chiamata telefonata evento eventi incontro incontri piano pianificazione revisione settimanale settimanali giornaliero giornaliera quotidiano mensile squadra gruppo progetto aggiornamento note nota appunti relazione rapporto compito compiti attivita lancio design bozza demo lavoro laboratorio preparazione preparare documento documenti lista elenco idee idea nuovo nuova nuovi nuove vecchio primo prima ultimo ultima prossimo prossima oggi domani ieri settimana mese anno giorno mattina mattino pomeriggio sera notte mezzogiorno lunedi martedi mercoledi giovedi venerdi sabato domenica gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre pranzo colazione cena caffe pausa promemoria concentrazione tempo occupato libero libera privato personale fattura fatture bolletta bollette pagamento pagamenti spesa acquisti cibo trasporti altro varie casa ufficio affitto viaggio viaggi vacanza vacanze ferie volo treno albergo hotel ora ore sessione retrospettiva allineamento",
  passOn: "(?:pubblic|condivid|invi|mand|inoltr|scriv|copi|incoll|aggiung|raccont|includ|alleg|compil|mostr|spost|comunic|inser|riport|invit)\\p{L}*|(?:pass|gir)(?:a|are|alo|ala|agli|alle|i)|mett\\p{L}*|metti\\p{L}*|di'(?= )|(?<=^ *)di(?= )|di(?:gli|lle|glielo|ca|te|re)|(?<=^ *)da(?:i|gli|lle|')|da(?:glielo|re)|posta(?:re|lo|la)?|fai sapere",
  refused: LEFT_OUT,
  lookedUp: `${LOOKED_UP}|(?:guard|controll|consult|verific|cerc|legg)\\p{L}* (?:\\p{L}+ ){1,5}(?:e|poi|per)|se .*`,
  mine: "mi[oa]|mie|miei|il|lo|la|i|gli|le|nostr\\p{L}*|tutt\\p{L}*|quest\\p{L}*|quell\\p{L}*",
  facts: {
    contact: "telefon[oi]|cellulare|numer[oi](?! (?:di|dei|degli) (?:versione|clienti|utenti|ordin[ei]|attivita|riunioni|vendite|persone|errori|fattura|riferimento|serie|settimana)(?!\\p{L}))|indirizz[oi]|compleann[oi]|contatt[oi]|recapit[oi]",
    money: "import[oi]|total[ei]|quanto|costa|cost[oi]|prezz[oi]|spes[aeo]|budget|fattur[ae]|cifr[ae]",
    code: "codic[ei](?! sorgente| del(?:l'|la)? ?(?:app|applicazione|sito|progetto))|riferiment[oi]|numer[oi] di serie|password",
  },
  apps: {
    schedule: "mi[oa] (?:calendario|agenda)|(?:calendario|agenda) (?:di (?:oggi|domani)|(?:di|della) (?:questa|prossima) settimana)|miei (?:appuntamenti|impegni|eventi|piani)|mie riunioni|gli impegni|cosa ho in programma", spending: "spese|quanto ho speso|scontrin[oi]|ricevut[ae]", bills: "bollett[ae]|fattur[ae]|abbonament[oi]|pagamenti", sharedcosts: "spese|costi|chi deve\\p{L}*|saldi",
    people: "contatti|recapiti", keepintouch: "contatti|compleann[oi]|idee regalo", habits: "abitudin[ei]", belongings: "mie cose|garanzi[ae]", trips: "viagg[io]o?|viaggi|itinerari[oi]?|prenotazioni", memory: "(?:cosa|quello che) (?:sai|ricordi)|tua memoria", chats: "chat|conversazion[ei]", notes: "not[ae]|appunti", files: "file|document[oi]|pdf|foglio di calcolo|tabella", tasks: "attivita|compiti|compito",
  },
  places: {
    board: "bacheca|lavagna|board|attivita|compit[oi]|ticket|squadra|team|tutti|progetto|collegh[ie]|colleg[ah]i?",
    message: "(?:invi|mand|scriv|rispond|pubblic|condivid|avvis|invit|raccont|inoltr|comunic)\\p{L}*|(?:pass|gir)(?:a|are|alo|ala|agli|alle|i)|di'(?= )|(?<=^ *)di(?= )|(?<=^ *)da(?:i|gli|lle|')|di(?:gli|lle|glielo|ca|te|re)|posta(?:re)?|e-?mail|mail|messaggi[oa]?|squadra|team|tutti|canale|chat|stato|chiedi",
    form: "modul[oi]|form|(?:compil|prenot|invi|mand|scriv|ordin|compr|registr|iscriv)\\p{L}*|inserisc\\p{L}*|metti|sito|pagina|web",
  },
  search: "cerca|ricerca|cercare",
};
