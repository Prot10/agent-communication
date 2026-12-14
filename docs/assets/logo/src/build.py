"""Builds the AgentLane logo files in the folder above: python3 src/build.py (needs rsvg-convert and ImageMagick for the PNGs and the ICO)."""
import json, subprocess, tempfile
from pathlib import Path
HERE = Path(__file__).resolve().parent; OUT = HERE.parent
CORAL, INK, WHITE, CREAM = '#FF5A36', '#16161D', '#FFFFFF', '#F4F1EA'
# The mark (chosen 9 Dec 2026): two speech bubbles that overlap. Each is a circle (r 34) with one square corner, its tail;
# the coral one speaks from the bottom left, the other answers from the top right and sits on top. Black on light, white on dark.
A = 'M48,14A34,34 0 0 0 14,48V82H48A34,34 0 0 0 48,14Z'
B = 'M72,106A34,34 0 0 0 106,72V38H72A34,34 0 0 0 72,106Z'
# Eyes: holes that take the background, one per bubble (r 5), facing each other. The answering bubble's eye lies over the
# coral one too, so both paths are cut there (evenodd). The favicon has none: they vanish under about 32 px.
EYES_A, EYES_B, R = [(30, 48)], [(64, 58)], 5
def eye(x, y, r): return f'M{x - r},{y}a{r},{r} 0 1 0 {2 * r},0a{r},{r} 0 1 0 {-2 * r},0Z'
def mark(top):
    ea = ''.join(eye(x, y, R) for x, y in EYES_A); eb = ''.join(eye(x, y, R) for x, y in EYES_B)
    return f'<path fill-rule="evenodd" d="{A}{ea}{eb}" fill="{CORAL}"/><path fill-rule="evenodd" d="{B}{eb}" fill="{top}"/>'
# The name in DM Sans Bold, as outlines: src/glyphs.py wrote wordmark-glyphs.json.
G = json.loads((HERE / 'wordmark-glyphs.json').read_text()); W, D = G['width'], ''.join(G['glyphs'])
S = 104 / 92            # lockup: the mark (92 units) is 104 tall = 1.49 x the cap height (DM Sans 700 at 100: cap 70), foot on the baseline
TX = 92 * S + 46        # the name starts after a gap of 46 (0.66 cap)
def svg(vb, body, extra=''): return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" role="img"><title>AgentLane</title>{extra}{body}</svg>\n'
files = {}
for theme, top in [('light', INK), ('dark', WHITE)]:
    files[f'agentlane-mark-{theme}.svg'] = svg('14 14 92 92', mark(top))
    body = f'<g transform="scale({S:.6f}) translate(-14,-14)">{mark(top)}</g><path transform="translate({TX:.1f},104)" d="{D}" fill="{top}"/>'
    files[f'agentlane-logo-{theme}.svg'] = svg(f'0 0 {TX + W:.1f} 128', body)
# App icon: the mark on a cream square (the platform rounds the corners), 58% of the side.
files['agentlane-app-icon.svg'] = svg('0 0 1024 1024', f'<rect width="1024" height="1024" fill="{CREAM}"/><g transform="translate(512,512) scale(6.45) translate(-60,-60)">{mark(INK)}</g>')
# Favicon: no eyes; the SVG turns the answering bubble white when the browser is dark, the PNG and ICO stay black.
files['favicon.svg'] = svg('14 14 92 92', f'<path d="{A}" fill="{CORAL}"/><path class="b" d="{B}" fill="{INK}"/>',
                           f'<style>@media (prefers-color-scheme: dark) {{ .b {{ fill: {WHITE} }} }}</style>')
for name, text in files.items(): (OUT / name).write_text(text)
icon = OUT / 'agentlane-app-icon.svg'
subprocess.run(['rsvg-convert', '-w', '1024', '--keep-aspect-ratio', str(icon), '-o', str(icon.with_suffix('.png'))], check=True)
# Favicon rasters: a 32 px PNG, and an ICO with 16, 32 and 48 px.
with tempfile.TemporaryDirectory() as tmp:
    sizes = (16, 32, 48)
    for px in sizes: subprocess.run(['rsvg-convert', '-w', str(px), '-h', str(px), str(OUT / 'favicon.svg'), '-o', f'{tmp}/{px}.png'], check=True)
    subprocess.run(['cp', f'{tmp}/32.png', str(OUT / 'favicon-32.png')], check=True)
    subprocess.run(['magick', *[f'{tmp}/{px}.png' for px in sizes], str(OUT / 'favicon.ico')], check=True)
print('\n'.join([*files, 'agentlane-app-icon.png', 'favicon-32.png', 'favicon.ico']))
