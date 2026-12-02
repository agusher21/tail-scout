/**
 * Storage interface for watchlists / paper trades (phase 2).
 * Phase 1 ships the interface + a local file fallback so work proceeds
 * without any account signup. Upstash Redis is used automatically when
 * UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are set.
 */
import { promises as fs } from "fs";
import path from "path";

export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec?: number): Promise<void>;
  del(key: string): Promise<void>;
}

function safeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_:-]/g, "_");
}

export class FileStore implements Store {
  private dir: string;
  constructor(dir?: string) {
    // On Vercel the filesystem is read-only except /tmp. /tmp persists
    // per function instance (warm invocations share it) but is NOT
    // shared across instances — watchlists/paper/alerts may disappear
    // when a request lands on a fresh instance. Upstash Redis (when
    // configured) is the durable store; this fallback is best-effort.
    this.dir =
      dir ??
      (process.env.VERCEL
        ? "/tmp/tail-scout-data"
        : path.join(process.cwd(), "data"));
  }
  private file(key: string): string {
    return path.join(this.dir, `${safeKey(key)}.json`);
  }
  async get(key: string): Promise<string | null> {
    try {
      const raw = await fs.readFile(this.file(key), "utf8");
      const rec = JSON.parse(raw) as { value: string; expiresAt: number | null };
      if (rec.expiresAt && Date.now() > rec.expiresAt) {
        await this.del(key).catch(() => undefined);
        return null;
      }
      return rec.value;
    } catch {
      return null;
    }
  }
  async set(key: string, value: string, ttlSec?: number): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    const rec = {
      value,
      expiresAt: ttlSec ? Date.now() + ttlSec * 1000 : null,
    };
    await fs.writeFile(this.file(key), JSON.stringify(rec), "utf8");
  }
  async del(key: string): Promise<void> {
    await fs.unlink(this.file(key)).catch(() => undefined);
  }
}

export class UpstashStore implements Store {
  private url: string;
  private token: string;
  constructor(url: string, token: string) {
    this.url = url.replace(/\/$/, "");
    this.token = token;
  }
  private async call(path: string): Promise<unknown> {
    const res = await fetch(`${this.url}${path}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
    return (await res.json()) as unknown;
  }
  async get(key: string): Promise<string | null> {
    const data = (await this.call(`/get/${encodeURIComponent(key)}`)) as {
      result?: string | null;
    };
    return data.result ?? null;
  }
  async set(key: string, value: string, ttlSec?: number): Promise<void> {
    const ttl = ttlSec ? `/EX/${ttlSec}` : "";
    await this.call(
      `/set/${encodeURIComponent(key)}/${encodeURIComponent(value)}${ttl}`,
    );
  }
  async del(key: string): Promise<void> {
    await this.call(`/del/${encodeURIComponent(key)}`);
  }
}

/** Upstash when configured, otherwise the local file fallback. */
export function getStore(env: NodeJS.ProcessEnv = process.env): Store {
  const url = (env.UPSTASH_REDIS_REST_URL || "").trim();
  const token = (env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (url && token) return new UpstashStore(url, token);
  return new FileStore();
}
