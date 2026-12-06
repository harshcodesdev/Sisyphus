# Architecture

Sisyphus is one Node.js process (Express 5) with one SQLite database (`node:sqlite`) and a no-build frontend of vanilla ES modules. Live progress, such as research steps, agent calls and source runs, reaches the browser over server-sent events at `/api/stream`.

## Folder map

```
server/
  index.js        Express app, origin check, auth gate, static files, background loops
  setup.js        Seeds sources and migrates existing data on boot
  core/           SQLite schema (db.js), settings (config.js), preferences (preferences.js), request account (context.js), event bus, polite HTTP, text helpers
  auth/           Google sign-in, guest sessions and /auth/start (google.js), account deletion (account.js)
  ai/             OpenRouter client: cache, per-account budgets, tool loop, web search, cost tracking
  agent/          The chat agent: tools, conversation loop, transcript (chat.js)
  research/       Profile research, public-web fetching, GitHub and site readers, PDF uploads
  discovery/      Scheduler, sources catalog and fetchers, startups, jobs, news extraction, logos
  outreach/       Matching, founder lookup, email prompts, drafts, follow-ups, tracker board, Gmail and mailbox sync
  api/            JSON routes: profile.js, founders.js, followups.js, work.js (jobs, boards, mail, sources), agent.js, stream.js
  login.html      Landing and sign-in page
public/
  index.html      App shell
  js/app.js       Top bar, router, account menu, live activity pill
  js/state.js     Signed-in account and onboarding progress
  js/onboarding/  The first-run flow
  js/views/       Agent, founders, company sheet, send, jobs, tracker, inbox, sources, profile
  js/components/  Composer, follow-up card, knowledge base, preferences editor, research feed, segmented control, slide to send
  js/lib/         API client, DOM helpers, icons, PDF upload, shared choices, SSE stream, UI layers
  css/            base.css (tokens and components), app.css (shell), onboarding.css, views/*.css
  landing/        Landing page assets
docs/             This guide, setup, and README assets
test/             node:test suites
scripts/          import-bengaluru-boards.js
```

## The agent pipeline

Every model call goes through `server/ai/openrouter.js` (`runTask`). A task has:

- a key and a JSON response shape;
- a validator, which drops anything malformed or unsourced;
- optionally, native web search (with returned citations) or function tools.

### 1. Profile research (`server/research/`)

1. **Search.** One web-search call finds your public footprint: LinkedIn as search results show it, GitHub, your site, posts, talks and press. Every fact keeps the URL it came from. LinkedIn pages themselves are never fetched, because they require sign-in.
2. **Read.** GitHub, your site, and up to three discovered articles are read directly, without a model.
3. **Brief.** One consolidation call turns the evidence into the knowledge base:
   - a headline, a summary, and what you do well;
   - your work found online, projects, experience, education and skills.

   Each claim cites its sources. This call can read up to three more pages with a tool, and it sees any uploaded resume or LinkedIn PDF.

The result is saved with a hash of your inputs: name, links, school or company, pasted text and PDFs. It is reused until one of those changes.

### 2. Matching (`server/outreach/matching.js`)

Local scoring narrows hundreds of startups and openings to a short pool at no cost. One call picks up to **Founders per day** fits (a preference, 1 to 30, default 8) and writes a reason for each. Preferences shape the pool: categories add role terms, company size and funding stage filter on known facts (unknown facts pass), and the rest (workplace, pay, business model, customers) go to the model in the profile context. Changing a matching preference makes the saved shortlist stale. Startups you **Ignore** never enter the pool again until you bring them back. The shortlist is saved and keyed to your profile, so new openings never trigger a model call on their own. Jobs uses the same local score.

Only companies a cold email can reach enter the pool. `coldReachable` in `server/discovery/startups.js` leaves out public companies, late stages (Series D and later, growth, pre-IPO), teams over `COLD_MAX_TEAM` (200) people, and a short list of household names that often appear in job feeds without a stage. Teams of 50 or fewer rank higher. The model is told the same rule. Bumping `COLD_RULES` rebuilds saved shortlists, and claims on companies that no longer qualify are dropped so no email is written for them.

### 3. Founder lookup (`server/outreach/founders.js`)

One web-search call covers every shortlisted company that still lacks a leader contact. Contacts are saved with their source URL. An email address is marked `public` when it is published, or `guessed` when it follows the `first@domain` pattern. Each company is looked up only once.

### 3b. Founder email (`server/outreach/email-finder.js`)

Once a founder's name is known, their address is worked out from the company domain, most reliable first:

1. **Published.** An address a page shows, found during the lookup. Never changed.
2. **Company pattern.** If anyone at the same domain has a published or verified address, its format (for example `f.last`) is learned and applied.
3. **Hunter.** When `HUNTER_API_KEY` is set, Hunter's email finder is asked. Its own verification decides between verified, accept-all and a plain pattern.
4. **Mailbox check.** When `EMAIL_VERIFY=smtp`, the company's MX server is asked, over SMTP, whether each of up to eight likely addresses exists (`first`, `first.last`, `flast` and so on). The conversation ends before any message, so nothing is sent. A random address is tried first: if the server accepts it, the domain accepts everything and no address can be confirmed. Domains with no MX record get no address.
5. **Guess.** Otherwise `first@domain`, the most common format at small startups.

The result is saved with its status (`public`, `verified`, `pattern`, `risky`, `guessed` or `no-mail`), shown as a badge in the composer, and each contact is checked only once.

### 4. Drafts (`server/outreach/drafts.js`)

All missing drafts are written together in one call. The instructions live in `server/outreach/prompts.js`, distilled from `how-to-write-best-cold-mails.md`; your knowledge base, links and preferences, and each company's details, are sent as JSON next to them. Each email follows five short lines:

1. why them (the opening or a problem their product faces);
2. the most relevant thing you built, with its number;
3. an optional second proof;
4. one proof link;
5. a small ask, then your first name.

The body is 70 to 100 words (never over 110), the subject 2 to 4 words, and there are no dashes, markdown or invented facts. Drafts over 120 words, under 45, or using generic phrases ("hope you're doing well", "I came across", "perfect fit") get one automatic revision pass: the model sees its own draft and what broke the rule, and fixes only that.

A saved draft is returned as it is, unless you ask for a rewrite. Edited drafts are never overwritten.

### 5. Follow-ups (`server/outreach/followups.js`)

A founder who has not replied gets up to three follow-ups, due 3, 5 and 7 days after the previous email. The sequence stops on a reply, a Closed tracker stage, do-not-contact, or "Stop following up".

Due follow-ups without a draft are written together in one call (40 to 70 words each). Step 1 adds a different project, step 2 a concrete idea for their product, and the last step closes the loop politely. Sent with Gmail, a follow-up carries `In-Reply-To` and `References` headers and the Gmail `threadId`, so it lands in the original thread.

### 6. Chat agent (`server/agent/chat.js`, `server/api/agent.js`)

The **Agent** tab is a chat that runs the app for you. Each message runs a bounded tool loop (up to 8 model turns). The model sees a fresh context snapshot every turn (profile, preferences, outreach counts, AI calls left) and the last 28 messages of the thread. Tools: `get_context`, `update_preferences`, `update_profile`, `search_startups`, `search_jobs`, `get_matches`, `refresh_matches`, `claim_companies`, `ignore_companies`, `write_emails`, `prepare_send`, `ask_user` and `open_page`. Each maps onto the same functions the UI uses, with the same validation.

Replies stream to the browser as newline-delimited JSON events (`status`, `note`, `tool_start`, `tool_end` with an optional result view, `context`, `ask`, `text`, `error`, `done`). The thread and a display transcript are saved in the `agent_thread` setting, so a reload shows the conversation as it was. **New chat** clears it.

**The agent never sends email.** `prepare_send` only builds a batch (drafts written, founders with an address, the daily send cap applied, anything already emailed or unreachable skipped) and shows it as a card. Mail goes out only when you press **Send** on that card, which calls `POST /api/agent/batches/:id/send`. Each email in a batch has a fixed request id, so a repeated request never sends twice.

## Cost control

- **Cache.** Every answer is stored in `ai_cache`, keyed by task and input hash, so the same input is never paid for twice. Identical requests that run at the same time share one call.
- **Replay at a natural pace.** A cached answer is never shown instantly. Each live research run is saved as a recording (every step and page with its timing) under `research:run`, keyed by the research inputs (name, links, school, PDFs). The same inputs replay that recording in about 8 to 16 seconds with no network fetches and no model calls. Drafts, matches and follow-ups served from cache wait a short, slightly random time, and founder matching shows its steps for at least four seconds. Pacing lives in `server/ai/replay.js`; `REPLAY_PACING=0` turns it off, and tests skip it. **Start over** in research (`force`) always runs live.
- **Daily budget per account.** Every model call made while serving a request counts against the signed-in account's own allowance: `AGENT_ADMIN_DAILY_LIMIT` (default 400) for accounts in `ADMIN_EMAILS`, `AGENT_USER_DAILY_LIMIT` (default 20) for everyone else, including guests. The account travels with the request through `AsyncLocalStorage` (`server/core/context.js`), so background work a request starts, like research, counts too. Work with no account (the scheduler) counts against `AGENT_DAILY_CALL_LIMIT` (default 40). Usage is recorded in `ai_usage` and `ai_usage_accounts`.
- **Cool-down.** After HTTP 429, 402 or 5xx responses, calls pause instead of retrying in a loop.
- **Nothing in the background.** Collection, deduplication and ranking are local. The agent runs only during onboarding, when you press Refresh or Research again, or when you open Founders after your profile changed.

## Discovery (`server/discovery/`)

Sources are seeded from `sources/catalog.js` into three groups:

| Group | Examples |
| --- | --- |
| Career boards | Startup careers pages on Greenhouse, Lever, Ashby and others, read directly. |
| Hiring feeds | YC startup jobs (worldwide), Hacker News "Who is hiring". |
| Startup discovery | All active YC companies from 2022 onward (worldwide), and the bundled Bengaluru startup directory. |

`scheduler.js` runs each source on its own cadence, with jitter. Rate limits defer a run instead of counting as a failure.

Retired sources are removed on boot. The retired list includes Reddit, LinkedIn, Indeed and Naukri readers, and noisy news searches.

Screening keeps companies from pre-seed through Series C, plus bootstrapped ones, and excludes public employers. Companies it cannot place go to review. Company logos come from a favicon service and are fetched server-side, cached in the data folder with negative caching.

## Data

SQLite holds:

- startups, jobs, sources and runs;
- contacts and drafts;
- outreach messages and tracking stages;
- the AI cache and usage;
- settings: profile, knowledge base, documents, shortlist and onboarding progress.

Gmail tokens are encrypted.

### Accounts

Every Google account and every guest is a user with a private workspace. Only scraped data is shared (sources, raw items, jobs, startups, discovered founders).

- **Request context.** The API middleware runs each request inside `withAccount` (`server/core/context.js`, AsyncLocalStorage). `userId()` reads it anywhere below.
- **Settings** in `USER_KEYS` (profile, preferences, shortlist, claims, ignores, onboarding, Gmail, agent thread) are stored as `user:<id>:<key>`. `getSetting` and `setSetting` do this on their own.
- **Rows.** `drafts`, `followups`, `job_tracking`, `contact_tracking` and `outreach_messages` carry `user_id`. Queries filter with the SQL function `me()`, which returns the current user id.
- **Company state** (notes, outreach status) lives in `user_companies`.
- **Contacts.** Discovered founders are shared. People a user adds have `owner_id`. Per-user email corrections and do-not-contact flags live in `user_contacts`. The `my_contacts` view merges all three for the current user.
- **Memory and cache.** Research jobs, Gmail tokens, the config cache and the agent lock are maps keyed by user. Model results are cached under `u:<id>:` so one account's cached drafts never reach another.
- **Live events.** Research, agent progress and activity entries carry `userId`; `/api/stream` forwards them only to that user. Source runs are shared.
- **Background mailbox sync** runs once per user with their own Gmail.
- **Migration.** At boot and on first sign-in, data from the single-user era moves to the first account (`assignLegacyData`).

Deleting an account removes only that user's rows, settings, owned contacts and cached model results.

## Trust boundaries

- **One workspace per account.** Every Google account and every guest has its own. Hosted servers admit `GOOGLE_ALLOWED_EMAIL` accounts, or anyone with `ALLOW_SIGNUPS=1`. The server mailbox (`GMAIL_REFRESH_TOKEN`) is used only for admins.
- **Same-origin writes only.** Write requests from other origins get `403`.
- **Explicit sends only.** The agent never sends email. Sending happens only on an explicit slide-to-send or "I sent it".
