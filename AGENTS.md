# Presentation workflow

Treat each presentation as an ongoing project across consecutive builds and revisions.

- At each generation, apply both sources of changes: (1) the changes requested in the conversation, and (2) every change made to the Markdown brief since the last applied build. Detect brief changes by diffing the brief against the snapshot of the last applied version (e.g. `.claude/brief.applied.md` for hand-edited decks, `.revision.json` for app builds), apply them all, then update the snapshot. When the conversation and the brief conflict, the latest explicit request wins; report the conflict.
- Continue revisions in the presentation's existing chat. Do not create or fork a chat unless explicitly requested.
- Before editing, locate the existing editable source, assets, latest successful output, and revision notes. Modify the existing source incrementally; recreate the presentation only when explicitly requested.
- Preserve approved layouts, typography, colors, and assets. Limit changes to the requested slides and their shared dependencies.
- Reuse existing assets and prior analysis. Read only the source and context needed for the requested change; avoid repeating completed research or regenerating unchanged content.
- Render and visually inspect affected slides after changes. Check the full deck when shared styles or layout components change.
- Keep concise revision notes with the canonical source path, design decisions, completed changes, and remaining issues so work can resume even after chat history is compacted.
- Preserve the last successful deck when a build or validation fails.

## Application-launched builds

These instructions guide agent behavior; they do not themselves implement session routing in the application. When implementing consecutive build support, persist and reuse the presentation's provider-specific session ID, and supply its existing source and revision context for incremental edits. Do not claim chat continuity is enforced until the runner implements and verifies it.
