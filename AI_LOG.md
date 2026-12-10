# AI_LOG

Every prompt given to Claude Code, word for word and in order.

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
