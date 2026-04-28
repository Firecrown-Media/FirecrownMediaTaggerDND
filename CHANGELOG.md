# Changelog

All notable changes to the Firecrown Image Recognition Engine (FIRE) are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project loosely follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] — 2026-04-28

Initial public commit on the `Firecrown-Media/FirecrownMediaTaggerDND` repository. Snapshot of the production app as it was running prior to repo creation.

### Added
- Photo dashboard with grid/list views, detail panel, batch detail panel, sidebar group navigation, top navigation, and search input.
- Manual upload via drag-and-drop (`react-dropzone`) and Uppy.
- Gmail OAuth import with per-account health monitoring (`oauth-health.ts`, `oauth-health-dashboard.tsx`).
- Google Drive OAuth import with channel-based sync (`drive-channels.json`, `drive-setup-modal.tsx`).
- `.eml` file ingestion with full header preservation (To, Cc, Bcc, Reply-To, Message-Id, In-Reply-To, References) and HTML→Markdown body conversion via `turndown`.
- Multi-tag, multi-story-code, multi-credit-author data model with autocomplete.
- Advanced search syntax: `tag:`, `story:`, `credit:`, `file:`, with multi-tag AND logic.
- Batch operations: approve, reject, download (ZIP via `archiver`), reprocess, and bulk metadata edits.
- IPTC keyword writing on tag changes and AI completion (`iptc-writer.ts`, `exiftool-vendored`).
- SHA-256 content hashing for duplicate detection (`hash-service.ts`).
- Trash workflow with automatic background cleanup (`trash-cleanup.ts`).
- Rate-limited AI processing queue (`ai-queue-processor.ts`, `api_rate_limit` table).
- One-off `regenerate-thumbnails.ts` script for cloud thumbnail rebuilds.
- Four content groups seeded on startup: Aviation (`AVN`), Marine (`MAR`), Astronomy (`ASY`), Trains (`TRN`).

---

## Pre-history (changes prior to repo initialization)

The following milestones predate this repository and are reconstructed from `replit.md` and the prior Replit project history.

### November 2025

- **Thumbnail regeneration script** (`scripts/regenerate-thumbnails.ts`) added for rebuilding cloud thumbnails out-of-band.
- **Drive channel persistence** added (`drive-channels.json`) for tracking Google Drive push-notification channels.

### November 2024

#### Dual AI Provider System
Implemented automatic fallback between AI providers to ensure continuous photo processing.

- **Primary** — Google Gemini 2.5 Flash (free tier, ~250 images/day). API key stored as `GEMINI_API_KEY_BACKUP` in secrets (name is historical).
- **Fallback** — OpenAI GPT-4o Vision, triggered automatically on `429` / quota errors. Identical prompts and tag normalization for consistency. Cost ≈ $0.01–0.03 per image.
- **Provider tracking** — new `photos.ai_provider` column records which service processed each photo.
- **Quota detection** — Gemini quota errors are caught and the request is replayed against OpenAI seamlessly.

Result: continuous 24/7 photo processing with free Gemini covering daily volume and paid OpenAI absorbing overflow.

#### App Storage Migration
Migrated all file storage from local filesystem to Replit App Storage for production persistence.

- Manual uploads, Gmail attachments, Drive downloads, and `.eml` attachments all processed as buffers and uploaded directly to cloud storage.
- All photo-serving endpoints fetch and stream from App Storage.
- Batch ZIP downloads built from cloud-stored files.
- Database paths now stored as cloud paths (`/photos/{filename}`, `/thumbnails/{filename}`).
- **2024-11-05** — Smart, resumable migration script ran successfully, moving all 188 database-tracked photos and thumbnails to cloud storage. Script skipped existing cloud files and uploaded only DB-tracked entries.

Result: photos persist across deployments, fixing the recurring production issue where the local `uploads/` directory was lost on every redeploy of `fire.firecrown.com`.

### Earlier (July–October 2024)

Initial build of the application, including:
- Drizzle schema and Neon Postgres integration.
- React + Vite + shadcn/ui frontend scaffolding.
- Express backend with single-port (5000) API + client serving.
- Initial Gemini-only AI tagging pipeline.
- Local filesystem storage (later replaced by App Storage).
- Group seeding (Aviation, Marine, Astronomy, Trains).

[Unreleased]: https://github.com/Firecrown-Media/FirecrownMediaTaggerDND/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Firecrown-Media/FirecrownMediaTaggerDND/releases/tag/v1.0.0
