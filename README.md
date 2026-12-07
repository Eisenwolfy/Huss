# Hus-hus-hus

HUSS - Helpful Ultrafiltrate Search System​.

Huss helps people sort out the visa for a trip abroad, walks you through application forms field by field.
Short visits only for now: tourism, family, business and transit.

> Hus is built on researched, reviewed data. The app shows when each rule was
> last checked and tells people to confirm on the official page before they book. It informs, it
> does not decide.

**Live app: [huss.mitra.day](https://huss.mitra.day)**


## What makes Hus different

- Trustworthy by design, unlike general-purpose chatbots. A general chatbot answers from what it remembers from training or from whatever the open web returns, and can sound sure while being wrong. Huss has no internet access at all. It works only from information the RAG collected from official government websites (a list of pages chosen by hand) and from the reviewed rules dataset built on them. If the answer isn't there, Huss says so instead of guessing.
- Only official sources, collected semi-manually. The database is built exclusively from official sources on each question (government and embassy pages chosen by hand), which were double-checked and gathered in a semi-manual process. Visa rules live as plain JSON files in git, so every change arrives as a diff a person can read.
- Always up to date. The information is re-checked every 2-4 weeks. The model re-reads the official pages, and when something changed it proposes the needed updates to our data. A human reviews them and runs accept, so nothing a model wrote reaches the app unreviewed.
- Every answer comes with its source. Each requirement, step and fact in an answer is shown with a source chip. One tap opens the publisher, a short quote from the official page, the date it was checked and a link to the original. Sources are attached automatically from what the tools returned, so made-up citations can't happen: anything without a verified source is clearly flagged ("No verified source. Confirm with the authority before you act.").
- Adapts to each person. The plan follows you.
- Visual, not a wall of text. One chat instead of 10 browser tabs.
- Private by design. Sign-in is email and password, Huss never sends email, and emails are drafts the user sends themselves.
- Friendly on purpose. Visas are stressful, so the app is bouncy and playful: round type, chunky buttons and one colour per job (blue to act, green for done, yellow for "look here").


## What's inside

| Part | What it is |
| ---- | ---------- |
| **Front end** (`web/`) | Next.js app: sign-in, trip setup on a world map, the chat with Huss, the pinned plan, form guides |
| **RAG** (`web/collector/`, `web/lib/knowledge/`) | A collector that fetches official government pages, indexes them into passages, and lets Huss search them with citations |
| **Visa dataset** (`data/visa/`) | 94 reviewed policy files |
| **Database** (`docker-compose.yml`) | PostgreSQL 18, used through Prisma |


## How it works

1. The user picks destinations and passport.
2. Huss opens the trip by looking up the rules for each destination and asking for what it still
   needs: other passports, country of residence, visas or permits already held, stopovers.
3. Answers come from stored data only. Huss has no internet access: it uses `lookupVisaRules`
   (the dataset) and `searchVisaKnowledge` (quotes from official pages the collector stored).
   Sources are shown only when a tool result supplied them, so invented citations never appear.
4. Huss pins a plan, opens form guides.

## Repository layout

```
.
├── web/                  Next.js app, Prisma schema, collector
│   ├── app/              Pages and route handlers (chat API, auth, forms)
│   ├── components/       Chat, map, plan, tool cards, forms
│   ├── lib/              AI tools and prompts, auth, visa queries, knowledge search
│   ├── collector/        Fetch, index, extract and review pipeline for official pages
│   ├── prisma/           Schema and migrations
│   └── scripts/          Visa data import, map build
├── data/visa/            Policy files (policies/) and hand-listed official sources (sources/)
├── additional/           email_sender.py, an earlier standalone mail script
├── docker-compose.yml    Local Postgres on host port 5433
└── requirements.txt      Python dependency for additional/email_sender.py
```

## Quick start

Requirements: Node.js, Docker. The app lives in `web/`.

```bash
cd web

# 1. Start Postgres (Docker, host port 5433)
npm run db:up

# 2. Configure
cp .env.example .env
#    then set DATABASE_URL and, for the assistant, OPENROUTER_API_KEY (the default model is free)

# 3. Install, migrate, load the visa dataset
npm install
npm run db:deploy
npm run visa:import

# 4. Make an account (prints its password once) and run
npm run user:add -- you@example.com "Your Name"
npm run dev
```

Open http://localhost:3000 and sign in with that account. Without an AI key the app still runs; the conversation just reports that the assistant isn't
configured.


## Common commands (run in `web/`)

| Command | What it does |
| ------- | ------------ |
| `npm run dev` | Start the app in development |
| `npm run build` / `npm start` | Production build and start |
| `npm run lint` | Lint |
| `npm run db:migrate` | Create and apply a migration (development) |
| `npm run db:deploy` | Apply pending migrations |
| `npm run db:studio` | Browse the database |
| `npm run visa:check` | Validate every policy file |
| `npm run visa:import` | Load policy files into Postgres |
| `npm run collect -- run` | Fetch official pages and index them |
| `npm run collect -- documents` | Propose the PDF, Word and Excel files those pages link to, for review |
| `npm run collect -- documents-accept` | Add the reviewed files to the source lists |
| `npm run collect -- check` | Test the models, the browser and LibreOffice the collector uses |
| `npm run map:build` | Rebuild the map files in `public/map/` |

## Visa data

Reviewed JSON files in `data/visa/policies/` are the source of truth, so a refresh arrives as a
diff a person can read. `npm run visa:check` validates them and `npm run visa:import` loads them
into the database. The collector reads only the official pages listed by hand in
`data/visa/sources/` and proposes changes as candidates.

Pages are read as HTML, PDF (scans and images through a vision model), Word and Excel. Word and
Excel files go through LibreOffice (`soffice` on PATH); without it they are reported as unreadable.

Official pages link to files that hold much of the detail: document checklists, fee tables,
lists of countries. `npm run collect -- documents` finds the ones nobody has read and writes them
to `data/visa/candidates/<ID>.documents.json`, each with a suggested `keep` and the reason. Forms,
long-stay papers, copies in other languages and files on other sites are suggested out. A person
sets `keep`, then `documents-accept` adds the kept files to the source list and records the rest in
`data/visa/declined-documents.json`, so they are not proposed again (`--force` proposes them anyway).

Search ranks passages by words. With `EMBED_PROVIDER=openrouter` or `local` in `.env`,
`npm run collect -- index` also stores a vector per passage and search ranks by meaning as well,
which is what finds a passage written in another language or in other words.

Rules change several times a year, so the dataset is meant to be re-researched every two to four
weeks.


## Tech stack

Next.js 16, React 19, TypeScript, Tailwind CSS 4, PostgreSQL 18 with Prisma, AI SDK (OpenRouter,
Anthropic, or a local OpenAI-compatible server), ui-sdk components.
