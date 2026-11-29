# Media checklist

The main [README](../../README.md) already links to every file below. Save each one here with
exactly this name and it shows up with no README edit. Once a file is in place, delete the
`<!-- TODO(media) -->` comment above it in the README.

| File | Shows | Format |
|---|---|---|
| `hero.gif` | VS Code on the demo app: hover a flag (state per environment), mistype a key (squiggle), run the quick fix that creates the flag | GIF, 8–12 s loop, ~1200 px wide, ≤ 10 MB |
| `video-thumbnail.png` | Thumbnail for the demo video (a frame from the video works, ideally with a play icon) | PNG, 1280×720 |
| `vscode-hover.png` | Hover table on `dark_mode` or `new_checkout`, with CodeLens visible above the line | PNG, ~1200 px wide |
| `pr-comment.png` | The sticky DevKit comment on a pull request, with an inline annotation if it fits | PNG, ~1200 px wide |
| `agent-approve.gif` | An agent asked "roll new_checkout out to beta in staging" → notification → Approve → plan applied | GIF, ≤ 15 s, ≤ 10 MB |
| `cli-health.png` | `pnpm devkit health` in `examples/demo-app` | PNG, dark terminal, ~1200 px wide |

## Tips
- Record at 100% zoom with a large font (editor 16–18 px, terminal 16 px) so text is readable when scaled down.
- Use the seeded demo data (`node scripts/setup.mjs`) so the screenshots match the README's sample output.
- Hide personal details: other tabs, usernames in paths, API keys in `.env`.
- Shrink GIFs with [gifski](https://gif.ski) or `ffmpeg` if they're over 10 MB.
