#!/usr/bin/env python3
"""Build the single-file sheet (character-sheet.html) and the release it updates itself from.

  python3 tools/build-single.py <bundled app.js> <out dir> [release branch]

- The version is the number in sw.js's cache name (elarun-sheet-v42 -> 42).
- The app code goes in as text (script type="text/plain" id="appCode"); tools/boot.js starts it, or a newer
  release kept on the device (see boot.js).
- Writes <out dir>/character-sheet.html and <out dir>/release/sheet.html + version.json (the same file: what
  players hold and what their file fetches are one build). Publishing = committing release/ to the
  'sheet-release' branch at character-sheet/release/ (players' files read it from there).
"""
import json, os, re, sys

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + '/'
bundle, out = sys.argv[1], sys.argv[2]
branch = sys.argv[3] if len(sys.argv) > 3 else 'sheet-release'
REPO = 'cf190rd22/chaotic-elarun'
url = f'https://raw.githubusercontent.com/{REPO}/{branch}/character-sheet/release/'

version = int(re.search(r"elarun-sheet-v(\d+)", open(root + 'sw.js').read()).group(1))
html = open(root + 'index.html').read()
css = open(root + 'app.css').read()
js = open(bundle).read().replace('</script', '<\\/script')
boot = open(root + 'tools/boot.js').read().replace('__BUILD__', str(version)).replace('__URL__', json.dumps(url))
assert 'var BUILD = %d;' % version in boot

for l in ['<link rel="manifest" href="manifest.webmanifest">\n', '<link rel="apple-touch-icon" href="icons/icon-180.png">\n']:
    assert l in html
    html = html.replace(l, '')
html = html.replace('<link rel="stylesheet" href="app.css">', '<style>\n' + css + '\n</style>')
tag = '<script type="module" src="app/main.js"></script>'
assert tag in html
html = html.replace(tag, '<script type="text/plain" id="appCode">\n' + js + '\n</script>\n<script>\n' + boot + '\n</script>')

os.makedirs(out, exist_ok=True)
open(os.path.join(out, 'character-sheet.html'), 'w').write(html)
rel = os.path.join(out, 'release') + '/'
os.makedirs(rel, exist_ok=True)
open(rel + 'sheet.html', 'w').write(html)
open(rel + 'version.json', 'w').write(json.dumps({'version': version, 'bytes': len(html.encode())}) + '\n')
print(f'v{version}: {len(html)} chars, updates from {url}')
