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

# the converter keeps one name, so the README can link to the latest one
converter = ROOT / 'dist' / 'course-pdf-converter.zip'
with zipfile.ZipFile(converter, 'w', zipfile.ZIP_DEFLATED) as archive:
    for file in sorted((ROOT / 'converter').iterdir()):
        # cmd and Windows PowerShell need Windows line endings, whatever system builds the zip
        data = file.read_bytes().replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
        archive.writestr(file.name, data)
print(f'Created {converter.relative_to(ROOT)}')
