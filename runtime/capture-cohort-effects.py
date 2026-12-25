"""Persistent native executor, loaded only from the installed source closure.

The shared cohort codec supplies the names in this module. Each durable intent
precedes its physical effect. Chunk admission is cooperative and bounded; it
does not lock out unrelated host processes or promise power-loss atomicity.
"""
import subprocess
import selectors
import signal
import errno
from urllib.parse import quote

ACTIVE_SYNCS = None
READER_CENSUSES = 0
CANCELLED = False
PRIVATE_CACHE = {}


class CohortCancelled(Exception):
    pass


class CohortYielded(Exception):
    pass


def cancel_cohort(_signal, _frame):
    global CANCELLED
    CANCELLED = True


class DirectorySyncs:
    def __init__(self):
        self.fds = {}

    def add(self, fd):
        info = os.fstat(fd)
        key = (info.st_dev, info.st_ino)
        if key not in self.fds:
            if len(self.fds) == 128:
                self.flush()  # Durable subgroups retain the same bounded logical chunk.
            self.fds[key] = os.dup(fd)

    def flush(self):
        try:
            for fd in self.fds.values():
                os.fsync(fd)
        finally:
            self.close()

    def close(self):
        for fd in self.fds.values():
            os.close(fd)
        self.fds.clear()


def sync_directory(fd):
    if ACTIVE_SYNCS is None:
        os.fsync(fd)
    else:
        ACTIVE_SYNCS.add(fd)


def private_observation(path, maximum=262144):
    parent = strict_parent(path)
    fd = os.open(Path(path).name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
    os.close(parent)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and
                not info.st_mode & 0o077 and info.st_nlink == 1, 'Private operation control differs')
        require(info.st_size <= maximum, 'Private operation control exceeds bound')
        version = dict(**identity(info), **{key: value for key, value in structural(info).items() if key not in ['dev', 'ino']})
        cached = PRIVATE_CACHE.get(path)
        if cached and cached['version'] == version:
            require(identity(os.stat(path, follow_symlinks=False)) == identity(info), 'Private control path changed during scoped reuse')
            return cached
        raw = os.read(fd, maximum + 1)
        require(len(raw) <= maximum, 'Private operation control exceeds bound')
        require(identity(os.fstat(fd)) == identity(info) and identity(os.stat(path, follow_symlinks=False)) == identity(info), 'Private operation control changed during observation')
        observed = dict(version=version, raw=raw, digest='sha256:' + hashlib.sha256(raw).hexdigest(), value=decode(raw))
        if len(PRIVATE_CACHE) >= 4:
            del PRIVATE_CACHE[next(iter(PRIVATE_CACHE))]
        PRIVATE_CACHE[path] = observed
        return observed
    finally:
        os.close(fd)


def file_same(observed, expected, moved=False):
    fields = ['dev', 'ino', 'size', 'mode', 'uid', 'gid', 'flags', 'attrs', 'birth', 'mtime_ns']
    if expected.get('sha256'):
        fields.append('sha256')
    if not moved:
        fields.append('ctime_ns')
    return all(observed.get(key) == expected.get(key) for key in fields)


def absent(path):
    try:
        parent = strict_parent(path)
    except FileNotFoundError:
        return True
    try:
        try:
            os.stat(Path(path).name, dir_fd=parent, follow_symlinks=False)
            return False
        except FileNotFoundError:
            return True
    finally:
        os.close(parent)


def move_exclusive(source, destination):
    require(LIB is not None, 'Cohort native effects currently require qualified Darwin APIs')
    old, new = strict_parent(source), strict_parent(destination)
    try:
        require(LIB.renameatx_np(old, os.fsencode(Path(source).name), new,
                                os.fsencode(Path(destination).name), 4) == 0,
                'Exclusive cohort cutover refused')  # RENAME_EXCL, never replace newer bytes.
        sync_directory(old)
        sync_directory(new)
    finally:
        os.close(old)
        os.close(new)


def unlink_exact(path, expected, budget, moved=False):
    observed = file_snapshot(path, bool(expected.get('sha256')), budget)
    require(file_same(observed, expected, moved), 'Member identity changed before unlink')
    parent = strict_parent(path)
    try:
        at = os.stat(Path(path).name, dir_fd=parent, follow_symlinks=False)
        require(str(at.st_dev) == observed['dev'] and str(at.st_ino) == observed['ino'] and
                str(at.st_ctime_ns) == observed['ctime_ns'], 'Member changed at unlink boundary')
        os.unlink(Path(path).name, dir_fd=parent)
        sync_directory(parent)
    finally:
        os.close(parent)


def reader_guard(members, directories=(), index=None):
    global READER_CENSUSES
    """One bounded native FD census per chunk, including physical alias matches."""
    identities = {(row['before']['dev'], row['before']['ino']) for row in members}
    identities.update((row['source']['before']['dev'], row['source']['before']['ino']) for row in members if row.get('source'))
    paths = {row['path'] for row in members}
    paths.update(row.get('source', {}).get('path') for row in members if row.get('source'))
    prefixes = list(directories)
    child = subprocess.Popen(['/usr/sbin/lsof', '-nP', '-FpfDin', '-u', str(os.getuid())],
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    READER_CENSUSES += 1
    pid, dev, ino, name = None, None, None, None

    def check():
        if pid in [os.getpid(), os.getppid()] or pid is None:
            return
        indexed = index and dev and ino and (index.execute('SELECT 1 FROM members WHERE dev=? AND ino=?', (dev, ino)).fetchone() or index.execute('SELECT 1 FROM directories WHERE dev=? AND ino=?', (dev, ino)).fetchone())
        require(not (indexed or (dev, ino) in identities or name in paths or
                     name and any(name == path or name.startswith(path + '/') for path in prefixes)),
                'A live reader PID ' + str(pid) + ' holds a selected member, alias, counterpart or scope' +
                (': ' + name if name in paths or name and any(name == path or name.startswith(path + '/') for path in prefixes) else ' (physical identity ' + str(dev) + ':' + str(ino) + ')'))

    def observe(line):
        nonlocal pid, dev, ino, name
        field, value = line[0], line[1:]
        if field == 'p':
            check()
            pid, dev, ino, name = int(value), None, None, None
        elif field == 'f':
            check()
            dev, ino, name = None, None, None
        elif field == 'D':
            dev = str(int(value, 16))
        elif field == 'i':
            ino = value
        elif field == 'n':
            name = value
    # Two pipes only. Poll needs no separate kernel queue descriptor.
    selector = None
    try:
        selector = selectors.PollSelector()
        selector.register(child.stdout, selectors.EVENT_READ, 'output')
        selector.register(child.stderr, selectors.EVENT_READ, 'error')
        deadline, total, pending, errors = time.monotonic() + 10, 0, b'', b''
        while selector.get_map():
            require(time.monotonic() < deadline, 'Reader census exceeded ten seconds')
            for key, _ in selector.select(0.05):
                block = os.read(key.fileobj.fileno(), 65536)
                if not block:
                    selector.unregister(key.fileobj)
                    continue
                total += len(block)
                require(total <= 16777216, 'Reader census exceeds16MiB')
                if key.data == 'error':
                    errors += block
                    require(len(errors) <= 8192, 'Reader census diagnostics exceed bound')
                    continue
                pending += block
                while b'\n' in pending:
                    line, pending = pending.split(b'\n', 1)
                    if line:
                        observe(line.decode('utf-8', 'strict'))
                require(len(pending) <= 8192, 'Reader census row exceeds8KiB')
        require(not pending and not errors and child.wait(timeout=1) in [0, 1], 'Reader census is incomplete')
        check()
    finally:
        if selector is not None:
            selector.close()
        if child.poll() is None:
            child.kill()
        child.wait()
        child.stdout.close()
        child.stderr.close()


def open_index(snapshot):
    path = snapshot['index']['path']
    parent = strict_parent(path)
    fd = os.open(Path(path).name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
    os.close(parent)
    try:
        info = os.fstat(fd)
        require(identity(info) == snapshot['index']['identity'] and stat.S_ISREG(info.st_mode) and
                info.st_uid == os.getuid() and info.st_nlink == 1 and not info.st_mode & 0o222,
                'Immutable cohort index identity differs')
        sha = hashlib.sha256()
        while True:
            block = os.read(fd, 1048576)
            if not block:
                break
            sha.update(block)
        require('sha256:' + sha.hexdigest() == snapshot['index']['digest'], 'Immutable membership bytes differ')
        db = sqlite3.connect('file:' + quote(str(Path(path)), safe='/') + '?mode=ro&immutable=1', uri=True)
        db.execute('PRAGMA trusted_schema=OFF')
        require(identity(os.stat(path, follow_symlinks=False)) == identity(info), 'Index path changed at open')
        summary = decode(db.execute('SELECT value FROM info WHERE key=?', ('summary',)).fetchone()[0])
        require(all(snapshot.get(key) == value for key, value in summary.items() if key not in ['limitations']) and
                snapshot['limitations'][:len(summary['limitations'])] == summary['limitations'] and
                summary['coverage'] == 'complete',
                'Incomplete or different immutable membership')
        count, first, last = db.execute('SELECT count(*),min(position),max(position) FROM members').fetchone()
        require(count == snapshot['files'] and (count == 0 or first == 0 and last == count - 1),
                'Immutable membership has missing, extra or noncontiguous positions')
        return db, fd
    except BaseException:
        os.close(fd)
        raise


def clone_proof(source, destination, expected, source_before, budget):
    require(LIB is not None, 'Independent exact restoration needs the qualified clone port')
    current = file_snapshot(source, True, budget)
    require(file_same(current, source_before), 'Exact source changed')
    budget.clone(expected['size'], destination)
    parent = strict_parent(source)
    fd = os.open(Path(source).name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
    os.close(parent)
    out = strict_parent(destination)
    try:
        require(LIB.fclonefileat(fd, out, os.fsencode(Path(destination).name), 0) == 0,
                'Independent clone preparation refused')
        created = os.open(Path(destination).name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=out)
        try:
            attr, stamp = Attr(5, 0, 0x200, 0, 0, 0, 0), TS(*expected['birth'])
            require(LIB.fsetattrlist(created, C.byref(attr), C.byref(stamp), C.sizeof(stamp), 0) == 0,
                    'Exact birth-time preservation refused')
            os.utime(created, ns=(int(expected['atime_ns']), int(expected['mtime_ns'])))
            os.fsync(created)
        finally:
            os.close(created)
        os.fsync(out)
    finally:
        os.close(out)
        os.close(fd)
    restored = file_snapshot(destination, True, budget)
    require(all(restored.get(key) == expected.get(key) for key in
                ['dev', 'size', 'sha256', 'mode', 'uid', 'gid', 'flags', 'attrs', 'birth', 'mtime_ns']) and
            restored['ino'] not in [expected['ino'], source_before['ino']], 'Independent exact restoration differs')
    require(file_same(file_snapshot(source, True, budget), source_before), 'Exact source changed during proof')
    return restored


def recovered_clone(path, row, budget):
    """Reconcile a clone created after its durable named intent but before its reply.

    This establishes an independent exact copy, not the original inode. A partial
    clone or unrelated replacement is retained and reported for operator review.
    """
    observed = file_snapshot(path, True, budget)
    expected = row['before']
    require(all(observed.get(key) == expected.get(key) for key in
                ['dev', 'size', 'mode', 'uid', 'gid', 'flags', 'attrs', 'birth', 'mtime_ns', 'sha256']) and
            observed['ino'] not in [expected['ino'], row['source']['before']['ino']],
            'Interrupted restoration is not a complete independent exact copy')
    require(file_same(file_snapshot(row['source']['path'], True, budget), row['source']['before']),
            'Retained exact source changed during restoration recovery')
    return observed


def local_admission(request, budget):
    if CANCELLED:
        raise CohortCancelled('Foreground cancellation requested; retain performed work and unsettled original intents')
    require(os.getppid() == request['controllerPid'], 'Owning cohort controller has retired')
    policy_observed = private_observation(request['policyFile'])
    custody_observed = private_observation(request['custodyFile'])
    require(policy_observed['digest'] == request['policyDigest'] and custody_observed['digest'] == request['custodyDigest'], 'Cohort policy or custody changed')
    custody = custody_observed['value']
    require(custody['confirmed'] and not custody['unknownWriters'], 'Cohort custody is no longer complete')
    os.kill(custody['ownerPid'], 0)
    lock = private_observation(request['scopeLock'], 8192)['value']
    require(lock['pid'] == request['controllerPid'] and lock['operationDigest'] == request['planDigest'] and
            lock['target'] == request['plan']['target'], 'Original cohort scope custody differs')
    policy = policy_observed['value']
    require(policy.get('admittedSnapshotDigest') == request['plan']['snapshot']['snapshotDigest'],
            'Current operator admission does not name the original membership snapshot')
    require(policy['enabled'] and request['plan']['operation'] in policy['effects'], 'Cohort effect is not currently admitted')
    if request['reconcile']:
        require('recover' in policy['effects'], 'Recovery lacks fresh explicit admission')
    budget.check()
    volume = os.statvfs(Path(request['statePath']).parent)
    require(volume.f_bavail * volume.f_frsize >= policy['limits']['minimumFreeBytes'], 'Cohort reserve exhausted')


def boundary(request, cursor, phase, budget, metrics):
    local_admission(request, budget)
    own, children = resource.getrusage(resource.RUSAGE_SELF), resource.getrusage(resource.RUSAGE_CHILDREN)
    metrics['peakRssBytes'] = max(metrics['peakRssBytes'], own.ru_maxrss + children.ru_maxrss)
    base = getattr(budget, 'previous_metrics', {})
    metrics.update(elapsedMillis=base.get('elapsedMillis', 0) + round((time.monotonic() - budget.start) * 1000),
                   cpuMillis=base.get('cpuMillis', 0) + round((own.ru_utime + own.ru_stime + children.ru_utime + children.ru_stime - budget.start_cpu) * 1000),
                   readBytes=base.get('readBytes', 0) + budget.read_bytes,
                   writeBytes=base.get('writeBytes', 0) + budget.write_bytes,
                   readerCensuses=base.get('readerCensuses', 0) + READER_CENSUSES,
                   peakScratchBytes=max(base.get('peakScratchBytes', 0), budget.peak_scratch))
    budget.pressure = host_pressure()
    metrics['pressure'] = budget.pressure
    if budget.pressure == 'critical':
        raise CohortYielded('Host memory pressure is critical at the next native boundary')
    print(canonical(dict(admit=dict(planDigest=request['planDigest'], snapshotDigest=request['plan']['snapshot']['snapshotDigest'],
                                   cursor=cursor, phase=phase, metrics=metrics))), flush=True)
    raw = sys.stdin.buffer.readline(8193)
    require(len(raw) <= 8192 and raw.endswith(b'\n'), 'Cohort admission reply incomplete')
    reply = decode(raw)
    if reply.get('cancelled'):
        raise CohortCancelled('Foreground cancellation requested at the next native boundary')
    require(reply.get('ok') is True and reply['planDigest'] == request['planDigest'] and
            reply['snapshotDigest'] == request['plan']['snapshot']['snapshotDigest'] and reply['cursor'] == cursor,
            'Current cohort admission refused')
    local_admission(request, budget)
    return reply


def validate_keepers(index, budget, full=False):
    for path, body in index.execute('SELECT path,body FROM keepers'):
        expected = decode(body)
        observed = keeper_snapshot(path, budget, hash_body=full)
        require(observed['identity'] == expected['identity'] and (not full or observed['digest'] == expected['digest']),
                'Retained keeper changed; preserve its current bytes and the original operation evidence: ' + path)
    for path, body in index.execute('SELECT path,body FROM protected'):
        require(protected_snapshot(path) == decode(body), 'Protected path identity changed during cohort work: ' + path)


def member_guard(row, snapshot):
    root = next((root for root in snapshot['roots'] if root['id'] == row['rootId']), None)
    require(root is not None, 'Member names an unknown selected root')
    path, base = Path(row['path']), Path(root['path'])
    require(path.is_absolute() and '..' not in path.parts and path != base and path.is_relative_to(base),
            'Indexed member is outside its explicitly selected root')
    relative = str(path.relative_to(base))
    require(row['id'] == root['id'] + ':' + relative and row['guarantee'] == root['guarantee'] and
            row['kind'] == ('world' if root['kind'] == 'task-world' else 'cache'),
            'Indexed member identity or preservation sort differs from its root')
    if row['guarantee'] == 'exact':
        require(root.get('sourceRoot') and row.get('source') and
                row['source']['path'] == str(Path(root['sourceRoot']) / relative),
                'Exact counterpart is outside its independently admitted source root')
    else:
        require(not row.get('source'), 'Meaning-only membership cannot import an unrelated source read')
    return root


def guard_member_parents(index, row, snapshot, scopes):
    root = next(root for root in snapshot['roots'] if root['id'] == row['rootId'])
    current = Path(row['path']).parent
    while True:
        saved = index.execute('SELECT body FROM directories WHERE path=? AND root_id=?', (str(current), root['id'])).fetchone()
        require(saved is not None, 'Original member parent is absent from the admitted directory inventory')
        expected = decode(saved[0])
        actual = str(Path(scopes[root['id']]) / current.relative_to(root['path'])) if root['id'] in scopes else str(current)
        parent = strict_parent(actual)
        fd = os.open(Path(actual).name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
        os.close(parent)
        try:
            observed = structural(os.fstat(fd))
            require(all(observed[key] == expected[key] for key in observed) and security(fd) == expected.get('attrs', {}), 'Original member parent identity or security changed')
        finally:
            os.close(fd)
        if str(current) == root['path']:
            break
        current = current.parent


def validate_item(item, row, snapshot, scopes, plan_id):
    root = next(root for root in snapshot['roots'] if root['id'] == row['rootId'])
    whole = row['rootId'] in scopes
    expected = str(Path(scopes[row['rootId']]) / Path(row['path']).relative_to(root['path'])) if whole else str(Path(row['path']).with_name('.moment-cohort-' + plan_id + '-' + str(row['position'])))
    require(item['stage'] == expected and item['proof'] == expected + '.proof' and item['wholeScope'] == whole,
            'Retained native intent names a path outside its original deterministic selection')
    if item.get('quarantined'):
        require(file_same(item['quarantined'], row['before'], moved=True), 'Retained quarantine does not describe the original admitted inode')
    if item.get('restored'):
        before, restored = row['before'], item['restored']
        require(row['guarantee'] == 'exact' and row.get('source') and all(restored.get(key) == before.get(key) for key in ['dev', 'size', 'mode', 'uid', 'gid', 'flags', 'attrs', 'birth', 'mtime_ns', 'sha256']) and restored['ino'] not in [before['ino'], row['source']['before']['ino']], 'Retained restoration is not a complete independent exact copy')


def record_event(db, phase, cursor, details=None):
    body = canonical(dict(phase=phase, cursor=cursor, **(details or {})))
    require(len(body.encode()) <= 8192, 'Native event exceeds the bounded journal row')
    db.execute('INSERT INTO events(body) VALUES(?)', (body,))


def validate_scope(index, root, budget):
    """Complete name/identity membership, without body reads or a resident tree."""
    for (body,) in index.execute('SELECT body FROM directories WHERE root_id=? ORDER BY position', (root['id'],)):
        budget.check()
        row = decode(body)
        directory = strict_parent(row['path'])
        fd = os.open(Path(row['path']).name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
        os.close(directory)
        try:
            current = os.fstat(fd)
            require(identity(current) == {key: row[key] for key in ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs']} and
                    all(structural(current)[key] == row[key] for key in structural(current)),
                    'Whole-scope directory membership changed')
            require(security(fd) == row['attrs'], 'Whole-scope directory security changed')
            with os.scandir(fd) as entries:
                for entry in entries:
                    path = str(Path(row['path']) / entry.name)
                    require(index.execute('SELECT 1 FROM members WHERE root_id=? AND path=?', (root['id'], path)).fetchone() or
                            index.execute('SELECT 1 FROM directories WHERE root_id=? AND path=?', (root['id'], path)).fetchone(),
                            'Whole-scope cutover found an unlisted member')
        finally:
            os.close(fd)
    for (body,) in index.execute('SELECT body FROM members WHERE root_id=? ORDER BY position', (root['id'],)):
        row = decode(body)
        member_guard(row, {'roots': [root]})
        require(row['guarantee'] == 'meaning' and file_same(file_snapshot(row['path'], False, budget), row['before']),
                'Whole-scope member changed or promises exact recovery')


def prepare_scopes(request, index, db, budget, state):
    result = {}
    for root in request['plan']['snapshot']['roots']:
        if root.get('cutover') != 'scope':
            continue
        require(root['scopeEligible'], 'Mixed or excluded roots cannot use whole-scope cutover')
        token = hashlib.sha256(root['id'].encode()).hexdigest()[:24]
        private = str(Path(root['path']).with_name('.moment-cohort-' + request['plan']['id'] + '-' + token))
        stage = str(Path(private) / 'scope')
        saved = db.execute('SELECT phase,body FROM roots WHERE id=?', (root['id'],)).fetchone()
        if not saved:
            require(not Path(private).exists(), 'Unowned whole-scope quarantine exists')
            validate_scope(index, root, budget)
            boundary(request, state['cursor'], 'scope', budget, state['metrics'])
            item = dict(root=root['path'], private=private, stage=stage)
            db.execute('INSERT INTO roots VALUES(?,?,?)', (root['id'], 'preparing', canonical(item)))
            record_event(db, 'scope-intent', state['cursor'], dict(rootId=root['id']))
            db.commit()
        else:
            require(request['reconcile'], 'Existing whole-scope work requires explicit recovery')
            item = decode(saved[1])
            require(item['root'] == root['path'] and item['private'] == private and item['stage'] == stage,
                    'Whole-scope recovery paths differ from original selection')
        if saved and saved[0] == 'complete':
            result[root['id']] = stage
            continue
        if saved and saved[0] == 'closing' and absent(private):
            require(request['reconcile'] and absent(root['path']), 'Closed quarantine has an unexpected replacement')
            db.execute('UPDATE roots SET phase=? WHERE id=?', ('complete', root['id']))
            db.commit()
            result[root['id']] = stage
            continue
        if not Path(private).exists():
            parent = strict_parent(private)
            try:
                os.mkdir(Path(private).name, 0o700, dir_fd=parent)
                os.fsync(parent)
            finally:
                os.close(parent)
        private_stat = os.stat(private, follow_symlinks=False)
        require(stat.S_ISDIR(private_stat.st_mode) and private_stat.st_uid == os.getuid() and
                stat.S_IMODE(private_stat.st_mode) == 0o700, 'Quarantine is not a private owned literal directory')
        if item.get('privateIdentity'):
            require(structural(private_stat) == item['privateIdentity'], 'Private quarantine identity changed')
        else:
            with os.scandir(private) as entries:
                require(next(entries, None) is None, 'Unknown contents in interrupted private-quarantine creation')
            item['privateIdentity'] = structural(private_stat)
            db.execute('UPDATE roots SET body=? WHERE id=?', (canonical(item), root['id']))
            db.commit()
        if not absent(root['path']):
            require(absent(stage), 'Both current root and prior quarantine exist; preserve both')
            validate_scope(index, root, budget)
            validate_keepers(index, budget)
            reader_guard([], [root['path']], index)
            local_admission(request, budget)
            move_exclusive(root['path'], stage)
        else:
            if absent(stage) and request['reconcile'] and saved and saved[0] == 'quarantined':
                removed_root = index.execute('SELECT position FROM directories WHERE path=?', (root['path'],)).fetchone()
                root_positions = index.execute('SELECT min(position),max(position),count(*) FROM members WHERE root_id=?', (root['id'],)).fetchone()
                confirmed = db.execute('SELECT count(*) FROM items WHERE phase=? AND position BETWEEN ? AND ?', ('complete', root_positions[0] or 0, root_positions[1] or 0)).fetchone()[0] if root_positions[2] else 0
                require(confirmed == root_positions[2] and removed_root and db.execute('SELECT 1 FROM removed_directories WHERE position=?', removed_root).fetchone(), 'Scope absent without settled members and original directory-removal intent')
                result[root['id']] = stage
                continue
            require(request['reconcile'] and not absent(stage), 'Whole scope disappeared without its exact quarantine')
        moved = os.stat(stage, follow_symlinks=False)
        require(str(moved.st_dev) == root['identity']['dev'] and str(moved.st_ino) == root['identity']['ino'],
                'Whole-scope quarantine identity differs')
        db.execute('UPDATE roots SET phase=?,body=? WHERE id=?', ('quarantined', canonical(item), root['id']))
        record_event(db, 'scope-quarantined', state['cursor'], dict(rootId=root['id']))
        db.commit()
        result[root['id']] = stage
    return result


def remove_scope_directories(request, index, db, scopes, budget, metrics):
    for position, root_id, original, body in index.execute('SELECT position,root_id,path,body FROM directories ORDER BY depth DESC,position DESC'):
        root = next(root for root in request['plan']['snapshot']['roots'] if root['id'] == root_id)
        whole = root_id in scopes
        # A named-file subset cannot implicitly close a whole tree or remove
        # its unrelated empty directories. Member cleanup is a separate,
        # explicit part of the complete selected root observation.
        if not whole and (request['plan']['operation'] != 'retire' or
                          request['plan'].get('request', {}).get('members') is not None or
                          not root.get('removeEmptyDirectories')):
            continue
        if position % 128 == 0:
            boundary(request, request['plan'].get('files', request['plan']['snapshot']['files']), 'directories', budget, metrics)
            budget.check(db)
        path = str(Path(scopes[root_id]) / Path(original).relative_to(root['path'])) if whole else original
        row = decode(body)
        previous = db.execute('SELECT 1 FROM removed_directories WHERE position=?', (position,)).fetchone()
        if absent(path):
            require(request['reconcile'] and previous, 'Selected directory disappeared without an original removal intent')
            db.execute('INSERT OR REPLACE INTO directory_outcomes VALUES(?,?)', (position, 'removed'))
            continue
        directory = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            current = os.fstat(directory)
            require(all(structural(current)[key] == row[key] for key in structural(current)) and
                    security(directory) == row['attrs'], 'Selected empty-directory identity or security changed')
            with os.scandir(directory) as entries:
                empty = next(entries, None) is None
            if not empty and not whole:
                db.execute('INSERT OR REPLACE INTO directory_outcomes VALUES(?,?)', (position, 'retained'))
                db.commit()
                continue
            require(empty, 'Whole-scope quarantine has a new or unprocessed child')
        finally:
            os.close(directory)
        local_admission(request, budget)
        db.execute('INSERT OR IGNORE INTO removed_directories VALUES(?)', (position,))
        db.execute('INSERT OR REPLACE INTO directory_outcomes VALUES(?,?)', (position, 'intent'))
        db.commit()
        parent = strict_parent(path)
        try:
            at = os.stat(Path(path).name, dir_fd=parent, follow_symlinks=False)
            require(at.st_ino == current.st_ino and at.st_dev == current.st_dev, 'Empty-directory path changed')
            try:
                os.rmdir(Path(path).name, dir_fd=parent)  # Refuses every unlisted or newly created child.
            except OSError as error:
                if whole or error.errno not in [errno.ENOTEMPTY, errno.EEXIST]:
                    raise
                db.execute('INSERT OR REPLACE INTO directory_outcomes VALUES(?,?)', (position, 'retained'))
                db.commit()
                continue
            os.fsync(parent)
        finally:
            os.close(parent)
        db.execute('UPDATE directory_outcomes SET phase=? WHERE position=?', ('removed', position))
        db.commit()
    for root_id, stage in scopes.items():
        _, body = db.execute('SELECT phase,body FROM roots WHERE id=?', (root_id,)).fetchone()
        item = decode(body)
        require(absent(stage), 'Whole-scope quarantine still has unprocessed members')
        db.execute('UPDATE roots SET phase=? WHERE id=?', ('closing', root_id))
        db.commit()  # The private directory can disappear before its acknowledgement.
        if not absent(item['private']):
            current = os.stat(item['private'], follow_symlinks=False)
            require(structural(current) == item['privateIdentity'], 'Private quarantine changed before settlement')
            parent = strict_parent(item['private'])
            try:
                os.rmdir(Path(item['private']).name, dir_fd=parent)
                os.fsync(parent)
            finally:
                os.close(parent)
        db.execute('UPDATE roots SET phase=? WHERE id=?', ('complete', root_id))
        db.commit()


def run_cohort(request):
    global ACTIVE_SYNCS, READER_CENSUSES
    READER_CENSUSES = 0
    signal.signal(signal.SIGUSR1, cancel_cohort)
    signal.signal(signal.SIGINT, cancel_cohort)
    signal.signal(signal.SIGTERM, cancel_cohort)
    require(LIB is not None, 'Cohort native effects require qualified Darwin APIs')
    plan, snapshot = request['plan'], request['plan']['snapshot']
    require(plan['formatVersion'] == 6 and plan['operation'] in ['retire', 'materialize'], 'Unsupported cohort physical operation')
    budget = Budget(request['limits'])
    index, index_fd = open_index(snapshot)
    state_path = Path(request['statePath'])
    parent = strict_parent(state_path)
    fresh = not state_path.exists()
    if fresh:
        fd = os.open(state_path.name, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600, dir_fd=parent)
        os.close(fd)
    else:
        require(request['reconcile'], 'Incomplete or complete cohort state exists; inspect or reconcile its original plan')
        fd = os.open(state_path.name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
        info = os.fstat(fd)
        os.close(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_nlink == 1 and
                not info.st_mode & 0o077 and info.st_size <= request['limits']['maximumMetadataBytes'],
                'Native state identity, private ownership or size differs')
    os.close(parent)
    db = sqlite3.connect(str(state_path))
    state, previous_metrics, settled, source_db = None, None, False, None
    try:
        pages = request['limits']['maximumMetadataBytes'] // db.execute('PRAGMA page_size').fetchone()[0]
        require(db.execute('PRAGMA page_count').fetchone()[0] <= pages, 'Original native state exceeds the current metadata ceiling')
        db.execute('PRAGMA max_page_count=' + str(pages))
        selected_ids = plan.get('request', {}).get('members')
        require(selected_ids is None or 0 < len(selected_ids) <= 128 and len(set(selected_ids)) == len(selected_ids), 'Invalid fixed member selection')
        require(selected_ids is None or all(root.get('cutover') != 'scope' for root in snapshot['roots']), 'Partial member selection cannot move a whole root')
        if plan['operation'] == 'materialize':
            source_id = plan.get('request', {}).get('sourceOperation')
            require(source_id and Path(request['sourceStatePath']) == state_path.parent / (source_id + '.native.sqlite'), 'Materialization source state differs from its original operation')
            source_fd = os.open(request['sourceStatePath'], os.O_RDONLY | os.O_NOFOLLOW)
            try:
                source_info = os.fstat(source_fd)
                require(stat.S_ISREG(source_info.st_mode) and source_info.st_uid == os.getuid() and source_info.st_nlink == 1 and not source_info.st_mode & 0o077, 'Retirement source state is not a private independent native file')
                source_db = sqlite3.connect('file:' + quote(request['sourceStatePath'], safe='/') + '?mode=ro', uri=True)
                source_db.execute('PRAGMA trusted_schema=OFF')
                original = decode(source_db.execute('SELECT value FROM info WHERE key=?', ('state',)).fetchone()[0])
                require(original['operationId'] == source_id and original['operation'] == 'retire' and original['planDigest'] == request['sourcePlanDigest'] and original['target'] == plan['target'] and original['snapshotDigest'] == snapshot['snapshotDigest'] and original['state'] == 'effects-complete', 'Materialization requires completed original same-snapshot retirement')
                require(identity(os.stat(request['sourceStatePath'], follow_symlinks=False)) == identity(source_info), 'Source operation changed during admission')
            finally:
                os.close(source_fd)
        if fresh:
            db.executescript('''PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
            CREATE TABLE info(key TEXT PRIMARY KEY,value TEXT NOT NULL);
            CREATE TABLE events(sequence INTEGER PRIMARY KEY,body TEXT NOT NULL);
            CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'native events are append-only'); END;
            CREATE TRIGGER events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'native events are append-only'); END;
            CREATE TABLE items(position INTEGER PRIMARY KEY,phase TEXT NOT NULL,body TEXT NOT NULL);
            CREATE TABLE selection(ordinal INTEGER PRIMARY KEY,position INTEGER UNIQUE NOT NULL,logical_bytes INTEGER NOT NULL,allocated_bytes INTEGER NOT NULL);
            CREATE TABLE roots(id TEXT PRIMARY KEY,phase TEXT NOT NULL,body TEXT NOT NULL);
            CREATE TABLE removed_directories(position INTEGER PRIMARY KEY);
            CREATE TABLE directory_outcomes(position INTEGER PRIMARY KEY,phase TEXT NOT NULL);''')
            query = 'SELECT position,body FROM members' + (' WHERE id IN (' + ','.join('?' for _ in selected_ids) + ')' if selected_ids is not None else '') + ' ORDER BY position'
            total = 0
            for position, body in index.execute(query, selected_ids or []):
                row = decode(body)
                if source_db is not None:
                    require(row['guarantee'] == 'exact' and row.get('source') and source_db.execute('SELECT phase FROM items WHERE position=?', (position,)).fetchone() == ('complete',), 'Selected exact member has no completed original retirement')
                db.execute('INSERT INTO selection VALUES(?,?,?,?)', (total, position, row['before']['size'], row['before']['allocated']))
                total += 1
            require(total == plan.get('files', snapshot['files']) and (selected_ids is None or total == len(selected_ids)), 'Original operation selection count differs')
            state = dict(formatVersion=1, target=plan['target'], operationId=plan['id'], operation=plan['operation'], planDigest=request['planDigest'],
                         snapshotDigest=snapshot['snapshotDigest'], state='running', cursor=0, files=total,
                         confirmed=0, held=0, uncertain=0, remaining=total, observedRetirements=0, reconciledAbsences=0, logicalBytesRetired=0,
                         directories=dict(removed=0, retained=0, uncertain=0),
                         resourceProfile=dict(digest='sha256:' + hashlib.sha256(canonical(request['limits']).encode()).hexdigest(), limits=request['limits']),
                         allocatedUpperBound=0, nextAction='Continue the original operation under current admission.',
                         metrics=dict(elapsedMillis=0, cpuMillis=0, peakRssBytes=0, readBytes=0, writeBytes=0,
                                      metadataBytes=0, nativeSpawns=0, admissionChecks=0, evidenceReads=0,
                                      chargedReadBytes=0, chargedWriteBytes=0, chargedActiveMillis=0, readerCensuses=0, peakScratchBytes=0, pressure=budget.pressure),
                         limitations=['Allocated bytes include shared blocks; exclusive recovery is unknown.',
                                      'Reader and writer custody is cooperative, not OS isolation.'])
            db.execute('INSERT INTO info VALUES(?,?)', ('identity', canonical(dict(planDigest=request['planDigest'], snapshotDigest=snapshot['snapshotDigest']))))
            db.execute('INSERT INTO info VALUES(?,?)', ('state', canonical(state)))
            db.execute('INSERT INTO info VALUES(?,?)', ('charges', canonical(dict(read=0, write=0, active=0))))
            db.execute('INSERT INTO info VALUES(?,?)', ('format', 'moment-cohort-native-state/1'))
            record_event(db, 'operation-intent', 0, dict(planDigest=request['planDigest'], snapshotDigest=snapshot['snapshotDigest'], operation=plan['operation']))
            db.commit()
        else:
            require(db.execute('SELECT value FROM info WHERE key=?', ('format',)).fetchone() == ('moment-cohort-native-state/1',), 'Unsupported original native-state format; retain its exact recovery evidence')
            identity_row = decode(db.execute('SELECT value FROM info WHERE key=?', ('identity',)).fetchone()[0])
            require(identity_row == dict(planDigest=request['planDigest'], snapshotDigest=snapshot['snapshotDigest']), 'Original operation selection differs')
            state = decode(db.execute('SELECT value FROM info WHERE key=?', ('state',)).fetchone()[0])
            # Per-item acknowledgments can precede the next aggregate commit.
            # Rebuild counters from durable native rows, never from absence alone.
            state['confirmed'], state['logicalBytesRetired'], state['allocatedUpperBound'] = 0, 0, 0
            state['observedRetirements'], state['reconciledAbsences'] = 0, 0
            for position, body in db.execute('SELECT position,body FROM items WHERE phase=? ORDER BY position', ('complete',)):
                member = decode(index.execute('SELECT body FROM members WHERE position=?', (position,)).fetchone()[0])
                state['confirmed'] += 1
                if plan['operation'] == 'retire':
                    observation = decode(body).get('observation')
                    require(observation in ['unlink-returned', 'absence-reconciled'], 'Completed retirement lacks its actual observation class')
                    state['observedRetirements' if observation == 'unlink-returned' else 'reconciledAbsences'] += 1
                    state['logicalBytesRetired'] += member['before']['size']
                    state['allocatedUpperBound'] += member['before']['allocated']
            first = db.execute('SELECT min(selection.ordinal) FROM selection JOIN items USING(position) WHERE phase<>?', ('complete',)).fetchone()[0]
            state['cursor'] = first if first is not None else db.execute('SELECT coalesce(max(selection.ordinal)+1,0) FROM selection JOIN items USING(position)').fetchone()[0]
            state['remaining'] = state['files'] - state['cursor']
        if state['state'] in ['effects-complete', 'complete']:
            settled = True
            return state
        bounded_database(db, request['limits'])
        previous_metrics = dict(state['metrics'])
        budget.previous_metrics = previous_metrics
        state['metrics']['nativeSpawns'] += 1
        record_event(db, 'native-start-observed', state['cursor'], dict(nativePid=os.getpid(), controllerPid=request['controllerPid']))
        db.execute('UPDATE info SET value=? WHERE key=?', (canonical(state), 'state'))
        db.commit()
        local_admission(request, budget)
        state['state'] = 'running'
        state.pop('reason', None)
        old_profile = state['resourceProfile']
        next_digest = 'sha256:' + hashlib.sha256(canonical(request['limits']).encode()).hexdigest()
        if old_profile['digest'] != next_digest:
            amendment = private_observation(request['policyFile'])['value'].get('recoveryBudget', {})
            additional = ['maximumActiveMillis', 'maximumReadBytes', 'maximumWriteBytes', 'maximumMetadataBytes', 'maximumStoreBytes', 'maximumScratchBytes']
            for name, value in request['limits'].items():
                before = old_profile['limits'].get(name, value)
                minimum = name in ['minimumFreeBytes', 'recoveryReserveMillis']
                if (value < before if minimum else value > before):
                    require(not minimum and request['reconcile'] and name in additional and
                            amendment.get('planDigest') == request['planDigest'] and
                            amendment.get('previousLimitsDigest') == old_profile['digest'],
                            'Recovery budget expansion lacks original-plan and prior-profile admission')
            state['resourceProfile'] = dict(digest=next_digest, limits=request['limits'])
            record_event(db, 'resource-profile-admitted', state['cursor'], dict(previous=old_profile['digest'], current=next_digest))
            db.execute('UPDATE info SET value=? WHERE key=?', (canonical(state), 'state'))
            db.commit()  # Charges are never reset by this explicit amendment.
        record_event(db, 'invocation-admitted', state['cursor'], dict(policyDigest=request['policyDigest'], custodyDigest=request['custodyDigest']))
        charges = decode(db.execute('SELECT value FROM info WHERE key=?', ('charges',)).fetchone()[0])
        prior_active = charges['active']
        allowance = min(request['limits']['maximumMillis'], request.get('invocationMillis', request['limits']['maximumMillis']), request['limits']['maximumActiveMillis'] - prior_active)
        require(allowance > request['limits']['recoveryReserveMillis'], 'Lifetime active-time reserve exhausted; no new invocation dispatched')
        budget.limits = dict(request['limits'], maximumMillis=allowance)
        charges['active'] += allowance
        db.execute('UPDATE info SET value=? WHERE key=?', (canonical(charges), 'charges'))
        db.commit()  # A lost process reserves its entire admitted interval, never zero.
        def charge(kind, size):
            require(charges[kind] + size <= request['limits']['maximum' + kind.capitalize() + 'Bytes'], 'Lifetime ' + kind + ' budget exhausted before dispatch')
            if ACTIVE_SYNCS is not None:
                ACTIVE_SYNCS.flush()
            charges[kind] += size
            db.execute('UPDATE info SET value=? WHERE key=?', (canonical(charges), 'charges'))
            db.commit()
        budget.charge = charge
        # Existing independent proof/materialization files consume scratch
        # even when their creating process died before acknowledging them.
        for position, phase, body in db.execute('SELECT position,phase,body FROM items WHERE phase<>?', ('complete',)):
            item = decode(body)
            member = decode(index.execute('SELECT body FROM members WHERE position=?', (position,)).fetchone()[0])
            member_guard(member, snapshot)
            if not item.get('wholeScope'):
                validate_item(item, member, snapshot, {}, plan['id'])
            paths = [item['stage']] if plan['operation'] == 'materialize' else [item['proof']]
            for path in paths:
                if not absent(path):
                    observed = os.stat(path, follow_symlinks=False)
                    require(stat.S_ISREG(observed.st_mode) and observed.st_uid == os.getuid() and observed.st_nlink == 1,
                            'Retained scratch has an unsupported replacement')
                    budget.scratch += observed.st_size
        budget.peak_scratch = budget.scratch
        require(budget.scratch <= request['limits']['maximumScratchBytes'], 'Retained independent proof files exceed the admitted scratch allowance')
        validate_keepers(index, budget)
        scopes = prepare_scopes(request, index, db, budget, state) if plan['operation'] == 'retire' else {}
        chunk_size = min(16, request['limits']['chunkFiles'])
        while state['cursor'] < state['files']:
            if (time.monotonic() - budget.start) * 1000 >= budget.limits['maximumMillis'] - request['limits']['recoveryReserveMillis']:
                state.update(state='yielded', reason='Invocation time reserve reached', nextAction='Reconcile the same plan with fresh custody; membership and lifetime counters remain unchanged.')
                break
            cursor = state['cursor']
            reply = boundary(request, cursor, 'prepare', budget, state['metrics'])
            validate_keepers(index, budget)
            chunk_size = min(reply['chunkFiles'], request['limits']['chunkFiles'], request['limits']['residentMembers'])
            if budget.pressure in ['warning', 'unknown']:
                chunk_size = min(chunk_size, 64)
            require(1 <= chunk_size <= 4096, 'Invalid native resident chunk')
            rows, resident_bytes, chunk_bytes = [], 0, 0
            for ordinal, position in db.execute('SELECT ordinal,position FROM selection WHERE ordinal>=? ORDER BY ordinal LIMIT ?', (cursor, chunk_size)):
                body = index.execute('SELECT body FROM members WHERE position=?', (position,)).fetchone()[0]
                row = decode(body)
                require(row['position'] == position, 'Indexed member cursor differs from its immutable position')
                member_guard(row, snapshot)
                require(not index.execute('SELECT 1 FROM keepers WHERE dev=? AND ino=?',
                                          (row['before']['dev'], row['before']['ino'])).fetchone(),
                        'Selected member aliases a retained keeper')
                resident_bytes += len(body.encode())
                # Meaning-only loss has no body-copy/hash work. A large logical
                # file is not resident payload data and needs no fake split.
                body_bytes = row['before']['size'] if row['guarantee'] == 'exact' else 0
                chunk_bytes += body_bytes
                if rows and (resident_bytes > request['limits']['residentBytes'] or chunk_bytes > request['limits']['chunkBytes']):
                    break
                require(resident_bytes <= request['limits']['residentBytes'] and body_bytes <= request['limits']['chunkBytes'], 'Single member exceeds native chunk bounds')
                row['_ordinal'] = ordinal
                rows.append(row)
            require(rows, 'Immutable cursor has no selected member')
            for row in rows:
                guard_member_parents(index, row, snapshot, scopes)
                previous = db.execute('SELECT phase,body FROM items WHERE position=?', (row['position'],)).fetchone()
                if previous:
                    validate_item(decode(previous[1]), row, snapshot, scopes, plan['id'])
                    continue
                scope_root = next(root for root in snapshot['roots'] if root['id'] == row['rootId'])
                actual_path = str(Path(scopes[row['rootId']]) / Path(row['path']).relative_to(scope_root['path'])) if row['rootId'] in scopes else row['path']
                if plan['operation'] == 'retire':
                    current = file_snapshot(actual_path, row['guarantee'] == 'exact', budget)
                    require(file_same(current, row['before']), 'Selected member changed before preparation')
                else:
                    require(row['guarantee'] == 'exact' and row.get('source') and absent(row['path']),
                            'Materialization requires an absent exact destination and retained counterpart')
                whole = row['rootId'] in scopes
                stage = actual_path if whole else str(Path(row['path']).with_name('.moment-cohort-' + plan['id'] + '-' + str(row['position'])))
                proof = stage + '.proof'
                require((whole or absent(stage)) and absent(proof), 'Unowned cohort staging path exists')
                item = dict(stage=stage, proof=proof, wholeScope=whole)
                if whole:
                    item['quarantined'] = current
                db.execute('INSERT INTO items VALUES(?,?,?)', (row['position'], 'purging' if whole else 'preparing', canonical(item)))
            record_event(db, 'chunk-intent', cursor, dict(stop=rows[-1]['_ordinal'] + 1, files=len(rows)))
            db.commit()  # All selected intents precede effects, even if the next result commit is lost.
            boundary(request, cursor, 'cutover', budget, state['metrics'])
            if plan['operation'] == 'materialize' or any(row['rootId'] not in scopes for row in rows):
                reader_guard(rows)
            ACTIVE_SYNCS = DirectorySyncs()
            for row in rows:
                local_admission(request, budget)
                guard_member_parents(index, row, snapshot, scopes)
                phase, body = db.execute('SELECT phase,body FROM items WHERE position=?', (row['position'],)).fetchone()
                item = decode(body)
                validate_item(item, row, snapshot, scopes, plan['id'])
                if phase == 'complete':
                    continue
                stage = item['stage']
                if plan['operation'] == 'materialize':
                    require(row['guarantee'] == 'exact' and row.get('source'), 'Meaning-only bytes cannot be materialized')
                    if phase == 'materializing' and absent(stage) and not absent(row['path']):
                        require(request['reconcile'] and item.get('restored') and
                                file_same(file_snapshot(row['path'], True, budget), item['restored'], moved=True),
                                'Materialization destination differs from its observed original cutover')
                        continue
                    require(absent(row['path']), 'Materialization refuses a newer destination')
                    if absent(stage):
                        item['restored'] = clone_proof(row['source']['path'], stage, row['before'], row['source']['before'], budget)
                    else:
                        require(request['reconcile'], 'Existing restoration requires explicit original-plan recovery')
                        if not item.get('restored'):
                            item['restored'] = recovered_clone(stage, row, budget)
                        require(file_same(file_snapshot(stage, True, budget), item['restored']), 'Unsettled restoration requires exact observed stage')
                    db.execute('UPDATE items SET phase=?,body=? WHERE position=?', ('materializing', canonical(item), row['position']))
                else:
                    if phase == 'preparing':
                        if not absent(row['path']):
                            require(file_same(file_snapshot(row['path'], row['guarantee'] == 'exact', budget), row['before']), 'Member changed before cutover')
                            if row['guarantee'] == 'exact':
                                require(row.get('source'), 'Exact retirement lacks a counterpart')
                                if absent(item['proof']):
                                    item['restored'] = clone_proof(row['source']['path'], item['proof'], row['before'], row['source']['before'], budget)
                                    db.execute('UPDATE items SET body=? WHERE position=?', (canonical(item), row['position']))
                                elif request['reconcile'] and not item.get('restored'):
                                    item['restored'] = recovered_clone(item['proof'], row, budget)
                                    db.execute('UPDATE items SET body=? WHERE position=?', (canonical(item), row['position']))
                                require(item.get('restored') and file_same(file_snapshot(item['proof'], True, budget), item['restored']), 'Restoration proof is incomplete')
                                unlink_exact(item['proof'], item['restored'], budget)
                                budget.scratch = max(0, budget.scratch - row['before']['size'])
                            move_exclusive(row['path'], stage)
                        else:
                            require(request['reconcile'] and not absent(stage), 'Selected member disappeared before its observed cutover')
                        moved = file_snapshot(stage, row['guarantee'] == 'exact', budget)
                        require(file_same(moved, row['before'], moved=True), 'Quarantine differs from selected member')
                        item['quarantined'] = moved
                        db.execute('UPDATE items SET phase=?,body=? WHERE position=?', ('purging', canonical(item), row['position']))
            ACTIVE_SYNCS.flush()
            db.commit()  # Grouped, synchronized quarantine/materialization intents precede final effects.
            boundary(request, cursor, 'purge' if plan['operation'] == 'retire' else 'materialize', budget, state['metrics'])
            validate_keepers(index, budget)
            reader_guard(rows)
            for row in rows:
                local_admission(request, budget)
                guard_member_parents(index, row, snapshot, scopes)
                phase, body = db.execute('SELECT phase,body FROM items WHERE position=?', (row['position'],)).fetchone()
                item = decode(body)
                validate_item(item, row, snapshot, scopes, plan['id'])
                if phase == 'complete':
                    continue
                stage = item['stage']
                if plan['operation'] == 'materialize':
                    if absent(row['path']):
                        move_exclusive(stage, row['path'])
                        budget.scratch = max(0, budget.scratch - row['before']['size'])
                    else:
                        require(request['reconcile'] and phase == 'materializing' and absent(stage) and
                                file_same(file_snapshot(row['path'], True, budget), item['restored'], moved=True),
                                'Materialization refuses a newer destination')
                    item['after'] = file_snapshot(row['path'], True, budget)
                    require(file_same(item['after'], item['restored'], moved=True), 'Materialized destination changed after exclusive cutover')
                    item['observation'] = 'materialization-observed'
                else:
                    require(absent(row['path']), 'A newer original destination exists; preserve it and the unsettled quarantine')
                    if not absent(stage):
                        unlink_exact(stage, item['quarantined'], budget)
                        item['observation'] = 'unlink-returned'
                    else:
                        require(request['reconcile'] and phase == 'purging', 'Quarantine disappeared without a durable purge intent')
                        item['observation'] = 'absence-reconciled'
                    state['observedRetirements' if item['observation'] == 'unlink-returned' else 'reconciledAbsences'] += 1
                db.execute('UPDATE items SET phase=?,body=? WHERE position=?', ('complete', canonical(item), row['position']))
                state['confirmed'] += 1
                if plan['operation'] == 'retire':
                    state['logicalBytesRetired'] += row['before']['size']
                    state['allocatedUpperBound'] += row['before']['allocated']
                state['cursor'] = row['_ordinal'] + 1
                state['remaining'] = state['files'] - state['cursor']
            ACTIVE_SYNCS.flush()
            ACTIVE_SYNCS = None
            state['metrics']['admissionChecks'] += 3
            state['metrics']['readBytes'] = previous_metrics['readBytes'] + budget.read_bytes
            require(state['metrics']['readBytes'] <= request['limits']['maximumReadBytes'], 'Lifetime body-read budget exhausted')
            state['metrics']['elapsedMillis'] = previous_metrics['elapsedMillis'] + round((time.monotonic() - budget.start) * 1000)
            db.execute('UPDATE info SET value=? WHERE key=?', (canonical(state), 'state'))
            record_event(db, 'chunk-settled', state['cursor'], dict(confirmed=state['confirmed'], observedRetirements=state['observedRetirements'], reconciledAbsences=state['reconciledAbsences']))
            db.commit()
            budget.check(db)
            require(identity(os.fstat(index_fd)) == snapshot['index']['identity'] and
                    identity(os.stat(snapshot['index']['path'], follow_symlinks=False)) == snapshot['index']['identity'], 'Immutable index changed during execution')
        if state['remaining'] == 0:
            reader_guard([], index=index)
            remove_scope_directories(request, index, db, scopes, budget, state['metrics'])
            validate_keepers(index, budget, full=True)
            state.update(state='effects-complete', nextAction='Publish and verify the disposition before reporting complete.')
        return state
    except Exception as error:
        if state:
            db.rollback()
            retained_state = db.execute('SELECT value FROM info WHERE key=?', ('state',)).fetchone()
            if retained_state:
                state = decode(retained_state[0])
            reason = str(error)
            if isinstance(error, OSError) and error.errno == errno.EBADF:
                # Retain the failure site without locals, paths or a retry.
                trace = error.__traceback__
                sites = []
                while trace:
                    sites.append(trace.tb_frame.f_code.co_name + '@' + str(trace.tb_lineno))
                    trace = trace.tb_next
                reason = ' / '.join(sites[-4:]) + ': ' + reason
            state.update(state='cancelled-partial' if isinstance(error, CohortCancelled) else 'yielded' if isinstance(error, CohortYielded) else 'needs-recovery', reason=reason, nextAction='Inspect this original plan and native state, then use fresh explicit recovery admission. Do not start a new selection.')
            record_event(db, state['state'], state['cursor'], dict(reason=reason[:4096]))
        else:
            raise
        return state
    finally:
        if ACTIVE_SYNCS is not None:
            ACTIVE_SYNCS.close()
            ACTIVE_SYNCS = None
        if state and not settled:
            # Discard failed ordinary writes first (the exception path already
            # does so), then release preallocated pages for the final status.
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='settlement_reserve'").fetchone():
                release_database_reserve(db)
            own, children = resource.getrusage(resource.RUSAGE_SELF), resource.getrusage(resource.RUSAGE_CHILDREN)
            state['metrics']['peakRssBytes'] = max(state['metrics']['peakRssBytes'], own.ru_maxrss + children.ru_maxrss)
            if previous_metrics:
                state['metrics']['cpuMillis'] = previous_metrics['cpuMillis'] + round((own.ru_utime + own.ru_stime + children.ru_utime + children.ru_stime - budget.start_cpu) * 1000)
                state['metrics']['elapsedMillis'] = previous_metrics['elapsedMillis'] + round((time.monotonic() - budget.start) * 1000)
                state['metrics']['readBytes'] = previous_metrics['readBytes'] + budget.read_bytes
                state['metrics']['nativeSpawns'] = previous_metrics['nativeSpawns'] + 1
                state['metrics']['writeBytes'] = previous_metrics['writeBytes'] + budget.write_bytes
                state['metrics']['readerCensuses'] = previous_metrics['readerCensuses'] + READER_CENSUSES
                state['metrics']['peakScratchBytes'] = max(previous_metrics['peakScratchBytes'], budget.peak_scratch)
            charged = db.execute('SELECT value FROM info WHERE key=?', ('charges',)).fetchone()
            if charged:
                actual = decode(charged[0])
                if 'prior_active' in locals():
                    actual['active'] = prior_active + round((time.monotonic() - budget.start) * 1000)
                    db.execute('UPDATE info SET value=? WHERE key=?', (canonical(actual), 'charges'))
                state['metrics'].update(chargedReadBytes=actual['read'], chargedWriteBytes=actual['write'], chargedActiveMillis=actual['active'])
            state['metrics']['metadataBytes'] = os.stat(state_path, follow_symlinks=False).st_size + snapshot['index']['identity']['size']
            state['metrics']['pressure'] = budget.pressure
            state['uncertain'] = db.execute('SELECT count(*) FROM items WHERE phase<>?', ('complete',)).fetchone()[0]
            state['directories'] = dict(removed=0, retained=0, uncertain=0)
            for phase, count in db.execute('SELECT phase,count(*) FROM directory_outcomes GROUP BY phase'):
                state['directories']['uncertain' if phase == 'intent' else phase] = count
            db.execute('UPDATE info SET value=? WHERE key=?', (canonical(state), 'state'))
            db.commit()
        db.close()
        if source_db is not None:
            source_db.close()
        index.close()
        os.close(index_fd)
