import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateOutboundUrl } from "./security.ts";
import type { ValidateUrlOptions } from "./security.ts";

export type QuirkEndpointScope = "resource" | "site-index";

export interface DomainQuirkEndpoint {
  name: string;
  pathPattern: string;
  urlTemplate: string;
  format: "json" | "markdown" | "xml" | "text" | "rss" | "atom" | "html";
  scope?: QuirkEndpointScope;
}

export interface DomainQuirkRecipe {
  schemaVersion: string;
  domain: string;
  aliases: string[];
  kind: string;
  tier: 0 | 1 | 2;
  prefer: string[];
  llmsTxt: string | null;
  endpoints: DomainQuirkEndpoint[];
  selectors: {
    include: string[];
    exclude: string[];
  };
  headers: Record<string, string>;
  notes: string;
  compliance: string;
}

export interface ResolvedDomainQuirk {
  domain: string;
  kind: string;
  tier: 0 | 1 | 2;
  prefer: string[];
  llmsTxt: string | null;
  matchedEndpoints: Array<{
    name: string;
    url: string;
    format: DomainQuirkEndpoint["format"];
    scope: QuirkEndpointScope;
  }>;
  selectors: {
    include: string[];
    exclude: string[];
  };
  headers: Record<string, string>;
  notes: string;
  compliance: string;
}

const DEFAULT_QUIRKS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "domain-quirks",
  "domains",
);

export function getDefaultQuirksDir(): string {
  return DEFAULT_QUIRKS_DIR;
}

export function loadDomainQuirks(quirksDir: string = DEFAULT_QUIRKS_DIR): DomainQuirkRecipe[] {
  if (!quirksDir || !existsSync(quirksDir)) {
    return [];
  }
  const files = readdirSync(quirksDir)
    .filter((name) => name.endsWith(".json"))
    .sort();

  const recipes: DomainQuirkRecipe[] = [];
  for (const file of files) {
    const raw = readFileSync(path.join(quirksDir, file), "utf-8");
    const parsed = JSON.parse(raw) as DomainQuirkRecipe;
    if (parsed && typeof parsed.domain === "string" && parsed.schemaVersion === "1.0.0") {
      recipes.push(parsed);
    }
  }
  return recipes;
}

function hostMatchesRecipe(host: string, recipe: DomainQuirkRecipe): boolean {
  const candidates = [recipe.domain, ...(recipe.aliases ?? [])].map((d) => d.toLowerCase());
  return candidates.some((candidate) => host === candidate || host.endsWith(`.${candidate}`));
}

function applyCaptureTransform(value: string, transform?: string, inQuery: boolean = false): string {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    decoded = value;
  }
  if (
    value.includes("..") ||
    decoded.includes("..") ||
    value.includes("\r") ||
    value.includes("\n") ||
    value.includes("\0") ||
    decoded.includes("\r") ||
    decoded.includes("\n") ||
    decoded.includes("\0") ||
    value.includes("?") ||
    decoded.includes("?") ||
    value.includes("#") ||
    decoded.includes("#")
  ) {
    throw new Error("Unsafe capture group in URL template expansion");
  }
  if (inQuery && transform !== "encode" && transform !== "pad10") {
    if (value.includes("&") || value.includes("=") || decoded.includes("&") || decoded.includes("=")) {
      throw new Error("Unsafe unencoded query-parameter delimiter in capture group");
    }
  }
  if (!transform) {
    return value;
  }
  if (transform === "strip_git") {
    return value.replace(/\.git$/i, "");
  }
  if (transform === "upper") {
    return value.toUpperCase();
  }
  if (transform === "encode") {
    return encodeURIComponent(decoded);
  }
  if (transform === "pad10") {
    if (!/^\d{1,10}$/.test(value)) {
      throw new Error(`Invalid numeric CIK for pad10: ${value}`);
    }
    return value.padStart(10, "0");
  }
  throw new Error(`Unknown template transform: ${transform}`);
}

const NON_LANG_SUBDOMAINS = new Set(["www", "m", "api", "upload", "commons", "meta", "species", "incubator"]);

function extractLanguageSubdomain(hostname: string, recipeDomain: string): string {
  const lowerHost = hostname.toLowerCase();
  const lowerDomain = recipeDomain.toLowerCase();
  if (!lowerHost.endsWith(`.${lowerDomain}`)) {
    return "en";
  }
  const prefix = lowerHost.slice(0, -(lowerDomain.length + 1));
  const cleaned = prefix.endsWith(".m") ? prefix.slice(0, -2) : prefix;
  if (/^[a-z]{2,10}(?:-[a-z0-9]{2,10})?$/.test(cleaned) && !NON_LANG_SUBDOMAINS.has(cleaned)) {
    return cleaned;
  }
  return "en";
}

function expandUrlTemplate(
  template: string,
  match: RegExpMatchArray,
  context: { hostname: string; recipeDomain: string },
): string {
  const lang = extractLanguageSubdomain(context.hostname, context.recipeDomain);
  const templateWithLang = template.replace(/\{lang\}/g, lang);
  const placeholderUrl = templateWithLang.replace(
    /\{(\d+)(?:\|([a-z0-9_]+))?\}/gi,
    (_full, idxStr: string) => {
      const captured = match[Number.parseInt(idxStr, 10)] ?? "";
      return captured.startsWith("/") ? "/placeholder" : "placeholder";
    },
  );
  const expectedHost = new URL(placeholderUrl).hostname.toLowerCase();
  const queryStartIdx = templateWithLang.indexOf("?");
  const expanded = templateWithLang.replace(
    /\{(\d+)(?:\|([a-z0-9_]+))?\}/gi,
    (_full, idxStr: string, transform: string | undefined, offset: number) => {
      const idx = Number.parseInt(idxStr, 10);
      const captured = match[idx] ?? "";
      const inQuery = queryStartIdx !== -1 && offset > queryStartIdx;
      return applyCaptureTransform(captured, transform, inQuery);
    },
  );
  const actualHost = new URL(expanded).hostname.toLowerCase();
  if (actualHost !== expectedHost) {
    throw new Error(`Template expansion altered target host: ${actualHost} !== ${expectedHost}`);
  }
  if (
    template.includes("{lang}") &&
    actualHost !== context.recipeDomain.toLowerCase() &&
    !actualHost.endsWith(`.${context.recipeDomain.toLowerCase()}`)
  ) {
    throw new Error(`Language subdomain expansion escaped recipe domain: ${actualHost}`);
  }
  return expanded;
}

export function findQuirkRecipe(hostname: string, recipes: readonly DomainQuirkRecipe[]): DomainQuirkRecipe | null {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  for (const recipe of recipes) {
    if (hostMatchesRecipe(host, recipe)) {
      return recipe;
    }
  }
  return null;
}

export async function resolveQuirkForUrl(
  rawUrl: string,
  recipes: readonly DomainQuirkRecipe[],
  urlOptions: ValidateUrlOptions = {},
): Promise<ResolvedDomainQuirk | null> {
  const validInput = await validateOutboundUrl(rawUrl, urlOptions);
  const parsed = new URL(validInput);
  const host = parsed.hostname.toLowerCase();
  const recipe = findQuirkRecipe(host, recipes);
  if (!recipe) {
    return null;
  }

  const pathAndSearch = `${parsed.pathname}${parsed.search}`;
  const matchedEndpoints: ResolvedDomainQuirk["matchedEndpoints"] = [];
  const seenUrls = new Set<string>();

  for (const endpoint of recipe.endpoints) {
    const regex = new RegExp(endpoint.pathPattern, "i");
    const match = regex.exec(pathAndSearch) ?? regex.exec(parsed.pathname);
    if (!match) {
      continue;
    }
    try {
      const expanded = expandUrlTemplate(endpoint.urlTemplate, match, {
        hostname: host,
        recipeDomain: recipe.domain,
      });
      const safeExpanded = await validateOutboundUrl(expanded, urlOptions);
      if (!seenUrls.has(safeExpanded)) {
        seenUrls.add(safeExpanded);
        matchedEndpoints.push({
          name: endpoint.name,
          url: safeExpanded,
          format: endpoint.format,
          scope: endpoint.scope ?? "resource",
        });
      }
    } catch {
      // Skip unsafe or non-matching expanded template safely
    }
  }

  let safeLlmsTxt: string | null = null;
  if (recipe.llmsTxt) {
    try {
      safeLlmsTxt = await validateOutboundUrl(recipe.llmsTxt, urlOptions);
    } catch {
      safeLlmsTxt = null;
    }
  }

  return {
    domain: recipe.domain,
    kind: recipe.kind,
    tier: recipe.tier,
    prefer: [...recipe.prefer],
    llmsTxt: safeLlmsTxt,
    matchedEndpoints,
    selectors: {
      include: [...recipe.selectors.include],
      exclude: [...recipe.selectors.exclude],
    },
    headers: { ...recipe.headers },
    notes: recipe.notes,
    compliance: recipe.compliance,
  };
}
