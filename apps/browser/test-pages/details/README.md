# Pages to try Fill in your details with

Made-up forms, used by `src/core/detailsPage.test.ts` and `src/details.test.ts`, and to look at in a running Mini:

```sh
python3 -m http.server 8083 --bind 127.0.0.1 --directory apps/browser/test-pages/details
```

Turn on Fill in your details in Settings › Advanced › Labs, open `http://127.0.0.1:8083/shop.html` in the Browser and click a field.

| Page | What it is for |
|---|---|
| `shop.html` | A checkout: delivery and billing kept apart, states that come after the country, a card that stays the person's |
| `signup.html` | Names and labels only: a phone in three boxes, an email asked for twice, a birth date and an ID number in between |
| `german.html` | Street and house number apart, a country code list |
| `japan.html` | Labels in table cells, readings of the name, a postcode in two and a phone in three |
| `strict.html` | A form that keeps its own values, as React does, and once forgets one |
| `traps.html` | Two fields a person sees, nine they can't |
