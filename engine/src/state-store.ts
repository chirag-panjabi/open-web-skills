import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import { ensureSecureDir, redactSecrets, writeSecureFile } from "./security.ts";
import type { SourceStatus } from "./source-status.ts";

export type CircuitState = "closed" | "open" | "half_open";

export interface ProviderCircuitRecord {
  state: CircuitState;
  failures: number;
  openedAt: number | null;
  cooldownUntil: number | null;
  lastErrorStatus: SourceStatus | null;
  lastFailureAt: number | null;
  lastSuccessAt: number | null;
}

export interface CircuitBreakerOptions {
  stateFilePath?: string;
  failureThreshold?: number;
  defaultCooldownMs?: number;
  maxCooldownMs?: number;
  nowFn?: () => number;
}

export function getDefaultStateDir(): string {
  const fromEnv = process.env.OPEN_WEB_SKILLS_STATE_DIR?.trim();
  if (fromEnv) {
    return path.resolve(fromEnv);
  }
  return path.resolve(process.cwd(), ".research", "engine");
}

export class CircuitBreakerStore {
  private readonly filePath: string;
  private readonly failureThreshold: number;
  private readonly defaultCooldownMs: number;
  private readonly maxCooldownMs: number;
  private readonly nowFn: () => number;
  private records: Record<string, ProviderCircuitRecord>;

  constructor(options: CircuitBreakerOptions = {}) {
    this.filePath = options.stateFilePath ?? path.join(getDefaultStateDir(), "circuit-breakers.json");
    this.failureThreshold = options.failureThreshold ?? 3;
    this.defaultCooldownMs = options.defaultCooldownMs ?? 60_000;
    this.maxCooldownMs = options.maxCooldownMs ?? 300_000;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.records = this.load();
  }

  private load(): Record<string, ProviderCircuitRecord> {
    if (!existsSync(this.filePath)) {
      return {};
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf-8")) as {
        providers?: Record<string, ProviderCircuitRecord>;
      };
      return parsed.providers ?? {};
    } catch {
      return {};
    }
  }

  private save(): void {
    writeSecureFile(
      this.filePath,
      JSON.stringify({ updatedAt: new Date(this.nowFn()).toISOString(), providers: this.records }, null, 2) + "\n",
    );
  }

  private getOrCreate(provider: string): ProviderCircuitRecord {
    const existing = this.records[provider];
    if (existing) {
      return existing;
    }
    const created: ProviderCircuitRecord = {
      state: "closed",
      failures: 0,
      openedAt: null,
      cooldownUntil: null,
      lastErrorStatus: null,
      lastFailureAt: null,
      lastSuccessAt: null,
    };
    this.records[provider] = created;
    return created;
  }

  canRequest(provider: string): { allowed: boolean; state: CircuitState; retryAfterMs: number } {
    const now = this.nowFn();
    const rec = this.getOrCreate(provider);
    if (rec.state === "open") {
      const until = rec.cooldownUntil ?? (rec.openedAt ?? now) + this.defaultCooldownMs;
      if (now >= until) {
        rec.state = "half_open";
        this.save();
        return { allowed: true, state: "half_open", retryAfterMs: 0 };
      }
      return { allowed: false, state: "open", retryAfterMs: Math.max(0, until - now) };
    }
    return { allowed: true, state: rec.state, retryAfterMs: 0 };
  }

  recordSuccess(provider: string): void {
    const now = this.nowFn();
    const rec = this.getOrCreate(provider);
    rec.state = "closed";
    rec.failures = 0;
    rec.openedAt = null;
    rec.cooldownUntil = null;
    rec.lastErrorStatus = null;
    rec.lastSuccessAt = now;
    this.save();
  }

  recordFailure(provider: string, status: SourceStatus, retryAfterMs?: number): ProviderCircuitRecord {
    const now = this.nowFn();
    const rec = this.getOrCreate(provider);
    rec.failures += 1;
    rec.lastErrorStatus = status;
    rec.lastFailureAt = now;

    const immediateOpen = status === "auth-failed" || status === "payment-required" || status === "rate-limited";
    if (rec.state === "half_open" || immediateOpen || rec.failures >= this.failureThreshold) {
      const requestedCooldown = retryAfterMs && retryAfterMs > 0 ? retryAfterMs : this.defaultCooldownMs;
      const cappedCooldown = Math.min(requestedCooldown, this.maxCooldownMs);
      rec.state = "open";
      rec.openedAt = now;
      rec.cooldownUntil = now + cappedCooldown;
    }
    this.save();
    return { ...rec };
  }

  reset(provider?: string): void {
    if (provider) {
      delete this.records[provider];
    } else {
      this.records = {};
    }
    this.save();
  }

  getSnapshot(): Record<string, ProviderCircuitRecord> {
    const out: Record<string, ProviderCircuitRecord> = {};
    for (const [k, v] of Object.entries(this.records)) {
      out[k] = { ...v };
    }
    return out;
  }
}

export interface CacheEntry<T = unknown> {
  key: string;
  createdAt: number;
  ttlMs: number;
  value: T;
}

export interface ResponseCacheOptions {
  cacheDir?: string;
  defaultTtlMs?: number;
  nowFn?: () => number;
}

export class ResponseCache {
  private readonly cacheDir: string;
  private readonly defaultTtlMs: number;
  private readonly nowFn: () => number;

  constructor(options: ResponseCacheOptions = {}) {
    this.cacheDir = options.cacheDir ?? path.join(getDefaultStateDir(), "cache");
    this.defaultTtlMs = options.defaultTtlMs ?? 3_600_000;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  private keyPath(key: string): string {
    const digest = createHash("sha256").update(key).digest("hex");
    return path.join(this.cacheDir, `${digest}.json`);
  }

  get<T>(key: string, maxAgeHours?: number): { hit: true; value: T; ageMs: number } | { hit: false } {
    if (maxAgeHours !== undefined && maxAgeHours <= 0) {
      return { hit: false };
    }
    const filePath = this.keyPath(key);
    if (!existsSync(filePath)) {
      return { hit: false };
    }
    try {
      const entry = JSON.parse(readFileSync(filePath, "utf-8")) as CacheEntry<T>;
      const now = this.nowFn();
      const ageMs = Math.max(0, now - entry.createdAt);
      const effectiveTtl =
        maxAgeHours !== undefined ? Math.min(entry.ttlMs, maxAgeHours * 3_600_000) : entry.ttlMs;
      if (ageMs > effectiveTtl) {
        return { hit: false };
      }
      return { hit: true, value: entry.value, ageMs };
    } catch {
      return { hit: false };
    }
  }

  set<T>(key: string, value: T, ttlMs: number = this.defaultTtlMs): void {
    ensureSecureDir(this.cacheDir);
    const entry: CacheEntry<T> = {
      key,
      createdAt: this.nowFn(),
      ttlMs,
      value,
    };
    writeSecureFile(this.keyPath(key), JSON.stringify(entry) + "\n");
  }

  pruneExpired(): number {
    if (!existsSync(this.cacheDir)) {
      return 0;
    }
    const now = this.nowFn();
    let removed = 0;
    for (const file of readdirSync(this.cacheDir)) {
      if (!file.endsWith(".json")) {
        continue;
      }
      const fullPath = path.join(this.cacheDir, file);
      try {
        const entry = JSON.parse(readFileSync(fullPath, "utf-8")) as CacheEntry;
        if (now - entry.createdAt > entry.ttlMs) {
          unlinkSync(fullPath);
          removed += 1;
        }
      } catch {
        unlinkSync(fullPath);
        removed += 1;
      }
    }
    return removed;
  }
}

export interface RunTelemetryEvent {
  timestamp: string;
  kind: "search" | "fetch" | "monitor" | "doctor";
  provider?: string;
  sourceStatus: SourceStatus;
  latencyMs?: number;
  detail?: string;
}

export function getDefaultTelemetryPath(): string {
  return path.join(getDefaultStateDir(), "telemetry.jsonl");
}

export function recordRunTelemetry(event: RunTelemetryEvent, telemetryFilePath: string = getDefaultTelemetryPath()): void {
  const safeEvent: RunTelemetryEvent = {
    ...event,
    detail: event.detail ? redactSecrets(event.detail) : undefined,
  };
  ensureSecureDir(path.dirname(telemetryFilePath));
  appendFileSync(telemetryFilePath, JSON.stringify(safeEvent) + "\n", { encoding: "utf-8", mode: 0o600 });
  chmodSync(telemetryFilePath, 0o600);
}

export function readRunTelemetry(telemetryFilePath: string = getDefaultTelemetryPath()): RunTelemetryEvent[] {
  if (!existsSync(telemetryFilePath)) {
    return [];
  }
  const lines = readFileSync(telemetryFilePath, "utf-8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const events: RunTelemetryEvent[] = [];
  for (const line of lines) {
    try {
      events.push(JSON.parse(line) as RunTelemetryEvent);
    } catch {
      // Skip corrupt telemetry lines
    }
  }
  return events;
}
