"""Indexed cohort native port. Protocol 1 is separate from legacy capture ports.

Membership is immutable, disk indexed, and complete or explicitly partial.
No shell, recursive remove, import of operator code, or model execution.
"""
import ctypes as C
import errno
import hashlib
import json
import os
from pathlib import Path
import resource
import sqlite3
import stat
import sys
import time


def require(value, reason):
    if not value:
        raise RuntimeError(reason)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False)


def unique_pairs(items):
    result = {}
    for key, value in items:
        require(key not in result, 'Duplicate JSON key')
        result[key] = value
    return result


def decode(value):
    return json.loads(value, object_pairs_hook=unique_pairs,
                      parse_constant=lambda value: require(False, 'Non-finite JSON'))


def strict_parent(path):
    path = Path(path)
    require(path.is_absolute() and '..' not in path.parts and not any(ord(char) < 32 or ord(char) == 127 for char in str(path)), 'Unsafe or unsupported absolute path')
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


def identity(value):
    return dict(dev=str(value.st_dev), ino=str(value.st_ino), size=value.st_size,
                mtimeNs=str(value.st_mtime_ns), ctimeNs=str(value.st_ctime_ns))


def structural(value):
    return dict(dev=str(value.st_dev), ino=str(value.st_ino), mode=value.st_mode,
                uid=value.st_uid, gid=value.st_gid, flags=getattr(value, 'st_flags', 0))


LIB = C.CDLL('/usr/lib/libSystem.B.dylib', use_errno=True) if sys.platform == 'darwin' else None


class Attr(C.Structure):
    _fields_ = [('count', C.c_uint16), ('reserved', C.c_uint16), ('common', C.c_uint32),
                ('vol', C.c_uint32), ('directory', C.c_uint32), ('file', C.c_uint32), ('fork', C.c_uint32)]


class TS(C.Structure):
    _fields_ = [('sec', C.c_long), ('ns', C.c_long)]


class Birth(C.Structure):
    _pack_ = 4
    _fields_ = [('length', C.c_uint32), ('ts', TS)]


def birth(fd):
    if not LIB:
        return []
    attr, value = Attr(5, 0, 0x200, 0, 0, 0, 0), Birth()
    require(LIB.fgetattrlist(fd, C.byref(attr), C.byref(value), C.sizeof(value), 0) == 0,
            'Cannot observe exact native birth time')
    require(value.length == C.sizeof(value), 'Unsupported birth-time representation')
    return [value.ts.sec, value.ts.ns]
if LIB:
    LIB.acl_get_fd_np.argtypes = [C.c_int, C.c_int]
    LIB.acl_get_fd_np.restype = C.c_void_p
    LIB.acl_get_entry.argtypes = [C.c_void_p, C.c_int, C.POINTER(C.c_void_p)]
    LIB.acl_free.argtypes = [C.c_void_p]
    LIB.flistxattr.argtypes = [C.c_int, C.c_void_p, C.c_size_t, C.c_int]
    LIB.flistxattr.restype = C.c_ssize_t
    LIB.fgetxattr.argtypes = [C.c_int, C.c_char_p, C.c_void_p, C.c_size_t, C.c_uint32, C.c_int]
    LIB.fgetxattr.restype = C.c_ssize_t
    LIB.sysctlbyname.argtypes = [C.c_char_p, C.c_void_p, C.POINTER(C.c_size_t), C.c_void_p, C.c_size_t]
    LIB.sysctlbyname.restype = C.c_int


def host_pressure():
    """Read the Darwin userspace pressure value, never change kernel settings.

    XNU maps its internal levels to dispatch constants 1/2/4. Missing or
    differently encoded telemetry remains unknown, not a healthy observation.
    """
    if not LIB:
        return 'unknown'
    value, length = C.c_uint32(), C.c_size_t(C.sizeof(C.c_uint32))
    if LIB.sysctlbyname(b'kern.memorystatus_vm_pressure_level', C.byref(value), C.byref(length), None, 0) != 0 or length.value != C.sizeof(value):
        return 'unknown'
    return {1: 'normal', 2: 'warning', 4: 'critical'}.get(value.value, 'unknown')


def security(fd):
    """FD-bound metadata, with raw attribute encoding distinct from old hex text."""
    if not LIB:
        names = os.listxattr(fd)
        require(not names, 'Linux extended attributes are not qualified')
        return {}
    C.set_errno(0)
    acl = LIB.acl_get_fd_np(fd, 0x100)  # SDK ACL_TYPE_EXTENDED; ENOENT means no extended ACL.
    if acl:
        LIB.acl_free(acl)
        require(False, 'Extended ACL preservation is not qualified')
    require(C.get_errno() == errno.ENOENT, 'Cannot observe file ACL')
    size = LIB.flistxattr(fd, None, 0, 0)
    require(0 <= size <= 8192, 'Cannot bound extended attributes')
    buffer = C.create_string_buffer(size)
    require(LIB.flistxattr(fd, buffer, size, 0) == size, 'Extended attributes changed')
    names = [name for name in buffer.raw.split(b'\0') if name]
    require(set(names) <= {b'com.apple.provenance'}, 'Unqualified extended attribute')
    result = {}
    for name in names:
        length = LIB.fgetxattr(fd, name, None, 0, 0, 0)
        require(0 <= length <= 65536, 'Cannot bound extended attribute value')
        value = C.create_string_buffer(length)
        require(LIB.fgetxattr(fd, name, value, length, 0, 0) == length, 'Extended attribute changed')
        result[name.decode('ascii')] = hashlib.sha256(value.raw).hexdigest()
    return result


def file_snapshot(path, hash_body, budget):
    budget.check()
    parent = strict_parent(path)
    fd = -1
    try:
        fd = os.open(Path(path).name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1,
                'Only independent regular members qualify')
        require(before.st_uid == os.getuid() and not before.st_mode & (stat.S_ISUID | stat.S_ISGID),
                'Ownership or special mode differs')
        # UF_HIDDEN is observed and preserved, never cleared to gain admission.
        require(getattr(before, 'st_flags', 0) & ~0x8000 == 0, 'Unsupported member flags')
        attrs = security(fd)
        sha = None
        if hash_body:
            budget.reserve('read', before.st_size)
            sha = hashlib.sha256()
            remaining = before.st_size
            while remaining:
                block = os.read(fd, min(1048576, budget.limits['residentBytes'] // 4, remaining))
                require(block, 'Member shortened during verification')
                budget.read(len(block))
                remaining -= len(block)
                sha.update(block)
        after = os.fstat(fd)
        require(identity(before) == identity(after) and structural(before) == structural(after),
                'Member changed during observation')
        require(identity(os.stat(Path(path).name, dir_fd=parent, follow_symlinks=False)) == identity(after),
                'Member path changed during observation')
        born = birth(fd)
        observed = structural(before)
        observed['mode'] = stat.S_IMODE(before.st_mode)
        result = dict(**observed, size=before.st_size, attrs=attrs, birth=born,
                      mtime_ns=str(before.st_mtime_ns), atime_ns=str(before.st_atime_ns),
                      ctime_ns=str(before.st_ctime_ns), allocated=before.st_blocks * 512,
                      digestObservation='verified' if sha else 'not-read', attributeEncoding='raw-v1')
        if sha:
            result['sha256'] = sha.hexdigest()
        return result
    finally:
        if fd >= 0:
            os.close(fd)
        os.close(parent)


def keeper_snapshot(path, budget, hash_body=True):
    """Read-only guard: no clone/purge restriction or invented ACL observation.

Opaque ACL/xattr changes invalidate ctime. Unchanged physical/version metadata
permits scoped reuse between the initial and final full body verification.
"""
    budget.check()
    parent = strict_parent(path)
    fd = os.open(Path(path).name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
    os.close(parent)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid(), 'Keeper is not an owned regular original')
        observed = dict(**identity(before), **{key: value for key, value in structural(before).items() if key not in ['dev', 'ino']}, nlink=before.st_nlink)
        sha = hashlib.sha256() if hash_body else None
        if sha is not None:
            budget.reserve('read', before.st_size)
            remaining = before.st_size
            while remaining:
                block = os.read(fd, min(1048576, budget.limits['residentBytes'] // 4, remaining))
                require(block, 'Keeper shortened during verification')
                budget.read(len(block))
                remaining -= len(block)
                sha.update(block)
        after = os.fstat(fd)
        require(identity(before) == identity(after) and structural(before) == structural(after) and before.st_nlink == after.st_nlink,
                'Keeper changed during verification')
        at = os.stat(path, follow_symlinks=False)
        require(identity(at) == identity(after), 'Keeper path changed during verification')
        return dict(identity=observed, **({'digest': 'sha256:' + sha.hexdigest()} if sha is not None else {}))
    finally:
        os.close(fd)


def protected_snapshot(path):
    """Literal metadata only; excluded content may be used by unrelated work."""
    try:
        parent = strict_parent(path)
        try:
            value = os.stat(Path(path).name, dir_fd=parent, follow_symlinks=False)
        finally:
            os.close(parent)
        return dict(present=True, identity=structural(value))
    except FileNotFoundError:
        return dict(present=False)


def bounded_database(db, limits):
    """SQLite refuses growth before allocation; keep pages for final settlement.

    The spare row is released only after ordinary work stops. A failed result
    commit therefore has room to record retained intents without exceeding the
    same file ceiling. It is not a reservation of future recovered space.
    """
    page_size = db.execute('PRAGMA page_size').fetchone()[0]
    pages = limits['maximumMetadataBytes'] // page_size
    require(pages >= 16, 'Metadata allowance cannot contain the native schema')
    require(db.execute('PRAGMA page_count').fetchone()[0] <= pages, 'Original database exceeds the current metadata allowance')
    db.execute('PRAGMA max_page_count=' + str(pages))
    db.execute('PRAGMA cache_size=-2048')
    db.execute('CREATE TABLE IF NOT EXISTS settlement_reserve(value BLOB)')
    db.execute('DELETE FROM settlement_reserve')
    db.execute('INSERT INTO settlement_reserve VALUES(zeroblob(16384))')
    db.commit()


def release_database_reserve(db):
    db.execute('DELETE FROM settlement_reserve')
    db.commit()


class Budget:
    def __init__(self, limits, start=None):
        self.limits = limits
        self.start = start or time.monotonic()
        self.read_bytes = 0
        self.rows = 0
        self.checks = 0
        self.charge = None
        self.charged = dict(read=0, write=0)
        self.write_bytes = 0
        self.scratch = 0
        self.peak_scratch = 0
        self.pressure = host_pressure()
        observed = resource.getrusage(resource.RUSAGE_SELF)
        children = resource.getrusage(resource.RUSAGE_CHILDREN)
        self.start_cpu = observed.ru_utime + observed.ru_stime + children.ru_utime + children.ru_stime

    def check(self, db=None):
        if globals().get('CANCELLED', False):
            raise CohortCancelled('Foreground cancellation requested during bounded native work')
        require((time.monotonic() - self.start) * 1000 < self.limits['maximumMillis'], 'Time budget exhausted')
        own_rss, child_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss, resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
        require((own_rss + child_rss) * (1 if LIB else 1024) <= self.limits['maximumRssBytes'], 'Native RSS envelope reached; no more dispatch')
        self.checks += 1
        if self.checks % 64 == 0:
            self.pressure = host_pressure()
            if self.pressure == 'critical':
                raise CohortYielded('Host memory pressure is critical; retain this original operation and yield')
            observed = resource.getrusage(resource.RUSAGE_SELF)
            children = resource.getrusage(resource.RUSAGE_CHILDREN)
            cpu = observed.ru_utime + observed.ru_stime + children.ru_utime + children.ru_stime - self.start_cpu
            rate = min(self.limits['cpuMillisPerSecond'], 250) if self.pressure in ['warning', 'unknown'] else self.limits['cpuMillisPerSecond']
            delay = cpu * 1000 / rate - (time.monotonic() - self.start)
            while delay > 0:
                require((time.monotonic() - self.start + min(delay, 0.05)) * 1000 < self.limits['maximumMillis'], 'Time reserve exhausted during CPU backoff')
                time.sleep(min(delay, 0.05))
                delay = cpu * 1000 / rate - (time.monotonic() - self.start)
        if db:
            size = db.execute('PRAGMA page_count').fetchone()[0] * db.execute('PRAGMA page_size').fetchone()[0]
            require(size <= self.limits['maximumMetadataBytes'], 'Metadata budget exhausted')

    def reserve(self, kind, size):
        require(size >= 0 and self.charged[kind] + size <= self.limits['maximum' + kind.capitalize() + 'Bytes'], 'Lifetime ' + kind + ' budget exhausted before dispatch')
        self.check()
        if self.charge:
            self.charge(kind, size)
        self.charged[kind] += size

    def clone(self, size, path):
        require(self.scratch + size <= self.limits['maximumScratchBytes'], 'Independent clone exceeds the temporary-storage envelope')
        volume = os.statvfs(Path(path).parent)
        require(volume.f_bavail * volume.f_frsize >= self.limits['minimumFreeBytes'] + size, 'Free space cannot reserve independent clone and recovery allowance')
        self.reserve('write', size)
        delay = (self.write_bytes + size) / self.limits['writeBytesPerSecond'] - (time.monotonic() - self.start)
        while delay > 0:
            time.sleep(min(delay, 0.05))
            self.check()
            delay = (self.write_bytes + size) / self.limits['writeBytesPerSecond'] - (time.monotonic() - self.start)
        self.scratch += size
        self.peak_scratch = max(self.peak_scratch, self.scratch)
        self.write_bytes += size  # Conservative logical clone extent, not measured block I/O.

    def read(self, size):
        self.read_bytes += size
        require(self.read_bytes <= self.limits['maximumReadBytes'], 'Body-read budget exhausted')
        rate = self.limits['readBytesPerSecond']
        delay = self.read_bytes / rate - (time.monotonic() - self.start)
        while delay > 0:
            time.sleep(min(delay, 0.05))
            self.check()
            delay = self.read_bytes / rate - (time.monotonic() - self.start)
        self.check()


SCHEMA = '''
PRAGMA journal_mode=DELETE;
PRAGMA synchronous=FULL;
CREATE TABLE info(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE members(position INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL,root_id TEXT NOT NULL,
 path TEXT UNIQUE NOT NULL,dev TEXT NOT NULL,ino TEXT NOT NULL,body TEXT NOT NULL,
 UNIQUE(dev,ino));
CREATE TABLE directories(position INTEGER PRIMARY KEY,root_id TEXT NOT NULL,path TEXT UNIQUE NOT NULL,
 dev TEXT NOT NULL,ino TEXT NOT NULL,depth INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(dev,ino));
CREATE INDEX directory_depth ON directories(depth DESC,position DESC);
CREATE INDEX member_roots ON members(root_id,position);
CREATE INDEX source_paths ON members(json_extract(body,'$.source.path'));
CREATE INDEX source_identities ON members(json_extract(body,'$.source.before.dev'),json_extract(body,'$.source.before.ino'));
CREATE INDEX directory_roots ON directories(root_id,position);
CREATE TABLE keepers(path TEXT PRIMARY KEY,dev TEXT NOT NULL,ino TEXT NOT NULL,body TEXT NOT NULL);
CREATE INDEX keeper_identities ON keepers(dev,ino);
CREATE TABLE protected(path TEXT PRIMARY KEY,body TEXT NOT NULL);
'''


def index_cohort(request):
    """Streaming complete inventory, or a durable partial index that cannot apply."""
    output = Path(request['indexPath'])
    parent = strict_parent(output)
    fd = os.open(output.name, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    os.close(fd)
    os.close(parent)
    db = sqlite3.connect(str(output))
    budget = Budget(request['limits'])
    counts = dict(files=0, directories=0, logicalBytes=0, allocatedBytes=0, held=0)
    roots, reason = [], None
    hasher = hashlib.sha256()
    exclusions = request['exclusions']
    excluded_ids = set()

    def excluded(path):
        return any(path == name or path.startswith(name + '/') for name in exclusions)

    def add_file(child, root, observed):
        limit = request['limits'].get('maximumFiles')
        require(limit is None or counts['files'] < limit, 'Operator member cutoff reached')
        before_file = file_snapshot(child, root['guarantee'] == 'exact', budget)
        require(before_file['ino'] == str(observed.st_ino) and before_file['dev'] == str(observed.st_dev), 'Member changed before indexing')
        counts['files'] += 1
        counts['logicalBytes'] += before_file['size']
        counts['allocatedBytes'] += before_file['allocated']
        require(counts['logicalBytes'] <= request['limits']['maximumLogicalBytes'], 'Logical byte budget exhausted')
        relative = str(Path(child).relative_to(root['path']))
        member = dict(position=counts['files'] - 1, id=root['id'] + ':' + relative,
                      rootId=root['id'], path=child, kind='world' if root['kind'] == 'task-world' else 'cache',
                      guarantee=root['guarantee'], before=before_file)
        if root['guarantee'] == 'exact':
            source = str(Path(root['sourceRoot']) / relative)
            other = file_snapshot(source, True, budget)
            require((other['dev'], other['ino']) != (before_file['dev'], before_file['ino']), 'Exact counterpart aliases the selected member')
            require(all(other[k] == before_file[k] for k in ['dev', 'sha256', 'size', 'mode', 'uid', 'gid', 'flags', 'attrs']), 'Exact counterpart bytes, volume or required security metadata differ')
            member['source'] = dict(path=source, before=other)
        body = canonical(member)
        require(len(body.encode()) <= 16384, 'Member metadata exceeds row bound')
        db.execute('INSERT INTO members VALUES(?,?,?,?,?,?,?)', (member['position'], member['id'], root['id'], child, before_file['dev'], before_file['ino'], body))
        hasher.update((body + '\n').encode())
        if counts['files'] % 128 == 0:
            db.commit()
            budget.check(db)

    def visit(path, root, depth):
        budget.check(db)
        parent_fd = strict_parent(path)
        directory = os.open(Path(path).name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent_fd)
        os.close(parent_fd)
        try:
            before = os.fstat(directory)
            require((str(before.st_dev), str(before.st_ino)) not in excluded_ids, 'Selected root aliases a protected directory')
            require(before.st_uid == os.getuid() and before.st_dev == root['device'], 'Foreign directory or filesystem')
            require(getattr(before, 'st_flags', 0) & ~0x8000 == 0, 'Unqualified directory flags')
            attrs = security(directory)
            row = dict(path=path, **identity(before), **{k: v for k, v in structural(before).items() if k not in ['dev', 'ino']}, attrs=attrs)
            counts['directories'] += 1
            db.execute('INSERT INTO directories VALUES(?,?,?,?,?,?,?)',
                       (counts['directories'], root['id'], path, row['dev'], row['ino'], depth, canonical(row)))
            hasher.update((canonical(dict(type='directory', rootId=root['id'], value=row)) + '\n').encode())
            # No list(scandir), sorted full tree, resident global inode set or arrays.
            with os.scandir(directory) as entries:
                for entry in entries:
                    budget.check()
                    child = str(Path(path) / entry.name)
                    require(len(child.encode()) <= 4096 and '\\' not in entry.name, 'Unqualified member name')
                    if excluded(child):
                        root['scopeEligible'] = False
                        continue
                    if root['kind'] != 'task-world':
                        require(entry.name.lower() not in request.get('protectedComponents', []) and
                                entry.name.lower() not in ['level.dat', 'level.dat_old', 'session.lock'],
                                'Protected or saved-world member requires explicit task-world release')
                    observed = os.stat(entry.name, dir_fd=directory, follow_symlinks=False)
                    if (str(observed.st_dev), str(observed.st_ino)) in excluded_ids:
                        root['scopeEligible'] = False
                        continue
                    require(observed.st_dev == root['device'], 'Cross-filesystem member')
                    if stat.S_ISDIR(observed.st_mode):
                        require(depth < 128, 'Directory depth exceeds bounded traversal')
                        visit(child, root, depth + 1)
                    else:
                        require(stat.S_ISREG(observed.st_mode), 'Symlink or special member requires a separate disposition')
                        add_file(child, root, observed)
            require(identity(before) == identity(os.fstat(directory)), 'Directory membership changed during inspection')
            require(identity(os.stat(path, follow_symlinks=False)) == identity(before), 'Directory path changed during inspection')
        finally:
            os.close(directory)

    def literal_directory(path, root):
        budget.check(db)
        parent = strict_parent(path)
        directory = os.open(Path(path).name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
        os.close(parent)
        try:
            before = os.fstat(directory)
            require((str(before.st_dev), str(before.st_ino)) not in excluded_ids and before.st_uid == os.getuid() and before.st_dev == root['device'], 'Literal member has a foreign or protected physical parent')
            attrs = security(directory)
            old = db.execute('SELECT root_id,body FROM directories WHERE path=?', (path,)).fetchone()
            if old:
                require(old[0] == root['id'] and all(structural(before)[key] == decode(old[1])[key] for key in structural(before)), 'Literal directory identity changed')
                return
            row = dict(path=path, **identity(before), **{k: v for k, v in structural(before).items() if k not in ['dev', 'ino']}, attrs=attrs)
            counts['directories'] += 1
            db.execute('INSERT INTO directories VALUES(?,?,?,?,?,?,?)', (counts['directories'], root['id'], path, row['dev'], row['ino'], len(Path(path).relative_to(root['path']).parts), canonical(row)))
            hasher.update((canonical(dict(type='directory', rootId=root['id'], value=row)) + '\n').encode())
        finally:
            os.close(directory)

    def literal_members():
        selected = request['membership']
        require(selected['formatVersion'] == 1 and all(root['cutover'] == 'members' for root in roots), 'Literal selection cannot claim whole-root coverage or cutover')
        parent = strict_parent(selected['path'])
        fd = os.open(Path(selected['path']).name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
        os.close(parent)
        with os.fdopen(fd, 'rb') as stream:
            before = os.fstat(stream.fileno())
            require(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid() and before.st_nlink == 1 and not before.st_mode & 0o077 and before.st_size <= request['limits']['maximumMetadataBytes'], 'Literal selection is not a bounded private independent file')
            sha, rows = hashlib.sha256(), 0
            while True:
                raw = stream.readline(8193)
                if not raw:
                    break
                require(len(raw) <= 8192 and raw.endswith(b'\n'), 'Literal selection row is incomplete or exceeds8192 bytes')
                sha.update(raw)
                entry = decode(raw)
                require(set(entry) == {'rootId', 'path'} and isinstance(entry['path'], str), 'Literal selection rows need only rootId and relative path')
                relative = Path(entry['path'])
                require(entry['path'] == str(relative) and not relative.is_absolute() and len(relative.parts) <= 128 and all(part not in ['', '.', '..'] for part in relative.parts) and '\\' not in entry['path'] and '\0' not in entry['path'], 'Literal member path is not confined and normalized')
                root = next((root for root in roots if root['id'] == entry['rootId']), None)
                require(root is not None, 'Literal member names an undeclared root')
                path = str(Path(root['path']) / relative)
                require(len(path.encode()) <= 4096 and not excluded(path), 'Literal member is outside its byte bound or intersects an exclusion')
                if root['kind'] != 'task-world':
                    require(not any(part.lower() in request.get('protectedComponents', []) + ['level.dat', 'level.dat_old', 'session.lock'] for part in relative.parts), 'Protected literal member needs its actual separate role and preservation decision')
                literal_directory(root['path'], root)
                current = Path(root['path'])
                for part in relative.parts[:-1]:
                    current /= part
                    literal_directory(str(current), root)
                observed = os.stat(path, follow_symlinks=False)
                require(stat.S_ISREG(observed.st_mode) and observed.st_dev == root['device'] and (str(observed.st_dev), str(observed.st_ino)) not in excluded_ids, 'Literal member is not a same-volume unexcluded regular file')
                add_file(path, root, observed)
                rows += 1
            require(rows == selected['rows'] and 'sha256:' + sha.hexdigest() == selected['digest'], 'Literal membership count or exact source bytes differ')
            require(identity(os.fstat(stream.fileno())) == identity(before) and identity(os.stat(selected['path'], follow_symlinks=False)) == identity(before), 'Literal membership input changed during inspection')

    try:
        # Set the allocation ceiling before schema or member writes.
        page_size = db.execute('PRAGMA page_size').fetchone()[0]
        db.execute('PRAGMA max_page_count=' + str(request['limits']['maximumMetadataBytes'] // page_size))
        db.executescript(SCHEMA)
        bounded_database(db, request['limits'])
        for path in dict.fromkeys(exclusions):
            observed = protected_snapshot(path)
            db.execute('INSERT INTO protected VALUES(?,?)', (path, canonical(observed)))
            hasher.update((canonical(dict(type='protected', path=path, value=observed)) + '\n').encode())
            if observed['present']:
                excluded_ids.add((observed['identity']['dev'], observed['identity']['ino']))
        for keeper in request.get('keepers', []):
            observed = keeper_snapshot(keeper['path'], budget)
            require(observed['digest'] == keeper['digest'], 'Retained keeper bytes differ from their admitted canonical original')
            db.execute('INSERT INTO keepers VALUES(?,?,?,?)', (keeper['path'], observed['identity']['dev'], observed['identity']['ino'], canonical(observed)))
            hasher.update((canonical(dict(type='keeper', path=keeper['path'], value=observed)) + '\n').encode())
        for selected in request['roots']:
            root = dict(selected)
            for ancestor in [Path(root['path']), *Path(root['path']).parents]:
                value = os.stat(ancestor, follow_symlinks=False)
                require((str(value.st_dev), str(value.st_ino)) not in excluded_ids, 'Selected root is under a protected physical ancestor')
            observed = os.stat(root['path'], follow_symlinks=False)
            require(stat.S_ISDIR(observed.st_mode), 'Root is not a literal directory')
            root.update(identity=identity(observed), device=observed.st_dev, files=0, directories=0,
                        cutover=root.get('cutover', 'members'),
                        scopeEligible=not any(name.startswith(root['path'] + '/') for name in exclusions))
            roots.append(root)
            before = dict(counts)
            if request.get('membership'):
                root['scopeEligible'] = False
            else:
                visit(root['path'], root, 0)
            root['files'], root['directories'] = counts['files'] - before['files'], counts['directories'] - before['directories']
        if request.get('membership'):
            literal_members()
        # Exact counterpart may not be any selected physical inode, including case aliases.
        for (body,) in db.execute('SELECT body FROM members'):
            member = decode(body)
            before = member['before']
            require(not db.execute('SELECT 1 FROM keepers WHERE dev=? AND ino=?', (before['dev'], before['ino'])).fetchone(), 'Selected member aliases a retained keeper')
            if member.get('source'):
                other = member['source']['before']
                require(not db.execute('SELECT 1 FROM members WHERE dev=? AND ino=?', (other['dev'], other['ino'])).fetchone(), 'Retained source is part of the selected cohort')
        for path, body in db.execute('SELECT path,body FROM keepers'):
            require(keeper_snapshot(path, budget) == decode(body), 'Keeper changed during complete membership inspection')
    except Exception as error:
        reason = str(error)
        # Keep valid observed rows on a later cutoff/refusal. SQLite itself
        # rolls back the current transaction on SQLITE_FULL; older committed
        # pages remain available for a truthful partial result.
        db.commit()
    # This is an owned new index. Reserve pages, when created, remain available
    # for a truthful partial header after SQLITE_FULL or another refusal.
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='settlement_reserve'").fetchone():
        db.commit()
        release_database_reserve(db)
    for root in roots:
        root['files'] = db.execute('SELECT count(*) FROM members WHERE root_id=?', (root['id'],)).fetchone()[0]
        root['directories'] = db.execute('SELECT count(*) FROM directories WHERE root_id=?', (root['id'],)).fetchone()[0]
    counts['files'] = db.execute('SELECT count(*) FROM members').fetchone()[0]
    counts['directories'] = db.execute('SELECT count(*) FROM directories').fetchone()[0]
    counts['logicalBytes'], counts['allocatedBytes'], counts['maximumMemberBytes'] = 0, 0, 0
    for (body,) in db.execute('SELECT body FROM members'):
        observed = decode(body)['before']
        counts['logicalBytes'] += observed['size']
        counts['allocatedBytes'] += observed['allocated']
        counts['maximumMemberBytes'] = max(counts['maximumMemberBytes'], observed['size'])
    summary = dict(formatVersion=1, id=request['id'], target=request['target'], namespace=request['namespace'],
                   membershipKind='files' if request.get('membership') else 'tree',
                   selectionDigest=request.get('selectionDigest', 'sha256:' + hashlib.sha256(canonical(dict(roots=request['roots'], exclusions=request['exclusions'])).encode()).hexdigest()),
                   coverage='partial' if reason else 'complete', **counts,
                   roots=[{key: root[key] for key in ['id', 'path', 'kind', 'guarantee', 'sourceRoot', 'cutover', 'removeEmptyDirectories', 'identity', 'files', 'directories', 'scopeEligible'] if key in root} for root in roots],
                   policyDigest=request['policyDigest'], custodyDigest=request['custodyDigest'],
                   evidence=request['evidence'], limitations=['Membership observation is cooperative, not OS writer isolation.'] + (['Complete coverage refers to the declared literal selection, not its surrounding tree or world; unselected contents were not enumerated.'] if request.get('membership') else []) + ([reason] if reason else []))
    summary['snapshotDigest'] = 'sha256:' + hashlib.sha256(canonical(dict(header=summary, membershipDigest=hasher.hexdigest())).encode()).hexdigest()
    try:
        db.execute('INSERT INTO info VALUES(?,?)', ('summary', canonical(summary)))
        db.execute('INSERT INTO info VALUES(?,?)', ('format', 'moment-cohort-index/1'))
        db.commit()
    finally:
        db.close()
    os.chmod(output, 0o400)
    fd = os.open(output, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        sha = hashlib.sha256()
        while True:
            block = os.read(fd, 1048576)
            if not block:
                break
            sha.update(block)
        os.fsync(fd)
        summary['index'] = dict(path=str(output), digest='sha256:' + sha.hexdigest(), identity=identity(os.fstat(fd)))
    finally:
        os.close(fd)
    summary['metrics'] = dict(elapsedMillis=round((time.monotonic() - budget.start) * 1000), readBytes=budget.read_bytes,
                              peakRssBytes=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if LIB else 1024))
    return summary


def main():
    try:
        raw = sys.stdin.buffer.readline(524289)
        require(len(raw) <= 524288, 'Cohort request exceeds bounded frame')
        request = decode(raw)
        require(request['formatVersion'] == 1, 'Unsupported cohort native protocol')
        require(request['operation'] in ['index', 'run'], 'Unsupported cohort native operation')
        result = index_cohort(request) if request['operation'] == 'index' else run_cohort(request)
        print(canonical(dict(ok=True, value=result)), flush=True)
    except Exception as error:
        print(canonical(dict(ok=False, error=dict(code='CAPABILITY_UNAVAILABLE', message=str(error), retry='reconcile'))), flush=True)
        sys.exit(1)


# The source-pinned Node loader installs the effect module before calling main.
