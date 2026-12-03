import { createInterface } from "node:readline";
import { runDoctor } from "./doctor.ts";
import { safeFetch } from "./fetcher.ts";
import type { FetchLike } from "./fetcher.ts";
import { planTier0Targets, runPreflight } from "./preflight.ts";
import { hedgedSearch } from "./router.ts";
import { redactSecrets, validateOutboundUrl } from "./security.ts";
import type { ValidateUrlOptions } from "./security.ts";
import { auditWriterOutput } from "./writer-audit.ts";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface McpDeps {
  fetchFn?: FetchLike;
  lookupFn?: ValidateUrlOptions["lookupFn"];
  env?: NodeJS.ProcessEnv;
}

const MCP_TOOLS = [
  {
    name: "web_preflight",
    description: "Run 5-class query-trap preflight, 8-intent classification, query sharpening, and skill routing.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: { query: { type: "string" } },
    },
  },
  {
    name: "web_validate_url",
    description: "Validate an outbound URL against SSRF, scheme, userinfo, private IP, and cloud metadata blocks.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: { type: "string" },
        allowPrivate: { type: "boolean" },
      },
    },
  },
  {
    name: "web_probe_tier0",
    description: "Plan Tier-0 zero-key API/Markdown/llms.txt endpoints for a target URL.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: { type: "string" },
        disableQuirks: { type: "boolean" },
      },
    },
  },
  {
    name: "web_fetch",
    description: "SSRF-safe fetch with resource-scoped domain-quirks, Markdown extraction, and <untrusted-web-data> wrapping.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: { type: "string" },
        disableQuirks: { type: "boolean" },
        query: { type: "string" },
        spans: { type: "boolean" },
      },
    },
  },
  {
    name: "web_search",
    description: "Hedged multi-provider web search with circuit breakers, domain diversity cap, and <untrusted-web-data> snippets.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        mode: { type: "string", enum: ["search", "research"] },
        maxResults: { type: "number" },
        maxPerDomain: { type: "number" },
        tier0Only: { type: "boolean" },
        spans: { type: "boolean" },
      },
    },
  },
  {
    name: "web_doctor",
    description: "Audit Tier-0 binaries and Tier-1/2 env var readiness without exposing secret values.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "web_audit_writer",
    description: "Run the Non-Searching Writer Firewall checking retrieved URLs and uncited factual claims.",
    inputSchema: {
      type: "object",
      required: ["reportMarkdown", "retrievedUrls"],
      properties: {
        reportMarkdown: { type: "string" },
        retrievedUrls: { type: "array", items: { type: "string" } },
        checkUncitedClaims: { type: "boolean" },
      },
    },
  },
] as const;

function toolTextResult(payload: unknown, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

export async function handleMcpMessage(
  msg: JsonRpcRequest,
  deps: McpDeps = {},
): Promise<JsonRpcResponse | null> {
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return {
      jsonrpc: "2.0",
      id: msg.id ?? null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
    };
  }

  if (msg.id === undefined) {
    // Notification (e.g., notifications/initialized) -> no response
    return null;
  }

  const id = msg.id;

  if (msg.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "open-web-skills-engine", version: "0.1.0" },
      },
    };
  }

  if (msg.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (msg.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  }

  if (msg.method === "tools/call") {
    const params = msg.params ?? {};
    const name = String(params.name ?? "");
    const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
    try {
      if (name === "web_preflight") {
        return { jsonrpc: "2.0", id, result: toolTextResult(runPreflight(String(args.query ?? ""))) };
      }
      if (name === "web_validate_url") {
        const normalized = await validateOutboundUrl(String(args.url ?? ""), {
          allowPrivate: Boolean(args.allowPrivate),
          lookupFn: deps.lookupFn,
        });
        return { jsonrpc: "2.0", id, result: toolTextResult({ ok: true, url: normalized }) };
      }
      if (name === "web_probe_tier0") {
        const plan = await planTier0Targets(String(args.url ?? ""), {
          disableQuirks: Boolean(args.disableQuirks),
        });
        return { jsonrpc: "2.0", id, result: toolTextResult(plan) };
      }
      if (name === "web_fetch") {
        const res = await safeFetch(String(args.url ?? ""), {
          fetchFn: deps.fetchFn,
          lookupFn: deps.lookupFn,
          disableQuirks: Boolean(args.disableQuirks),
          query: typeof args.query === "string" ? args.query : undefined,
          spans: Boolean(args.spans),
          wrapUntrusted: true,
        });
        return { jsonrpc: "2.0", id, result: toolTextResult({ ...res, body: undefined }, !res.ok) };
      }
      if (name === "web_search") {
        const res = await hedgedSearch(String(args.query ?? ""), {
          env: deps.env,
          fetchFn: deps.fetchFn,
          mode: args.mode === "research" ? "research" : "search",
          maxResults: typeof args.maxResults === "number" ? args.maxResults : undefined,
          maxPerDomain: typeof args.maxPerDomain === "number" ? args.maxPerDomain : undefined,
          tier0Only: Boolean(args.tier0Only),
          spans: Boolean(args.spans),
          wrapUntrusted: true,
        });
        return {
          jsonrpc: "2.0",
          id,
          result: toolTextResult(res, res.sourceStatus !== "ok" && res.sourceStatus !== "no-results"),
        };
      }
      if (name === "web_doctor") {
        return { jsonrpc: "2.0", id, result: toolTextResult(runDoctor(deps.env)) };
      }
      if (name === "web_audit_writer") {
        const retrieved = Array.isArray(args.retrievedUrls) ? args.retrievedUrls.map(String) : [];
        const audit = auditWriterOutput(String(args.reportMarkdown ?? ""), retrieved, {
          checkUncitedClaims: args.checkUncitedClaims !== false,
        });
        return { jsonrpc: "2.0", id, result: toolTextResult(audit, !audit.valid) };
      }
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unknown tool: ${name}` },
      };
    } catch (err) {
      const msgText = redactSecrets(err instanceof Error ? err.message : String(err));
      return { jsonrpc: "2.0", id, result: toolTextResult({ ok: false, error: msgText }, true) };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${msg.method}` },
  };
}

export async function runStdioMcpServer(deps: McpDeps = {}): Promise<number> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  return await new Promise<number>((resolve) => {
    let pending = Promise.resolve();
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      pending = pending.then(async () => {
        try {
          const parsed = JSON.parse(trimmed) as JsonRpcRequest;
          const resp = await handleMcpMessage(parsed, deps);
          if (resp) {
            process.stdout.write(JSON.stringify(resp) + "\n");
          }
        } catch {
          process.stdout.write(
            JSON.stringify({
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: "Parse error" },
            }) + "\n",
          );
        }
      });
    });
    rl.on("close", () => {
      pending.then(() => resolve(0));
    });
  });
}
