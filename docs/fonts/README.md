# The two inlined faces

`style.css` carries two `@font-face` rules. Both are inlined as base64 inside
the stylesheet, not served from here. Rule 4 says the page makes no font
request; nothing in this directory is ever fetched at runtime. These files are
provenance and licence, not assets.

`tools/test-shell.js` fails the build if either blob grows past 15 KB, if a
third face appears, if the console face is named anywhere new, or if a `url()` in the stylesheet ever points off-origin.

## Helm Display, the wordmark face

A subset of [Big Shoulders Display](https://github.com/xotypeco/big_shoulders),
a condensed grotesk drawn for Chicago civic and industrial signage. SIL Open
Font License 1.1; the full licence is in `BigShouldersDisplay-OFL.txt`.

The upstream file is a variable font. It is instanced to one weight, then cut
down to the nineteen characters the wordmark and a version string can ever
need (`The Helm v0123456789.`), which is what keeps it under 2 KB, not 220 KB.
It reaches the wordmark alone. From v1.40.0 to v1.68.0 it also carried the
capitals of the Comms, Hunter and Calendar titles; since v1.69.0 those are set
in Helm Console.

```sh
python3 -m venv /tmp/helmfont && /tmp/helmfont/bin/pip install fonttools brotli
curl -sSL -o /tmp/bsd.ttf \
  'https://raw.githubusercontent.com/google/fonts/main/ofl/bigshouldersdisplay/BigShouldersDisplay%5Bwght%5D.ttf'
/tmp/helmfont/bin/fonttools varLib.instancer /tmp/bsd.ttf wght=600 -o /tmp/bsd-600.ttf
/tmp/helmfont/bin/pyftsubset /tmp/bsd-600.ttf \
  --text='The Helm v0123456789.' \
  --layout-features='' --no-hinting --desubroutinize \
  --drop-tables+=DSIG,GSUB,GPOS,GDEF,MVAR,STAT,FFTM,gasp \
  --name-IDs=1,2,3,6 --notdef-outline \
  --flavor=woff2 --output-file=/tmp/helm-wordmark.woff2
base64 < /tmp/helm-wordmark.woff2 | tr -d '\n'
```

**Adding a character to the wordmark means rebuilding this subset.** The font
has no other glyphs; anything outside that set falls through to the system
stack mid-word, which looks like a bug and is one.

## Helm Console, the console face

A subset of [Audiowide](https://fonts.google.com/specimen/Audiowide) by
Astigmatic. SIL Open Font License 1.1; the full licence is in
`Audiowide-OFL.txt`. "Audiowide" is a Reserved Font Name, so the subset is
renamed in its name table and in the stylesheet.

Matt, 2026-12-26: Audiowide on the bracketed tiles' headers and labels. It sets
the titles of the twelve bracketed cards (Hunter, Comms, Calendar, Architect, Health, Weather, Downlink,
Central Wagering, Cards, Money, WSS, Ship Status) and the
`.readout` labels, and nothing else. It has one weight and its figures are not
tabular (a 1 is far narrower than a 0), so it never sets a sentence and never a
clock that ticks by the second. (The calendar's next-up line moves once a
minute and is set in it.)

It carries printable ASCII and `· › ‘ ’ ° – — … × •` (plus `‹`, which the
subsetter brings along with `›`), about 8 KB.

```sh
curl -sSL -o /tmp/aw.ttf \
  'https://raw.githubusercontent.com/google/fonts/main/ofl/audiowide/Audiowide-Regular.ttf'
/tmp/helmfont/bin/pyftsubset /tmp/aw.ttf \
  --unicodes='U+0020-007E,U+00B7,U+203A,U+2019,U+2018,U+00B0,U+2013,U+2014,U+2026,U+00D7,U+2022' \
  --layout-features='kern' --no-hinting --desubroutinize \
  --drop-tables+=DSIG,GSUB,GDEF,MVAR,STAT,FFTM,gasp \
  --name-IDs=1,2,3,6 --notdef-outline --output-file=/tmp/console.ttf
/tmp/helmfont/bin/python - <<'PY'
from fontTools.ttLib import TTFont
f = TTFont('/tmp/console.ttf')
names = {1: 'Helm Console', 2: 'Regular', 3: 'Helm Console subset of Audiowide 2012 Astigmatic OFL-1.1', 6: 'HelmConsole-Regular'}
for r in f['name'].names:
    r.string = names[r.nameID]
f.flavor = 'woff2'
f.save('/tmp/console.woff2')
PY
base64 < /tmp/console.woff2 | tr -d '\n'
```

Paste each result into its `src: url(data:font/woff2;base64,…)` in `style.css`.
