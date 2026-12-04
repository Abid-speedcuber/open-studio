"""Extract only a checksummed official Electron runtime into a fresh directory."""
import hashlib
import json
import pathlib
import shutil
import stat
import sys
import zipfile
archive, target, checksum_path = map(pathlib.Path, sys.argv[1:4])
with archive.open('rb') as source:
    if hashlib.file_digest(source, 'sha256').hexdigest() != json.loads(checksum_path.read_text())[archive.name]:
        raise ValueError('Electron checksum mismatch')
target.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(archive) as source:
    for entry in source.infolist():
        path = pathlib.PurePosixPath(entry.filename)
        mode = entry.external_attr >> 16
        if path.is_absolute() or '..' in path.parts or '\\' in entry.filename or ':' in entry.filename or stat.S_ISLNK(mode):
            raise ValueError('Unsafe runtime archive path')
        output = target.joinpath(*path.parts)
        if entry.is_dir():
            output.mkdir(parents=True, exist_ok=True)
        else:
            output.parent.mkdir(parents=True, exist_ok=True)
            with source.open(entry) as src, output.open('wb') as dst:
                shutil.copyfileobj(src, dst, 1024 * 1024)
            if mode:
                output.chmod(mode & 0o755)
print('Official Electron runtime checksum verified and extracted')
