"""Build the Firefox copy of the extension from the same sources as the Chrome one.

Only the manifest differs: Firefox runs the background as a page of scripts rather than a service
worker, wants an add-on ID, and asks what data the add-on collects (none).
"""
import json
import pathlib
import re
import zipfile

# Firefox 140 (the current ESR) knows every key the manifest uses, data_collection_permissions included
MIN_VERSION = '140.0'
CHROME_ONLY = ('minimum_chrome_version', 'side_panel', 'key', 'update_url')


def manifest_for_firefox(source, addon_id):
    manifest = json.loads((source / 'manifest.json').read_text(encoding='utf-8'))
    for key in CHROME_ONLY:
        manifest.pop(key, None)
    worker = (manifest.get('background') or {}).get('service_worker')
    if worker:
        # what the worker pulls in with importScripts() is listed before it
        code = (source / worker).read_text(encoding='utf-8')
        folder = pathlib.PurePosixPath(worker).parent
        imports = []
        for call in re.findall(r"importScripts\(([^)]*)\)", code):
            for name in re.findall(r"['\"]([^'\"]+)['\"]", call):
                path = (folder / name).as_posix()
                parts = []
                for part in path.split('/'):
                    if part == '..':
                        parts.pop()
                    elif part not in ('', '.'):
                        parts.append(part)
                imports.append('/'.join(parts))
        manifest['background'] = {'scripts': [*imports, worker]}
    for entry in manifest.get('web_accessible_resources', []):
        entry.pop('use_dynamic_url', None)
    for script in manifest.get('content_scripts', []):
        script.pop('match_origin_as_fallback', None)
    manifest['browser_specific_settings'] = {
        'gecko': {
            'id': addon_id,
            'strict_min_version': MIN_VERSION,
            'data_collection_permissions': {'required': ['none']},
        },
        # Firefox for Android knows data_collection_permissions from 142
        'gecko_android': {'strict_min_version': '142.0'},
    }
    return manifest


def build(root, name):
    """Writes dist/<name>-<version>-firefox.zip and the same as .xpi; returns the zip."""
    source = root / 'src'
    manifest = manifest_for_firefox(source, f'{root.name.lower()}@ksa402')
    target = root / 'dist' / f'{name}-{manifest["version"]}-firefox.zip'
    target.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
        for file in sorted(source.rglob('*')):
            if file.is_file() and file.name != 'manifest.json':
                archive.write(file, file.relative_to(source).as_posix())
        archive.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    print(f'Created {target.relative_to(root)}')
    # the same file as .xpi, the ending Firefox opens as an add-on
    xpi = target.with_suffix('.xpi')
    xpi.write_bytes(target.read_bytes())
    print(f'Created {xpi.relative_to(root)}')
    return target
