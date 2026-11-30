# Presentations Lab

A local web app that turns Markdown presentation briefs into HTML slides using Codex or Claude Code and Reveal.js. Browse your library, read a brief, click **Build with Codex**, follow the build log, and preview the slides, or click **Present** on the Presentation tab to open the generated local `index.html` in a new browser tab. The app serves this file through localhost, including when running in Docker.

## Docker Desktop

1. Copy `.env.example` to `.env` and set `PRESENTATIONS_DIR` to your local presentation folder. The example already contains Louis's Nextcloud path. Set `PORT` to any available local port (default `3000`). Ensure the source folder is downloaded locally and shared with Docker Desktop.
2. Build the image: `docker compose build`.
3. Sign in once: `docker compose run --rm app codex login --device-auth`. Follow the link and code printed in the terminal. The login is stored in the `codex-auth` Docker volume. Alternatively, put `CODEX_API_KEY` in `.env` for API billing.
4. Start: `docker compose up -d`.
5. Open [localhost:3000](http://localhost:3000) (or your configured port). The container now appears in Docker Desktop and can be stopped or started there.

Docker's Codex login is separate from the desktop app and host CLI login. No host credentials or configuration are copied into the image. Your normal Codex usage limits or API charges apply to each build. A brief requests code generation; it does not launch this desktop chat or inherit its plugins.

## Presentation folder layout

```text
Presentations/
  Research update/
    Research update.md
    experiment.png
    figures/
      result.svg
    Research update.slides/       # generated after a successful build
      index.html
      styles.css
      presentation.js
      assets/
      vendor/reveal/
      build.json
      .history/00000001.diff
```

Use one Markdown brief per same-named folder. Subfolders are discovered recursively, including older layouts containing several Markdown files in one directory. Each brief gets its own `<Markdown stem>.slides` folder. Images and other assets are copied into `assets/` while preserving relative paths. Hidden files, symlinks, Markdown files, and previous generated slide folders are excluded. Large unrelated files should live outside presentation folders.

Describe the audience, slide count, language, content, style, and which image belongs on each slide. The Markdown is an instruction brief, not a slide delimiter format. See [the example brief](examples/test/test.md). PDFs are rendered into local PNG page images and their text is extracted before generation, so figures display inside the preview and paper content is available for summaries and results tables. Originals are retained for download links. Up to 10 images are also passed to the selected provider as visual inputs, prioritizing single-page PDF figures. PDFs are limited to 40 pages per file and 100 pages per build; extracted text is limited to 80,000 characters per PDF and marked when truncated. Scanned PDFs without text need a textual brief. SVG/data content should be described in the brief when it matters. Exact asset paths are supplied to the generator and missing HTML asset references or embedded PDFs fail validation, preserving the previous deck.

Generated decks include local Reveal.js files and can be copied elsewhere. Open `index.html` or serve the folder with any static web server. Arrow keys navigate, Esc opens the overview, and F toggles fullscreen. Speaker notes are embedded in the source; Reveal's speaker-view popup may need a separate static server because the app isolates generated JavaScript. The app deliberately does not allow generated slides to call its build API.

Each successful generation adds a numbered Git-format patch inside `<name>.slides/.history/`. Patches track authored HTML and JavaScript. A CSS-only, asset-only or unchanged build records its date with an empty change entry. The first patch captures the starting code. On the first rebuild of an older deck, the app imports its current code and any existing `.slides.previous` code, then removes the old full backup after publication. A failed build preserves the published deck and patch history. The app marks a deck stale when the brief changes; asset changes require a manual rebuild. Refresh rescans the folder, and the app also polls while open. Logs are bounded and kept in memory for the current server session. One build runs at a time; cancellation and a 10-minute timeout are supported.

## Run without Docker

Requires Git, Node.js 22+, and an installed, authenticated Codex or Claude Code CLI. PDF assets also require Poppler (`pdfinfo`, `pdftoppm`, `pdftotext`): install with `brew install poppler` on macOS or `apt-get install poppler-utils` on Debian/Ubuntu. The Docker image includes it.

```sh
npm ci
cp .env.example .env  # only if .env does not already exist
codex login
npm start
```

Optional environment variables: `CODEX_MODEL` overrides the default model, `CODEX_BIN` points to another CLI executable, `BUILD_TIMEOUT_MS` changes the timeout, and `HOST` changes the listening address (defaults to loopback outside Docker).

The runner uses `codex exec` with a read-only sandbox and structured JSON output. The application validates paths and publishes the generated files. Generation requires network access and a valid login; the built slides do not. Keep the app on localhost: it is a personal workstation tool, not a multi-user service. Docker Compose binds only to loopback.

## Verification

`npm test` tests discovery, source preservation, path validation, API behavior, concurrent build rejection, failure preservation, and publication through an executable fixture. Real Codex and Docker smoke tests are performed separately because they require a login and consume usage.

## References

- [Reveal.js initialization](https://revealjs.com/initialization/)
- [Codex non-interactive mode](https://developers.openai.com/codex/noninteractive)
- [Codex authentication](https://developers.openai.com/codex/auth)

## Edit briefs and write equations

Open **Markdown brief** to edit the source and see a live, sanitized Markdown preview. Click **Save brief** or press **Ctrl/⌘ + S** to write to the original `.md` file. **Build with Codex** saves the selected draft before starting. Unsaved drafts survive library refreshes and switching presentations within the current page; closing/reloading the page prompts before discarding them. If the file changed in another editor, saving stops with a conflict instead of overwriting the external edits. Copy your draft, reload the disk version, and merge your changes.

KaTeX renders inline `$E=mc^2$` or `\(E=mc^2\)` and display `$$...$$` or `\[...\]` equations. Code spans and fenced code blocks remain literal. All newly generated slides include the local KaTeX runtime and fonts automatically, even when the generated code does not explicitly initialize math. No CDN is required. KaTeX supports a large subset of LaTeX math, not full LaTeX documents; unsupported commands remain visible as errors rather than breaking the editor.

## Iterate with revision comments

The **Markdown brief** tab has a **Revision chat** on its right. Use **Write** and **Live preview** to switch the brief view while keeping the comments visible. On narrow screens the chat sits below the brief.

Add comments such as “Make slide 2 more visual” or “Keep the layout, but shorten the conclusion.” **Add comment** (or **Ctrl/⌘ + Enter**) saves the message without starting a model run. Each presentation has its own persistent history. Messages are marked **Pending build** until included in a successful build. The build button saves both the current Markdown draft and any unsent comment before starting; it keeps the brief and chat visible so you can continue reviewing them. Comments posted after a build starts wait for the next build. Failed or cancelled builds leave those comments pending and keep the last successful deck intact.

Rebuilds receive the existing editable deck source, the previous and current briefs, and only comments not yet included in a successful build. The generator returns changed or added files; unchanged source files are retained. This avoids asking it to recreate the deck, and reduces output for edits affecting only some files. Input still includes the existing source and relevant assets; total token savings depend on the change. Rebuilds support up to 2 MB of editable source and 200 files. Existing decks without a previous brief snapshot can still be updated using their current source.

Comments are stored in a hidden `.<brief filename>.comments.json` file beside the Markdown brief, excluded from assets and library discovery. Build metadata records the included comment IDs; `.revision.json` inside the deck stores the brief used for that build. Comment drafts survive switching presentations in the current page, with an unload warning for unsaved text. Deleting a presentation also removes its comment history.

Each deck records its Codex and Claude session IDs in `.revision.json` after successful publication. The next build with that provider resumes its session, including after an app restart. Keep the provider’s local session store (the existing auth volume in Docker) to retain the conversation. Decks created before session persistence start their first session using the published source. Each rebuild also receives the latest published patch or an excerpt and the current source, so switching providers preserves the published changes.

## Upload images, figures, and videos

Choose a presentation, open **Assets**, and click **Upload files** to select one or several files. You can also drag files anywhere into the app window. Uploads create an `assets/` folder beside the selected Markdown file automatically. Videos (MP4, M4V, MOV, WebM, OGV, MKV, AVI, MPEG, and MPG) can be up to 1 GB (1,000,000,000 bytes) each. Images and figures (PNG, JPG, WebP, GIF, SVG, PDF, TIFF, AVIF, BMP, and EPS) can be up to 25 MB each. Existing names receive a numbered suffix, so previous files are never overwritten. The asset list shows the relative filenames you can reference in your brief. Rebuild the presentation to include newly uploaded files. Uploads are available when a build finishes; individual failures are reported without discarding successful files in the same batch.

## Create a presentation

Click **+ New** beside **Your library**, enter a presentation name, then click **Create presentation**. The app creates `<name>/<name>.md` in the configured presentations folder and opens its Markdown brief for editing. Spaces and accented letters are supported. Existing folders are never overwritten; choose a different name if it is already taken. Assets can then be uploaded and the presentation built normally.

## Delete a presentation

Select a presentation and click **Delete** beside **Build with Codex**. Review the paths in the confirmation, then click **Delete permanently**. For a same-named folder containing only that presentation, this removes the entire folder, including its Markdown, assets, generated slides, and previous builds from the local library (the mounted host folder in Docker). Deletion cannot be undone in the app.

For shared folders or root-level briefs, only the selected Markdown file and its generated deck (including its patch history), legacy backup, and interrupted build folders are removed; shared assets and other presentations are preserved. Deletion waits until builds, saves, and uploads finish. If files change after the confirmation opens, reopen it to review the updated deletion scope.

## Choose a provider and model

Below the build button, choose **Provider** (Codex or Claude Code) and **Model**. Codex presets include Astra, Sol, Luna, and Terra; Claude Code offers the Opus, Sonnet, and Haiku aliases. **Custom model…** accepts another model ID supported by the selected CLI/account. Presets are suggestions, not an account availability check. An unavailable model fails with the provider's error in the build log.

**Provider default** uses `CODEX_MODEL` or `CLAUDE_MODEL` when set, otherwise the CLI's configured default. A specific selection overrides that environment default for the build. The browser remembers the provider and each provider's model across reloads. Existing builds keep their original choice; the next build uses the current selection. Build logs and `build.json` record the provider and requested model (`null` means the CLI resolved its own default).

The Docker image includes both CLIs. Codex continues to use its existing login. To enable Claude Code, run:

```sh
docker compose run --rm app claude auth login
```

Claude credentials are stored in the separate `claude-auth` volume. Alternatively, set `ANTHROPIC_API_KEY` in `.env` and recreate the container. Outside Docker, install Claude Code and run `claude auth login` on the host; `CLAUDE_BIN` can specify its executable path. After changing Docker source/configuration, apply it with `docker compose up -d --build`.

The Claude adapter uses noninteractive structured output, disables agent tools and hooks, and disables external MCP configuration. It receives the brief, extracted PDF text, and image attachments on stdin. Both providers share the same output validation, packaging, timeout, cancellation, and publication logic. Provider choices and CLI contracts live in `src/providers.js`; additional engines can be integrated there and in the runner.

References: [Codex CLI](https://developers.openai.com/codex/cli/reference/), [Claude Code CLI](https://code.claude.com/docs/en/cli-reference), [Claude structured output](https://code.claude.com/docs/en/headless).

### Reasoning strength

The **Reasoning strength** dropdown below the model offers **Provider default**, **Light** (`low`), **Medium**, **High**, **Extra high** (`xhigh`), and **Maximum** (`max`). Codex also offers **Ultra** for the listed Sol, Astra, and Terra models; Luna does not support Ultra. Choices are remembered separately for each provider/model, including after a browser reload. A build keeps the selection it started with.

**Provider default** adds no effort override. Explicit choices are sent as Codex's `model_reasoning_effort` configuration or Claude Code's `--effort` flag and matching session environment setting. Higher effort can take longer and use more tokens. Custom models, CLI defaults, and Claude model aliases still depend on the underlying model and account policy; Claude may cap effort at the supported or organization-approved level. Build logs and `build.json` record the requested `reasoningEffort`, with `null` meaning no override.

References: [Codex reasoning configuration](https://developers.openai.com/codex/config-reference/), [Claude effort levels](https://code.claude.com/docs/en/model-config#adjust-effort-level).
