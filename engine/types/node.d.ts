declare namespace NodeJS {
  interface ProcessEnv {
    [key: string]: string | undefined;
  }
  interface ErrnoException extends Error {
    errno?: number;
    code?: string;
    path?: string;
    syscall?: string;
  }
  interface Process {
    argv: string[];
    env: ProcessEnv;
    pid: number;
    platform: string;
    version: string;
    exitCode?: number | string | null;
    cwd(): string;
    stdin: ReadableStream<Uint8Array> & {
      setEncoding(encoding: string): void;
      on(event: string, listener: (...args: any[]) => void): any;
    };
    stdout: {
      write(chunk: string | Uint8Array): boolean;
    };
    stderr: {
      write(chunk: string | Uint8Array): boolean;
    };
  }
}

declare var process: NodeJS.Process;

declare var console: {
  log(...data: unknown[]): void;
  error(...data: unknown[]): void;
  warn(...data: unknown[]): void;
};

declare function setTimeout(callback: (...args: any[]) => void, ms?: number, ...args: any[]): number;
declare function clearTimeout(timeoutId: number | ReturnType<typeof setTimeout> | null | undefined): void;

declare class Buffer extends Uint8Array {
  static from(data: string | ArrayBufferView | ArrayLike<number>, encoding?: string): Buffer;
  static concat(list: ReadonlyArray<Uint8Array>, totalLength?: number): Buffer;
  static byteLength(str: string, encoding?: string): number;
  toString(encoding?: string): string;
}

declare class URLSearchParams {
  constructor(init?: string | Record<string, string> | Iterable<[string, string]>);
  get(name: string): string | null;
  has(name: string): boolean;
  set(name: string, value: string): void;
  append(name: string, value: string): void;
  delete(name: string): void;
  toString(): string;
  entries(): IterableIterator<[string, string]>;
}

declare class URL {
  constructor(url: string | URL, base?: string | URL);
  href: string;
  origin: string;
  protocol: string;
  username: string;
  password: string;
  host: string;
  hostname: string;
  port: string;
  pathname: string;
  search: string;
  searchParams: URLSearchParams;
  hash: string;
  toString(): string;
}

declare class Headers {
  constructor(init?: HeadersInit);
  get(name: string): string | null;
  set(name: string, value: string): void;
  has(name: string): boolean;
  entries(): IterableIterator<[string, string]>;
}

type HeadersInit = Headers | Record<string, string> | Array<[string, string]>;

declare class AbortSignal {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: string, listener: () => void): void;
}

declare class AbortController {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
}

declare class DOMException extends Error {
  constructor(message?: string, name?: string);
}

interface RequestInit {
  method?: string;
  headers?: HeadersInit;
  body?: string | Uint8Array;
  redirect?: "follow" | "error" | "manual";
  signal?: AbortSignal;
}

interface ReadableStreamDefaultReader<R = Uint8Array> {
  read(): Promise<{ done: boolean; value?: R }>;
  cancel(reason?: unknown): Promise<void>;
  releaseLock(): void;
}

interface ReadableStream<R = Uint8Array> {
  getReader(): ReadableStreamDefaultReader<R>;
  cancel(reason?: unknown): Promise<void>;
}

declare class Response {
  constructor(body?: string | Uint8Array | null, init?: { status?: number; statusText?: string; headers?: HeadersInit });
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly body: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

declare function fetch(input: string | URL, init?: RequestInit): Promise<Response>;

declare module "node:assert/strict" {
  function assert(value: unknown, message?: string | Error): asserts value;
  namespace assert {
    export function ok(value: unknown, message?: string | Error): asserts value;
    export function equal<T>(actual: unknown, expected: T, message?: string | Error): asserts actual is T;
    export function deepEqual(actual: unknown, expected: unknown, message?: string | Error): void;
    export function match(value: string, regExp: RegExp, message?: string | Error): void;
    export function rejects(fn: (() => Promise<unknown>) | Promise<unknown>, message?: string | RegExp | Error): Promise<void>;
    export function throws(fn: () => unknown, message?: string | RegExp | Error): void;
  }
  export default assert;
}

declare module "node:child_process" {
  export interface SpawnSyncOptions {
    shell?: boolean;
    encoding?: string;
    timeout?: number;
    input?: string;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  }
  export interface SpawnSyncReturns<T = string> {
    pid: number;
    output: Array<T | null>;
    stdout: T;
    stderr: T;
    status: number | null;
    signal: string | null;
    error?: Error;
  }
  export function spawnSync(
    command: string,
    args?: readonly string[],
    options?: SpawnSyncOptions,
  ): SpawnSyncReturns<string>;
}

declare module "node:crypto" {
  export interface Hash {
    update(data: string | Uint8Array): Hash;
    digest(encoding: "hex" | "base64"): string;
  }
  export function createHash(algorithm: string): Hash;
}

declare module "node:dns" {
  export interface LookupAddress {
    address: string;
    family: number;
  }
  const dns: {
    promises: {
      lookup(hostname: string, options: { all: true }): Promise<LookupAddress[]>;
    };
  };
  export default dns;
}

declare module "node:fs" {
  export interface Stats {
    mode: number;
    size: number;
    isDirectory(): boolean;
    isFile(): boolean;
  }
  export interface Dirent {
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
  }
  export function appendFileSync(path: string, data: string, options?: { encoding?: string; mode?: number }): void;
  export function chmodSync(path: string, mode: number): void;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): void;
  export function readdirSync(path: string): string[];
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  export function readFileSync(path: string, encoding: "utf-8" | "utf8"): string;
  export function realpathSync(path: string): string;
  export function renameSync(oldPath: string, newPath: string): void;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function statSync(path: string): Stats;
  export function unlinkSync(path: string): void;
  export function writeFileSync(path: string, data: string, options?: string | { encoding?: string; mode?: number }): void;
  export function mkdtempSync(prefix: string): string;
}

declare module "node:net" {
  const net: {
    isIP(input: string): number;
    isIPv4(input: string): boolean;
    isIPv6(input: string): boolean;
  };
  export default net;
}

declare module "node:os" {
  export function tmpdir(): string;
}

declare module "node:path" {
  const pathApi: {
    basename(p: string, suffix?: string): string;
    dirname(p: string): string;
    extname(p: string): string;
    join(...paths: string[]): string;
    relative(from: string, to: string): string;
    resolve(...paths: string[]): string;
  };
  export default pathApi;
}

declare module "node:test" {
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
}

declare module "node:url" {
  export function fileURLToPath(url: string | URL): string;
  export function pathToFileURL(path: string): URL;
}

declare module "node:readline" {
  export interface Interface {
    on(event: "line", listener: (line: string) => void): this;
    on(event: "close", listener: () => void): this;
    close(): void;
  }
  export function createInterface(options: { input: unknown; crlfDelay?: number }): Interface;
}
