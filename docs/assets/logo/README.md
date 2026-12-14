# Logo

The AgentLane mark, two speech bubbles that overlap, and the name beside it.

| File | Use |
|---|---|
| `agentlane-logo-light.svg`, `agentlane-logo-dark.svg` | Mark and name, on a light or a dark background |
| `agentlane-mark-light.svg`, `agentlane-mark-dark.svg` | The mark alone |
| `agentlane-app-icon.svg`, `agentlane-app-icon.png` | The mark on a square, 1024 px; also the plugin's icon, `packages/claude-mod/plugin/.claude-plugin/icon.png` |
| `favicon.svg`, `favicon.ico`, `favicon-32.png` | The mark without eyes, for small sizes |

`src/build.py` writes every file here (`python3 src/build.py`, with `rsvg-convert` and ImageMagick). The name is drawn as outlines of [DM Sans](https://github.com/googlefonts/dm-fonts) Bold, by Colophon Foundry, under the SIL Open Font License 1.1: `src/glyphs.py` turned the font's glyphs into `src/wordmark-glyphs.json`. The font itself is not in the repository. Artwork made with an OFL font is not bound by the OFL and needs no credit ([OFL FAQ](https://openfontlicense.org/ofl-faq/), 1.1.1, 1.1.2, 1.13); it is given here anyway.
