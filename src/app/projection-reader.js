import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// Identity of the inode a read handle was opened from. dev+ino identify the
// inode; mtimeNs+size catch an in-place rewrite (same inode, new bytes).
// bigint stats keep the nanosecond timestamp exact.
function fileIdentity(filePath) {
  const stats = statSync(filePath, { bigint: true });
  return {
    dev: String(stats.dev),
    ino: String(stats.ino),
    mtimeNs: String(stats.mtimeNs),
    size: String(stats.size),
  };
}

function sameIdentity(left, right) {
  return (
    left !== null &&
    right !== null &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mtimeNs === right.mtimeNs &&
    left.size === right.size
  );
}

/**
 * A read-only projection handle that follows the file on disk.
 *
 * The nightly rebuild publishes with `renameSync`, which creates a NEW inode.
 * A `DatabaseSync` opened once and held for the process lifetime keeps reading
 * the DELETED file's rows — silently, with no error — so a running server
 * would serve stale data forever after a rebuild. This reader stats the path
 * on every access and re-opens the handle when the identity changes, so the
 * server picks up a rebuild without a restart (#178).
 *
 * It fails CLOSED only when the on-disk identity is genuinely unknown (stat
 * fails) or the re-open itself fails; it never caches that failure, so the
 * next access retries and a transient rename race heals. The cache identity
 * exposes the inode actually being read plus a generation counter — NOT the
 * path mtime, which changes on an inode swap but cannot see that the held
 * handle is still serving the old inode.
 */
export class ProjectionReader {
  #path;
  #db = null;
  #identity = null;
  #generation = 0;

  constructor(path) {
    this.#path = path;
  }

  get path() {
    return this.#path;
  }

  /** Number of times the handle has been opened (initial open is 1). */
  get generation() {
    return this.#generation;
  }

  /**
   * Returns the live read-only handle, re-opening it first if the file on disk
   * has been replaced or rewritten since the current handle was opened.
   * Throws (fail closed) when the file cannot be stat-ed or opened.
   */
  getDb() {
    const onDisk = fileIdentity(this.#path);
    if (this.#db === null || !sameIdentity(this.#identity, onDisk)) {
      this.#reopen(onDisk);
    }
    return this.#db;
  }

  #reopen(onDisk) {
    const next = new DatabaseSync(this.#path, { readOnly: true });
    const previous = this.#db;
    this.#db = next;
    this.#identity = onDisk;
    this.#generation += 1;
    if (previous) {
      try { previous.close(); } catch { /* the old handle is discarded */ }
    }
  }

  /**
   * Cache identity for the opened handle. Includes the inode being read and a
   * generation counter, so a rebuild (new inode) or a re-open changes it.
   * Null before the first successful open.
   */
  get cacheIdentity() {
    if (this.#identity === null) return null;
    const { dev, ino, mtimeNs, size } = this.#identity;
    return `${dev}:${ino}:${mtimeNs}:${size}:${this.#generation}`;
  }

  close() {
    if (this.#db) {
      this.#db.close();
      this.#db = null;
      this.#identity = null;
    }
  }
}
