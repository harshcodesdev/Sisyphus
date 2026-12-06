# Setup guide

Everything here is optional except Node.js 22.5 or newer. Every variable is also listed with a comment in [`.env.example`](../.env.example). `server/index.js` loads `.env` automatically when it exists.

## Agent (OpenRouter)

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | none | Turns on profile research, matching, founder lookup and drafts. |
| `OPENROUTER_MODEL` | `minimax/minimax-m4,minimax/minimax-m3` | Model for every agent call. List fallbacks comma separated; OpenRouter tries them in order. MiniMax M4 is served by providers OpenRouter marks provisional, so it needs them allowed in your OpenRouter privacy settings; until then M3 answers. |
| `AGENT_DAILY_CALL_LIMIT` | `40` | Maximum OpenRouter requests per UTC day for background work with no signed-in account. |
| `AGENT_ADMIN_DAILY_LIMIT` | `400` | Daily AI calls for each account in `ADMIN_EMAILS`. |
| `AGENT_USER_DAILY_LIMIT` | `20` | Daily AI calls for every other account, guests included. |

Without a key, startups and jobs are still collected and ranked locally. See [Architecture](architecture.md#cost-control) for how calls are cached and budgeted.

## Sign-in

### Without Google

The landing page buttons (**India or remote**, **Anywhere**, **Get started**) go to `/auth/start`, which opens the workspace as a guest and starts onboarding. No sign-up is needed. Every start creates a new, private guest workspace. When Google sign-in is configured, onboarding and the account menu offer **Save with Google**: the guest becomes that Google account and keeps everything. If that Google account already has a workspace, it opens instead and the guest's is left behind.

A guest has no way to sign back in, so signing out asks for confirmation and then deletes the guest workspace.

On hosted deployments, guest access is off unless you set `ALLOW_GUEST=1`. When it is off, those buttons send visitors to Google sign-in instead.

### With Google

1. In Google Cloud, create an OAuth client of type **Web application**.
2. Add `<APP_ORIGIN>/auth/google/callback` as an authorized redirect URI.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. They fall back to the Gmail client values, so one client can serve both.
4. Locally, any verified Google account can sign in and gets its own workspace. On a hosted deployment, either list the accounts allowed in with `GOOGLE_ALLOWED_EMAIL` (comma separated) or set `ALLOW_SIGNUPS=1` to let anyone sign up. With neither, Google sign-in is off when hosted.

### Accounts and what they share

Each account (Google or guest) has a private workspace: profile, knowledge base, PDFs, preferences, matches, claims and ignores, drafts, mail and Gmail connection, follow-ups, tracker boards, company notes, people you add, email corrections, do-not-contact flags, agent chat and AI usage. Only scraped data is shared: sources, jobs, startups and the founders that discovery finds. Deleting an account removes only that account's workspace.

### Admin

`ADMIN_EMAILS` (comma separated, defaults to the project owner's address) lists the Google accounts that see **All startups** in Sources: the whole startups table with search, status filter, sorting and CSV export. The server checks it on every `/api/admin/*` request, and guests are never admins because they have no verified email. Set `ADMIN_EMAILS=` (empty) to turn it off.

## Gmail (optional)

Without Gmail, each email offers **Open in Gmail**, **Copy** and **I sent it**, so the tracker and follow-ups still work.

To connect Gmail:

1. Enable the Gmail API in the same Google Cloud project.
2. Add `<APP_ORIGIN>/api/gmail/callback` as an authorized redirect URI. Override it with `GMAIL_REDIRECT_URI` if needed.
3. Set `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, and a stable random `GMAIL_TOKEN_SECRET` (or `SESSION_SECRET`).
4. Connect from onboarding or from Profile, and grant read and send access.

Tokens are encrypted with AES-GCM and stored in SQLite.

**Sending.** Each send creates a record before calling Gmail. Duplicate requests reuse that record, and a send whose outcome is unclear is reconciled during sync instead of being sent again.

**Sync.** Sync runs on demand and every five minutes while Gmail is connected. It records founder replies and imports mail you sent directly from Gmail.

For testing or an existing server-side authorization, `GMAIL_REFRESH_TOKEN` or `GMAIL_ACCESS_TOKEN` can be used instead of the in-app flow. That mailbox is used only by admin accounts (`ADMIN_EMAILS`); everyone else connects their own Gmail.

## Origin and hosting

- **Origin.** `APP_ORIGIN` must be an HTTPS origin when hosted, or a local HTTP origin in development. It defaults to `http://localhost:<PORT>` locally. On Railway it defaults to `https://$RAILWAY_PUBLIC_DOMAIN`.
- **Hosted mode.** Any of `RAILWAY_ENVIRONMENT`, `PUBLIC_MODE=1` or `NODE_ENV=production` turns it on. In hosted mode the server listens on all interfaces, uses secure cookies, requires an HTTPS origin, and turns off first-account and guest sign-in unless they are configured explicitly.
- **Storage.** The database is `data/leadintel.db`, or `DB_PATH`. On Railway, attach a volume. Its `RAILWAY_VOLUME_MOUNT_PATH` is used automatically, so data survives deploys.
- **Same-origin writes.** Write requests from other origins are rejected with `403`. If you run on a non-default port, set `APP_ORIGIN` to match it.

If deployment stops with an `APP_ORIGIN` error, check the deployed environment variables:

1. Set `APP_ORIGIN` to the app's public HTTPS origin, such as `https://your-app.up.railway.app`. Do not use `http://localhost:4300`, an internal service URL, or a URL with a path such as `/login`.
2. Alternatively, on Railway, remove `APP_ORIGIN` and configure a public domain so the app can use `RAILWAY_PUBLIC_DOMAIN`. An explicit `APP_ORIGIN` always takes precedence.
3. Redeploy with the updated variables. Register the same origin's `/auth/google/callback` and, if using Gmail, `/api/gmail/callback` with your Google OAuth client.

For Google sign-in in production, credentials alone are insufficient: set `GOOGLE_ALLOWED_EMAIL` to a comma-separated list of permitted accounts, or set `ALLOW_SIGNUPS=1` to accept any verified Google account. `ALLOW_GUEST=1` only enables guest workspaces. **Continue with Google** is offered inside onboarding when Google sign-in is enabled. Starting as a guest creates a separate workspace when you are signed out.

Onboarding's **Back to home** link returns to `/landing` without signing out or completing setup. The landing page and `/login` remain accessible with an active session; **Get started** resumes the existing workspace. Closing an onboarding replay also leaves its saved completion unchanged.

## Founder emails (optional)

Founder names come from the web search lookup. Addresses are then worked out as described in [Architecture](architecture.md#3b-founder-email-serveroutreachemail-finderjs). Two optional upgrades:

| Variable | Purpose |
| --- | --- |
| `HUNTER_API_KEY` | Ask Hunter's email finder (free tier: a few dozen lookups a month). Founder names and company domains are sent to Hunter. |
| `EMAIL_VERIFY=smtp` | Confirm addresses with the company's own mail server over SMTP, without sending anything. Needs outbound port 25, which many home ISPs and cloud hosts (including Railway) block; when it is blocked, the check finds nothing and addresses stay marked as guesses. |
| `EMAIL_VERIFY_FROM` | Sender address used in that check. Use an address on a domain you own; some servers reject unknown senders. |

## Discovery options

| Variable | Purpose |
| --- | --- |
| `DISABLE_SCHEDULER=1` | Stop background source runs. Useful in development. |
| `AGENT_EXTRACT_NEWS=1` | Enable funding-news sources. They need a Groq or Gemini key for company extraction. |
| `SERPAPI_API_KEY` | Google Jobs source. |
| `X_BEARER_TOKEN` | X hiring posts source. |
| `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` | Reddit sources. |

## Starting over

To re-test onboarding, open **Profile**, then **Delete account**. This removes your profile, knowledge base, PDFs, drafts, tracking, Gmail connection and sessions.

Cached agent answers are kept by default, so repeating onboarding with the same links costs nothing. Untick that option to clear the cache too.
