# AI_LOG

Every prompt given to Claude Code, word for word and in order.

> **About the language.** Vlad wrote these prompts in Russian. A separate Claude session
> translated them into English (see [AI_REVIEW_SESSION.md](AI_REVIEW_SESSION.md)); the texts
> below are exactly what Claude Code received. Checked at the end against the session
> transcript: 22 prompts (0-21), verbatim, in order; later prompts are added the same way.

---

## Prompt 0

```text
OK, we're going to work on a new project now. I've already created an empty repository: https://github.com/Letichevsky/dropvault-lite.git. That's the one we'll be working with. Can you clone it here: /Users/VL/Documents/IT/Projects
```

## Prompt 1

```text
@"/Users/VL/Downloads/AC10_FullStack_DropVault_Lite_Candidate_Brief.pdf"
So, we're doing a technical test task now, a really important one: the company will use it to evaluate my skills as a full-stack developer. You've already cloned the empty repo. I'm attaching the brief as a PDF, please read it fully and carefully, with all the requirements.
Don't write any code yet. First, briefly tell me how you understand the task and what's most important in it, ask questions if anything is unclear, and suggest an architecture and a step-by-step plan. Once I approve the plan, we'll start.
Now the conditions. We're not deploying this anywhere, no cloud and no external services like Neon, Railway, AWS and so on. Everything has to be isolated and run only locally with Docker Compose, in three commands max, with seed data right away and no keys at all.
Stack: React with TypeScript on Vite for the frontend, Node.js with TypeScript for the backend, PostgreSQL in Docker. No starter kits or templates.
All code, comments, commits and docs in English.
One more important thing: the task requires all my prompts to be written to AI_LOG.md word for word and in order, starting with this one. So add every prompt of mine there as is, don't fix or rephrase anything.
For git, we work with feature branches, small clear commits, and merge without squash.
The most important part of the task is the core. Stock must never go below zero, sold plus reserved must never be more than stock, and the webhook must be idempotent. And let's take time everywhere through an injected Clock, not Date.now() or NOW() in the database, so the tests work without real waiting.
I own every line, so don't make big changes without me. If you're not sure about something, ask, don't guess, and explain the key decisions, because I'll have to defend them live. If you realize you got something wrong earlier, just say so directly.
And let's set up two things right away. First, CLAUDE.md, put all these working rules there so they always apply. Second, a project journal, JOURNAL.md. Write the key decisions there, the problems we run into, how we solved them, and separately every case where you were wrong and we caught it, I need those for the AI workflow section.
Now create these files, AI_LOG.md and a skeleton of DECISIONS.md for the three decisions from the brief and the AI workflow section, and after that just the plan.
```

## Prompt 2

```text
I approve the plan, it's good. I especially like that the tests come before the UI and that the database holds the constraints as a second line of defense. Now the questions.
First, the late webhook: let's go with your hybrid option. If there's free stock, we take it atomically and confirm the order; if not, the status is refund_required, and it shows up in My purchases. Just do it with the same atomic UPDATE as in the reservation, no separate logic.
Second, yes, make the first commit with the docs straight to main, and everything after that goes through branches.
Third, yes, add my first prompt to AI_LOG as number zero.
Fourth, the webhook signature with HMAC and a fixed dev secret in compose — yes, but it's optional, we only do it once the core and the tests are done.
Fifth, we keep the reservation window at five minutes by default, like in the brief, through an env variable.
Sixth, Fastify is ok, and raw SQL without an ORM is ok too. But when you write the key queries, especially reservation, expiry and the webhook, briefly explain what each query does and why it's safe under parallel requests, because I'll have to explain that live.
And about live stock for later: when we get to the optional items, we'll compare polling and SSE, we're not deciding that now.
Write all these decisions to JOURNAL.md, commit the docs to main and start the first step, chore/setup. When you finish the step, stop and show me what you did before merging.
```

## Prompt 3

```text
Let me review first
```

## Prompt 4

```text
All good, commit and merge into main. From the next step on, commit as you go, not everything at the end. Move on to feat/db-schema, and when you finish the step, stop before merging like this time.
```

## Prompt 5

```text
About payments.reservation_id being UNIQUE, one payment attempt per reservation. Before we decide, explain the pros and cons of this choice. What are the potential problems, both with keeping it like this and with allowing retries? For example, what happens to the player and the stock after a failed payment, and what happens if two payment attempts for the same reservation both succeed? Don't change any code yet, just explain and give your recommendation. Is this kind of solution used in big projects? Is it an established architectural pattern, or did you just come up with it? Also, add this to the rules in CLAUDE.md right away: in this project we do everything as optimized as possible in terms of speed, hardware load and security, the way we would in a big production project. So check every decision you make for potential problems and threats right away, and make sure it uses hardware resources efficiently. I'll stress it again: no hacks or questionable temporary solutions. We only make architecturally correct, robust solutions from the start. But stay within the brief's scope: production quality, not production scale, no overengineering.
```

## Prompt 6

```text
Yes, let's go with option C. We keep the schema, failed is retryable within the window, and we'll write the transitions in the checkout step. And yes, fix all three problems in this branch, as separate commits.
After that, also in this branch, let's finish the content. I have ready car images for two games in /Users/VL/Documents/IT/Projects/car-art. Read the README.md and manifest.json there and look at the structure. There are two games, Street Kings and Legends Garage, each with its own backdrop, single cars and lineup images for bundles.
Let's redo the seed for them, take the game names from there. The main thing is that the source of truth stays the brief, not this folder. There are exactly three categories: currency pack, skin and bundle. A single car is a skin, a lineup is a bundle, and currency packs have no art, we'll draw coin icons for them later. No separate fields for make and model: the brief says search is by name, so just put the make, model and generation in the name, like BMW M3 E46.
Add an image to the offer and a cover to the game in the schema. Keep about 40 offers across the two games, pick a subset of the cars, we don't need all of them, and keep the opening times, prices and stock with the same logic as now. Copy the images we need into the repo, only from games and covers, not studio or cutout, because the reviewers won't have my folder. Bundles with coins and game logos we'll do later, in the frontend step.
Also add a line to the README that a fresh demo needs docker compose down -v.
Commit as you go, and when you're done, stop and show me what changed before merging.
Also, from now on push main to GitHub after every merge, and push the feature branches too.
```

## Prompt 7

```text
All good, I accept your decisions. Merge feat/db-schema into main and push.
Next is feat/reservations, the core of the whole task, so maximum attention here. Reservation, expiry and both required tests from the brief: 200 parallel reserves on an offer with 20 units give exactly 20 successes, and with a controlled clock an unpaid reservation expires and its units come back. If the duplicate webhook test depends on checkout, it can go in the next step, but tell me that explicitly.
For every key query, briefly explain what it does and why it's safe under parallel requests, I'll have to defend that live. Commit as you go, push the branch and stop before merging.
```

## Prompt 8

```text
Great work, especially proving the tests by breaking the code on purpose. On your decisions: first, yes, we keep one active reservation per player per offer, it directly protects the brief's rule that a reservation can't be extended or renewed. Second, yes, let the offer list compute free stock on read without counting reservations that have already expired by time, we'll do that in the offer list step. Merge feat/reservations into main and push.
Next is feat/checkout-webhook. We do it with option C, as agreed: one payment intent per reservation, failed can be retried within the window, succeeded is final. A mock provider with a pay page with succeed and fail buttons, the webhook confirms the purchase, and the browser redirect confirms nothing. A duplicate webhook doesn't create a second order, and do the second required test for the duplicate webhook here too. A late succeeded webhook after the reservation expired, as agreed: if there's free stock, we take it atomically with the same conditional UPDATE and confirm the order, if not, the status is refund_required. And fill in section 3 of DECISIONS.md.
Also think about edge cases with the provider. A payment can stay pending forever if the webhook never comes, so make sure a pending payment never blocks reservation expiry, and cover that with a test. And the webhook handler should accept only the statuses we know; an unknown status, an unknown payment id or a malformed body gets rejected with a clear error and logged, without changing anything in the database.
And one small thing on the side: make the image base URL configurable through an env variable like ASSETS_BASE_URL, empty by default, and add one line to the README that in production the images would live in object storage like S3 or R2 behind a CDN, and switching is just a matter of changing that variable. Don't add any real storage service.
As usual: commit as you go, explain the key queries, push the branch and stop before merging.
```

## Prompt 9

```text
Great work. On your decisions: first, combine the tests into one command for the reviewers. Second, yes, add the third button, but clearly label it as a demo tool, something like Pay (deliver webhook twice, demo). Merge feat/checkout-webhook into main and push.
Next is feat/auth. Login with the two seeded players, sessions, My purchases with the owner check on the server, and HTTP routes for reserve and checkout, including building the pay page URL. Add the HTTP version of the 200 parallel reserves test, like you suggested.
On login security: brute-force protection, with a limit on attempts per IP and per username. The login error is always the same, "invalid username or password", without saying what exactly is wrong. And think about whether we need CSRF protection for the cookie session, and if we do, do it properly.
The offer list API with pagination and SSE we'll do as a separate step after this one, don't touch it now.
As usual: commit as you go, explain the key decisions, push the branch and stop before merging.
```

## Prompt 10

```text
The auth step is great. Merge feat/auth into main and push.

Next, before the offer list API, a separate branch fix/payment-security. I did an independent review of the payment code that's already merged, and there are two serious security problems.

First: the webhook isn't authenticated at all. csrf.ts says the webhook is protected by what it references, but that's not true: a player sees their payment_id in the pay link, and the backend is exposed on port 3000. They can post succeeded for their own payment to /api/webhooks/payments themselves and get the item without paying. Make the webhook signature mandatory: HMAC-SHA256 over the raw body plus a timestamp, a shared dev secret in compose, a constant-time comparison, and reject old requests. Without a valid signature it's 401 and nothing is written to the database. And fix the comment in csrf.ts.

Second: the payment amount reaches the provider from the URL in the browser, the payUrl carries amount_cents in plain text, and the webhook has no amount. A player can change the amount in the URL to 1 cent and get the order at full price. Make the amount impossible to tamper with: a signed pay link, and the amount in the signed webhook, which the backend checks against payments.amount_cents. If it doesn't match, no order is created.

And a small one: on a checkout retry, return the amount stored in the payment, not one recalculated from the current price.

Add tests for all of it: a forged webhook with no signature or a wrong one, a tampered amount, an old timestamp. Check with mutations that the tests catch the check being disabled. Log this in the JOURNAL as a mistake caught by an independent review, and update section 3 in DECISIONS.md.

As usual: commit as you go, push the branch and stop before merging.
```

## Prompt 11

```text
Two more things from the same review, do them in this same branch as separate commits after the security fixes. In store-routes.ts the read queries are written right inside the routes, while writes live in services — move the reads into a small query module so the layers are consistent. And the UUID regex is duplicated in reservations/service.ts and payments/checkout.ts — move it to one shared place. No behavior changes, all tests must stay green. Mention in the commit messages that this comes from the review.
```

## Prompt 12

```text
Before we merge, two questions, don't change any code yet.
First: the timestamp tolerance for the webhook signature is 5 minutes. Why exactly 5, isn't that too much? What happens if a captured webhook is replayed inside that window, and what happens if we make the window much smaller?
Second: can the test command hang and give neither a pass nor a failure? For example, a single test that waits forever, or a process that doesn't exit after the tests because of an open DB pool, timers, and later SSE connections. What protects against that right now, and do we need to add anything?
And while you're at it, go through the whole codebase and check for other places where something could hang forever without giving any result: database queries, waiting for a connection from the pool, calls between services, webhook delivery, background jobs, graceful shutdown. For each one, tell me what bounds it right now and where there's no protection.
```

## Prompt 13

```text
Great audit, especially that you checked the behavior by experiment instead of guessing. I agree with the plan. Merge fix/payment-security into main and push.
Then the fix/timeouts branch, everything from your audit: query_timeout, keepAlive and idle_in_transaction_session_timeout for the pool; requestTimeout in Fastify; a hard shutdown deadline and protection against a second SIGTERM in both services, keeping in mind that SSE connections are coming next; the provider retries 401 and reads the response body; an outer time limit on the test command and explicit Vitest timeouts. Add a restart policy for the backend and the provider in compose.
Don't build a durable webhook delivery queue in the provider: it's a mock, so a shutdown deadline is enough, plus one line in the README that a real system would have a durable queue here.
A test for each item where it can be checked, and mutation checks, as before. Log in the JOURNAL that this was found from my question about hanging. Push the branch and stop before merging.
```

## Prompt 14

```text
Great work, especially catching the requestTimeout that silently did nothing. Merge fix/timeouts into main and push.
Next is feat/offers-api, the last backend step before the frontend. The offer list from the brief: search by name, filters by game, category, opening date range and "live only". Escape % and _ properly in the search. Cursor pagination with small pages for infinite scroll. Pick the sort order yourself and justify it. Compute free stock on read without counting reservations that have already expired by time, as we agreed. Serve images through ASSETS_BASE_URL. The response needs serverTime for the countdowns.
Plus a live updates stream over SSE: free stock changes per offer, and payment status changes for the logged-in player, only their own. Think about Postgres LISTEN/NOTIFY, so events go out only after commit and work across several backend instances. Include a heartbeat, cleanup when the client disconnects, and a connection limit. Streams must close in preClose on shutdown, like you suggested, and the test client must close the stream itself. If you think there's a better option, suggest it.
And briefly write down what we cache during a live drop and what we never cache, it's an optional item in the brief.
As usual: commit as you go, explain the key decisions, tests and mutation checks, push the branch and stop before merging.
```

## Prompt 15

```text
Great work, especially freezing the boundary in the cursor and checking all 14 mutations. One finding from my review before merging. The player for an SSE stream is resolved once, on connect, so after logout the stream stays bound to that player until its 15-minute lifetime. If another player logs in in the same tab, the old stream keeps receiving the previous player's payment events. Tie the stream to the session, and on logout close that session's streams. Add a test and a mutation check, and log it in the JOURNAL as found by review. And about HTTP/2: browsers only support it over HTTPS, and we run plain HTTP locally, so we don't do it, just describe the limitation in the README. After that, merge feat/offers-api into main and push.
Next is the frontend, but first only a plan, don't write code yet.
I've prepared the assets, they're in /Users/VL/Documents/IT/Projects/car-art:

* coins/nitro-coin.svg is the Nitro Coins coin for Street Kings, coins/garage-credit.svg is the Garage Credits coin for Legends Garage. Use them as files through img, not inlined in the page: they share internal ids, and inlined they'd break each other's rendering. Check that the curved text on the coins shows up in the browser;
* logos/street-kings-logo.svg and logos/legends-garage-logo.svg are the game logos with transparent backgrounds;
* logos/-tile-portrait.jpg and logos/-tile-landscape.jpg are ready game tiles: the game's backdrop with a large logo. They're for picking a game: you click a game and see its offers.

Copy the files you need into the repo and from then on use only those copies. The project must not reference the car-art folder anywhere, not in the code, not in the build, not in Docker: the reviewers won't have it, and everything must work from a clean clone. Copy only what you actually use.
The requirements that matter to me:

* everything updates in real time without extra re-renders: each countdown is its own small component, an SSE event updates only the affected card, not the whole list; time is computed from serverTime;
* infinite scroll with lazy loading by cursor;
* skeletons while loading that match the cards exactly, so nothing jumps;
* an offer card must show right away which game it's from: the game's logo or backdrop on the card;
* a login form with hints under the fields, one generic error for wrong credentials, a clear message on 429;
* the frontend calls the API on the same origin through nginx, with TRUST_PROXY set; the stream reconnects on login and logout;
* clear error states: sold out, not open yet, already reserved, reservation expired, waiting for payment, refund_required.

And two questions where I want your options in the plan. First: how to show the size of a coin pack — one coin with the amount on every pack, or visually more coins for bigger packs, built from the same coin. Second: should we add coins to the bundles, for example a car line-up plus some coins, and how to show that on the card.
Don't touch the admin page yet, it'll be a separate step after the frontend.
Propose the screens and components, how state, SSE and infinite scroll work, which libraries you'd use and why, and split the work into 2–3 branches. Wait for my approval.
```

## Prompt 16

```text
Great work, and thanks for admitting plainly that the "accepted trade-off" was actually a leak. I approve the plan. On the four decisions: first, yes, option B, a fan of up to 7 coins plus the amount label. Second, yes, option B, bonus coins in 2–3 bundles per game with a badge. Third, yes, fix the bottom text on the coins in our copy so it reads upright. Fourth, Playwright yes, but at the very end, in a separate profile and only if there's time left; the main test command doesn't depend on it.

Two additions. First: after each frontend branch, stop so I can open the store in the browser and look at it before you move on. Second: basic accessibility — keyboard navigation, a visible focus, clear button labels, and the countdowns must not be read out by a screen reader every second.

And about the stack. Use Tailwind CSS for styling instead of CSS Modules. Use zod on the frontend too: for login form validation and for checking API responses and SSE events when they arrive; consider whether to move the schemas into a shared package for the backend and the frontend. For live stock, compare your own useSyncExternalStore store with Zustand and pick one with a justification.

Start feat/frontend-foundation. As usual: commit as you go, tests and mutation checks, push the branch and stop before merging.
```

## Prompt 17

```text
Great work, especially being upfront about TRUST_PROXY and the red test. I've looked at the store in the browser. On the 401 from /api/auth/me — we keep it as is, it's the right semantics. One finding from the review: useLiveStock always prefers the last SSE value over the list's value, but it's not always fresher. For example, a reservation has expired and the sweeper hasn't released it yet: a re-fetched list already shows more free units, while the card keeps the older SSE value until the next event. Keep the server time with each value and show whichever is newer. A test and a mutation check. Then merge feat/frontend-foundation into main and push.

And one note on the look. Coins are currency, not a game's icon. Right now on the home page, under the game tiles, a coin sits next to the name as a round game logo, and it shouldn't. Use the coins only where it's about currency: on coin packs and on the bundles' bonus badge. To mark a game, use its logo or just its name. That also applies to the game badge on offer cards in the next branch. We'll refresh the overall design later, as a separate step.

Next is feat/frontend-store as planned: the game picker, the offer list with filters in the URL, infinite scroll, skeletons, cards with the game badge, coin art and the bonus badge, countdowns, the reservation page, the redirect to the provider and the post-payment page, My purchases, and all the error states. At the end, do a manual walkthrough in the browser of the scenarios from the plan: a drop opens during the demo, a purchase, a duplicate webhook via the demo button, a reservation expiring, and a resold drop ending in refund_required. As usual: commit as you go, tests and mutation checks, push the branch and stop so I can look at the store in the browser.
```

## Prompt 18

```text
Great work, especially the walkthrough of the five scenarios in the browser. I've looked at the store, it's good overall, and fine on mobile too. One addition before merging: for the fifth scenario you had to edit the database by hand, and at the live session I may be asked to show refund_required. Add one live offer with stock 1 to the seed, for example a rare car, so "sold out" and a late payment after a resale can be shown right in the UI without touching the database. Describe this scenario step by step in "Demo tips" in the README, together with a short window through RESERVATION_TTL_MINUTES. Then merge feat/frontend-store into main and push.
Next is a feat/store-polish branch; the admin page comes after it.
Search. Substring search on the backend, the 300 ms debounce, skeletons and cancelling stale requests are already there, we keep them. Add:

* typo tolerance through the same pg_trgm: if there are no exact matches, show the closest ones by similarity, labeled "did you mean";
* highlighting of the matched part in the card's name;
* a small spinner in the search field while the request is running, and clearing the field with Esc.

No flicker. The spinner and the skeletons must not flash: if the response comes back really fast, roughly under 150 ms, they don't show at all, and once they've appeared, they stay for at least 300 ms. The first time I clicked "Live now only", the whole page flashed. Find out what re-renders there and why, check for unnecessary re-renders, and make filter changes smooth: for example, keep the old results until the new ones arrive, with a subtle loading cue, instead of the whole grid instantly turning into skeletons. Plus a careful entrance for the cards: a light staggered fade-up, short and restrained, so it looks premium, nothing over the top. Respect prefers-reduced-motion. Pin it down with a test that a filter change doesn't re-render more than it should.
Small layout things. In the Game dropdown the arrow is pressed against the right border, which looks bad: give it proper padding, the same for every select. We keep the native date picker for now; we'll do a custom one in the design refresh step.
I've checked mobile visually and it looks fine, but after these changes check narrow screens yourself too.
As usual: commit as you go, tests and mutation checks, push the branch and stop so I can look in the browser.
```

## Prompt 19

```text
Great work, especially measuring the flicker instead of guessing, and the test that caught every card re-rendering. I've looked at the store. Merge feat/store-polish into main and push.
Next is feat/admin, the optional item from the brief: a minimal admin page where you can create a drop and see the list of orders. Here's how I see it: a separate seeded admin account with a role that's checked on the server, an /admin page, and all the login protection and CSRF we already have apply to it too. Creating a drop: game, name, category, price, stock, opening time, an image picked from the files already in the project, no uploads, and the coins field with the same rules as in the schema. A list of all orders from all players: player, item, quantity, amount, time, status, with refund_required clearly highlighted. A new drop should appear for players live, without a reload. Right now the stock trigger only fires on update, so think about how to tell clients about a new offer. No full back office: no editing, no deleting.
First briefly propose a plan if you see important decisions, then build it. As usual: commit as you go, tests and mutation checks, push the branch and stop so I can look.
```

## Prompt 20

```text
Great work, especially the three layers of drop rules and being upfront about what you didn't check in the browser. I've looked at the admin page. Merge feat/admin into main and push.
Next is the feat/store-home branch. These are things I found while testing the store myself.
First: reservations are nowhere to be found. I reserved two drops, and then I can't see them: My purchases only shows paid orders, and a reservation is only visible on its own page. Add a list of the player's active reservations on the backend, only their own. At the top of the My purchases page, an "Active reservations" block: the item, quantity, a countdown to the end of the window and a Pay button, with the purchases below as now. An expired reservation should drop out of the block by itself when its timer runs out. In the header, next to My purchases, a small counter of active reservations.
Second: an offer card I already hold a reservation for still shows the Reserve button. Instead it should show "Your reservation: N", a countdown to the end of the window, and a "Pay now" button that goes to paying for that reservation. Use the same list of active reservations as for the block in My purchases, and update the card when the reservation is paid or expires.
Third: the optional item from the brief, a per-player purchase limit — at most 3 units of one offer per player in total, counting the active reservation and orders already paid. The check is atomic, in the same transaction under the offer lock, otherwise two parallel requests would both pass. On the frontend, a clear error and a quantity picker capped at the remaining limit.
Fourth: the home page. Right now it only has the game tiles and a small "Browse all drops" link. Make the home page a storefront: the game tiles as now, under them two shelves of 4 cards — "Live now" with the freshest open drops and "Opening soon" with the nearest ones and their countdowns — and below that a prominent "All drops" button. Use the same cards, live stock and countdowns, without duplicating code. If the "Opening soon" shelf needs a new API filter, add it carefully.
As usual: commit as you go, tests, including parallel requests for the limit, and mutation checks, check narrow screens, push the branch and stop so I can look.
```

## Prompt 21

```text
Great work, especially finding the late-payment-over-the-limit hole yourself and closing it with the parallel-webhook test. I accept both of your decisions. One small change before merging: on the home storefront, the "Live now" shelf should only show what can still be bought, no sold-out drops; the full list keeps them. Then merge feat/store-home into main and push.
From now on features are frozen, no new features. The last step is a docs/final branch: documentation and verification.
README. Add a "What was cut" section, the brief explicitly requires it: the QR receipt, real payments, deployment, editing and deleting in the admin page, image uploads, a player wallet, HTTP/2 locally — with short reasons. And a "Beyond the brief" section: what was done beyond the brief and why, short and honest. Put a line about the assets there too: the car images and studio backdrops come from an art pack I already had, and the two coins and two logos were generated for this task and used as-is, about 15–20 minutes. Check that running it takes at most 3 commands and that the test logins, including admin, are there.
DECISIONS.md, the AI workflow section, it's empty right now. How you were set up: CLAUDE.md with the rules, JOURNAL, AI_LOG, the production-quality rule, mutation checks, stopping before every merge. And be honest about the process: I work in Russian; a separate Claude session turned my instructions into the English prompts you received, and did an independent, read-only code review before every merge. Examples where you were wrong and it was caught: the unauthenticated webhook and the tamperable amount, the SSE stream after logout — found by the independent review; the requestTimeout that silently did nothing and the other audit findings — from my question about hanging; plus your own caught mistakes, for example TRUST_PROXY=1 and the red test in a commit. Take them from the JOURNAL, briefly, with commit hashes.
Create REVIEW_LOG.md: each finding of the independent review — what it was, what it risked, which branch and commit fixed it.
AI_LOG.md: add a note at the top that the prompts were written by me in Russian and translated by a separate Claude session, and that they are exactly the texts you received. Check that all prompts are there, word for word and in order.
At the repo root there's AI_REVIEW_SESSION.md — an excerpt from that second Claude session: my messages in Russian, its replies and reviews. Commit it in this branch as is, don't rewrite its content. Just check its "AI_LOG Prompt N" references against the real numbering in AI_LOG.md and fix the numbers if they don't match. Link to this file from the AI workflow section in DECISIONS.md and from REVIEW_LOG.md.
At the end, verify it like a reviewer: clone the repo into a temporary folder, bring it up from scratch following the README, and run the tests with the one command. Don't touch my working database and don't disturb the running stack. Time the startup. If anything doesn't work from a clean clone, fix it.
As usual: commit as you go, push the branch and stop before merging.
```

## Prompt 22

```text
Great, very careful work, especially dropping the mutation figure you couldn't back up and checking the clean clone on separate ports. Keep CI and end-to-end tests in "What was cut". I ran one more independent review in a separate session; nothing serious, but there are a few fixes. Do everything in docs/final, no new features, fixes only.

First, honesty in DECISIONS, the AI workflow section. It says I "reviewed every step", that's an overstatement. Write it the way it was: I read every one of your reports, tested the store in the browser myself, asked questions and decided every merge, while the line-by-line code review was done by the separate Claude session. And the hang findings: the question was mine, but the audit itself was done by that same review session, so say that.

Second, two UI texts that say something untrue. If a payment arrives after the reservation expired but the unit was still free and the order got confirmed, the reservation page still says the reservation expired and the units went back. It should show that the purchase is confirmed. And the refund_required text always says the item sold out, but the same state also happens when a late payment would exceed the per-player limit. The text should fit both cases or tell them apart. Tests for both.

Third, dates in My purchases follow the browser's language; the reviewer saw "10 дек. 2026 г.". The UI is English, so pin an English locale for dates and times everywhere.

Fourth, the pay link lives 60 minutes while the reservation lives 5. We keep that, but DECISIONS doesn't mention it. Add a short paragraph: why the link outlives the reservation, that with a real provider a late webhook is unavoidable, so the store must handle it — take the unit if it's free, otherwise refund_required. Mention that the window is configurable via PAY_LINK_TTL_MINUTES. And in the README, next to the required tests, add a line saying where the "successful webhook after expiry and resale" test is — backend/test/webhook.test.ts.

Fifth, I updated AI_REVIEW_SESSION.md in the working folder: removed one off-topic remark and added the latest steps. Commit it as is, don't rewrite it.

Then run all the tests, merge docs/final into main and push. At the end, check that origin/main on GitHub contains all the docs/final commits and that git status is clean.
```

## Prompt 23

```text
All correct, and you're right about the audit — I mixed it up, thanks for checking the record. I added a final entry to AI_REVIEW_SESSION.md that notes this correction. Commit it as is, don't rewrite it, directly on main as a separate docs commit, and push. This is the last change; after it the project is closed. Check that git status is clean and main matches origin/main.
```
