import { randomBytes } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

// sockaddr_un.sun_path is 104 bytes on Darwin, including the terminator.
export function localGuardPathFits(directory) {
  return Buffer.byteLength(join(directory,'r-'+'0'.repeat(32)))<104;
}

// A local observation can outlive the RPC packet that describes it. The
// listener has no protocol and carries no data. A successful nonblocking
// connect is the receiver's observation point. Never reuse a closed name.
export class ReadGuards {
  #active = new Map();
  #closed = false;

  constructor(directory) {
    this.directory = directory;
  }

  issue(contextId, revision, principalId, grant) {
    if (this.#closed) return;
    const key = JSON.stringify([contextId, revision, principalId, grant ?? null]);
    const current = this.#active.get(key);
    if (current) return current.name;
    if (this.#active.size >= 64) return;
    const name = 'r-' + randomBytes(16).toString('hex');
    const path = join(this.directory, name);
    if (!localGuardPathFits(this.directory)) return;
    const server = createServer(socket => socket.destroy());
    const retire = () => {
      if (this.#active.get(key)?.name !== name) return;
      this.#active.delete(key);
      clearTimeout(timer);
      server.close();
    };
    const timer = setTimeout(retire, 30000).unref();
    server.unref().on('error', retire);
    try {
      const info = lstatSync(this.directory);
      if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) ||
          realpathSync(this.directory) !== this.directory) return;
      server.listen(path);
      if (!server.listening) return;
      this.#active.set(key, {contextId, name, retire});
      return name;
    } catch {
      return;
    } finally {
      if (!this.#active.has(key)) {
        clearTimeout(timer);
        if (server.listening) server.close();
      }
    }
  }

  // Run on the single writer before COMMIT, including updates to grants.
  // Rolling back can cost the viewer a reread. It cannot revive a guard.
  invalidate(contextId) {
    for (const reader of this.#active.values())
      if (reader.contextId === contextId) reader.retire();
  }

  close() {
    this.#closed = true;
    for (const reader of this.#active.values()) reader.retire();
  }
}
