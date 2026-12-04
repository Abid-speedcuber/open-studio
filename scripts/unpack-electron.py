"""Linux-only verified Electron artifact extraction; never accepts user archives."""
import hashlib
import json
import pathlib
import shutil
import stat
import sys
import zipfile

archive = pathlib.Path(sys.argv[1])
package = pathlib.Path(sys.argv[2]).resolve()
checksums = json.loads((package / 'checksums.json').read_text())
expected = checksums[archive.name]
with archive.open('rb') as source:
    assert hashlib.file_digest(source, 'sha256').hexdigest() == expected, 'Checksum mismatch'
with zipfile.ZipFile(archive) as source:
    for entry in source.infolist():
        path = pathlib.PurePosixPath(entry.filename)
        mode = entry.external_attr >> 16
        if path.is_absolute() or '..' in path.parts or stat.S_ISLNK(mode):
            raise ValueError('Unsafe runtime archive entry')
        output = package / 'dist' / pathlib.Path(*path.parts)
        if entry.is_dir():
            output.mkdir(parents=True, exist_ok=True)
        else:
            output.parent.mkdir(parents=True, exist_ok=True)
            with source.open(entry) as src, output.open('wb') as dst:
                shutil.copyfileobj(src, dst, 1024 * 1024)
            if mode:
                output.chmod(mode & 0o755)
(package / 'path.txt').write_text('electron')
print('Electron runtime extracted using verified Linux fallback')
