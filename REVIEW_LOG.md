# REVIEW_LOG

Findings of the independent code review. A separate Claude session (the one that also
translated Vlad's Russian instructions into the English prompts in [AI_LOG.md](AI_LOG.md))
reviewed each branch read-only in the local repository before it was merged, starting after
`feat/checkout-webhook`. Vlad sent the findings to Claude Code, which fixed them. The review
conversation itself is excerpted in [AI_REVIEW_SESSION.md](AI_REVIEW_SESSION.md).

Rows 11-15 come from a second, final review of the whole repository on `docs/final`.

Reviews with no new findings: `fix/payment-security` (both holes confirmed closed),
`fix/timeouts`, the session fix in `feat/offers-api`, `feat/store-polish`, `feat/admin`.
The `feat/auth` review found no issue in the auth code itself; its notes for the frontend are
row 7. Findings from Vlad's own testing and from Claude Code's self-checks are in
[JOURNAL.md](JOURNAL.md) under "AI mistakes caught".

| # | Finding | Risk | Fixed in | Commits |
|---|---|---|---|---|
| 1 | **Unauthenticated payment webhook.** `/api/webhooks/payments` accepted any POST, and the player sees their payment id in the pay URL. | A player posts `succeeded` for their own payment and gets the item without paying. | `fix/payment-security` | `32914eb` HMAC-SHA256 signing, `2bc08d6` signed webhook required, `98a2d39` provider signs webhooks |
| 2 | **Tamperable amount.** The amount travelled to the provider in the browser URL; the webhook had no amount and the backend never checked it. | Pay 1 cent, get the full order. | `fix/payment-security` | `a780949` signed pay link, `2bc08d6` charged amount checked against the payment (422), `8c85cd1` tests |
| 3 | A checkout retry returned an amount recalculated from the current price, not the one stored on the payment intent. | The player could be shown or charged a different amount than the one fixed at checkout. | `fix/payment-security` | `bae6349` |
| 4 | Read queries inline in `store-routes.ts` while writes live in services; the UUID regex duplicated in two files. | Maintainability only (cosmetic). | `fix/payment-security` | `645ef23` read queries module, `8403511` one `isUuid` |
| 5 | **SSE stream bound to a player, not a session.** The player was resolved once on connect. | After logout the stream lived up to 15 minutes; if another player logged in in the same tab, it kept receiving the previous player's payment events: a data leak on a shared device. | `feat/offers-api` | `b1d5b3d` streams bound to the session and closed when it ends, `de75546` tests |
| 6 | HTTP/2 would lift the browser's 6-connections-per-origin limit for SSE, but browsers use it only over HTTPS. | Confusion about what the local setup supports. | `feat/offers-api` | `64df7a0` documented as a limitation |
| 7 | Behind nginx the backend must trust only the proxy for the client IP, and the frontend must call the API same-origin. | Per-IP login throttling bypassed with a forged `X-Forwarded-For`, or all clients counted as one. | `feat/frontend-foundation` | `982168d` nginx overwrites the header, backend not published, `52ca267` tests |
| 8 | `useLiveStock` always preferred the last live (SSE) value over a newer list value. | After a re-fetch, an older live value could show fewer free units than really free (e.g. a reservation expired but not yet swept). | `feat/frontend-foundation` | `34dc391` the reading with the newer server time wins |
| 9 | The `refund_required` walkthrough needed a manual database edit (stock lowered to 1). | The case could not be shown live without touching the database. | `feat/frontend-store` | `b144e1b` a seeded live single-unit car |
| 10 | The home "Live now" shelf could show sold-out drops. | A storefront shelf showing what cannot be bought. | `feat/store-home` | `ac0b703` `inStock=true` filter |
| 11 | DECISIONS (AI workflow) said Vlad "reviewed every step", and did not say who ran and who checked the hang audit. | An overstated account of the process. | `docs/final` | `1f10cbf` |
| 12 | A reservation paid after its window, with the units still free, showed "expired, the units went back to stock" although the order was confirmed. | The player is told the purchase failed when it succeeded. | `docs/final` | `683f8dc` the reservation view includes its order |
| 13 | The `refund_required` text always said the drop sold out, but the same state comes from a late payment over the per-player limit. | An untrue reason shown to the player. | `docs/final` | `683f8dc` one wording for both causes |
| 14 | Dates followed the browser's language ("10 дек. 2026 г." in My purchases) in an English UI. | Mixed-language UI. | `docs/final` | `14dbb98` one English formatter, lint rule |
| 15 | DECISIONS did not explain why the pay link lives 60 minutes and the reservation 5; the README did not point to the late-webhook test. | A reviewer reads it as an oversight. | `docs/final` | `2306987` |
