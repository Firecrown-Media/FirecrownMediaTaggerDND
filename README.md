# Firecrown Image Recognition Engine (FIRE)

Full-stack image recognition and media management for Firecrown's magazine editors. Editors upload (or auto-import from Gmail / Google Drive / `.eml` files), review, tag, and approve photo submissions across four content groups: **Aviation**, **Marine**, **Astronomy**, and **Trains**.

The system runs AI vision over every photo (Gemini primary, OpenAI fallback), writes the resulting tags into IPTC metadata on the file itself, and tracks each submission through a review workflow.

---

## Features

- **AI tagging** — Google Gemini 2.5 Flash on the free tier (~250 images/day) with automatic OpenAI GPT-4o Vision fallback on quota errors. Confidence scores per tag, AI provider tracked per photo.
- **Multi-source ingest** — manual upload, Gmail OAuth import, Google Drive import, and `.eml` parsing (full headers, body, and attachments).
- **Review workflow** — `needs_review → in_progress → approved | rejected | trashed`, with automatic trash cleanup.
- **IPTC metadata writing** — database tags are written into the image's IPTC keyword fields via `exiftool-vendored` whenever tags change or AI processing completes. Bulk IPTC writing supported.
- **EXIF extraction** — camera, lens, focal length, aperture, ISO captured at upload.
- **Duplicate detection** — SHA-256 content hash on every file (`UNIQUE` in DB).
- **Search** — advanced syntax: `tag:`, `story:`, `credit:`, `file:`, multi-tag AND logic.
- **Batch operations** — multi-select with keyboard shortcuts, batch tag/story/credit edits, batch approve/reject/download/reprocess. Autocomplete on tag and credit fields.
- **Story codes** — per-group codes (e.g. `AVN-FL1025`, `MAR-EQ0892`) link photos to stories.
- **Credit lines** — multi-author parsing, clickable author search, AI-suggested credits, fuzzy matching against existing authors.
- **Cloud storage** — files persist in Replit App Storage (GCS-backed) at `/photos/` and `/thumbnails/`; thumbnails generated in-memory with Sharp.

---

## Stack

| Layer | Tech |
|---|---|
| Frontend | React 18, TypeScript, Vite, Wouter, TanStack Query, Radix UI / shadcn, Tailwind CSS, Uppy |
| Backend | Node.js, Express, TypeScript |
| Database | PostgreSQL (Neon serverless) via Drizzle ORM |
| Storage | Replit App Storage (Google Cloud Storage) |
| AI | `@google/genai` (Gemini 2.5 Flash), `openai` (GPT-4o Vision) |
| Auth | Passport (local + session), `connect-pg-simple`, Google OAuth2 |
| Image | Sharp (thumbnails), `exiftool-vendored` (IPTC), `exifr` (EXIF read) |
| Email | `googleapis` (Gmail API), `mailparser` (`.eml`), `turndown` (HTML→Markdown) |

---

## Getting started

### Prerequisites

- Node.js 20+
- A PostgreSQL database (Neon serverless recommended)
- Replit App Storage bucket (or any GCS-compatible bucket)
- API keys for Google Gemini and OpenAI
- Google Cloud OAuth client (for Gmail and Drive integrations)

### Install

```bash
npm install
```

### Environment variables

Create a `.env` (or set Replit secrets) with:

```bash
# Database
DATABASE_URL=postgres://...

# AI providers
GEMINI_API_KEY_BACKUP=...   # naming is historical — this is the primary key
OPENAI_API_KEY=...

# Google OAuth (Gmail + Drive)
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=https://your-domain/oauth/gmail/callback
GOOGLE_DRIVE_REDIRECT_URI=https://your-domain/oauth/drive/callback

# Object storage
PRIVATE_OBJECT_DIR=/photos
PUBLIC_OBJECT_SEARCH_PATHS=/thumbnails

# Replit (set automatically on Replit)
REPLIT_DEV_DOMAIN=...
DEPLOYMENT_URL=...
```

### Database

Push the Drizzle schema to your database:

```bash
npm run db:push
```

The seed runs automatically on server start and inserts the four groups (Aviation, Marine, Astronomy, Trains). Story codes and tags are created dynamically as needed.

### Run

```bash
# Development (Vite + tsx, hot reload)
npm run dev

# Type-check
npm run check

# Production build
npm run build

# Production start
npm run start
```

The server binds to **port 5000** for both API and client (the only non-firewalled port on Replit).

---

## Project layout

```
client/                     React app
  src/
    pages/                  dashboard, not-found
    components/             photo-grid, photo-detail-panel, upload-modal,
                            sidebar, search-input, batch-photo-detail-panel,
                            credit-authors, drive-setup-modal,
                            file-sync-panel, oauth-health-dashboard, ...
    hooks/  lib/

server/
  index.ts                  Express bootstrap, seeding, trash cleanup
  routes.ts                 All REST endpoints
  db.ts                     Neon + Drizzle client
  objectStorage.ts          App Storage / GCS abstraction
  storage.ts, storage-db.ts Data access layer
  seed-data.ts              Initial groups
  services/
    gemini.ts               Primary AI tagger
    openai-vision.ts        Fallback AI tagger
    ai-queue-processor.ts   Rate-limited bulk AI queue
    gmail.ts                Gmail OAuth + import
    google-drive.ts         Drive OAuth + import
    eml-parser.ts           .eml ingestion
    iptc-writer.ts          Writes DB tags into IPTC keywords
    hash-service.ts         SHA-256 duplicate detection
    trash-cleanup.ts        Background trash purge
    oauth-health.ts         Token health monitoring
    file-sync.ts            Reconciliation utilities

shared/
  schema.ts                 Drizzle schema (9 tables) + Zod insert schemas
                            shared between client and server

scripts/
  regenerate-thumbnails.ts  One-off cloud thumbnail regeneration
```

---

## Data model

Nine tables in `shared/schema.ts`:

- **`groups`** — Aviation / Marine / Astronomy / Trains
- **`story_codes`** — `{group_code}-{id}` codes that link photos to stories
- **`photos`** — main entity; tracks file metadata, EXIF, AI processing status, review status, source, email headers (when imported), content hash
- **`tags`** — global tag vocabulary, categorized by group
- **`photo_tags`** — many-to-many with confidence and verified flag
- **`photo_story_codes`** — many-to-many photos ↔ story codes
- **`credit_authors`** — global author list
- **`photo_credit_authors`** — many-to-many photos ↔ authors
- **`api_rate_limit`** — single-row table for AI queue throttling

### Photo lifecycle

```
upload  ─►  needs_review  ─►  in_progress  ─►  approved
                                            └► rejected
                                            └► trashed  ─► (auto-purged)
```

### AI processing status

```
pending  ─►  processing  ─►  completed
                          └► failed
```

When processing completes, generated tags are written both into `photo_tags` and into the file's IPTC keyword field on App Storage.

### Search syntax

| Token | Matches |
|---|---|
| `tag:sunset` | photos tagged "sunset" |
| `story:AVN-FL1025` | photos linked to that story code |
| `credit:smith` | photos credited to anyone matching "smith" |
| `file:IMG_0421` | photos whose filename contains the term |
| bare term | filename / tag / story / credit substring match |

Multiple `tag:` clauses are AND-ed.

---

## How AI processing works

1. Photo uploaded (manual, Gmail, Drive, or `.eml`) → file streamed to App Storage at `/photos/{filename}`, SHA-256 hashed, EXIF extracted, thumbnail generated to `/thumbnails/{filename}`.
2. AI queue (`ai-queue-processor.ts`) picks up `pending` photos respecting `api_rate_limit`.
3. Gemini 2.5 Flash analyzes the image. On `429` / quota error, the same prompt is re-sent to OpenAI GPT-4o Vision. The successful provider is recorded in `photos.ai_provider`.
4. Returned tags are normalized, written to `photo_tags`, and embedded into the file's IPTC keyword field via `exiftool-vendored`.
5. `aiProcessingStatus` flips to `completed` (or `failed` with error logged).

Free Gemini covers the first ~250 images/day; OpenAI handles overflow at roughly $0.01–0.03 per image.

---

## Deployment

The app deploys to Replit. App Storage is required for production — the local `uploads/` directory exists for development only and is gitignored. Files persisted only to local disk are lost on redeploy, which is the reason for the November 2024 App Storage migration. See `CHANGELOG.md` for details.

---

## License

MIT.
