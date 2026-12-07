"""Bounded Darwin capture adapter. The owner-local controller supplies custody.

Explicit sharing, classified retirement and restoration; no recursive pruning,
archive extraction, fixture bypass, or caller-selected code.
All checks are explicit (also under python -O). Process interruption is qualified;
neither a cooperative lock nor fsync is a power-loss or isolation guarantee.
"""
import ctypes as C
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import time


def require(value, reason):
    if not value:
        raise RuntimeError(reason)


def pairs_unique(items):
    result = {}
    for key, value in items:
        require(key not in result, 'Duplicate JSON key')
        result[key] = value
    return result


def nonfinite(value):
    raise RuntimeError('Non-finite JSON value: ' + value)


def decode(raw):
    return json.loads(raw, object_pairs_hook=pairs_unique, parse_constant=nonfinite)


require(sys.platform == 'darwin', 'Darwin clone adapter unavailable')
LIB = C.CDLL('/usr/lib/libSystem.B.dylib', use_errno=True)


class Attr(C.Structure):
    _fields_ = [('count', C.c_uint16), ('reserved', C.c_uint16),
                ('common', C.c_uint32), ('vol', C.c_uint32),
                ('directory', C.c_uint32), ('file', C.c_uint32), ('fork', C.c_uint32)]


class TS(C.Structure):
    _fields_ = [('sec', C.c_long), ('ns', C.c_long)]


class Birth(C.Structure):
    _pack_ = 4
    _fields_ = [('length', C.c_uint32), ('ts', TS)]


def native(result):
    if result:
        raise OSError(C.get_errno(), os.strerror(C.get_errno()))


def birth(fd):
    attr, value = Attr(5, 0, 0x200, 0, 0, 0, 0), Birth()
    native(LIB.fgetattrlist(fd, C.byref(attr), C.byref(value), C.sizeof(value), 0))
    require(value.length == C.sizeof(value), 'Unsupported birthtime representation')
    return [value.ts.sec, value.ts.ns]


def birth_set(fd, value):
    attr, stamp = Attr(5, 0, 0x200, 0, 0, 0, 0), TS(*value)
    native(LIB.fsetattrlist(fd, C.byref(attr), C.byref(stamp), C.sizeof(stamp), 0))


def strict_parent(path):
    path = Path(path)
    require(path.is_absolute() and '..' not in path.parts, 'Unsafe absolute path')
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in path.parent.parts[1:]:
            nxt = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = nxt
        return fd
    except BaseException:
        os.close(fd)
        raise


def digest_fd(fd, maximum):
    os.lseek(fd, 0, os.SEEK_SET)
    result, total = hashlib.sha256(), 0
    while True:
        block = os.read(fd, min(1048576, maximum - total + 1))
        if not block:
            return result.hexdigest()
        total += len(block)
        require(total <= maximum, 'File exceeded the bounded observation')
        result.update(block)


def snapshot(path, maximum):
    path = Path(path)
    directory = strict_parent(path)
    try:
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=directory)
        before = os.fstat(fd)
        require(os.stat(path.name, dir_fd=directory, follow_symlinks=False).st_ino == before.st_ino,
                'Path identity changed before observation')
    finally:
        os.close(directory)
    try:
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_flags == 0,
                'Only unflagged independent regular files qualify')
        require(before.st_uid == os.getuid() and before.st_size <= maximum,
                'File ownership or byte budget differs')
        require(not before.st_mode & (stat.S_ISUID | stat.S_ISGID), 'Special permission bits unsupported')
        require(not subprocess.check_output(['/bin/ls', '-lde', str(path)], text=True).splitlines()[1:],
                'ACL preservation is not qualified')
        names = subprocess.check_output(['/usr/bin/xattr', str(path)], text=True).splitlines()
        require(set(names) <= {'com.apple.provenance'}, 'Extended attribute preservation is not qualified')
        attrs = {name: hashlib.sha256(subprocess.check_output(
            ['/usr/bin/xattr', '-px', name, str(path)])).hexdigest() for name in names}
        sha, born, after = digest_fd(fd, maximum), birth(fd), os.fstat(fd)
        require((before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) ==
                (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns),
                'File changed during observation')
        require(os.lstat(path).st_ino == before.st_ino and not os.path.islink(path),
                'Path changed during metadata observation')
        return dict(dev=str(before.st_dev), ino=str(before.st_ino), size=before.st_size, sha256=sha,
                    mode=stat.S_IMODE(before.st_mode), uid=before.st_uid, gid=before.st_gid,
                    flags=before.st_flags, attrs=attrs, birth=born, mtime_ns=str(before.st_mtime_ns),
                    atime_ns=str(before.st_atime_ns), ctime_ns=str(before.st_ctime_ns),
                    allocated=before.st_blocks * 512)
    finally:
        os.close(fd)


SEMANTIC = ['dev', 'size', 'sha256', 'mode', 'uid', 'gid', 'flags', 'attrs', 'birth', 'mtime_ns']


def equivalent(a, b):
    return all(a[k] == b[k] for k in SEMANTIC)


def exact(a, b):
    return equivalent(a, b) and a['ino'] == b['ino'] and a['ctime_ns'] == b['ctime_ns']


def save(path, value):
    path = Path(path)
    temporary = path.with_name(path.name + '.' + str(os.getpid()) + '.publishing')
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as stream:
        json.dump(value, stream)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temporary, path)
    directory = strict_parent(path)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def guarded_path(path, roots, protected, components, worlds=()):
    path = Path(path)
    require(any(path != Path(root) and path.is_relative_to(Path(root)) for root in roots),
            'File is outside the admitted capture roots')
    require(not any(path == Path(p) or path.is_relative_to(Path(p)) for p in protected),
            'Protected capture subtree')
    # Textually distinct case/normalization aliases can name the same APFS
    # object. Observe only this target and its admitted ancestors, never walk.
    physical = set()
    for candidate in [path, *path.parents]:
        if not any(candidate == Path(root) or candidate.is_relative_to(Path(root)) for root in roots):
            break
        try:
            info = candidate.lstat()
            physical.add((info.st_dev, info.st_ino))
        except FileNotFoundError:
            pass
    for name in protected:
        try:
            info = Path(name).lstat()
        except FileNotFoundError:
            continue
        require(not stat.S_ISLNK(info.st_mode), 'Protected capture path is symbolic')
        require((info.st_dev, info.st_ino) not in physical,
                'Protected capture physical alias or ancestor')
    # The controller projects this domain policy from the executed core. Path
    # confinement and saved-world observations remain physical adapter checks.
    world = next((value for value in worlds if path.is_relative_to(Path(value['root'])) and path != Path(value['root'])), None)
    forbidden = set() if world else set(components)
    require(not any(forbidden.intersection(part.lower() for part in path.relative_to(Path(root)).parts)
                    for root in roots if path != Path(root) and path.is_relative_to(Path(root))),
            'Protected capture category')
    for parent in path.parents:
        if not any(parent == Path(r) or parent.is_relative_to(Path(r)) for r in roots):
            break
        require(world is not None or not (parent / 'level.dat').exists() and not (parent / 'level.dat_old').exists(),
                'Saved world boundary')


def world_entry(path, root, directory=False):
    info = path.lstat()
    require((stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1) and
            info.st_uid == os.getuid() and info.st_flags == 0, 'Unknown, shared, symbolic or protected world entry')
    value = dict(path=str(path.relative_to(root)), dev=str(info.st_dev), ino=str(info.st_ino),
                 mode=info.st_mode, uid=info.st_uid, gid=info.st_gid, flags=info.st_flags)
    if not directory:
        value.update(size=info.st_size, mtime_ns=str(info.st_mtime_ns), ctime_ns=str(info.st_ctime_ns))
    return value


def world_inventory(root):
    root = Path(root)
    descriptor = strict_parent(root / 'entry')
    os.close(descriptor)
    files, directories, pending, seen = [], [], [root], set()
    while pending:
        path = pending.pop()
        before = world_entry(path, root, True)
        require(before['dev'] == str(root.lstat().st_dev), 'World crosses a volume')
        require((before['dev'], before['ino']) not in seen, 'World directory alias')
        seen.add((before['dev'], before['ino']))
        directories.append(before)
        for name in sorted(os.listdir(path)):
            child = path / name
            if stat.S_ISDIR(child.lstat().st_mode):
                pending.append(child)
            else:
                files.append(world_entry(child, root))
        require(before == world_entry(path, root, True), 'World directory changed during census')
        require(len(files) <= 1088 and len(directories) <= 2048, 'World metadata exceeds its bounded census')
    require(len({(row['dev'], row['ino']) for row in files}) == len(files), 'World file alias')
    require(all(row['dev'] == str(root.lstat().st_dev) for row in files), 'World file crosses a volume')
    return dict(formatVersion=1, root=str(root), files=sorted(files, key=lambda row: row['path']),
                directories=sorted(directories, key=lambda row: row['path']))


def world_readers(root):
    result = subprocess.run(['/usr/sbin/lsof', '-nP', '-F', 'pn', '+D', str(root)], capture_output=True, text=True, timeout=20)
    require(result.returncode == 1 and not result.stdout.strip() and not result.stderr.strip(), 'World reader/writer or incomplete open-file observation')


def task_world_guard(request):
    for world in request.get('worlds', []):
        if request.get('plan'):
            require(all(not Path(row['target']).is_relative_to(Path(world['root'])) or
                        request['plan']['operation'] == 'retire' and row['guarantee'] == 'meaning'
                        for row in request['plan']['items']), 'Exact world staging is not admitted')
        raw = read_private(world['snapshotFile'], 2097152)
        require('sha256:' + hashlib.sha256(raw).hexdigest() == world['snapshotDigest'], 'World inventory binding changed')
        saved, root = decode(raw), Path(world['root'])
        require(saved['formatVersion'] == 1 and saved['root'] == str(root) and len(saved['files']) <= 1024, 'World inventory identity differs')
        current = world_inventory(root)
        require(saved['directories'] == current['directories'], 'World directory identities changed')
        expected = {row['path']: row for row in saved['files']}
        require(len(expected) == len(saved['files']) and set(world['retired']).issubset(expected), 'Invalid world membership declaration')
        for name in world['retired']:
            del expected[name]
        actual = {row['path']: row for row in current['files']}
        if request.get('plan') and Path(request['journalPath']).exists():
            plan, identity = request['plan'], request['planDigest']
            journal = lifecycle_journal(decode(read_private(request['journalPath'])), plan, identity)
            for index, item in journal['items'].items():
                target = Path(plan['items'][int(index)]['target'])
                if not target.is_relative_to(root):
                    continue
                name = str(target.relative_to(root))
                quarantine = str(Path(item['quarantine']).relative_to(root))
                if item['phase'] in ['quarantined', 'purging', 'complete'] or item['phase'] == 'prepared' and quarantine in actual and name not in actual:
                    expected.pop(name, None)
                    if quarantine in actual:
                        observed = actual.pop(quarantine)
                        original = item.get('quarantined') or plan['items'][int(index)]['before']
                        require(observed['ino'] == original['ino'] and observed['size'] == original['size'], 'Quarantined world identity differs')
        require(expected == actual, 'World file membership or metadata changed')
        world_readers(root)


def read_private(path, maximum=524288):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077,
                'Private custody file is unavailable')
        raw = os.read(fd, maximum + 1)
        require(len(raw) <= maximum, 'Custody file exceeds its bound')
        return raw
    finally:
        os.close(fd)


def local_custody(request, plan):
    require(os.getppid() == request['controllerPid'], 'The owning controller has retired')
    selected = plan['items'][request['index']]
    task_world_guard(request)
    for name in ['source', 'target']:
        if selected.get(name):
            guarded_path(selected[name], plan['roots'], plan['protectedPaths'], request['protectedComponents'], request.get('worlds', []))
    authority = request.get('recoveryAdmission', plan)
    if authority is not plan:
        require(plan['formatVersion'] == 2 and plan['operation'] in ['retire', 'materialize'] and request['formatVersion'] in [3, 4] and
                type(authority['formatVersion']) is int and authority['formatVersion'] == 1 and
                authority['planDigest'] == request['planDigest'] and authority['target'] == plan['target'] and
                authority['manifestDigest'] == plan['manifestDigest'], 'Recovery admission names another original effect')
    for name, expected in [('policyFile', 'policyDigest'), ('custodyFile', 'custodyDigest')]:
        raw = read_private(authority[name])
        require('sha256:' + hashlib.sha256(raw).hexdigest() == authority[expected],
                'Policy or writer custody changed')
    lock = decode(read_private(request['scopeLock']))
    require(lock['pid'] == request['controllerPid'] and lock['operationDigest'] == request['planDigest'],
            'Cooperative capture scope custody changed')
    require(lock['target'] == plan['target'], 'Scope identity changed')
    policy = decode(read_private(authority['policyFile']))
    capacity = policy.get('capacity')
    if capacity is not None:
        require(policy.get('formatVersion') == 2 and set(capacity) == {'minimumFreeBytes', 'maximumScratchBytes'} and
                all(type(value) is int and 0 <= value <= 9007199254740991 for value in capacity.values()),
                'Unsupported operation capacity declaration')
        scratch = selected['before']['size'] if selected.get('source') else 0
        require(scratch <= capacity['maximumScratchBytes'], 'Restoration staging exceeds its declared scratch budget')
        # A clone can become private. Reserve its full logical length rather
        # than assuming APFS sharing or crediting a future retirement.
        for volume in [Path(selected['target']).parent, Path(request['journalPath']).parent]:
            free = os.statvfs(volume)
            require(free.f_bavail * free.f_frsize >= capacity['minimumFreeBytes'] + scratch,
                    'Insufficient free space for the declared reserve and staging')
    require(plan['operation'] in policy.get('effects', ['exact-share']),
            'Operator policy does not admit this capture effect')
    if authority is not plan:
        require('recover' in policy.get('effects', []), 'Operator policy does not admit recovery')


def custody(request, plan, phase=None, proof=None):
    local_custody(request, plan)
    if plan.get('admission'):
        require(request['formatVersion'] in [3, 4], 'Scoped custody requires the owning admission channel')
        message = dict(planDigest=request['planDigest'], index=request['index'])
        if phase is not None:
            message.update(phase=phase, proof=proof)
        message = json.dumps(message).encode() + b'\n'
        require(os.write(3, message) == len(message), 'Admission request was not fully delivered')
        reply = b''
        while not reply.endswith(b'\n') and len(reply) <= 128:
            part = os.read(3, 129 - len(reply))
            require(part, 'Owning admission channel closed')
            reply += part
        require(len(reply) <= 128 and decode(reply) == dict(ok=True), 'Current capture admission refused; preserve the exact journal')
        local_custody(request, plan)


def open_guard(paths):
    result = subprocess.run(['/usr/sbin/lsof', '-nP', '-F', 'pn', '--'] + list(map(str, paths)),
                            capture_output=True, text=True, timeout=20)
    require(result.returncode in [0, 1] and not result.stderr.strip(), 'Open-file observation is incomplete')
    pid = None
    for line in result.stdout.splitlines():
        if line.startswith('p'):
            pid = int(line[1:])
        if line.startswith('n') and pid not in [os.getpid(), os.getppid()]:
            require(False, 'Selected capture is open in another process')


def journal_state(value, plan, identity):
    require(isinstance(value, dict) and {'planDigest', 'items'} <= set(value) and
            set(value) <= {'formatVersion', 'planDigest', 'items'}, 'Unsupported clone journal shape')
    require('formatVersion' not in value or type(value['formatVersion']) is int and value['formatVersion'] == 1,
            'Unsupported clone journal version')
    require(value['planDigest'] == identity and isinstance(value['items'], dict), 'Journal names another exact plan')
    fields = {'dev', 'ino', 'size', 'sha256', 'mode', 'uid', 'gid', 'flags', 'attrs',
              'birth', 'mtime_ns', 'atime_ns', 'ctime_ns', 'allocated'}
    for key, item in value['items'].items():
        require(isinstance(key, str) and key.isascii() and key.isdigit() and
                str(int(key)) == key and 0 <= int(key) < len(plan['items']), 'Invalid clone journal index')
        require(isinstance(item, dict) and {'stage', 'phase'} <= set(item) and
                set(item) <= {'stage', 'phase', 'clone', 'done', 'after'}, 'Unsupported clone item shape')
        phase = item['phase']
        require(phase in ['staging', 'prepared', 'swapped', 'complete'], 'Unsupported clone journal phase')
        expected = Path(plan['items'][int(key)]['target']).with_name('.moment-share-' + identity[7:27] + '-' + key)
        require(item['stage'] == str(expected), 'Clone journal staging identity differs')
        require('done' not in item or type(item['done']) is bool, 'Invalid clone completion flag')
        require((item.get('done') is True) == (phase == 'complete'), 'Clone completion and phase disagree')
        require(phase == 'staging' or 'clone' in item, 'Prepared clone identity is missing')
        require(phase != 'complete' or 'after' in item, 'Completed clone evidence is missing')
        require(phase == 'complete' or 'after' not in item, 'Unsettled clone claims completed evidence')
        for name in ['clone', 'after']:
            if name not in item:
                continue
            observed = item[name]
            require(isinstance(observed, dict) and set(observed) == fields, 'Unsupported clone evidence format')
            require(all(type(observed[field]) is int and 0 <= observed[field] <= 9007199254740991
                        for field in ['size', 'mode', 'uid', 'gid', 'flags', 'allocated']), 'Invalid clone evidence quantity')
            require(all(isinstance(observed[field], str) for field in
                        ['dev', 'ino', 'sha256', 'mtime_ns', 'atime_ns', 'ctime_ns']), 'Invalid clone evidence identity')
            require(isinstance(observed['attrs'], dict) and all(isinstance(k, str) and isinstance(v, str)
                    for k, v in observed['attrs'].items()), 'Invalid clone attribute observations')
            require(isinstance(observed['birth'], list) and len(observed['birth']) == 2 and
                    all(type(n) is int for n in observed['birth']) and 0 <= observed['birth'][1] < 1000000000,
                    'Invalid clone birth-time observation')
    return value


def apply_one(request):
    plan, identity, index = request['plan'], request['planDigest'], request['index']
    require(plan['operation'] == 'exact-share' and 0 <= index < len(plan['items']), 'Invalid clone selection')
    row, maximum = plan['items'][index], request['maximumBytes']
    source, target = Path(row['source']), Path(row['target'])
    journal_path = Path(request['journalPath'])
    state = journal_state(decode(read_private(journal_path)), plan, identity) if journal_path.exists() else dict(formatVersion=1, planDigest=identity, items={})
    key = str(index)
    item = state['items'].get(key)
    if item and item.get('done') is True:
        return item  # Never inspect or replace a later restored path on exact replay.
    require(row['source_before']['dev'] == row['before']['dev'] and
            row['source_before']['ino'] != row['before']['ino'],
            'An independent same-volume survivor is required')
    for path in [source, target]:
        guarded_path(path, plan['roots'], plan['protectedPaths'], request['protectedComponents'], request.get('worlds', []))
    stage = target.with_name('.moment-share-' + identity[7:27] + '-' + key)
    custody(request, plan)
    if not item:
        require(not stage.exists() and not stage.is_symlink(), 'Unexpected clone staging exists')
        require(exact(snapshot(source, maximum), row['source_before']) and
                exact(snapshot(target, maximum), row['before']), 'Source or target changed since preview')
        require(all(row['source_before'][k] == row['before'][k]
                    for k in ['size', 'sha256', 'mode', 'uid', 'gid', 'flags', 'attrs']),
                'Byte or preservation metadata differs')
        open_guard([source, target])
        item = dict(stage=str(stage), phase='staging')
        state['items'][key] = item
        save(journal_path, state)
        sfd, directory = os.open(source, os.O_RDONLY | os.O_NOFOLLOW), strict_parent(target)
        try:
            require(str(os.fstat(sfd).st_ino) == row['source_before']['ino'], 'Source changed before cloning')
            native(LIB.fclonefileat(sfd, directory, os.fsencode(stage.name), 0))
            fd = os.open(stage.name, os.O_RDWR | os.O_NOFOLLOW, dir_fd=directory)
            try:
                birth_set(fd, row['before']['birth'])
                os.utime(fd, ns=(int(row['before']['atime_ns']), int(row['before']['mtime_ns'])))
                os.fsync(fd)
            finally:
                os.close(fd)
            os.fsync(directory)
        finally:
            os.close(sfd)
            os.close(directory)
        clone = snapshot(stage, maximum)
        require(equivalent(clone, row['before']) and clone['ino'] != row['before']['ino'],
                'Clone preservation failed')
        item.update(phase='prepared', clone=clone)
        save(journal_path, state)
    if item['phase'] == 'staging':
        require(request.get('reconcile') is True, 'Incomplete clone preparation; use explicit reconciliation')
        require(exact(snapshot(source, maximum), row['source_before']) and
                exact(snapshot(target, maximum), row['before']), 'Originals changed during interrupted preparation')
        custody(request, plan)
        if not stage.exists() and not stage.is_symlink():
            del state['items'][key]
            save(journal_path, state)
            return apply_one(request)
        candidate = snapshot(stage, maximum)
        require(all(candidate[k] == row['before'][k] for k in
                    ['dev', 'size', 'sha256', 'mode', 'uid', 'gid', 'flags', 'attrs']) and
                candidate['ino'] not in [row['before']['ino'], row['source_before']['ino']],
                'Interrupted staging is not an exact owned candidate; preserve it')
        open_guard([source, target, stage])
        fd = os.open(stage, os.O_RDWR | os.O_NOFOLLOW)
        try:
            require(str(os.fstat(fd).st_ino) == candidate['ino'], 'Staging changed during reconciliation')
            birth_set(fd, row['before']['birth'])
            os.utime(fd, ns=(int(row['before']['atime_ns']), int(row['before']['mtime_ns'])))
            os.fsync(fd)
        finally:
            os.close(fd)
        candidate = snapshot(stage, maximum)
        require(equivalent(candidate, row['before']), 'Reconciled staging metadata differs')
        item.update(phase='prepared', clone=candidate)
        save(journal_path, state)
    current = snapshot(target, maximum)
    if current['ino'] == row['before']['ino']:
        require(exact(current, row['before']) and exact(snapshot(stage, maximum), item['clone']) and
                exact(snapshot(source, maximum), row['source_before']), 'Preview or staging identity changed')
        custody(request, plan)
        open_guard([source, target, stage])
        require(exact(snapshot(target, maximum), row['before']) and
                exact(snapshot(source, maximum), row['source_before']) and
                exact(snapshot(stage, maximum), item['clone']), 'Cutover identities changed during admission')
        directory = strict_parent(target)
        try:
            native(LIB.renameatx_np(directory, os.fsencode(target.name), directory,
                                   os.fsencode(stage.name), 0x2 | 0x10))
            os.fsync(directory)
        finally:
            os.close(directory)
    current = snapshot(target, maximum)
    require(current['ino'] == item['clone']['ino'] and equivalent(current, row['before']),
            'Unexpected replacement; retain both paths')
    item['phase'] = 'swapped'
    save(journal_path, state)
    if stage.exists() or stage.is_symlink():
        old = snapshot(stage, maximum)
        require(old['ino'] == row['before']['ino'] and equivalent(old, row['before']),
                'Moved original differs; preserve it')
        custody(request, plan)
        open_guard([source, target, stage])
        require(exact(snapshot(source, maximum), row['source_before']), 'Survivor changed before original removal')
        remove_exact(stage, old, maximum)
    require(equivalent(snapshot(target, maximum), row['before']) and
            exact(snapshot(source, maximum), row['source_before']), 'Post-cutover evidence differs')
    item.update(done=True, phase='complete', after=snapshot(target, maximum))
    save(journal_path, state)
    return item


def absent(path):
    return not path.exists() and not path.is_symlink()


def move_exclusive(source, target):
    require(source.parent == target.parent, 'Cutover requires one qualified directory')
    directory = strict_parent(target)
    try:
        # Darwin sys/stdio.h: RENAME_EXCL | RENAME_NOFOLLOW_ANY. Never overwrite.
        native(LIB.renameatx_np(directory, os.fsencode(source.name), directory,
                               os.fsencode(target.name), 0x4 | 0x10))
        os.fsync(directory)
    finally:
        os.close(directory)


def remove_exact(path, expected, maximum):
    current = snapshot(path, maximum)
    require(exact(current, expected), 'Owned staging identity changed; preserve it')
    open_guard([path])
    directory = strict_parent(path)
    try:
        check = os.stat(path.name, dir_fd=directory, follow_symlinks=False)
        require(str(check.st_ino) == expected['ino'] and str(check.st_ctime_ns) == expected['ctime_ns'],
                'Owned staging changed before removal')
        os.unlink(path.name, dir_fd=directory)
        os.fsync(directory)
    finally:
        os.close(directory)


def restored_clone(source, stage, before, source_before, maximum, reconcile):
    require(exact(snapshot(source, maximum), source_before), 'Retained recovery input changed')
    if absent(stage):
        sfd, directory = os.open(source, os.O_RDONLY | os.O_NOFOLLOW), strict_parent(stage)
        try:
            require(str(os.fstat(sfd).st_ino) == source_before['ino'], 'Recovery input changed before cloning')
            native(LIB.fclonefileat(sfd, directory, os.fsencode(stage.name), 0))
            os.fsync(directory)
        finally:
            os.close(sfd)
            os.close(directory)
    else:
        require(reconcile, 'Interrupted restoration staging requires exact reconciliation')
    observed = snapshot(stage, maximum)
    require(all(observed[k] == before[k] for k in ['dev', 'size', 'sha256', 'mode', 'uid', 'gid', 'flags', 'attrs'])
            and observed['ino'] not in [source_before['ino'], before['ino']],
            'Restoration staging differs; preserve it')
    fd = os.open(stage, os.O_RDWR | os.O_NOFOLLOW)
    try:
        require(str(os.fstat(fd).st_ino) == observed['ino'], 'Restoration staging changed')
        birth_set(fd, before['birth'])
        os.utime(fd, ns=(int(before['atime_ns']), int(before['mtime_ns'])))
        os.fsync(fd)
    finally:
        os.close(fd)
    restored = snapshot(stage, maximum)
    require(equivalent(restored, before) and exact(snapshot(source, maximum), source_before),
            'Restored bytes or qualified metadata differ')
    return dict(source=source_before, restored=restored)


def lifecycle_journal(value, plan, identity):
    require(isinstance(value, dict) and set(value) == {'formatVersion', 'planDigest', 'items'}
            and type(value['formatVersion']) is int and value['formatVersion'] == 2
            and value['planDigest'] == identity and isinstance(value['items'], dict),
            'Unsupported lifecycle journal identity/version')
    for key, item in value['items'].items():
        require(isinstance(key, str) and key.isascii() and key.isdigit() and
                str(int(key)) == key and 0 <= int(key) < len(plan['items']), 'Invalid lifecycle journal index')
        require(isinstance(item, dict) and {'phase', 'stage', 'quarantine', 'proof'} <= set(item)
                and set(item) <= {'phase', 'stage', 'quarantine', 'proof', 'quarantined', 'after', 'rawAbsenceObserved'},
                'Unsupported lifecycle journal item')
        require(item['phase'] in ['preparing', 'prepared', 'quarantined', 'purging', 'complete'],
                'Unsupported lifecycle journal phase; preserve it')
        target = Path(plan['items'][int(key)]['target'])
        stem = '.moment-lifecycle-' + identity[7:27] + '-' + key
        require(item['stage'] == str(target.with_name(stem + '.restore')) and
                item['quarantine'] == str(target.with_name(stem + '.original')),
                'Lifecycle journal paths differ')
        proof = item['proof']
        require(proof is None or isinstance(proof, dict) and set(proof) == {'source', 'restored'}
                and isinstance(proof['source'], dict) and isinstance(proof['restored'], dict),
                'Unsupported restoration evidence')
        require(item['phase'] == 'preparing' or plan['items'][int(key)]['guarantee'] != 'exact' or proof is not None,
                'Qualified restoration evidence is missing')
        require(item['phase'] not in ['quarantined', 'purging'] or 'quarantined' in item,
                'Moved original identity is missing')
        require('rawAbsenceObserved' not in item or item['rawAbsenceObserved'] is True,
                'Invalid absence evidence')
        if item['phase'] == 'complete':
            require(('after' in item) if plan['operation'] == 'materialize' else item.get('rawAbsenceObserved') is True,
                    'Completed lifecycle observation is missing')
    return value


def lifecycle_one(request):
    plan, identity, index = request['plan'], request['planDigest'], request['index']
    require(plan['formatVersion'] == 2 and plan.get('admission') and request['formatVersion'] in [3, 4]
            and plan['operation'] in ['retire', 'materialize'] and 0 <= index < len(plan['items']),
            'Lifecycle effects require a scoped version 2 plan')
    row, maximum = plan['items'][index], request['maximumBytes']
    require(row['guarantee'] in ['exact', 'meaning'] and
            (plan['operation'] != 'materialize' or row['guarantee'] == 'exact'), 'Unsupported preservation effect')
    target = Path(row['target'])
    source = Path(row['source']) if row.get('source') else None
    if source:
        require(source != target and row['sourceId'] not in [item['targetId'] for item in plan['items']],
                'Recovery source is also selected for removal')
    require((row['guarantee'] == 'exact') == (source is not None), 'Exact recovery source is required')
    journal_path = Path(request['journalPath'])
    state = lifecycle_journal(decode(read_private(journal_path)), plan, identity) if journal_path.exists() else dict(formatVersion=2, planDigest=identity, items={})
    key, stem = str(index), '.moment-lifecycle-' + identity[7:27] + '-' + str(index)
    stage, quarantine = target.with_name(stem + '.restore'), target.with_name(stem + '.original')
    item = state['items'].get(key)
    if item and item['phase'] == 'complete':
        return item  # Historical replay cannot touch a later replacement.
    if source and plan['operation'] == 'retire':
        require(row['source_before']['dev'] == row['before']['dev'] and
                row['source_before']['ino'] != row['before']['ino'],
                'An independent same-volume recovery source is required')
    guarded_path(target, plan['roots'], plan['protectedPaths'], request['protectedComponents'], request.get('worlds', []))
    if source:
        guarded_path(source, plan['roots'], plan['protectedPaths'], request['protectedComponents'], request.get('worlds', []))
    custody(request, plan, 'preflight', None)
    if item is None:
        require(absent(stage) and absent(quarantine), 'Unowned lifecycle staging exists')
        if plan['operation'] == 'retire':
            require(exact(snapshot(target, maximum), row['before']), 'Retirement input changed')
        else:
            require(absent(target), 'Materialization destination exists; preserve it')
        open_guard(([target] if plan['operation'] == 'retire' else []) + ([source] if source else []))
        item = dict(phase='preparing', stage=str(stage), quarantine=str(quarantine), proof=None)
        state['items'][key] = item
        save(journal_path, state)
    if item['phase'] == 'preparing':
        if source:
            item['proof'] = restored_clone(source, stage, row['before'], row['source_before'], maximum,
                                            request.get('reconcile') is True)
        item['phase'] = 'prepared'
        save(journal_path, state)
    if plan['operation'] == 'materialize':
        proof = item['proof']
        if not absent(stage):
            require(exact(snapshot(stage, maximum), proof['restored']), 'Prepared restoration changed')
            custody(request, plan, 'prepared', proof)
            require(exact(snapshot(source, maximum), row['source_before']), 'Retained source changed before materialization')
            require(exact(snapshot(stage, maximum), proof['restored']), 'Restoration staging changed during admission')
            open_guard([source, stage])
            move_exclusive(stage, target)
        after = snapshot(target, maximum)
        require(after['ino'] == proof['restored']['ino'] and equivalent(after, proof['restored']),
                'Materialization destination is not the admitted restoration')
        custody(request, plan, 'materialized', proof)
        item.update(phase='complete', after=after)
        save(journal_path, state)
        return item
    if item['phase'] == 'prepared':
        custody(request, plan, 'prepared', item['proof'])
        if source:
            require(exact(snapshot(source, maximum), row['source_before']) and
                    equivalent(item['proof']['restored'], row['before']), 'Recovery proof no longer applies')
            if not absent(stage):
                remove_exact(stage, item['proof']['restored'], maximum)
        if not absent(target):
            require(exact(snapshot(target, maximum), row['before']), 'Retirement input changed before cutover')
            custody(request, plan, 'prepared', item['proof'])
            open_guard([target] + ([source] if source else []))
            require(exact(snapshot(target, maximum), row['before']) and
                    (source is None or exact(snapshot(source, maximum), row['source_before'])),
                    'Retirement identities changed during admission')
            move_exclusive(target, quarantine)
        else:
            require(request.get('reconcile') is True and not absent(quarantine),
                    'Moved original is not established; preserve recovery state')
        moved = snapshot(quarantine, maximum)
        require(moved['ino'] == row['before']['ino'] and equivalent(moved, row['before']),
                'Moved original differs; preserve it')
        item.update(phase='quarantined', quarantined=moved)
        save(journal_path, state)
    require(absent(target), 'A newer destination exists; retain it and the original quarantine')
    if item['phase'] == 'quarantined':
        custody(request, plan, 'quarantined', item['proof'])
        require(absent(target), 'A newer destination exists; retain it and the original quarantine')
        require(exact(snapshot(quarantine, maximum), item['quarantined']), 'Original quarantine changed')
        item['phase'] = 'purging'
        save(journal_path, state)
    if not absent(quarantine):
        custody(request, plan, 'purging', item['proof'])
        require(absent(target), 'A newer destination exists; retain it and the original quarantine')
        if source:
            require(exact(snapshot(source, maximum), row['source_before']), 'Recovery input changed before original removal')
        remove_exact(quarantine, item['quarantined'], maximum)
    require(absent(target) and absent(quarantine) and absent(stage), 'Lifecycle paths remain unsettled')
    if source:
        require(exact(snapshot(source, maximum), row['source_before']), 'Recovery input changed before final absence verification')
    item.update(phase='complete', rawAbsenceObserved=True)
    save(journal_path, state)
    return item


def main():
    try:
        raw = sys.stdin.buffer.read(524289)
        require(len(raw) <= 524288, 'Native capture request exceeds512KiB')
        request = decode(raw)
        require(type(request['formatVersion']) is int and request['formatVersion'] in [2, 3, 4], 'Unsupported native capture protocol')
        components = request.get('protectedComponents')
        require(isinstance(components, list) and 1 <= len(components) <= 64 and
                all(isinstance(part, str) and 0 < len(part) <= 128 and part == part.lower() and
                    '/' not in part and '\\' not in part for part in components), 'Unsupported protection projection')
        require(not request.get('worlds') or request['formatVersion'] == 4, 'World projection needs native protocol4')
        if sys.argv[1] == 'inspect-world':
            require(request['formatVersion'] == 4 and len(request['paths']) == 1 and not request.get('worlds'), 'Select one world metadata census')
            path = Path(request['paths'][0])
            require(any(path.is_relative_to(Path(root)) and path != Path(root) for root in request['roots']) and not any(path == Path(name) or path.is_relative_to(Path(name)) for name in request['protectedPaths']), 'World census outside selected roots or excluded')
            world_readers(path)
            result = world_inventory(path)
            require(len(result['files']) <= 1024, 'World exceeds1024 declared files')
        elif sys.argv[1] == 'inspect':
            task_world_guard(request)
            require(len(request['paths']) <= 128, 'Too many paths')
            result = []
            for path in request['paths']:
                guarded_path(path, request['roots'], request['protectedPaths'], components, request.get('worlds', []))
                result.append(snapshot(path, request['maximumBytes']))
        elif sys.argv[1] == 'apply-one':
            require((request['formatVersion'] in [3, 4]) == bool(request['plan'].get('admission')), 'Native admission protocol and selected plan disagree')
            result = apply_one(request)
        elif sys.argv[1] == 'lifecycle-one':
            result = lifecycle_one(request)
        else:
            raise RuntimeError('Unsupported capture adapter operation')
        print(json.dumps(dict(ok=True, value=result)))
    except Exception as error:
        print(json.dumps(dict(ok=False, error=dict(code='CAPABILITY_UNAVAILABLE',
                         message=str(error), retry='reconcile'))))
        sys.exit(1)


if __name__ == '__main__':
    main()
