#!/usr/bin/env python3
"""Merge downloaded .ospack fragments into an interrupted host take (app closed).
Original packages are never overwritten. Re-run Compile in the app afterward.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import tempfile


def recover(bundle, recordings, interrupted=False):
    count = 0
    with open(bundle, 'rb') as source:
        if source.readline(64) != b'OpenStudioPending1\n':
            raise ValueError('Not an Open Studio pending package bundle')
        while length := source.read(4):
            if len(length) != 4:
                raise ValueError('Truncated bundle')
            size = struct.unpack('>I', length)[0]
            if not 5 <= size <= 8 * 1024 * 1024 + 4096:
                raise ValueError('Invalid package size')
            packet = source.read(size)
            if len(packet) != size:
                raise ValueError('Truncated package')
            header_size = struct.unpack('>I', packet[:4])[0]
            if not 1 <= header_size <= 4096 or header_size + 4 >= size:
                raise ValueError('Invalid header')
            meta = json.loads(packet[4:4 + header_size])
            data = packet[4 + header_size:]
            for key in ('sessionId', 'participantId'):
                if not re.fullmatch(r'[a-f0-9-]{36}', meta[key]):
                    raise ValueError('Invalid identity')
            if meta['kind'] not in ('audio', 'video') or meta.get('container') != 'webm-stream':
                raise ValueError('Invalid stream')
            if type(meta['sequence']) is not int or not 0 <= meta['sequence'] < 100000000:
                raise ValueError('Invalid sequence')
            directory = recordings / meta['sessionId']
            if directory.is_symlink() or directory.resolve().parent != recordings.resolve():
                raise ValueError('Unsafe take path')
            manifest_path = directory / 'session.json'
            if manifest_path.is_symlink():
                raise ValueError('Unsafe manifest')
            manifest = json.loads(manifest_path.read_text())
            if manifest['state'] == 'recording' and not interrupted:
                raise ValueError('Close the app and mark/recover this take interrupted first')
            if not any(p['id'] == meta['participantId'] for p in manifest['participants']):
                raise ValueError('Participant was not authorized for this take')
            epoch = meta.get('epoch')
            if epoch is not None and not re.fullmatch(r'[a-f0-9-]{36}', epoch):
                raise ValueError('Invalid capture epoch')
            epoch_suffix = '_' + epoch if epoch else ''
            filename = f"{meta['participantId']}_{meta['kind']}{epoch_suffix}_{meta['sequence']:08d}.webm"
            target = directory / filename
            digest = hashlib.sha256(data).hexdigest()
            journal = directory / 'segments.jsonl'
            if journal.is_symlink() or target.is_symlink():
                raise ValueError('Unsafe media path')
            entries = [json.loads(line) for line in journal.read_text().splitlines() if line] if journal.exists() else []
            previous = next((e for e in entries if e['file'] == filename), None)
            if previous:
                if previous['sha256'] != digest or hashlib.sha256(target.read_bytes()).hexdigest() != digest:
                    raise ValueError('Existing package differs; refusing replacement')
                continue
            sequences = [e['sequence'] for e in entries if e['participantId'] == meta['participantId'] and e['kind'] == meta['kind'] and e.get('epoch') == meta.get('epoch')]
            if meta['sequence'] != (max(sequences) + 1 if sequences else 0):
                raise ValueError('Missing earlier packages; import earlier bundles first')
            if target.exists():
                if hashlib.sha256(target.read_bytes()).hexdigest() != digest:
                    raise ValueError('Uncommitted package differs; refusing replacement')
            else:
                with open(target, 'xb') as output:
                    output.write(data)
                    output.flush()
                    os.fsync(output.fileno())
            entry = {key: meta[key] for key in ('participantId', 'kind', 'sequence', 'startMs', 'endMs', 'mime', 'container')}
            if epoch: entry['epoch'] = epoch
            entry.update(version=1, file=filename, bytes=len(data), sha256=digest)
            with open(journal, 'a') as output:
                output.write(json.dumps(entry) + '\n')
                output.flush()
                os.fsync(output.fileno())
            entries.append(entry)
            manifest.update(state='error', error='Recovered guest packages; review and compile the take', segments=len(entries), bytes=sum(e['bytes'] for e in entries))
            fd, temporary = tempfile.mkstemp(dir=directory, suffix='.tmp')
            with os.fdopen(fd, 'w') as output:
                json.dump(manifest, output, indent=2)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, manifest_path)
            count += 1
    return count


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=Path)
    parser.add_argument('--recordings', type=Path, required=True)
    parser.add_argument('--interrupted', action='store_true', help='Confirm the host app is closed and allow recovering a crash-interrupted take')
    args = parser.parse_args()
    print(f'Recovered {recover(args.bundle, args.recordings, args.interrupted)} packages; originals preserved.')
