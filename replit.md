# Firecrown Image Recognition Engine (FIRE)

## Overview

FIRE is a full-stack image recognition and management system designed for magazine editors. It enables users to upload, organize, and manage photo submissions with AI-powered tagging and automated imports from Gmail. The system aims to streamline the editorial workflow for aviation, boating, and astronomy content, providing robust tools for photo organization and metadata management.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Frontend
- **Framework**: React 18 with TypeScript
- **UI**: Radix UI and shadcn/ui with Tailwind CSS for Firecrown branding
- **State Management**: TanStack Query
- **Build Tool**: Vite

### Backend
- **Runtime**: Node.js with Express.js (TypeScript)
- **Database**: PostgreSQL with Drizzle ORM
- **Authentication**: Session-based
- **File Storage**: Replit App Storage (cloud object storage) for production persistence, with in-memory thumbnail generation
- **File Upload**: Multer for temporary upload handling, files immediately moved to App Storage
- **AI Integration**: Dual-provider AI system with Google Gemini 2.5 Flash (primary, free tier) and OpenAI GPT-4o Vision (automatic fallback) for image analysis and tagging

### Key Features
- **Photo Management**: Grid/list views, detailed photo panel, batch operations, filtering by magazine, story code, and status workflow (needs_review → approved/rejected/trashed). Includes trash can functionality with automatic cleanup.
- **AI Integration**: Automated photo analysis and context-aware tagging for specialized content, confidence scoring, category classification, and EXIF data extraction. AI generates suggested credit lines and enforces scientific classification tagging standards. Includes a rate-limited processing queue for bulk uploads.
- **Gmail & EML Integration**: OAuth2 for Gmail, automated photo import from email attachments, including support for various image formats and email metadata preservation. Full .eml parsing for email content and attachments.
- **File Management**: Unlimited file size uploads stored in Replit App Storage cloud, organized `/photos/` and `/thumbnails/` paths, file type validation, and duplicate detection via SHA-256 hashing.
- **Search**: Comprehensive search across filenames, tags, story codes, and credit authors with advanced syntax (e.g., `tag:`, `story:`, `credit:`, `file:`). Supports multi-tag AND logic.
- **Batch Processing**: Multi-selection with keyboard shortcuts, batch editing for tags, story codes, and credit lines, and batch actions (Approve All, Reject All, Download All, Reprocess All). Features autocomplete for efficient editing.
- **IPTC Metadata**: Automated writing of database tags to image IPTC keyword fields upon tag changes or AI processing completion. Includes bulk IPTC writing.
- **Credit Line Management**: Parses multiple authors, enables clickable author searches, and uses AI for generation and fuzzy matching.
- **Group Structure**: Organized into "Groups" (Aviation, Marine, Astronomy, Trains) for content categorization.

## Recent Changes

### Dual AI Provider System (November 2024)
Implemented automatic fallback between AI providers to ensure continuous photo processing:
- **Primary Provider**: Google Gemini 2.5 Flash (free tier, ~250 images/day)
  - API key stored as `GEMINI_API_KEY_BACKUP` in secrets (for historical reasons)
  - System logs show configuration status at startup
- **Fallback Provider**: OpenAI GPT-4o Vision (automatic fallback when Gemini quota exhausted)
  - Triggers automatically on 429/quota errors
  - Uses identical prompts and tag normalization for consistency
  - Cost: ~$0.01-0.03 per image
- **Provider Tracking**: `aiProvider` field in database tracks which service processed each photo
- **Quota Management**: System detects Gemini quota errors and seamlessly switches to OpenAI

Benefits: Continuous 24/7 photo processing with free Gemini covering ~250 images/day, then paid OpenAI for overflow, preventing workflow interruptions.

### App Storage Migration (November 2024)
Migrated all file storage from local filesystem to Replit App Storage for production persistence:
- **Manual Uploads**: Photos and thumbnails generated in-memory and uploaded to cloud storage
- **Gmail Import**: Email attachments processed as buffers and uploaded directly to App Storage
- **Google Drive Import**: Drive files downloaded as buffers and uploaded to cloud storage
- **EML Processing**: Email attachments extracted and uploaded to cloud storage
- **Photo Serving**: All endpoints updated to fetch and stream files from App Storage
- **Batch Downloads**: ZIP archives created from cloud-stored files
- **Database Paths**: Stored as cloud paths (`/photos/filename`, `/thumbnails/filename`)
- **Migration**: Successfully migrated all 188 database photos and thumbnails to cloud storage on November 5, 2024. Smart migration script uploads only database-tracked files, skips existing cloud files, and is fully resumable.

Benefits: Photos now persist across deployments, solving the critical production issue where local `uploads/` folder was lost on fire.firecrown.com.

## External Dependencies

- **@neondatabase/serverless**: PostgreSQL database connectivity
- **drizzle-orm**: Type-safe database ORM
- **@tanstack/react-query**: Server state management
- **@radix-ui/react-***: Accessible UI components
- **@google-cloud/storage**: Replit App Storage integration for cloud file storage
- **multer**: Temporary file upload handling
- **googleapis**: Gmail API integration
- **@google/genai**: Google Gemini AI-powered photo analysis
- **openai**: OpenAI GPT-4o Vision for fallback AI processing
- **mailparser**: Email parsing for .eml files
- **turndown**: HTML to Markdown conversion for email content
- **exiftool-vendored**: IPTC metadata embedding
- **sharp**: Image processing and thumbnail generation