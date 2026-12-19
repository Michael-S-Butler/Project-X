# Project X (MVP)

Patient driven outcome tracking after spine surgery. Patients check in by voice or by tapping, on a tapered schedule (daily for 2 weeks, weekly to 3 months, monthly to 12 months). The data rolls up into aggregate endpoint reports by procedure, approach, facility, surgeon and hardware.

This build is for **friendly test users only**, not real patients. It is not on HIPAA grade hosting.

## What is in the box

| Part | Folder | What it does |
|---|---|---|
| Shared logic | `shared/` | Schedule, questions, answer parsing, compliance, statistics. Used by the server and the app. |
| Server | `server/` | API, Postgres storage, transcription, Claude extraction, Twilio phone check ins, reports. Also serves the web console. |
| Web console | `web/` | Practice compliance list, employer dashboard (aggregate only, groups of 10 or more), admin reports and setup. Served at `/console/`. |
| Patient app | `mobile/` | Expo app for iPhone and Android: enrollment, consent, case entry, voice or typed check ins, reminders, scorecard, settings. |

## Run it on a laptop

Needs Node 22 and Postgres 16.

```bash
createuser -P projectx           # password: projectx
createdb -O projectx projectx
npm install
npm run build
npm run migrate
npm run seed:demo                # 60 synthetic demo patients; prints the demo access codes once
npm run dev                      # API and console on http://localhost:8080
```

Open http://localhost:8080/console/ and sign in:

* Admin: password from `ADMIN_PASSWORD` (dev default `admin-dev-password`)
* Practice: code `DEMO-PRACTICE` plus the access code the seed printed
* Employer: code `DEMO-EMPLOYER` plus the access code the seed printed

Lost an access code? Admin, Setup, "Reset access code".

### Patient app

```bash
cd mobile
npm install
EXPO_PUBLIC_API_URL=http://<your laptop's LAN IP>:8080 npx expo start
```

Scan the QR code with Expo Go on a phone on the same Wi Fi. In enrollment, use practice code `demo-practice` and employer code `demo-employer` (both optional).

`npx expo start --web` runs the app in a browser for a quick look; microphone and step counts are limited there.

### Tests

```bash
npm test                         # 45 shared tests, 33 server tests (needs Postgres; uses a projectx_test database)
npm run typecheck
(cd mobile && npx tsc --noEmit)
```

## Settings (environment variables)

See `server/.env.example`. Everything works without the three outside services; each one switches on a feature.

| Variable | Needed for | Without it |
|---|---|---|
| `DATABASE_URL` | Always | Uses the local dev database |
| `SESSION_SECRET` | Production | Dev value; production refuses to start |
| `ADMIN_PASSWORD` | Production | Dev value; production refuses to start |
| `PUBLIC_URL` | Phone calls | Twilio needs a public https address to reach the server |
| `ANTHROPIC_API_KEY` | Reading spoken answers with Claude | A simple rule based reader is used instead |
| `EXTRACTION_MODEL` | Optional | `claude-sonnet-5-5` |
| `DEEPGRAM_API_KEY` | Voice answers in the app | The app falls back to tapping answers |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | Automated phone check ins | Phone call option is hidden |
| `SCHEDULER_ENABLED` | Placing calls on schedule | `true` |

## Put it online for test users

The server is one Node process plus Postgres. A Dockerfile is included.

1. Create a Postgres database (any managed Postgres works).
2. Deploy the Dockerfile to a host that gives an https address (for example Render, Railway or Fly).
3. Set the variables above. Migrations run on start.
4. Run `npm run seed:demo` once if you want the demo cohort.
5. Build the app with EAS (`npx eas build`) and share it through TestFlight and Google Play internal testing, with `EXPO_PUBLIC_API_URL` set to the server address.

### Accounts needed

* Hosting with Postgres
* Anthropic API key
* Deepgram API key (transcription)
* Twilio account and phone number
* Apple Developer and Google Play developer accounts, plus an Expo account for EAS builds

## Known limits of this MVP

* Not for real patient data: no HIPAA grade hosting or business associate agreements yet.
* Reminders are local notifications on the phone; no server push yet.
* Step history is read on iPhone. Android needs Health Connect in a custom build.
* PROMIS Physical Function is stored as a raw score; the T score table and licensing are still open.
* Out of scope by design: voice tone analysis, rewards, pre op, claims matching, wearables beyond the phone.
* The app tracks and reminds only. It gives no diagnosis, treatment advice or risk scores.

## Shareable preview (no server)

A click through preview runs fully in the browser on synthetic data:

```bash
EXPO_PUBLIC_DEMO=1 npx expo export -p web --output-dir <dir>/app   # in mobile/
VITE_DEMO=1 npx vite build --base ./ --outDir <dir>/console          # in web/
```

The patient app keeps one sample patient in the browser (`mobile/src/lib/demoBackend.ts`); the console reads a saved snapshot of the demo cohort (`web/src/demoData.json`). Voice answers need the live server, so the preview uses tapping and typing.
