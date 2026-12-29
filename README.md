# Notegami

<img src="public/brand/notegami-app-icon.svg" alt="Notegami" width="80" height="80">

Local-first, open-source native macOS X Creator Command Center.

Notegami runs a goal-driven creator pipeline on your Mac: **Plan → Scout → Studio → Visuals → Rhythm & Queue → Measure**. Notegami was formerly called Perch; updating keeps your existing data, API keys and preferences. Everything is organized around one follower goal, such as 100k followers in 90 days. It is built with Tauri 2, Rust, React 19, TypeScript, and SQLite. There is no backend and no telemetry. Your drafts, metrics, and API keys stay on your machine.

## Features

### Profile scan and background runs (v1.5.0)
- **Scan my profile**, in Results under Account Playbook Memory, reviews your posts since the last scan (the first scan looks at the last 30 days) and adds, strengthens, updates, or retires playbook rules. **Undo last scan** reverts those changes while keeping rules you edited afterwards.
- Finding posts, drafting, syncing, and scanning keep running when you switch tabs.

### Today and Saved (v1.4.0)
- **Today** is the home screen. **Find new posts** uses Grok Live X Search to spot posts taking off in the last day in your pillars and watched accounts, then writes about five ready-to-post drafts that borrow each viral post's structure in your voice, guided by your background and saved playbook rules.
- Each discovered post is checked against X's public embed endpoints before it reaches the feed. Posts X reports as missing are dropped, and the real post text replaces the model's copy. When X cannot be reached, a post is kept only if X Search cited it.
- Every card shows your draft next to the viral post that inspired it, with its views and engagement. Edit inline, then **Copy**, **Regenerate**, **Save**, or **Skip**, or open the draft in Studio. Drafts that copy the source's phrasing are rewritten once automatically, and unfilled `[placeholders]` ask for confirmation before copying.
- Paste any X post link to draft from that post.
- **Saved** keeps drafts you saved or copied, so you can copy them again later.
- The sidebar shows **Today**, **Saved**, and **Results**. Plan, Scout, Studio, Visuals, and Rhythm & Queue stay under **More**.

### 00 Plan
- Goal dashboard: Day X of N, follower progress from current to target, required vs. actual daily net pace, the linear target for today, and Today's Plan checklist (originals vs. daily target, 4-hour spacing, reply cap, this week's milestone).
- **Streak and weekly goal** beside `Day X of N`. Each of today's originals links to its Rhythm slot or its Studio draft.
- **Start Post X of Y** opens the top idea in your Idea Bank as the seed in Studio, or Scout when the bank is empty.
- **Plan builder** for any creator: handle, starting followers, target, days, backstory, and niche pillars. Create it manually or click **Generate 90-Day Plan with Grok (Live X Audit)**, which audits the handle through Grok Live X Search and drafts phases, weekly milestones, pillars, bios, pinned intros, and hooks.
- Phased roadmap with checkable weekly milestones saved in SQLite.
- Pillars and hook bank, filterable by pillar, with **Open in Studio**.
- **Profile Lab**: compare and edit bio drafts with a live 160-character counter, plus pinned 4-liner drafts.
- **Import / export plan JSON** (`perch.plan.v1`) from a file or pasted JSON. Imports bring in the plan, milestones, pillars, hooks, voice samples, and saved Scout queries. Plan files never contain API keys.

### Grok Live X Search (`x_search`)
- One xAI API key (stored in the macOS Keychain) powers live X data through the xAI Responses API with the `x_search` tool. No paid X API tier is needed.
- Used by Live Grok Scout, handle audits, plan generation, and **Sync Recent Posts with Grok** in Measure.

### 01 Scout
- **Run Live Grok X Scout**: Grok Live X Search across your active plan's pillars, saved queries, and watched accounts. Saved queries also run on their own with one click, or open in X search.
- **Moving-Train Radar**: every post shows views per hour, a live countdown to its 2-hour audition mark, a 0-100 lane-fit score, and why it is worth quoting. Save it to the Idea Bank, or use **Send to Studio** to start your own post from it. You can also quote it.
- **Add a post you spotted**: paste an X post link and Notegami reads the author, text, time, and public counts from X's embed data, with no API key. View counts are not in that data. Type them under **Edit details**, or click **Get views with Grok** if you have an xAI key.
- **Save style to AI Voice** keeps a spotted post as a style inspiration, separate from your own voice.
- **Auto-refresh** (off by default) runs Scout every 15 minutes while Notegami is open and sends a notification when a post from a watched account or a strong lane climbs fast. Each run uses your xAI key.
- **RSS to idea**: RSS and Atom headlines with one-click **Save as idea**, which keeps the headline and the article link.
- **Idea Bank**: a board (Idea, Drafting, Ready, Posted) with drag and drop, a dense list view, and filters by pillar, source, and text. **Send to Studio** links the idea to a new draft, puts its source link in the first-reply field, and keeps the idea's column in step with the draft.
- **Quick capture**: press **⌥⇧P** in any app to save a link or a thought. If another app already uses that shortcut, **⌥⇧P** and **⌘⇧P** still work inside Notegami.

### 02 Studio
- A guided path: **Seed → Pick 1 of 5 Hooks → Pick 1 of 3 Bodies**, manual or with your own AI key. The bodies are a first-hand story, a tactical list, and a sharp take. The one you pick goes into the composer under your hook, and the AI leaves [brackets] where only you know the detail.
- **Closers**: end the post on a reply question, a bookmark takeaway, or a hard stop.
- **Schedule in next clear slot** saves the draft into the next open slot that keeps your posts 4 hours apart.
- Voice Profile with two parts. **Your voice** is your own top posts. **Style inspirations** are posts by others, and the AI borrows only their structure and pacing.
- **1 Idea = 5 Posts** splitter, manual or with your own AI key.
- Pillar selector synced from your plan, **Insert Hook from Plan**, a **First-reply link companion** field (links stay out of the main post), and **Flatten Thread**, which turns a thread into one standalone post.
- **Open from Idea Bank** in the Idea & Hook Lab loads an idea's title, notes, and pillar, puts its source link in the first-reply field, and links the draft to the idea.
- **Templates**: Contrast, Story, List, and Contrarian take. Each opens with a matching hook from your plan's hook bank when there is one.
- **Rewrite bar**: Shorten, Sharpen hook, More personal, and Match my voice, with your own AI key. Undo and redo bring back any earlier version.
- **Account Playbook Memory** guides the AI. Hooks, bodies, rewrites, closers, and 1 Idea = 5 Posts all start from the rules your own past posts taught Notegami: the ones for every post, plus those for the draft's pillar. The **Memory (N active)** pill lists them and links to Measure.
- **Memory Guard** in Maxim Pre-Flight checks the draft against your past mistakes as you type, without AI: a request to share or repost, a feed cut (280 characters) in the middle of a sentence, or a phrase you banned. Each alert links to the post that taught it. It warns you and never blocks you.
- Live **Maxim Pre-Flight Scorer**: character count, line-break rhythm, no hashtags, no links in the main post, 4-hour spacing, and opening-hook strength.

### 03 Visuals
- Five templates: 2-Column Contrast Card, Timeline / Journey Card, Bar Comparison Chart, Punchy Stat / Quote Card, and Before / After Contrast Card.
- Aspect-ratio toggle: 16:9 (2400×1350) or 4:5 mobile-optimized (1800×2250).
- Live colors, title, items, and footer handle.
- Real 2x PNG export through HTML Canvas.
- **Attach to draft** saves the PNG and shows it as a thumbnail in Studio and Rhythm, where you can replace or remove it. **Turn into Visual** in Measure fills a card from one of your posts.

### 04 Rhythm & Queue
- **Week calendar** with recurring posting slots. Drag a draft onto a slot. A time less than 4 hours from another post shows a warning first, with the next clear slot one click away. Bands above the days show the plan's milestone for that week.
- **Day view**: today's slots, planned drafts, and published posts on one timeline, with the live audition countdown.
- **Queue**: every draft with Copy & Open X Composer, Add to next clear slot, and Mark published. Notegami never posts for you unless you turn on direct publishing in Settings and confirm each post.
- **Status strip**: 4-hour spacing guard, 2-hour audition countdown, daily reply cap (from your plan, default 80), and your streak.
- **Posting streak and weekly goal**: days in a row that reached the plan's daily original target. Pause it for 1 to 4 weeks without losing it.
- **Slot reminders**: while Notegami is open, one native notification per planned slot, plus a prompt with Copy and Open X Composer on any tab.
- **Engage Radar**: replies on your posts during the audition window, fresh posts from larger accounts, and your "Why?" queue. Grok pulls run only when you click. Resolve, save, or turn an item into an idea.

### 05 Measure
- Range control: 7 days, 30 days, or since the plan started. Five KPI cards show followers, net change against the plan's target, median views, posts, and engagement rate, compared with the period before.
- **Engagement rate** is likes, replies, reposts, and bookmarks added up, divided by views. Posts without views are left out.
- Follower growth chart with the active plan's **target follower curve**.
- **Takeaways**: up to three findings from your posts and plan, each with one next step: **Draft V2 in Studio**, **Add to Idea Bank**, or **Adjust slots in Rhythm**.
- **Repurpose any post**: Draft V2, Rewrite with new hook, Turn into Visual, Split into 5 posts, or Save as idea. Posts at 5x your median are marked for a V2. The new draft stays linked to the original, and Measure shows how they compare, for example "V2: 1.8× original".
  - **Split into 5 posts** opens the post in Studio's 1 Idea = 5 Posts, already split into five angles. Edit them, or press Split with AI, then save. All five drafts keep the link to the original.
- Bar charts by pillar, format, weekday, and hour. Posts published from Studio or Rhythm keep their pillar and format, and both can be edited in the post log.
- **Best time to post** with the number of posts behind each suggestion (fewer than 10 is called a small sample) and **Add slot to Rhythm**.
- **Sync with Grok** pulls recent posts, engagement, and follower count through Live X Search. X analytics CSV import and manual entry also work. Posts you published in Notegami are updated, not added twice.
- **Account Playbook Memory**: Notegami remembers what your own posts taught you, for good.
  - Posts older than 4 hours with less than 0.3× your median views are flagged as flops, and posts at 3× or more as winners. Each has **Analyze with AI** and **Log manually**.
  - **Diagnose any X post URL** reads the post and opens the same post-mortem: audience fit, hook and fold, media and format, call to action and tone, and timing. You can edit everything, and nothing is saved until you save it.
  - A post-mortem proposes up to two rules: **Avoid**, **Repeat**, or **Experiment**, for every post or for one pillar. A rule that repeats an existing one strengthens it. A rule is **emerging** with one post behind it and **proven** with two.
  - Confirm, edit, retire, restore, or delete any rule, or add your own with a Memory Guard trigger. Retired rules stay in the list but no longer guide Studio.
- **Sunday Batch Review**: Repeat, Fix, and Stop notes, a verdict per post, and a focus for next week that shows on the Plan tab. It shares one table with `notegami-cli review` and exports to Markdown.

### Agent Bridge & Live Sync (v0.4.0)
- SQLite runs in WAL mode with a 5-second busy timeout, so the app and outside tools can use `perch.db` at the same time.
- Notegami watches `PRAGMA data_version` and refreshes plans, milestones, drafts, ideas, Scout items, voice samples, metrics, post-mortems, and playbook rules in the open window when another process writes to the database. Unsaved composer text and focus are kept.
- **`notegami-cli`** is a local command-line agent bridge built from the same Rust core, so migrations and `perch.plan.v1` imports behave exactly like the app:

```bash
# Installed app (v1.3.0+ ships notegami-cli and the compatible perch-cli):
/Applications/Notegami.app/Contents/MacOS/notegami-cli status

# Or build it from the repo:
cd src-tauri && cargo build --release --bin notegami-cli
./target/release/notegami-cli status
./target/release/notegami-cli plan import ./my-plan.json
./target/release/notegami-cli milestone add "Reach 1k" --target-followers 1000
./target/release/notegami-cli checklist check week
./target/release/notegami-cli draft add --text "Draft from my agent" --pillar Build
./target/release/notegami-cli idea add --title "Oslo vs Bangkok rent" --pillar Contrasts --source-url https://example.com/a
./target/release/notegami-cli idea list --status idea
./target/release/notegami-cli draft add --idea-id idea-1a2b3c --first-reply https://example.com/a --text "Draft from that idea"
./target/release/notegami-cli idea status idea-1a2b3c ready
./target/release/notegami-cli slot add --day mon --time 09:00 --label Morning
./target/release/notegami-cli slot list
./target/release/notegami-cli reply add --text "Reply to @someone: why did that change?"
./target/release/notegami-cli reply list --status open
./target/release/notegami-cli metrics log --followers 1250 --replies 12
./target/release/notegami-cli draft add --text "Shorter version" --format text --parent-post 12
./target/release/notegami-cli review add --repeat "Contrast hooks" --stop "Links in line one" --focus "Two originals a day" --followers 1300
./target/release/notegami-cli review add --post 12 --verdict fix --note "Hook too soft"
./target/release/notegami-cli review list --all
./target/release/notegami-cli memory rules --status active
./target/release/notegami-cli memory add-rule --polarity avoid --rule "Never ask for shares" --trigger share_cta --evidence-url https://x.com/you/status/123
./target/release/notegami-cli memory add-rule --polarity avoid --rule "No sales talk" --trigger keywords --trigger-value "must-have, game changer"
./target/release/notegami-cli memory confirm-rule rule-1a2b3c --evidence-url https://x.com/you/status/456
./target/release/notegami-cli memory retire-rule rule-1a2b3c
./target/release/notegami-cli memory add-postmortem --outcome flop --post-url https://x.com/you/status/123 --summary "Read like a product ad" --next-time "Open on the scene"
./target/release/notegami-cli memory postmortems --outcome flop
```

The app also includes `/Applications/Notegami.app/Contents/MacOS/perch-cli` as a compatibility alias. If an existing installation updated in place, its bundle may still be named `/Applications/Perch.app`; both CLIs are in that bundle's `Contents/MacOS` folder too.

Add `--json` for machine-readable output, or `--help` to any command to see its options without changing anything. The default database is `~/Library/Application Support/com.perch.app/perch.db`; override it with `--db <path>` or `PERCH_DB_PATH`. **Settings → Agent Bridge & Live Sync** shows the live sync status and the database path.

### Command palette
- Press **⌘K** to jump to any tab, capture an idea, open the Idea Bank, create a draft, open the Rhythm Calendar, draft queue, Engage Radar, Measure Takeaways, or Account Playbook Memory, run Live Grok Scout, import a plan, or export a plan or full backup.
- **⌘1** to **⌘6** switch tabs, **⌘S** saves the draft in Studio, **⌥⇧P** captures an idea, and **⌘,** opens Settings.

### Settings
- Bring your own key: xAI / Grok, OpenAI, Anthropic, or local Ollama.
- API keys are stored in the macOS Keychain, never in SQLite or browser storage.
- Full JSON backup export (never includes keys).

### Direct X Publishing (optional, off by default)
- Turn it on in **Settings → Direct X Publishing (Optional)** and add credentials from your own X developer app: OAuth 1.0a keys or an OAuth 2.0 user token. X may charge your developer account for each post.
- Credentials are stored only in the macOS Keychain, never in SQLite, backups, or browser storage.
- **Publish directly to X** then appears in Studio and Rhythm. It shows exactly what will be sent and posts only after you confirm. Nothing is posted on a schedule.
- The first-reply link goes out as a reply, and quote drafts go out as quotes. Notegami marks the draft published and saves the X post ID.
- Images are not uploaded. For a post with an image, use **Copy & Open X Composer** and add the PNG there.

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

The app and DMG are written to `src-tauri/target/release/bundle/`. For a ready-to-install version, download `Notegami_<ver>_universal.dmg` from [GitHub Releases](https://github.com/x77jh8gvrn-alt/perch/releases) and drag `Notegami.app` into Applications. For a Universal binary that runs on Apple Silicon and Intel:

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm tauri build --target universal-apple-darwin
```

Browser preview of the UI (uses localStorage instead of SQLite; RSS and AI calls need the native app):

```bash
pnpm dev
```

## Updates

Starting with **v0.3.0**, Notegami updates itself in one click:

- Notegami checks [GitHub Releases](https://github.com/x77jh8gvrn-alt/perch/releases) (`releases/latest/download/latest.json`) 3 seconds after launch, when the window regains focus (at most every 30 minutes), and every 3 hours.
- When a newer version exists, Notegami sends a native macOS notification and opens a small **Update available** modal with **Update now** and **Not now**, plus a note that all data stays safe. An **Update vX.Y.Z available** button also appears in the sidebar footer.
- Open **Settings → App updates** (or run **Check for Updates** from the ⌘K command palette) to open the same modal, then click **Update now**. Notegami checkpoints its database, downloads the signed update, verifies its signature, installs it, and relaunches.

Every update bundle is signed with the project's updater key; the matching public key ships inside the app, so a tampered download is rejected. Pushing a `v*` tag builds the universal macOS app in GitHub Actions and creates a **draft** GitHub Release. The draft stays private until the build has been notarized and verified.

To publish a release:

1. Set the same version in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`, and run the tests and builds.
2. Commit and push to `main`, then create and push an annotated tag, for example `git tag -a v1.3.0 -m "Notegami v1.3.0"` and `git push origin v1.3.0`.
3. Wait for the tagged GitHub Actions build to finish. It creates a draft release with `Notegami_<ver>_universal.dmg`, `Notegami_universal.app.tar.gz`, its `.sig`, and `latest.json`.
4. On a Mac with the Developer ID certificate, run the standalone notarization script:

```bash
scripts/notarize-and-publish.sh v1.3.0 --work-dir /tmp/notegami-1.3.0
```

The script reads the draft release, signs `perch`, `notegami-cli`, `perch-cli` and `Notegami.app` with Developer ID, and notarizes and staples the app and DMG. It repacks the stapled app as the updater archive, signs that archive with the Tauri updater key (`~/.perch-updater.key`), and regenerates `latest.json` with the final public download URLs. It then uploads and verifies all four files, removes stale CI assets, and publishes the release as the latest release. Use `--no-upload` to keep the notarized artifacts locally without changing the draft; see `--help` for credential requirements.

User data never lives inside `Notegami.app`: the SQLite database is in `~/Library/Application Support/com.perch.app/`, API keys are in the macOS Keychain (service `com.perch.app`), and UI preferences are in the WebKit data folder for `com.perch.app`. Replacing the bundle during an update leaves all of them untouched, and migrations are additive and idempotent. Before installing an update, Notegami checkpoints the SQLite WAL (`prepare_for_update`).

> v0.1 and v0.2 builds don't include the updater, so moving from those to v0.3.0 requires installing the v0.3.0 `.dmg` once. After that, updates happen inside the app.

## Development

```bash
pnpm test        # Vitest unit tests
pnpm typecheck   # TypeScript
pnpm build       # Frontend production build
cd src-tauri && cargo test
```

## Data location

On macOS the SQLite database lives at `~/Library/Application Support/com.perch.app/perch.db`. Images attached to drafts are in the `visuals` folder beside it.

Tables: `profiles`, `voice_samples`, `scout_items`, `drafts`, `published_posts`, `daily_metrics`, `batch_reviews`, `growth_plans`, `plan_milestones`, `ideas`, `posting_slots`, `reply_radar`, `post_learnings`, `learning_rules`, `app_settings`. Migrations only add tables and columns, so databases from older versions keep their data.

## Project layout

```
src/                 React UI
  lib/               scorer, spacing, analytics, storage bridge
  lib/channels/      channel adapter interface and the X adapter
  modules/           Plan, Scout, Studio, Visuals, Rhythm, Measure, Settings, Command palette
src-tauri/           Rust core
  migrations/        SQLite schema
  src/db.rs          SQLite access
  src/secrets.rs     Keychain storage
  src/feeds.rs       RSS / Atom fetching and parsing
  src/ai.rs          BYOK provider adapters
  src/grok.rs        Grok Live X Search (xAI Responses API + x_search)
  src/plans.rs       Growth plan import/export bundles
  src/ideas.rs       Idea Bank storage
  src/rhythm.rs      Posting slots, reply radar, and streak pauses
  src/memory.rs      Post-mortems and playbook rules
  src/visuals.rs     Images attached to drafts
  src/x_fetch.rs     Reads one X post from its link (public embed data)
  src/xpost.rs       Optional direct publishing to X (OAuth signing, off by default)
```

## Roadmap

- Image upload for direct publishing.
- Homebrew Cask.
- Channels beyond X.

## License

[MIT](LICENSE)

The bundled [Inter](https://rsms.me/inter/) font is licensed under the SIL Open Font License 1.1; see [src/assets/fonts/OFL-Inter.txt](src/assets/fonts/OFL-Inter.txt).
