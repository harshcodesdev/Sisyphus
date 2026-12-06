<div align="center">

<img src="docs/assets/banner.svg" alt="Sisyphus. Skip the job boards. Write to the founder." width="100%">

<br>

[![License: ISC](https://img.shields.io/badge/license-ISC-dce7ab?style=flat-square)](package.json)
[![Node 22.5+](https://img.shields.io/badge/node-22.5%2B-194c3e?style=flat-square)](package.json)
[![Status: early access](https://img.shields.io/badge/status-early_access-f0c674?style=flat-square)](#release-status)
[![Self-hosted](https://img.shields.io/badge/self--hosted-SQLite-21604f?style=flat-square)](#quick-start)

[How it works](#how-it-works) · [Scraper](#the-scraper) · [Matching](#the-matching-agent) · [Cold email](#the-cold-email) · [Agent chat](#agent-chat) · [Quick start](#quick-start) · [Changelog](#changelog)

</div>

<br>

<img src="docs/assets/screen-founders.png" alt="The Founders page: 'Asha, 8 founders could hire you', a list of startups with live openings, a reason for each match, Claimed buttons, and a panel offering to write 3 emails." width="100%">

<sub>Founders, with a sample profile. Eight startups picked from live openings, each with a reason, three claimed and ready for emails.</sub>

## Why write to founders

A job board application joins a queue of hundreds. At a startup of 20 people, the founder often reads every email that is short and specific, and a good one can start a conversation before anyone else in that queue is read.

The hard part is the legwork: knowing **which** startups are hiring for your skills this week, **who** the founder is and what their address is, and **what** to say that proves you did the homework. Sisyphus does all three, and leaves the one decision that matters, pressing Send, to you.

## How it works

<img src="docs/assets/pipeline.svg" alt="Six stages: collect (39 sources, no model calls), research (2 calls, once), match (1 call per refresh), find the founder (1 call per batch), write (1 call for all drafts), and you send and track, only on your click." width="100%">

A full first run, from onboarding to ready-to-send emails, costs about five model calls, roughly one cent on the default MiniMax model. Every answer is cached, so the same input is never paid for twice.

## The scraper

<img src="docs/assets/discovery.svg" alt="Scraper: 31 career boards, 3 hiring feeds and 5 startup directories feed a local pipeline (fetch politely, normalize and deduplicate, screen every company, link openings to companies) into a shared SQLite store of 2,830 companies and 1,312 openings." width="100%">

The scraper runs all day in the background and never calls a model.

- **Career boards first.** Startup careers pages on Greenhouse, Lever, Ashby and custom boards are read directly, because they are the most reliable openings there are. Add any board, or any RSS feed, by pasting its URL on the Sources page.
- **Hiring feeds and directories.** YC's Work at a Startup role pages (worldwide), Hacker News "Who is hiring", every active YC company since 2022, and a bundled Bengaluru startup directory.
- **Polite.** Each source runs on its own schedule (career boards every 10 to 30 minutes), with a little jitter so they never fire together. Rate limits defer a run instead of failing it.
- **Clean data.** URLs are canonicalized and hashed, so the same posting from three feeds is stored once. Messy headlines ("Backend Engineer at Acme (YC W24) | Remote, Bengaluru") are split into role, company and place.
- **Screened for reachability.** Companies are placed from pre-seed to Series C, or bootstrapped. Public employers are left out, and anything it cannot place goes to review instead of being guessed.
- **Shared, live and visible.** Every account matches against the same store, and the Sources page shows each fetch as it happens.

## The matching agent

<img src="docs/assets/matching.svg" alt="Matching funnel: every company, then only those reachable by cold email, then those that fit your preferences, then a local score against your profile, then one model call that ranks the pool and writes a reason, giving 8 founders a day. An example match card shows the reason and Claim and Ignore buttons." width="100%">

Matching is where Sisyphus earns its keep. It is built so the model does the one thing only a model can do, judge fit and explain it, and nothing else.

1. **Only founders a cold email can reach.** Seed to Series C, 200 people or fewer, not public, no household names. Big companies hire through recruiters; a cold email to them is wasted. Teams of 50 or fewer rank higher.
2. **Your preferences.** Categories (several at once), company size, funding stage, business model, customers, workplace, location, pay and notice period. Startups you **Ignore** never come back unless you restore them.
3. **A free local score.** Your skills and target roles against each company's fresh openings narrow thousands to a pool of a few dozen.
4. **One model call.** The pool and your cited knowledge base go to the model together. It picks your **founders per day** (8 by default, up to 30) and writes a specific reason for each one, which you see on every card.

The shortlist is saved against your profile. New openings arriving all day never trigger a model call; changing your profile or a matching preference marks it stale, and the next refresh re-ranks.

### Finding the founder and their address

<img src="docs/assets/email-finder.svg" alt="Email finder ladder: published, company pattern, Hunter, mailbox check that sends nothing, then a first-name guess, each with a confidence badge." width="100%">

One web search names the founders of every shortlisted startup that still lacks one. Then the address is worked out, most reliable first. Every address carries a badge (Published, Verified, Company pattern, Unconfirmed or Guessed), so you know exactly which ones deserve a second look before you send.

## The cold email

<img src="docs/assets/cold-email.svg" alt="Anatomy of a cold email: why them, a proof with a number, an optional second proof, one link and a small ask, in 70 to 100 words with a 2 to 4 word subject. Below, follow-ups on day 3, 8 and 15 in the same Gmail thread, stopping when the founder replies." width="100%">

The emails come from an internal prompt distilled from a cold email guide ([how-to-write-best-cold-mails.md](how-to-write-best-cold-mails.md)) and filled with your knowledge base, where every fact links to its source.

- **Five lines, 70 to 100 words.** Why them, your most relevant proof with a number, an optional second proof, one link, and a small ask. A 2 to 4 word subject.
- **Nothing invented.** Proofs come only from your cited knowledge base. No dashes, no markdown, no "hope you're doing well", "I came across" or "perfect fit".
- **Self-checked.** A draft that runs long, runs short or uses a generic phrase gets one automatic revision pass that fixes only what broke.
- **Yours to edit.** Edits save as you type and are never overwritten, even when the agent rewrites other drafts.
- **Follow-ups that add something.** Up to three, 3, 5 and 7 days apart: a different project, then an idea for their product, then a polite close. Sent from Gmail, they land in the original thread, and the sequence stops the moment the founder replies.
- **Send your way.** Slide to send from your own Gmail, or use **Open in Gmail**, **Copy** and **I sent it** with any mail app. The tracker and follow-ups work either way, and Gmail replies move founders to Replied on their own.

## Agent chat

<img src="docs/assets/screen-agent.png" alt="Agent chat: the user asks 'Email my 5 strongest matches today'. The agent loads matches as company cards, updates emails per day from 10 to 15 shown as a diff, claims founders, and prepares a card of 3 emails ready to send with a Send 3 emails button. Two startups were skipped with reasons." width="100%">

<sub>A sample run. The agent shows every tool call with its result, and stops at a card you approve.</sub>

The **Agent** tab (or Cmd+K from anywhere) runs Sisyphus from a conversation. It uses the same functions and validation as the rest of the app.

| Ask it to | What happens |
| --- | --- |
| "Suggest 3 voice AI startups" | Searches the shared store and answers with company cards. |
| "I can join in 30 days", "show me 25 founders a day" | Updates your preferences and shows a before and after diff. |
| "Write an email to my top match" | Writes or rewrites the draft and previews it inline. |
| "Email 10 founders from my matches" | Picks them, writes missing drafts, applies your daily send cap, skips anyone already emailed or unreachable, and shows a batch card. |
| Anything ambiguous | Asks a follow-up question with clickable options. |

**The agent never sends email.** Mail goes out only when you press **Send** on its batch card, and each email in a batch has a fixed request id, so a double click never sends twice.

## A tour of the app

<table>
<tr>
<td width="50%"><img src="docs/assets/screen-agent-home.png" alt="Agent home: 'What should we do today, Asha?' with four suggested prompts."><br><sub><b>Agent.</b> Suggested prompts send on click.</sub></td>
<td width="50%"><img src="docs/assets/screen-jobs.png" alt="Jobs: openings ranked by match strength with filters for 24 hours, 7 days and 30 days, best match, remote and saved."><br><sub><b>Jobs.</b> Openings ranked against your profile.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/screen-profile.png" alt="Profile: name, headline, links and counts, then the knowledge base summary with skills."><br><sub><b>Profile.</b> Your cited knowledge base and preferences.</sub></td>
<td width="50%"><img src="docs/assets/screen-sources.png" alt="Sources: career boards with run times, openings found, cadence, and toggles, beside a live activity log."><br><sub><b>Sources.</b> Every board, its schedule and live activity.</sub></td>
</tr>
</table>

| Page | What it does |
| --- | --- |
| Onboarding | Role, experience and work style, then your LinkedIn, your name plus company or college, or a resume PDF. A live feed shows the research as it happens. |
| Founders | Today's matches with reasons, Claim and Ignore, the composer, and slide to send. |
| Jobs | Openings scored against you. Filter by 24 hours, 7 days or 30 days, search, remote and saved. |
| Tracker | Two kanban boards, Applications and Cold outreach, with drag and drop. |
| Inbox | Follow-ups due at the top, then conversations by company, each tagged by origin, with a **Sisyphus mail only** switch. |
| Sources | Turn sources on or off, run one now, add one by URL. Admins also get **All startups** with CSV export. |
| Profile | Knowledge base, PDFs, preferences (pay sliders included), Gmail, AI usage today, replay onboarding, delete account. |

## Built to be trusted

- **You send, always.** Nothing is sent in the background, by a schedule or by the agent.
- **LinkedIn is never scraped.** Research uses public search results, your GitHub and site, and the PDF you choose to upload.
- **Every claim has a source.** The knowledge base links each fact to the page it came from, and emails use only those facts.
- **The mailbox check sends nothing.** It asks the company's mail server whether an address exists and hangs up before any message.
- **Private workspaces.** Every Google account and every guest has its own profile, matches, drafts, mail and agent chat. Only scraped startups, jobs and founders are shared. Gmail tokens are encrypted.
- **Costs are capped.** A daily AI allowance per account (400 calls for admins, 20 for everyone else) on top of a server-wide cap, a cool-down after provider errors, and a cache in front of everything.

### Release status

Early access. Things to know:

- **The agent needs an OpenRouter key.** Without one, the scraper and local ranking still work; research, matching, emails and chat are off.
- **Check soft addresses.** Company pattern, Unconfirmed and Guessed addresses are worth a look before sending. Hunter and the mailbox check, both optional, raise the verified share. See the [setup guide](docs/setup.md#founder-emails-optional).
- **Guests cannot sign back in.** Signing out of a guest workspace deletes it after a confirmation. Use **Save with Google** to keep it.
- **On a public URL, decide who can sign up.** List accounts in `GOOGLE_ALLOWED_EMAIL`, or set `ALLOW_SIGNUPS=1`. Guest access is off when hosted unless `ALLOW_GUEST=1`.

## Quick start

You need **Node.js 22.5 or newer**, because Sisyphus uses the built-in `node:sqlite`. There is no separate database to install.

```bash
git clone https://github.com/harshcodesdev/Sisyphus.git
cd Sisyphus
npm install
cp .env.example .env
npm start
```

Open <http://localhost:4300> and pick **India or remote**, **Anywhere** or **Get started**. You go straight into onboarding as a guest, with no sign-up. No keys are needed to look around: the scraper starts collecting startups and openings within minutes, and Jobs fills in live.

To turn on the agent, add an OpenRouter key to `.env` and restart:

```bash
OPENROUTER_API_KEY=<OPENROUTER_API_KEY>
```

Then go through onboarding. Research takes about a minute. Replaying onboarding with the same links costs nothing and still plays back step by step.

### Connect your accounts

Both are optional.

- **Google sign-in** gives your workspace a permanent home. A guest who chooses **Save with Google** keeps everything.
- **Gmail** sends from your own address, threads follow-ups and syncs replies. Each account connects its own.

The [setup guide](docs/setup.md) covers the OAuth client, redirect URIs, admins, founder email lookups and deploying on a host such as Railway.

## Develop

| Command | Purpose |
| --- | --- |
| `npm start` | Start the server on port 4300 (or `PORT`). |
| `npm run dev` | Restart the server when files change. |
| `npm test` | Run the `node:test` suites against an in-memory database. No network or keys needed. |

| Folder | What lives there |
| --- | --- |
| `server/discovery` | The scraper: scheduler, sources, startups, jobs, logos |
| `server/outreach` | Matching, founder lookup, email finder, prompts, drafts, follow-ups, tracker, Gmail |
| `server/research` | Profile research, public-web and GitHub readers, PDF uploads |
| `server/agent` | The chat agent and its tools |
| `server/ai` | OpenRouter client: cache, budgets, tool loop, cached-run replay |
| `server/core` | SQLite schema, settings, preferences, per-request account context |
| `server/auth` | Google sign-in, guests, roles, account deletion |
| `server/api` | JSON routes and the live event stream |
| `public/` | Vanilla JS modules and CSS, no build step |

One Node process, one SQLite file, no build step. Set `DISABLE_SCHEDULER=1` to pause the scraper while you work. [Architecture](docs/architecture.md) walks through each part in detail.

## Changelog

Recent changes, newest first. Keep this list current as the app evolves.

- **README with infographics.** A banner with the logo, diagrams of the pipeline, the scraper, the matching funnel, the email finder and the anatomy of a cold email, and screenshots of the app taken with a sample profile.
- **Multiple users.** Every Google account and every guest has a private workspace. Scraped sources, jobs, startups and founders stay shared. Save with Google keeps a guest's data; signing out as a guest deletes it after a confirmation. Single-user data moves to the first account on upgrade.
- **Agent chat.** The **Agent** tab (or Cmd+K) changes your profile and preferences, searches startups and jobs, manages matches, writes emails and prepares sends, with live tool calls, follow-up questions and suggested prompts. It never sends email on its own.
- **Richer preferences.** Categories, skills, job type, notice period, workplace, locations, pay sliders, company size, funding stage, business model, customers, founders per day and a daily send cap.
- **Ignore startups** next to Claim, with Undo and an ignored list.
- **Per-account AI limits**: `AGENT_ADMIN_DAILY_LIMIT` (400) for admins, `AGENT_USER_DAILY_LIMIT` (20) for everyone else.
- **New logo**: a geometric "S" of two blocks with quarter-circle bites on a deep green tile.
- **Research streams live**, recorded so cached replays stream too.
- **Inbox origin tags** with a **Sisyphus mail only** switch.
- **Founder email finder** with confidence badges.
- **Only reachable founders**: public, late-stage and large companies are left out.
- **Admin startups list** with search, filters, sorting and CSV export.
- **Cached work replays like new**, with zero fetches and model calls.
- **MiniMax by default** (`minimax/minimax-m4`, falling back to `minimax/minimax-m3`).
- Earlier: follow-ups, better cold emails, straight into onboarding, optional Google sign-in, worldwide YC coverage, the new interface, the agent on OpenRouter, optional Gmail and the new folder structure.

## Read further

- [Setup guide](docs/setup.md): environment variables, Google sign-in, accounts, Gmail, founder emails, hosting.
- [Architecture](docs/architecture.md): folder map, the agent pipeline, cost control, the scraper, data and accounts.
- [`.env.example`](.env.example): every variable with a comment.

<br>

<div align="center">
<img src="public/favicon.svg" alt="" width="40">
<br>
<sub>Built for your own job search. Independent project, not affiliated with or endorsed by Y Combinator, LinkedIn or Google.</sub>
</div>
