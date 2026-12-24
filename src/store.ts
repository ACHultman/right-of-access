import { mkdir, open, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { FILE_FORMAT, FILE_VERSION, FileError, MAX_REQUESTS, parseFile, parseRequest, serializeFile, type TrackedRequest } from "./core/tracker.js";

/**
 * The server's local state: one JSON file of tracked requests. It is the
 * same file the web app exports and imports, so a person can move their
 * tracker between the browser and an agent by moving one file.
 */

/** An error whose message is safe and useful to hand to the model as is. */
export class StoreError extends Error {
  override name = "StoreError";
}

export const FILE_NAME = "requests.json";

/** A lock older than this was left behind by a process that died holding it. A write takes milliseconds. */
const LOCK_STALE_MS = 5000;
/** Longer than the stale window, so a waiter outlasts a dead process's lock instead of giving up on it. */
const LOCK_WAIT_MS = 8000;

/**
 * Where the file lives: $RIGHT_OF_ACCESS_DATA_DIR if set, otherwise
 * $XDG_DATA_HOME/right-of-access, %LOCALAPPDATA%\right-of-access on Windows,
 * and ~/.local/share/right-of-access everywhere else.
 *
 * A leading "~" in the variable is expanded, because MCP client configs pass
 * env values through without a shell. A relative path is refused, and a
 * relative XDG_DATA_HOME is ignored as the XDG spec requires: a server's
 * working directory is whatever the client happened to start it in.
 */
export function defaultDataDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const explicit = env.RIGHT_OF_ACCESS_DATA_DIR;
  if (explicit) {
    if (explicit === "~") return home;
    if (explicit.startsWith("~/") || (platform === "win32" && explicit.startsWith("~\\"))) {
      return join(home, explicit.slice(2));
    }
    if (!isAbsolute(explicit)) {
      throw new Error(`RIGHT_OF_ACCESS_DATA_DIR is "${explicit}". It has to be an absolute path, or start with ~/.`);
    }
    return explicit;
  }
  const xdg = env.XDG_DATA_HOME;
  const base =
    xdg && isAbsolute(xdg)
      ? xdg
      : platform === "win32" && env.LOCALAPPDATA
        ? env.LOCALAPPDATA
        : join(home, ".local", "share");
  return join(base, "right-of-access");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

/** The fields an update may set. `null` clears a field. */
export type RequestPatch = Partial<{
  [K in "receivedOn" | "extension" | "response" | "followedUpOn" | "escalatedOn" | "notes"]: TrackedRequest[K] | null;
}>;

export class RequestStore {
  readonly file: string;
  readonly #lock: string;

  constructor(readonly dir: string) {
    this.file = join(dir, FILE_NAME);
    this.#lock = `${this.file}.lock`;
  }

  async list(): Promise<TrackedRequest[]> {
    return this.#read();
  }

  async get(id: string): Promise<TrackedRequest | null> {
    return (await this.#read()).find((request) => request.id === id) ?? null;
  }

  /**
   * Adds a request, or returns the one already stored under the same id.
   * The id is made from the request itself, so calling this twice with the
   * same request stores it once.
   */
  async add(request: TrackedRequest): Promise<{ request: TrackedRequest; created: boolean }> {
    return this.#exclusive(async () => {
      const requests = await this.#read();
      const existing = requests.find((found) => found.id === request.id);
      if (existing) return { request: existing, created: false };
      if (requests.length >= MAX_REQUESTS) {
        throw new StoreError(`There are already ${MAX_REQUESTS} requests, which is the limit. Remove finished ones in the web app first.`);
      }
      await this.#write([...requests, request]);
      return { request, created: true };
    });
  }

  /** Sets fields on one request and returns it, or null if there is no such request. */
  async update(id: string, patch: RequestPatch, now: Date): Promise<TrackedRequest | null> {
    return this.#exclusive(async () => {
      const requests = await this.#read();
      const found = requests.find((request) => request.id === id);
      if (!found) return null;
      const next: Record<string, unknown> = { ...found };
      let changed = false;
      for (const [key, value] of Object.entries(patch) as [string, unknown][]) {
        if (value === undefined) continue;
        if (value === null) {
          if (key in next) changed = true;
          Reflect.deleteProperty(next, key);
        } else {
          if (JSON.stringify(next[key]) !== JSON.stringify(value)) changed = true;
          next[key] = value;
        }
      }
      // Setting a field to the value it already has is not a change, which
      // is what makes a repeated call leave the file exactly as it was.
      if (!changed) return found;
      next.updatedAt = now.toISOString();
      let checked: TrackedRequest;
      try {
        checked = parseRequest(next, "The updated request");
      } catch (error) {
        throw new StoreError(error instanceof Error ? error.message : String(error));
      }
      await this.#write(requests.map((request) => (request.id === id ? checked : request)));
      return checked;
    });
  }

  async #read(): Promise<TrackedRequest[]> {
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch (error) {
      if (codeOf(error) === "ENOENT") return [];
      throw new StoreError(`Could not read the requests file at ${this.file}: ${codeOf(error) ?? "unknown error"}.`);
    }
    try {
      return parseFile(text).requests;
    } catch (error) {
      const why = error instanceof FileError ? error.message : "It could not be read.";
      throw new StoreError(`The requests file at ${this.file} is not usable. ${why} Export a fresh file from the web app, or move this one aside.`);
    }
  }

  /** Write beside the file and rename over it, so a crash cannot leave half a file. */
  async #write(requests: TrackedRequest[]): Promise<void> {
    const temp = `${this.file}.${process.pid}.tmp`;
    try {
      await writeFile(temp, serializeFile(requests, new Date()), { mode: 0o600 });
      await rename(temp, this.file);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw new StoreError(`Could not write the requests file at ${this.file}: ${codeOf(error) ?? "unknown error"}.`);
    }
  }

  /**
   * One writer at a time, across processes: two clients often run the same
   * server against the same directory. The lock is a file created with the
   * exclusive flag, which is atomic on every platform Node runs on.
   */
  async #exclusive<T>(work: () => Promise<T>): Promise<T> {
    const unusable = (error: unknown) =>
      new StoreError(`Could not write to the data directory ${this.dir}: ${codeOf(error) ?? "unknown error"}.`);
    await mkdir(this.dir, { recursive: true, mode: 0o700 }).catch((error: unknown) => {
      throw unusable(error);
    });
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        await (await open(this.#lock, "wx")).close();
        break;
      } catch (error) {
        // Windows reports EPERM for a lock file another process is deleting.
        // Anywhere else EPERM means what it says, and waiting will not help.
        const contended = codeOf(error) === "EEXIST" || (codeOf(error) === "EPERM" && process.platform === "win32");
        if (!contended) throw unusable(error);
        const age = await stat(this.#lock).then((s) => Date.now() - s.mtimeMs, () => 0);
        if (age > LOCK_STALE_MS) await unlink(this.#lock).catch(() => undefined);
        else if (Date.now() > deadline) {
          throw new StoreError(`The requests file at ${this.file} is busy. Try again in a moment.`);
        } else await sleep(10 + Math.random() * 30);
      }
    }
    try {
      return await work();
    } finally {
      await unlink(this.#lock).catch(() => undefined);
    }
  }
}

export { FILE_FORMAT, FILE_VERSION };
