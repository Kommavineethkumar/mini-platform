# Pretend server (Tests, Labs)

Testing a program that calls someone else's API needs that API to be there, to cost nothing, and to fail when you want it to. In Tests a
collection already knows the requests and has seen the answers, so it can be the server: press Start, point the program at one address.

## Decisions

* **The host answers, not the app.** The app sends a table and the host matches (about 1.5 ms for a call here). Asking the app's view for each call
  would put a hidden or busy frame between a program and its answer, and let what a stranger sends drive the app.
* **The server is a stream.** `net.listen/serve` runs as long as somebody reads its answer. There is nothing to clean up: a closed view, a stopped
  app and a quit Mini all drop the stream. There is no way to start one without a view, so none runs by itself.
* **Keeping an answer is a press.** Tests holds answers in memory only, because they can hold anybody's data. One press keeps one, or all of the
  last run. Passwords and keys are replaced by `pretend-key`, not emptied: a program that signs in needs something to go on with.
* **Open places are drawn.** `{{order}}`, numbers and ids in a path take any value, and are drawn as a dashed gap in the path, so a person sees what
  the server will accept without learning a pattern language.
* **Trouble is chosen where the answer is.** One list in plain words on each row, "The first 2 times, then works" beside it, one switch for everything.
* **No web pages.** A page that could call this address could be any page. Turning CORS on for named sites was left out: it needs a list of sites, a
  preflight and a sentence about risk, and programs under test do not need it. A program whose browser part calls the server itself is not
  covered for now.

## Not here yet

* A parked Tests view can be let go when more than six other views were opened after it, and the server with it (CONTRACT § 5, "Frame lifecycle").
* Answers that depend on the body, files as answers, https, and a second answer after the first ("then this one").
* Answers are not part of a collection saved as a file.
