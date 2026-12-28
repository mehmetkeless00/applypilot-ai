# ApplyPilot AI

[![CI](https://github.com/mehmetkeless00/applypilot-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/mehmetkeless00/applypilot-ai/actions/workflows/ci.yml)

ApplyPilot AI compares a resume with a job description in English or Turkish.
It estimates fit on a 0–100 scale, highlights skills gaps and ATS keywords,
and drafts resume edits, a professional summary and a cover letter.

**Portfolio release candidate · 2026-12-25.** Job search uses the deterministic
V1 matcher. Detailed AI analysis is a separate action. V2.1 is frozen for
offline evaluation. Its production rollout remains **NO-GO**. See the
[verification results and open checks](docs/matching-rollout.md#release-candidate-verification)
and [blind review protocol](eval/blind/README.md).

**Live demo:** [applypilot-ai-tawny.vercel.app](https://applypilot-ai-tawny.vercel.app). It is a portfolio demo on a free AI tier whose inputs the provider may use, so please don't upload a real resume or personal data.

**Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 · Supabase (auth, Postgres + RLS, storage) · Gemini 3.5 Flash-Lite (`@google/genai`) · Stripe · Vitest · Vercel

## Screenshots

| New analysis | Analysis result |
|---|---|
| ![New analysis form: resume PDF, job posting and report language](docs/screenshots/new-analysis.png) | ![Fit score, assessment, strengths and missing skills in a Turkish report](docs/screenshots/analysis.png) |
| **ATS keyword coverage** | **Resume suggestions** |
| ![Matched and missing ATS keywords with required/preferred labels](docs/screenshots/ats-keywords.png) | ![Before/after resume suggestions with impact levels](docs/screenshots/suggestions.png) |
| **Tailored summary and cover letter** | **Dashboard** |
| ![Tailored summary and a Turkish cover letter](docs/screenshots/cover-letter.png) | ![Analysis history with scores and fit labels](docs/screenshots/dashboard.png) |

The report is in Turkish while the resume stays in English, so the suggestions keep the resume's own language. Personal details in the screenshots are replaced with placeholders such as [Name] and [Company].

## Highlights

- **Structured, validated AI output.** One Gemini call returns every analysis field as JSON constrained by a schema derived from the same Zod schema that validates it (`src/lib/ai/`).
- **Resume safeguards.** A deterministic guard (`src/lib/ai/sanitize.ts`) checks for unsupported changes to dates, metrics, companies and technologies. Applying a suggestion repeats the check on the server and creates a new version. Review generated text before use.
- **Offline evaluation.** The [evaluation harness](eval/README.md) compares matchers on 550 CV–job pairs labelled by a model. See [results and limitations](#evaluation).
- **Resilient to provider changes.** When Google shut down the original model, the app was migrated with a live check, a retry on overload and a per-attempt timeout that keeps the worst case inside the route limit. The decision trail is in [`docs/experiment-log.md`](docs/experiment-log.md) (E013).
- **Reliability controls.** Row-level security, atomic quota reservations, shared PDF cleanup, webhook deduplication and ordering, URL import restrictions and security headers. [Supabase HTTP acceptance](docs/phase-1-reliability.md#minimum-local-http-check) remains pending.
- **Checks.** [CI](.github/workflows/ci.yml) runs lint, typecheck and Vitest on pull requests and pushes to `main`. Python evaluation and isolated PostgreSQL checks run separately.

## Architecture

```mermaid
flowchart LR
  user([Browser]) --> proxy["proxy.ts<br/>session refresh, auth redirects"]
  proxy --> pages["Server Components<br/>dashboard, analysis, resumes"]
  proxy --> api["API routes<br/>/api/analyze, rescore, apply-suggestion,<br/>export, import-job, jobs, billing"]

  subgraph engine["Analysis engine (src/lib/ai)"]
    direction TB
    prompt["Prompt + Zod-derived<br/>JSON schema"] --> gemini[["Gemini 3.5 Flash-Lite"]]
    gemini --> validate["Zod validation"]
    validate --> guard["Fabrication guard<br/>dates, metrics, names"]
  end

  api --> limits["Plan limits + rate limits<br/>(usage ledger)"]
  limits --> engine
  guard --> db[("Supabase Postgres<br/>RLS on every table")]
  pages --> db
  api --> storage[("Supabase Storage<br/>resume PDFs")]
  api --> jobs["Job providers<br/>Adzuna, Remotive,<br/>ATS URL import"]
  api --> stripe["Stripe Checkout<br/>+ Portal"]
  stripe -- "webhook<br/>(idempotent)" --> db
```

An analysis request reserves a slot against the monthly quota and hourly rate limit, is sent to Gemini as one schema-constrained call, validated with Zod, filtered by the deterministic fabrication guard, and stored under row-level security. Resumes are versioned: applying a suggestion re-checks it on the server and writes a new immutable version.

## Evaluation

[`eval/`](eval/README.md) measures how well ApplyPilot's fit score agrees with reference judgements on CV–job fit:

- **Dataset:** 30 synthetic CV personas written from a spec, real job listings frozen in a snapshot, 550 pairs including deliberate hard negatives (similar-looking but wrong roles). Splits and bootstrap intervals are by CV.
- **Labels:** 0–3 fit labels generated by Claude Opus 5.5 under a written labelling guide; a pair is a match at 2 or higher. There was no human review, so every number is agreement with that LLM judge, not with recruiters.
- **Systems.** V1, V2 and V2.1 run on both historical sets. The table compares V1 with stored Gemini predictions on a stratified 100-pair sample. The historical “production set” consists of frozen listings paired with fictional CVs.

Result on the same 100 pairs (95% CV-level bootstrap intervals):

| System | Precision | Recall | F1 (score ≥ 50) | Spearman ρ |
|---|---|---|---|---|
| Heuristic | 0.70 [0.49, 0.89] | 0.87 [0.73, 0.97] | 0.78 [0.62, 0.90] | 0.66 [0.48, 0.80] |
| Gemini 3.5 Flash-Lite | 0.69 [0.53, 0.83] | 0.87 [0.73, 0.97] | 0.77 [0.63, 0.87] | 0.78 [0.70, 0.85] |

**Experimental V2** improves F1 from 0.7614 to 0.8476 on the 429 genuine
production-set pairs and from 0.6885 to 0.7742 on the 99 full-text pairs.
On the same 100-pair sample above it scores 0.8462 F1 and 0.7696 Spearman.
Search still uses V1. V2 loses some relevant neighbouring roles and production
NDCG@5 falls slightly. See the [grouped report](eval/results/matching-v2.md)
and [experiment log](docs/experiment-log.md) for uncertainty and limitations.

**Experimental V2.1** reaches 0.9197 production-set F1 and 0.7742 full-text
F1 on the same LLM references after inspecting V2 errors. All decision gains
are concentrated in the affected CVs. [Grouped metrics](eval/results/matching-v21.md)
and the [unlabelled human pilot](eval/blind/README.md) explain why the
[release decision](docs/matching-rollout.md) remains NO-GO.

## Setup

### 1. Supabase

1. Create a project at [supabase.com/dashboard](https://supabase.com/dashboard).
2. Open the SQL editor and run every file in [`supabase/migrations/`](supabase/migrations/) **in numeric order** on a **new** project. For upgrades through 0013, follow the [coordinated rollout and rollback guide](docs/phase-1-reliability.md).
3. Copy the project URL and anon key from **Settings → API**.

### 2. Environment

```bash
cp .env.example .env.local
```

Fill in:

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | From Supabase project settings |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | From Supabase project settings |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only. Required for Stripe checkout customer links and webhook updates. |
| `GEMINI_API_KEY` | Server-only. Create one at [aistudio.google.com/apikey](https://aistudio.google.com/apikey). |
| `STRIPE_SECRET_KEY` | Server-only. From the [Stripe dashboard](https://dashboard.stripe.com/apikeys). |
| `STRIPE_WEBHOOK_SECRET` | Server-only. Signing secret for a webhook endpoint pointed at `/api/stripe/webhook` (locally: `stripe listen --forward-to localhost:3000/api/stripe/webhook`). |
| `STRIPE_PRO_PRICE_ID` | Price ID of a recurring "Pro" subscription product you create in Stripe. |
| `NEXT_PUBLIC_APP_URL` | Base URL used in Stripe redirect links, e.g. `http://localhost:3000`. |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` | Server-only, optional. Free credentials from [developer.adzuna.com](https://developer.adzuna.com) power the **Find jobs** search. Without them, on-site search is unavailable and remote search uses Remotive only (which needs no key — don't add one). |

### 3. Run

```bash
npm ci
npm run dev
```

Use Node 22 as pinned in `.nvmrc`. The locked Supabase client requires Node 22 or newer. Run `npm ci` for a fresh install. The [local checks](docs/matching-rollout.md#release-candidate-verification) reuse installed dependencies.

### Optional integrations

- **Google sign-in** — enable the Google provider in Supabase **Auth → Providers** (create OAuth credentials in Google Cloud Console with redirect URL `https://<project-ref>.supabase.co/auth/v1/callback`). The button appears on login/signup and degrades gracefully when the provider is disabled.
- **Password reset** — works out of the box via Supabase recovery emails; `NEXT_PUBLIC_APP_URL` must be set in production so reset links point at your domain.
- **Analytics (PostHog)** — set `NEXT_PUBLIC_POSTHOG_KEY` (and optionally `NEXT_PUBLIC_POSTHOG_HOST`). Only pathname-level pageviews are captured; autocapture is off.
- **Error monitoring (Sentry)** — set `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN`. `sendDefaultPii` is off so resume content never rides along in error payloads.

## Languages (English / Turkish)

The full product UI ships in **English and Turkish**. The switcher in the public and dashboard headers persists the choice in a `lang` cookie that server components read per request (`src/lib/i18n/`), so pages render in the selected language on the server — correct `<html lang>`, no client-side flash, and no locale route trees (all URLs unchanged). English is the fallback for unknown/missing values, and the typed catalog (`en.ts` is the source of truth; `tr.ts` must cover every key at compile time, verified again by a runtime test) keeps the two in sync. User content — resume text, job descriptions, company names, schools, technologies, dates — is never translated. Note: reading the cookie makes the landing page server-rendered per request (it was previously static).

**Analysis output language** is separate from the UI language: the New Analysis form has an *Analysis language* selector (defaulting to the UI language) and the choice is stored per analysis (`analyses.output_language`, migration `0010_analysis_language.sql`, legacy rows default to English). Turkish analyses get a prompt directive that writes all narrative output in natural Turkish while keeping every factual-integrity rule: proper nouns, technologies, dates, and metrics stay verbatim, `original_text` remains the untranslated resume text, and `improved_text` stays in the resume's own language so applying suggestions keeps the resume coherent. Re-scores preserve the original analysis's language. PDF/DOCX section headings follow the analysis language; dates format per locale (`en-US`/`tr-TR`). The deterministic anti-fabrication guard covers both languages (Turkish qualifier phrases, apostrophe-suffixed proper nouns like "Google'da").

The Turkish privacy/terms pages are product translations of the same template text — like the English originals, have counsel review them before relying on them.

## Resume library

Resumes live in **My resumes** (`/dashboard/resumes`) and are versioned: every edit creates an immutable new version, and each analysis records exactly which resume version it scored (`analyses.resume_id` / `resume_version_id`). The new-analysis form defaults to your saved resume; pasted or uploaded resumes can be saved to the library in the same step. Deleting a resume keeps past analyses intact (links null out). Migration: `0005_resumes.sql`.

## Job discovery (Find jobs)

**Find jobs** (`/dashboard/jobs`) searches real listings from **Adzuna** (19 countries, needs the free `ADZUNA_APP_ID`/`ADZUNA_APP_KEY`) and **Remotive** (remote jobs, keyless) against a selected saved CV version. Adzuna doesn't support Turkey, so Turkey is never routed to it: Turkey remote search uses Remotive only. On-site search isn't available for Turkey — several third-party providers were evaluated to cover it and each was rejected (no Turkey coverage, or results that couldn't be reliably scoped to the country); rather than ship incorrect or empty-but-misleading data, Turkey stays a supported country but on-site is disabled specifically for it, both in the UI (the Search jobs button is disabled with an explanation) and server-side (no provider is ever called). Every other supported country keeps its existing behavior: Adzuna for on-site, Adzuna + Remotive for remote. Search terms are suggested only from text literally present in the CV and are fully editable; provider requests carry those keywords, never CV content, and all credentials stay server-side (`src/lib/jobs/`). Each result shows a deterministic **Estimated match** (title/skill/seniority/location/employment heuristics with a visible explanation — no AI call, no quota use, and no promise of eligibility). "Analyze this job" asks for confirmation, then feeds the listing through the normal analysis pipeline — one analysis from the monthly quota, pinned to the selected CV version, with the provider and original listing URL preserved in the stored job description. Duplicate listings across providers are merged; provider failures degrade to partial results with a notice.

**PDF text extraction** — uploaded PDF resumes have their text extracted server-side (`unpdf`, a serverless-friendly pdf.js wrapper) and stored on the version alongside the original PDF path, so the resume editor prefills and edits create new text versions. Analyses prefer the parsed/edited text and fall back to the original PDF only when no text exists (e.g. scanned PDFs). Legacy PDF versions without stored text get on-demand extraction on the resume page, with a clear manual-paste fallback if the PDF has no extractable text.

**Factual integrity** — the analysis prompt forbids altering resume facts (dates, companies, titles, locations, degrees, technologies, metrics), and a deterministic post-generation guard (`src/lib/ai/sanitize.ts`) drops any resume suggestion whose rewrite introduces years, metrics, or proper nouns that the original text and resume don't contain, or that changes a passage's own year or metric to one the passage doesn't contain (even one found elsewhere in the resume), drops suggestions that only repeat the original text, and scrubs "assumed/corrected date"-style qualifiers from all narrative fields.

## Re-score loop

Every analysis has a **Re-score** button: it re-runs the same job against the *latest* version of the linked saved resume (or the original resume text for legacy analyses) and records the lineage in `analyses.rescored_from` (migration `0006_rescore.sql`). Re-scored analyses show a comparison card against the previous run — score delta, resume versions, dates, and ATS keyword movement (matched/weak/missing, newly matched, regressed) — resume pages show a score history across versions, and the dashboard shows aggregate stats. Re-scores count toward plan limits like any analysis.

## Guided resume improvement (apply a suggestion)

Each resume improvement suggestion on an analysis has an **Apply to resume** action (analyses run against a saved resume only). The flow is deliberately conservative:

1. **Preview** — a dialog shows before/after text, the reason, and a warning that only the shown text changes. Nothing happens without explicit confirmation.
2. **Apply** — the server (`/api/analyses/[id]/apply-suggestion`) re-reads the suggestion from the stored analysis (never from the client), re-runs the factual-integrity guard against the *current* resume text, and requires the original text to appear **exactly once** in the latest version. Anything else — text gone, text duplicated, resume changed since the analysis, PDF-only version — returns a clear conflict message pointing to manual review instead of guessing.
3. **New version** — a successful apply creates the next immutable resume version with `source='applied_suggestion'` and full traceability (`source_analysis_id`, `source_suggestion`, `previous_version_id` — migration `0009_applied_suggestions.sql`). Previous versions and the original PDF are never modified. A partial unique index makes double-submits idempotent. Creating a version consumes **no** analysis quota.
4. **Re-score** — the success message offers "Re-score with version X" (explicitly labeled as using 1 analysis from the monthly limit). If quota is exhausted, the new version is kept and the limit is explained.

The resume page also gets a **Compare versions** tool: a safe, React-rendered line diff (no `dangerouslySetInnerHTML`) between any two text versions, with each version labeled by how it was created (Uploaded PDF / Manual edit / Applied suggestion) and linked to its source analysis where applicable.

## Job URL import

The "Import from URL" tab fetches a posting server-side. Greenhouse, Lever, Ashby, and Workable use dedicated adapters against their public JSON APIs. Other sites go through a generic pipeline: schema.org `JobPosting` JSON-LD (single objects, arrays, and `@graph`), then Open Graph tags, then semantic HTML extraction — so many, but not all, career pages import. Pages that need JavaScript, a login, or answer with a bot check get a manual-paste message; LinkedIn is always manual-paste. The generic fetcher only requests validated public hosts: http/https only, no private/reserved IPs or internal hostnames (checked lexically **and** after DNS resolution), every redirect re-validated, with a 10s timeout, 5-redirect limit, 2 MB size cap, and HTML/JSON content types only.

## Plans & billing

| Plan | Price | Analyses per month |
|---|---|---|
| Free | $0 | 3 |
| Pro | $12/mo | 50 |

The prices shown in the UI come from `src/lib/billing/plans.ts` — keep the **Stripe price** behind `STRIPE_PRO_PRICE_ID` in sync with the displayed $12/month, since Stripe is what actually charges the card. The UI uses `PLANS`. The database enforces limits in `reserve_usage` using the authenticated profile. Keep the two in sync.

**Billing configuration.** `billingAvailable()` checks the three Stripe variables and `NEXT_PUBLIC_APP_URL`. If any are missing or placeholders, checkout returns 503 and the Free plan remains available. Customer linking and webhook processing also depend on the server-only Supabase service role and the current schema.

### Subscription status policy

Plan is always derived server-side from the Stripe-reported status (`planFromSubscriptionStatus` in `plans.ts`):

| Stripe status | Plan | Why |
|---|---|---|
| `active`, `trialing` | Pro | Paid or in trial. A cancellation scheduled for period end keeps status `active` with `cancel_at_period_end=true`, so access lasts until the paid period ends. |
| `past_due` | Pro (grace) | Stripe is retrying the payment; access continues during dunning. |
| `unpaid`, `canceled` | Free | Payment definitively failed or the subscription ended. |
| `incomplete`, `incomplete_expired` | Free | The first payment never succeeded. |
| anything else / null | Free | Fail closed. |

### Stripe setup

1. **Create the product/price**: Stripe Dashboard → **Product catalog → Add product** → name "ApplyPilot Pro", add a **recurring** price of **$12.00 / month**. Copy the price ID (`price_…`) into `STRIPE_PRO_PRICE_ID`.
2. **Create the webhook endpoint**: **Developers → Webhooks → Add endpoint**, URL `https://<your-domain>/api/stripe/webhook`, subscribed to exactly these events:
   `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`.
   Copy the signing secret (`whsec_…`) into `STRIPE_WEBHOOK_SECRET`.
3. **Env vars** (see `.env.example`): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRO_PRICE_ID`, `NEXT_PUBLIC_APP_URL`. Missing/placeholder values produce clear server-log errors naming the variable (never its value).
4. **Verify migrations through 0013** for atomic subscription and event updates. See the [rollout guide](docs/phase-1-reliability.md).

### Local webhook testing (Stripe CLI)

```bash
stripe login
stripe listen --forward-to localhost:3000/api/stripe/webhook   # prints a whsec_… for .env.local
stripe trigger checkout.session.completed
stripe trigger customer.subscription.updated
stripe trigger invoice.payment_failed
```

Use test-mode card `4242 4242 4242 4242` in Checkout. Webhook processing is idempotent (event IDs recorded in `stripe_events`) and out-of-order safe (writes carry the event timestamp and never overwrite newer state).

### Production billing checklist

- [ ] Live-mode `STRIPE_SECRET_KEY`, `STRIPE_PRO_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` set in Vercel
- [ ] `NEXT_PUBLIC_APP_URL` = production URL (Stripe redirects + reset emails)
- [ ] Webhook endpoint created against the production domain with the six events above
- [ ] Verify the schema through `0013_atomic_stripe.sql`, RPC grants and the server-only Supabase service role using the [coordinated rollout guide](docs/phase-1-reliability.md#manual-rollout)
- [ ] Customer portal enabled: Stripe **Settings → Billing → Customer portal** (allow cancel/resume + payment-method updates)
- [ ] Test a full cycle: upgrade → banner + Pro quota → portal cancel → access ends at period end

Limits reset on UTC calendar months and are enforced in `/api/analyze` (HTTP 402 when exhausted). Upgrades run through Stripe Checkout from `/dashboard/billing`; subscription changes (renewal, cancellation, failed payment, expiry) arrive via the `/api/stripe/webhook` endpoint, which updates `profiles.plan` using the service-role key. A failed payment keeps Pro as a grace period (`past_due`) until Stripe gives up and cancels. Migration `0004_billing.sql` restricts profile updates so users can't set their own `plan` through the REST API.

## How the AI analysis works

`src/lib/ai/analyze.ts` makes a single `gemini-3.5-flash-lite` call (thinking level pinned to minimal; one retry on an overloaded-model 503, each attempt cut off after 115 s; no sampling parameters, which Gemini 3 deprecates) with schema-constrained JSON output (`responseJsonSchema` derived from the same Zod schema via `z.toJSONSchema`), returning all analysis fields in one response that is then Zod-validated. Two provider specifics are handled:

- **Safety blocks** — a blocked prompt (`promptFeedback.blockReason`) or blocked output (`finishReason` of `SAFETY`/`PROHIBITED_CONTENT`/`BLOCKLIST`) maps to a friendly 422 instead of crashing; the `analyses.model` column records the exact model version that answered.
- **Timeouts** — the API route keeps `maxDuration = 300` for headroom, though Flash typically answers in seconds.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Dev server (Turbopack) |
| `npm run build` | Production build |
| `npm test` | Vitest suite (schemas, AI engine with mocked SDK, API route with mocked Supabase) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `GEMINI_LIVE=1 npx vitest run src/lib/ai/analyze.live.test.ts` | Opt-in live check against the real Gemini API (3 requests) |

## Security notes

- **Usage ledger** — limits count committed events and active reservations. Deleting an analysis never refunds usage. See [request retries, PDF cleanup and billing recovery](docs/phase-1-reliability.md).
- **Rate limits** — analyses 10/hour, imports 20/hour (attempts, not successes), exports 60/hour, all per-account on top of monthly plan limits.
- **Headers** — HSTS, nosniff, frame denial, referrer and permissions policies on every response; a production-only CSP restricts scripts and network destinations (`next.config.ts`).
- **Uploads** — PDFs are magic-byte verified server-side before being sent to the model; storage paths are prefix-checked against the session user.
- **Signup** — disposable-email domains are rejected. For production, also enable CAPTCHA (Supabase **Auth → Attack protection**) and keep Supabase's default auth rate limits on.

## Deployment (Vercel)

These steps require separate approval after the [release checks](docs/matching-rollout.md#release-and-reversal).
A successful Preview build does not apply migrations or establish readiness for live traffic.

1. Push the repo to GitHub and import it in Vercel.
2. Configure environment-specific values in Vercel. Keep local credentials out of Preview and production, and all service keys server-side. Set `NEXT_PUBLIC_APP_URL` to the approved application URL.
3. Deploy. Add your production URL to Supabase **Auth → URL Configuration** (site URL + `https://<domain>/auth/callback` redirect).
4. In Stripe, add a webhook endpoint for `https://<domain>/api/stripe/webhook` subscribed to `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, and `invoice.payment_failed`; put its signing secret in `STRIPE_WEBHOOK_SECRET`.

## Manual verification checklist

1. Sign up → confirm a `profiles` row was created.
2. Create an analysis with pasted resume text → score, skills, strengths, summary, and cover letter render; row saved with your `user_id`.
3. Repeat with a PDF resume upload.
4. Sign in as a second user → their dashboard is empty (RLS).
