# Perch

Local-first, open-source native macOS X Creator Command Center.

Perch runs a five-step creator pipeline on your Mac: **Scout → Studio → Visuals → Rhythm & Queue → Measure**. It is built with Tauri 2, Rust, React 19, TypeScript, and SQLite. There is no backend and no telemetry. Your drafts, metrics, and API keys stay on your machine.

## Features

### 01 Scout
- Saved X search queries with one-click open in X search.
- RSS and Atom feed reader that fetches real headlines.
- Moving-Train inbox for climbing posts under 2 hours old, ranked by views per hour, with **Draft Quote-Tweet in Studio**.

### 02 Studio
- Voice Profile built from your own top posts.
- **5 Hooks → Pick 1** workbench and **1 Idea = 5 Posts** splitter, manual or with your own AI key.
- Live **Maxim Pre-Flight Scorer**: character count, line-break rhythm, no hashtags, no links in the main post, 4-hour spacing, and opening-hook strength.

### 03 Visuals
- Four templates: 2-Column Contrast Card, Timeline / Journey Card, Bar Comparison Chart, and Punchy Stat / Quote Card.
- Live colors, title, items, and footer handle.
- Real 2x PNG export (2400×1350) through HTML Canvas.

### 04 Rhythm & Queue
- Draft queue filtered by Draft, Ready, and Published, with Copy and Open X Composer. Perch never posts for you.
- **4-hour Spacing Guard** with the time left until the next safe window.
- **2-hour Audition Window** countdown that starts when you mark a post published, plus a native notification.
- **Daily reply cap (<80/day)** meter and a "Why?" reply queue.

### 05 Measure
- Follower and post performance log, manual entry or X analytics CSV import.
- Follower growth curve and median views.
- **5x-Median V2 Rule** detector with **Create Same-Day V2**.
- **Sunday Batch Review** (Repeat / Fix / Stop) saved locally, with Markdown export.

### Settings
- Bring your own key: xAI / Grok, OpenAI, Anthropic, or local Ollama.
- API keys are stored in the macOS Keychain, never in SQLite or browser storage.
- Full JSON backup export (never includes keys).

## Run on macOS

Requirements: macOS 11 or later, [Node.js](https://nodejs.org) 20+, [pnpm](https://pnpm.io) 10+, [Rust](https://rustup.rs) stable, and the Xcode Command Line Tools (`xcode-select --install`).

```bash
git clone https://github.com/x77jh8gvrn-alt/perch.git
pnpm install
pnpm tauri dev
```

Build a release app and DMG:

```bash
pnpm tauri build
```

The app and DMG are written to `src-tauri/target/release/bundle/`. For a Universal binary that runs on Apple Silicon and Intel:

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm tauri build --target universal-apple-darwin
```

Browser preview of the UI (uses localStorage instead of SQLite; RSS and AI calls need the native app):

```bash
pnpm dev
```

## Development

```bash
pnpm test        # Vitest unit tests
pnpm typecheck   # TypeScript
pnpm build       # Frontend production build
cd src-tauri && cargo test
```

## Data location

On macOS the SQLite database lives at `~/Library/Application Support/com.perch.app/perch.db`.

Tables: `profiles`, `voice_samples`, `scout_items`, `drafts`, `published_posts`, `daily_metrics`, `batch_reviews`.

## Project layout

```
src/                 React UI
  lib/               scorer, spacing, analytics, storage bridge
  modules/           Scout, Studio, Visuals, Rhythm, Measure, Settings
src-tauri/           Rust core
  migrations/        SQLite schema
  src/db.rs          SQLite access
  src/secrets.rs     Keychain storage
  src/feeds.rs       RSS / Atom fetching and parsing
  src/ai.rs          BYOK provider adapters
```

## Roadmap

- **v0.2:** X API OAuth2 PKCE sign-in and automatic post and metrics sync.
- **v1.0:** Signed and notarized Universal DMG and a Homebrew Cask.

## License

[MIT](LICENSE)
