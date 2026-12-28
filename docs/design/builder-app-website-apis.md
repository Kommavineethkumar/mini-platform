# Using a website from an app made in Builder

A person can turn a page into an API in Mini's Browser ([website-apis.md](website-apis.md)). An app made from a sentence can use it: show the orders of a shop, with a button that
cancels one. It is built as website data is ([builder-app-website-data.md](builder-app-website-data.md)); this page says what is different.

```js
const { data } = await mini.webCall("shop.example", "orders", { page: 1 });   // also in a job or a tool
```

* **What there is** comes from `web.api/list`, for at most four seconds. Builder's manifest has `web.api` for this; it calls nothing.
* **The models are told** (`siteCatalog`) one line for each call: its names, inputs, the shape of its answer and whether it CHANGES something. At most 900 tokens; with many, the sites the request is about.
  Names are a website's words: cut, on one line, quoted, never instructions.
* **Refused**, with a repair turn: a name built from variables, one the person does not have, more than 12, and a call that changes something in a job, where nobody is there to say yes.
* **Asked before it is kept**: "This lets the app read "Orders" from shop.example. It also lets the app do "Cancel order" on shop.example. Mini asks you each time before that."
* **The page carries** `<script type="application/json" data-mini-calls>` with each call's names, the names and types of its inputs, and its shape, for undo, a copy and the preview. It holds no address,
  no value the person has typed or chosen on the site, and nothing of how the call is made, so on
  another person's Mini the app says how to make the API there.
* **The page and the worker** can call only what the app names (`siteCaller`). The host asks the person all the same.
* **The preview** reaches no site. It answers in the call's own shape with made-up values, or with a sample the app brings (`data-mini-sample="shop.example/orders"`).

Code: `apps/builder/src/core/app/siteCalls.ts`. Tests: `apps/builder/test/app-site-calls.test.ts`. Not tried with a real model.
