"""The name in DM Sans Bold as one SVG path per glyph (JSON), shaped with HarfBuzz. Usage: python3 glyphs.py <font file> <size> <tracking> <text> > wordmark-glyphs.json (needs fontTools and uharfbuzz)."""
import sys, io, json
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
import uharfbuzz as hb
path, size, track, text = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), sys.argv[4]
f = TTFont(path); buf = io.BytesIO(); f.flavor = None; f.save(buf)
font = hb.Font(hb.Face(buf.getvalue())); b = hb.Buffer(); b.add_str(text); b.guess_segment_properties()
hb.shape(font, b, {"kern": True, "liga": False})
upm = f['head'].unitsPerEm; s = size / upm; gs = f.getGlyphSet(); order = f.getGlyphOrder(); x = 0; out = []
for info, pos in zip(b.glyph_infos, b.glyph_positions):
    pen = SVGPathPen(gs, ntos=lambda v: f'{v:.2f}'.rstrip('0').rstrip('.'))
    gs[order[info.codepoint]].draw(TransformPen(pen, (s, 0, 0, -s, (x + pos.x_offset) * s, 0)))
    out.append(pen.getCommands()); x += pos.x_advance + track * upm / 1000
print(json.dumps({'width': round(x * s - track * size / 1000, 2), 'glyphs': out}))
