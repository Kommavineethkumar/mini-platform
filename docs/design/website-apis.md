# Website APIs

A person uses a page once, and from then on Mini can do the same thing there without the page: list their orders, book the desk, cancel the
subscription. With their sign-in, for themselves, for Mini's Agent, for an app made in Builder and for any app they say yes to.

The code: `apps/browser/src/siteApi/` (what a call is, learning it, making it), `crates/mini-host/src/webapi.rs` (the `web.api` capability,
CONTRACT § 3.20), `sdk/js/src/webApi.ts` (`mini.webApi`), `apps/browser/src/websiteApi.ts` with `ui/ApiPanel.tsx` and `ui/WebsiteApis.tsx` (the
screens). For apps: [developer/website-apis.md](../../developer/website-apis.md). In Builder: [builder-app-website-apis.md](builder-app-website-apis.md).
For public tables and prices that should stay up to date by themselves there is [website data](website-data.md), which signs in nowhere.

## What it grew out of

The same tool as website data did: Pomerado, open source (MIT, read at commit `066eefd`, Dec 2026; read, not run, and none of its code is here). It is
at its best with sites behind a sign-in and with doing things there. There, a model explores the site with a browser and writes a program for each
function; each call then starts a browser, signs in and runs that program.

| | Pomerado (open source, as read) | Mini |
| --- | --- | --- |
| What is learned | A program that a model wrote | One call of the site's own, as data: address, what is sent, blanks. Nothing in it can run |
| Working it out | A model with a browser, minutes, a model account | The person uses the page as always; Mini notes what the page asks its site for. No model. The Agent can do it in its own tab |
| The sign-in | Given to it, and done again for each call | The one in the person's own browser. It is never read out: the call is made inside a page of the site |
| A call | Starts a browser, signs in, runs the program | One request from a small page of the site that is held open for a minute and a half |
| Read or change | Written on the function; not enforced when it runs | Kept by the host: reading once for each app, a change each time with what would be sent |
| An answer that was lost | Said as a possible change | Said as `unknown`, and nothing in Mini sends it again |
| Better at | Work of many steps on many pages, by a program; hosting for others | One step at a time, on the person's own computer |

## Learning (`core/pageScript.ts`, `core/learn.ts`, `listen.ts`)

The recorder is a script put into the page while the panel is open. It wraps `fetch` and `XMLHttpRequest`, notes the page's forms, and asks once more for
what the page had read before it was there (reads of its own site only). For each request it notes the method, address, headers and body.

* **A value that lets somebody in never leaves the page.** A token, key or session is recognised by its name and its look, and the recorder looks for **where the page
  keeps it**: a cookie, local or session storage, a meta tag, a hidden field, JSON or a script on the page, the answer of an earlier read, or made new each time (a
  request id). Only that place is noted. A value found nowhere makes the call one that "can't be used", and says so.
* **A call with a password typed on the page is dropped whole**, however it is written in the call, and also after "show" turned the box into one like any other. So
  is one with a value that is named as a password, a PIN or a card number. So are ads, visitor counters and files.
* **Calls that are the same but for their values are one call.** What differed, what the person typed, and ids become its blanks, with the label of the
  box it was typed in as its name.
* **Read or change** comes from the method, the words in the address and, for GraphQL, the text of the query, of all of them when several go at once. A GraphQL call known by a number only, or by
  a name that is not plainly a look, is a change. When in doubt it is a change. The person can say
  that it only looks; the Agent can't.

## A call is data (`core/types.ts`, `core/define.ts`)

`readApi` reads it as strictly from Mini's own storage as from anywhere. The site is fixed. A blank goes into one step of the path, one value of the query or the body, or
one header value, and can be nothing else there. A mail, bank or sign-in site, a site on the person's list of sites Mini never keeps, and one that the organisation
blocks can't be learned or called.

## Making it (`place.ts`, `service.ts`)

1. The Browser opens a page of the site out of sight, in the profile the call was learned in, and makes the call with that page's own `fetch`. Cookies, also those no
   script can read, go along as they always do, and the site sees its own page asking.
2. Which page: `/robots.txt`, the smallest there is, when the call needs only cookies and storage; the page it was learned on when it needs a token off that page. A site
   whose smallest page may ask for nothing (its content security policy) gets the page.
3. The page is held for a minute and a half after the last call (three at most, once nothing is at work in them), so the next call costs one request. The host asks the
   Browser to close it (`held`, `sweep`), every 95 seconds. Calls that come at the same moment wait for one page.
4. **A change is sent once.** If the site refused it because an old page's token had run out (401, 403, 419 or the value is gone), it is made once more from a new page, since
   nothing was done. If no answer came, or the site led on to another page, or a sign-in page stands where the answer should, `done` is `unknown`, and it stays at that.
   A page that does not take the call within 8 seconds doesn't begin it any more.
5. The answer is read against what it looked like when it was learned. A sign-in page, a changed site, a refusal with the site's own words, "too many" and a lost answer are told
   apart, in a sentence for the person. Tokens in an answer are covered. An answer that a blocked site gave in the end goes to nobody.
6. At most 60 calls a minute to one site, by everybody together.

## Who may call it

* **An app** declares `web.api`. Reading with an API is asked about once for each app and API ("Read from shop.example as you"). A change is asked about **each time**, with all that would be
  sent on the card: every value whole, between quotation marks, so that none can pass for the next one, and "Allow once" leads. "Always" is for that app and that call as it is: the grant holds a fingerprint of the call, so one that is learned anew or edited is asked about again. The
  Browser is given the same text back with the yes, so a call that changed while the question stood is not made.
* **An app sees names**: which calls, what they take, what they answered. Never an address or how it is done. Until the person let it use an API, a wrong site, a wrong call and a wrong
  input all get the same "not found". (A call that fits does raise the question, and so shows that there is one.)
* **A yes is for one API**, by a number of its own. The same site in another workspace or another profile, or learned again after it was removed, is asked about.
* **An agent working through an app** reads what that app may read, changes nothing, and never raises a question.
* **Mini's Agent** has the Browser's own actions. It uses only the APIs the person turned on for it, is asked about before each change as itself, and must say on the card exactly what is sent. It
  learns only in its own tabs, with their sign-in; the person's tabs are lent for one task, and an API outlives the task.
* **The person** sees on the API's page who may use it and when it was used, and stops any of them there or in Settings.

## The screens

* **More, Save from this page, "Turn this page into an API…"**: a panel under the page. "Use the page as you always do." Each thing the page does is a row: its name, "Only looks" or "Changes
  something on shop.example", and what is filled in. One press opens it, one saves it.
* **More, Your lists, "Website APIs"** (`mini://apis`), once there is one: the calls of a site. Each can be filled in and tried there; one that changes something starts empty and its button says "Do it on
  shop.example". Below: the Agent, the apps, "Make an app". The code to call it is under "More choices". The command bar has both.

## How fast

Measured on Dec 26, 2026 on a Linux computer with four cores, on the made-up shop, signed in, every answer 40 ms away. `node tools/perf/website-apis/speed.mjs`
does it again, in the engine that Mini uses on Linux. Middle values for "my orders":

| How the orders are read | Time | Requests |
| --- | --- | --- |
| A new browser for each call, its start counted, the signing in not | 1.54 s | 3 |
| The same without the browser's own start | 0.70 s | 3 |
| Mini, the first call: it opens a small page of the site | 0.71 s | 2 |
| Mini, each call after it, while that page is held | 0.047 s | 1 |

So the next call is about 15 to 30 times as fast as with a new browser. The first call saves only the browser's start: opening any page takes the engine most of that time, however small
the page is. This shop's page is light, with 3 requests; a real one has dozens, and there the small page saves more. **Pomerado itself was not run.**

In the Mini app itself, a build for developers that is slower than the one people install, an app's own call took 0.32 s the first time and 0.05 to 0.09 s after that, on a site with no
distance. That is all of it: the app's request, its yes, the Browser's worker, the page and back.

## Not done

* **Real sites are not tried** from the computer this was built on, which cannot reach them. The tests run on a made-up shop with the habits real ones have: a cookie no script can
  read, tokens on the page and in its storage, JSON, GraphQL and plain forms. Expect sites that sign each request in their own script; Mini says that it can't use those.
* **The Agent was tried with written-out calls**, not with a real model choosing them.
* **Work of many steps** (a checkout over four pages), and sending or getting files.
* **Values behind a sign-in that keep themselves up to date** in the top bar and in widgets. Those take website data, which signs in nowhere. An app can call an API while it is open.
* **Other engines.** Learning and calling were run in WebKitGTK, which Mini uses on Linux. The same steps for Chromium are in `api.browser.mjs`, for the checks that have one. Mini on a Mac and on
  Windows was not tried.
