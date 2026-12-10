"""Build the zip that is uploaded to the Chrome Web Store."""
import json
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'src'
version = json.loads((SOURCE / 'manifest.json').read_text(encoding='utf-8'))['version']
target = ROOT / 'dist' / f'{ROOT.name.lower()}-{version}.zip'
target.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    for file in sorted(SOURCE.rglob('*')):
        if file.is_file():
            archive.write(file, file.relative_to(SOURCE).as_posix())
print(f'Created {target.relative_to(ROOT)}')

# Firefox gets its own zip, built from the same sources
from firefox import build as build_firefox  # noqa: E402

build_firefox(ROOT, ROOT.name.lower())

# a signed .crx for Chrome, Edge and Brave, when the signing key is at hand
import crx  # noqa: E402

if key := crx.find_key(ROOT):
    crx.build(ROOT, target, key)
