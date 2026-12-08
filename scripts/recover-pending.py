#!/usr/bin/env python3
"""Merge downloaded .zip or .ospack fragments into an interrupted host take (app closed).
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
import zipfile
import math


def packets(bundle):
    """Read bounded packets from original ZIP exports or legacy .ospack files."""
    if zipfile.is_zipfile(bundle):
        with zipfile.ZipFile(bundle) as archive:
            entries = sorted((entry for entry in archive.infolist()
                              if re.fullmatch(r'packages/[0-9]{12}\.ospacket', entry.filename)),
                             key=lambda entry: entry.filename)
            if not entries:
                raise ValueError('No recording packages in this ZIP')
            if len({entry.filename for entry in entries}) != len(entries):
                raise ValueError('Duplicate ZIP package names')
            for entry in entries:
                if not 5 <= entry.file_size <= 8 * 1024 * 1024 + 4096:
                    raise ValueError('Invalid ZIP package size')
                # zipfile validates the ZIP CRC. No archive paths are extracted.
                yield archive.read(entry)
        return
    with open(bundle, 'rb') as source:
        if source.readline(64) != b'OpenStudioPending1\n':
            raise ValueError('Not an Open Studio recording backup')
        while length := source.read(4):
            if len(length) != 4:
                raise ValueError('Truncated bundle')
            size = struct.unpack('>I', length)[0]
            if not 5 <= size <= 8 * 1024 * 1024 + 4096:
                raise ValueError('Invalid package size')
            packet = source.read(size)
            if len(packet) != size:
                raise ValueError('Truncated package')
            yield packet


def recover(bundle, recordings, interrupted=False):
    count = 0
    takes = {}
    for packet in packets(bundle):
        header_size = struct.unpack('>I', packet[:4])[0]
        if not 1 <= header_size <= 4096 or header_size + 4 >= len(packet):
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
        start, end = meta.get('startMs'), meta.get('endMs')
        if (type(start) not in (int, float) or type(end) not in (int, float)
                or not math.isfinite(start) or not math.isfinite(end)
                or start < 0 or end < start or end - start > 60000):
            raise ValueError('Invalid package timing')
        if meta.get('mime') not in {
                'audio/webm', 'audio/webm;codecs=opus', 'video/webm',
                'video/webm;codecs=vp8', 'video/webm;codecs=vp9'} or not meta['mime'].startswith(meta['kind'] + '/'):
            raise ValueError('Invalid package format')
        directory = recordings / meta['sessionId']
        if directory.is_symlink() or directory.resolve().parent != recordings.resolve():
            raise ValueError('Unsafe take path')
        manifest_path = directory / 'session.json'
        if manifest_path.is_symlink():
            raise ValueError('Unsafe manifest')
        cached = takes.get(meta['sessionId'])
        manifest = cached['manifest'] if cached else json.loads(manifest_path.read_text(encoding='utf-8'))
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
        if not cached:
            entries = [json.loads(line) for line in journal.read_text(encoding='utf-8').splitlines() if line] if journal.exists() else []
            next_sequence = {}
            for entry in entries:
                key = (entry['participantId'], entry['kind'], entry.get('epoch'))
                next_sequence[key] = max(next_sequence.get(key, 0), entry['sequence'] + 1)
            cached = {'manifest': manifest, 'entries': entries, 'files': {e['file']: e for e in entries},
                      'next': next_sequence, 'bytes': sum(e['bytes'] for e in entries)}
            takes[meta['sessionId']] = cached
        entries = cached['entries']
        previous = cached['files'].get(filename)
        if previous:
            if previous['sha256'] != digest or hashlib.sha256(target.read_bytes()).hexdigest() != digest:
                raise ValueError('Existing package differs; refusing replacement')
            continue
        stream_key = (meta['participantId'], meta['kind'], epoch)
        if meta['sequence'] != cached['next'].get(stream_key, 0):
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
        with open(journal, 'a', encoding='utf-8') as output:
            output.write(json.dumps(entry) + '\n')
            output.flush()
            os.fsync(output.fileno())
        entries.append(entry)
        cached['files'][filename] = entry
        cached['next'][stream_key] = meta['sequence'] + 1
        cached['bytes'] += len(data)
        manifest.update(state='error', error='Recovered guest packages; review and compile the take', segments=len(entries), bytes=cached['bytes'])
        fd, temporary = tempfile.mkstemp(dir=directory, suffix='.tmp')
        with os.fdopen(fd, 'w', encoding='utf-8') as output:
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
