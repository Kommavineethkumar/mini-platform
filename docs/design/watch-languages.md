# Watches in more languages

What a watch understands without an AI service, beside English: the sentence a person writes, and the words, numbers and dates on the
page. It belongs to the page watcher ([page-watch.md](page-watch.md)), the shop reader ([shop-prices.md](shop-prices.md)) and the
offers to watch ([watch-offers.md](watch-offers.md)).

**Mini itself is in English only.** It has no language setting, so there is no list of supported languages to follow. The languages here
are those the shop reader already knew some words of (German, French, Spanish, Italian, Portuguese, Dutch) and the large ones of India:
Hindi, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Punjabi and Urdu. What Mini says back stays in English.

## The sentence

`watch/core/askLanguages.ts` holds the words, `watch/core/askWords.ts` reads them, and `ruleOf` asks it when a sentence is no English one.

* **A set of known words, not a pattern.** A verb stands first in Spanish, last in Hindi and in two parts in German. So each word is
  looked up by what it does: carries nothing, names the page, a price, a change, a fall, the stock, a size, a time, "no longer". The set
  gives the rule.
* **One unknown word and it is left to a reader.** "Wenn der *blaue* Stuhl verfügbar ist" is not a watch on any stock. The same goes for
  a rise, "more than", "by 200 rupees", a second condition, and a question ("Was hat sich geändert?"). A wrong watch is worse than none.
* **Languages mix.** English words count in every language, Hindi is read in both its scripts, and an ending may be joined to a word of
  another script: `price 1000 se kam ho to batao`, `stockல வந்தா சொல்லு`.
* **Two languages that disagree about a sentence cancel each other out.**
* **Words to look for need quotes** in these languages. Any style will do: “ ”, „ “, « », » «, ‹ ›, 「 」, ‘ ’.
* **Numbers** may have Indian digits, `1.299,50`, `1 299 €`, `1,00,000`, हज़ार, লাখ or కోటి. টাকা and روپے name no one country, so such an
  amount is in the money the page uses.
* **An amount without a word for money** ("if it goes under 1500") is no price by itself. On a page that sells something the form offers it
  as one, in English too.

## The page

* **Letters** (`core/letters.ts`). Accents are left out when words are compared, as before. The vowel signs of Indian scripts no longer are:
  without them कम and काम were one word. Digits, the dot of ज़, and the letters Malayalam and Urdu have two codes for are one.
* **Stock** (`shop/core/stockWords.ts`, and `stock.ts` for the European languages): sold out, a few left, in stock, buttons that buy, that
  order ahead or that ask to be told, and "never again". "2 दिन बाकी" is about an offer and not about two pieces. A line that names a
  shop, a coupon, returns or paying at the door says nothing of the thing. Words both ways on one page stay "can't tell".
* **Prices** (`shop/core/moneyWords.ts`): the price, the old one, MRP, a saving, an instalment, delivery, "from", per month and per kilo,
  with रुपये, ரூ., টাকা or ₹ on either side of a number in any of these scripts' digits. "Rs", টাকা and روپے are the money of the country
  the page's address or language names. A page only in Hindi, Marathi, Gujarati, Telugu, Kannada, Malayalam or Punjabi is taken for one
  from India.
* **What changes by itself** (`core/timeWords.ts`): dates, "5 मिनट पहले", "vor 2 Stunden", views and "Seite 2 von 5" are no change, a fare or a
  rent is. The same lists serve what changed since the last visit ([Look again](../../apps/browser/src/core/lookAgain.ts)).
* **Times, gates and status.** "Gleis 4", "सुबह 10 बजे", "நிலை: தாமதம்" and their like, for a watch on the details of a journey.
* **Pages that are none**: a check that a person is there, no access, not found, being worked on, needs JavaScript. A wording that also stands in
  the name of a product ("Wartung", பராமரிப்பு) is left out.
* **The offer to watch** knows "sold out", "coming soon" and the button that buys.
* **Whole words.** Tamil, Malayalam, Kannada and Telugu join endings to a word. Words in quotes are still found only as they stand.

## Not covered

* A watch for new posts, and a question whose answer Mini brings back, are asked for in English.
* Taking dates from a page ("Add from this page…") is not part of the watcher. It knows the month names of the page's own language, not its digits.
* Notices, hints and what a watch says it will do are in English.

## How sure each language is

Nobody who speaks these languages has read the lists. The samples in `test-support/watchAsks.ts` and `stockLines.ts` were written apart from them, which
catches gaps, not odd wording. The last set was read before the lists saw it: of 272 sentences 193 came out right (between half in German and seven in
eight in Hindi), 79 were left to a reader, and none was taken for something else. Since then most of the 79 are known.
`tools/e2e/page-watch-languages.mjs` runs eleven watches in ten languages in the real Mini.

| | Languages |
| --- | --- |
| Good | German, French, Spanish, Italian, Portuguese, Dutch, Hindi, Hindi in Latin letters |
| Fair: the usual ways to say it | Bengali, Marathi, Tamil, Urdu, Telugu, Gujarati |
| Plain wordings only | Kannada, Malayalam, Punjabi |
| Not judged, so left out | Tamil, Telugu and other languages in Latin letters; Assamese, Odia, Nepali; right-to-left and East Asian languages other than Urdu |

A sentence that is not understood is never lost: words in quotes work in every language, and a reader (the person's AI service) takes the rest.

## Adding words

Add a word to one list of its language and a sentence to the samples. A word that narrows, turns round or adds to what is meant must not go
into `fill`. A test refuses a word that stands in two lists.
