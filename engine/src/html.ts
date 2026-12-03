import { spawnSync } from "node:child_process";

export interface HtmlSelectors {
  include?: readonly string[];
  exclude?: readonly string[];
}

interface DomNode {
  type: "element" | "text";
  tag?: string;
  attrs?: Record<string, string>;
  classes?: Set<string>;
  text?: string;
  children: DomNode[];
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const RAW_SKIP_TAGS = new Set(["script", "style", "noscript", "template", "svg"]);

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rawAttrs)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

function parseHtmlTree(html: string): DomNode {
  const root: DomNode = { type: "element", tag: "#document", attrs: {}, classes: new Set(), children: [] };
  const stack: DomNode[] = [root];

  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<!DOCTYPE[^>]*>/gi, " ");

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g;
  let match: RegExpExecArray | null;
  let skippingTag: string | null = null;

  while ((match = tokenRe.exec(cleaned)) !== null) {
    const [, closingSlash, rawTag, rawAttrs, textChunk] = match;
    if (textChunk !== undefined) {
      if (!skippingTag) {
        stack[stack.length - 1].children.push({
          type: "text",
          text: decodeHtmlEntities(textChunk),
          children: [],
        });
      }
      continue;
    }

    const tag = rawTag.toLowerCase();
    if (skippingTag) {
      if (closingSlash && tag === skippingTag) {
        skippingTag = null;
      }
      continue;
    }

    if (closingSlash) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (RAW_SKIP_TAGS.has(tag)) {
      if (!rawAttrs.trim().endsWith("/")) {
        skippingTag = tag;
      }
      continue;
    }

    const attrs = parseAttributes(rawAttrs);
    const classStr = attrs.class ?? "";
    const classes = new Set(classStr.split(/\s+/).filter(Boolean));
    const node: DomNode = {
      type: "element",
      tag,
      attrs,
      classes,
      children: [],
    };
    stack[stack.length - 1].children.push(node);

    const selfClosing = VOID_TAGS.has(tag) || rawAttrs.trim().endsWith("/");
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

interface SimpleSelector {
  tag?: string;
  id?: string;
  classes: string[];
}

function parseSimpleSelector(part: string): SimpleSelector | null {
  const trimmed = part.trim();
  if (!trimmed) return null;
  const sel: SimpleSelector = { classes: [] };
  let working = trimmed;

  const tagMatch = /^([a-zA-Z][a-zA-Z0-9-]*|\*)/.exec(working);
  if (tagMatch) {
    if (tagMatch[1] !== "*") {
      sel.tag = tagMatch[1].toLowerCase();
    }
    working = working.slice(tagMatch[0].length);
  }

  const tokenRe = /([.#])([a-zA-Z0-9_-]+)/g;
  let m: RegExpExecArray | null;
  let consumed = 0;
  while ((m = tokenRe.exec(working)) !== null) {
    if (m.index !== consumed) return null;
    consumed = m.index + m[0].length;
    if (m[1] === "#") {
      sel.id = m[2];
    } else {
      sel.classes.push(m[2]);
    }
  }
  if (consumed !== working.length) {
    return null;
  }
  return sel;
}

function matchesSimpleSelector(node: DomNode, sel: SimpleSelector): boolean {
  if (node.type !== "element") return false;
  if (sel.tag && node.tag !== sel.tag) return false;
  if (sel.id && node.attrs?.id !== sel.id) return false;
  for (const cls of sel.classes) {
    if (!node.classes?.has(cls)) return false;
  }
  return true;
}

function matchesSelectorChain(ancestorsAndSelf: readonly DomNode[], selectorStr: string): boolean {
  const branches = selectorStr.split(",").map((s) => s.trim()).filter(Boolean);
  for (const branch of branches) {
    const parts = branch.split(/\s+/).filter(Boolean).map(parseSimpleSelector);
    if (parts.length === 0 || parts.some((p) => p === null)) continue;
    const chain = parts as SimpleSelector[];
    const self = ancestorsAndSelf[ancestorsAndSelf.length - 1];
    if (!matchesSimpleSelector(self, chain[chain.length - 1])) continue;
    if (chain.length === 1) return true;

    let chainIdx = chain.length - 2;
    for (let ancIdx = ancestorsAndSelf.length - 2; ancIdx >= 0 && chainIdx >= 0; ancIdx--) {
      if (matchesSimpleSelector(ancestorsAndSelf[ancIdx], chain[chainIdx])) {
        chainIdx -= 1;
      }
    }
    if (chainIdx < 0) return true;
  }
  return false;
}

function pruneExcluded(node: DomNode, excludeSelectors: readonly string[], ancestors: DomNode[]): DomNode | null {
  if (node.type === "text") return node;
  const path = [...ancestors, node];
  if (node.tag !== "#document" && excludeSelectors.some((sel) => matchesSelectorChain(path, sel))) {
    return null;
  }
  const nextChildren: DomNode[] = [];
  for (const child of node.children) {
    const kept = pruneExcluded(child, excludeSelectors, path);
    if (kept) nextChildren.push(kept);
  }
  return { ...node, children: nextChildren };
}

function collectIncluded(
  node: DomNode,
  includeSelectors: readonly string[],
  ancestors: DomNode[],
  out: DomNode[],
): void {
  if (node.type !== "element") return;
  const path = [...ancestors, node];
  if (node.tag !== "#document" && includeSelectors.some((sel) => matchesSelectorChain(path, sel))) {
    out.push(node);
    return;
  }
  for (const child of node.children) {
    collectIncluded(child, includeSelectors, path, out);
  }
}

function inlineText(node: DomNode, baseUrl?: string): string {
  if (node.type === "text") {
    return (node.text ?? "").replace(/\s+/g, " ");
  }
  const tag = node.tag ?? "";
  if (tag === "br") return "\n";
  if (tag === "code") {
    const inner = node.children.map((c) => inlineText(c, baseUrl)).join("").trim();
    return inner ? `\`${inner.replace(/`/g, "\\`")}\`` : "";
  }
  if (tag === "strong" || tag === "b") {
    const inner = node.children.map((c) => inlineText(c, baseUrl)).join("").trim();
    return inner ? `**${inner}**` : "";
  }
  if (tag === "em" || tag === "i") {
    const inner = node.children.map((c) => inlineText(c, baseUrl)).join("").trim();
    return inner ? `*${inner}*` : "";
  }
  if (tag === "a") {
    const inner = node.children.map((c) => inlineText(c, baseUrl)).join("").trim();
    const href = node.attrs?.href?.trim() ?? "";
    if (!inner) return "";
    if (!href || href.startsWith("#") || /^javascript:/i.test(href)) {
      return inner;
    }
    let resolved = href;
    if (baseUrl) {
      try {
        resolved = new URL(href, baseUrl).toString();
      } catch {
        resolved = href;
      }
    }
    return `[${inner}](${resolved})`;
  }
  return node.children.map((c) => inlineText(c, baseUrl)).join("");
}

function extractRawText(node: DomNode): string {
  if (node.type === "text") return node.text ?? "";
  if (node.tag === "br") return "\n";
  return node.children.map(extractRawText).join("");
}

function renderTable(tableNode: DomNode, baseUrl?: string): string {
  const rows: string[][] = [];
  const collectRows = (node: DomNode): void => {
    if (node.type !== "element") return;
    if (node.tag === "tr") {
      const cells = node.children
        .filter((c) => c.type === "element" && (c.tag === "th" || c.tag === "td"))
        .map((c) => inlineText(c, baseUrl).replace(/\s+/g, " ").replace(/\|/g, "\\|").trim());
      if (cells.length > 0) rows.push(cells);
      return;
    }
    for (const child of node.children) collectRows(child);
  };
  collectRows(tableNode);
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const padded = rows.map((r) => [...r, ...new Array<string>(Math.max(0, width - r.length)).fill("")]);
  const header = `| ${padded[0].join(" | ")} |`;
  const sep = `| ${new Array<string>(width).fill("---").join(" | ")} |`;
  const body = padded.slice(1).map((r) => `| ${r.join(" | ")} |`);
  return [header, sep, ...body].join("\n");
}

function renderNodeToMarkdown(node: DomNode, baseUrl?: string, listDepth = 0): string {
  if (node.type === "text") {
    return (node.text ?? "").replace(/\s+/g, " ");
  }
  const tag = node.tag ?? "";

  if (/^h[1-6]$/.test(tag)) {
    const level = Number.parseInt(tag.slice(1), 10);
    const title = node.children.map((c) => inlineText(c, baseUrl)).join("").replace(/\s+/g, " ").trim();
    return title ? `\n\n${"#".repeat(level)} ${title}\n\n` : "";
  }
  if (tag === "pre") {
    const codeChild = node.children.find((c) => c.type === "element" && c.tag === "code");
    const langClass = [...(codeChild?.classes ?? node.classes ?? [])].find((c) => c.startsWith("language-"));
    const lang = langClass ? langClass.slice("language-".length).replace(/[^a-z0-9_-]/gi, "") : "";
    const code = extractRawText(codeChild ?? node).replace(/^\n+|\n+$/g, "");
    return code ? `\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n` : "";
  }
  if (tag === "blockquote") {
    const inner = node.children
      .map((c) => renderNodeToMarkdown(c, baseUrl, listDepth))
      .join("")
      .trim();
    if (!inner) return "";
    const quoted = inner
      .split("\n")
      .map((l) => `> ${l.trim()}`)
      .join("\n");
    return `\n\n${quoted}\n\n`;
  }
  if (tag === "table") {
    const tbl = renderTable(node, baseUrl);
    return tbl ? `\n\n${tbl}\n\n` : "";
  }
  if (tag === "ul" || tag === "ol") {
    const items: string[] = [];
    let idx = 1;
    for (const child of node.children) {
      if (child.type === "element" && child.tag === "li") {
        const prefix = tag === "ol" ? `${idx++}. ` : "- ";
        const indent = "  ".repeat(listDepth);
        const text = child.children
          .map((c) =>
            c.type === "element" && (c.tag === "ul" || c.tag === "ol")
              ? `\n${renderNodeToMarkdown(c, baseUrl, listDepth + 1).trimEnd()}`
              : inlineText(c, baseUrl),
          )
          .join("")
          .replace(/[ \t]+/g, " ")
          .trim();
        if (text) items.push(`${indent}${prefix}${text}`);
      }
    }
    return items.length > 0 ? `\n\n${items.join("\n")}\n\n` : "";
  }
  if (tag === "hr") return "\n\n---\n\n";
  if (tag === "br") return "\n";
  if (tag === "p" || tag === "section" || tag === "article" || tag === "main" || tag === "div" || tag === "header" || tag === "footer") {
    const inner = node.children.map((c) => renderNodeToMarkdown(c, baseUrl, listDepth)).join("").trim();
    return inner ? `\n\n${inner}\n\n` : "";
  }
  if (tag === "a" || tag === "code" || tag === "strong" || tag === "b" || tag === "em" || tag === "i") {
    return inlineText(node, baseUrl);
  }
  return node.children.map((c) => renderNodeToMarkdown(c, baseUrl, listDepth)).join("");
}

export function htmlToMarkdown(html: string, selectors?: HtmlSelectors, baseUrl?: string): string {
  const tree = parseHtmlTree(html);
  const exclude = selectors?.exclude ?? [];
  const include = selectors?.include ?? [];

  const pruned = exclude.length > 0 ? (pruneExcluded(tree, exclude, []) ?? tree) : tree;

  let targets: DomNode[] = [];
  if (include.length > 0) {
    collectIncluded(pruned, include, [], targets);
  }
  if (targets.length === 0) {
    targets = [pruned];
  }

  const rawMd = targets.map((t) => renderNodeToMarkdown(t, baseUrl)).join("\n\n");
  return rawMd
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, (m) => (m.includes("  - ") || m.includes("  1.") ? m : "\n"))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function hasMatchingSelector(html: string, selectors?: HtmlSelectors): boolean {
  if (!selectors) return false;
  const include = selectors.include ?? [];
  const exclude = selectors.exclude ?? [];
  if (include.length === 0 && exclude.length === 0) return false;
  const tree = parseHtmlTree(html);
  const matchedInc: DomNode[] = [];
  if (include.length > 0) {
    collectIncluded(tree, include, [], matchedInc);
  }
  if (matchedInc.length > 0) return true;
  if (exclude.length > 0) {
    const matchedExc: DomNode[] = [];
    collectIncluded(tree, exclude, [], matchedExc);
    return matchedExc.length > 0;
  }
  return false;
}

export function extractSameOriginLinks(html: string, baseUrl: string): string[] {
  const base = new URL(baseUrl);
  const tree = parseHtmlTree(html);
  const out: string[] = [];
  const seen = new Set<string>();

  const walk = (node: DomNode): void => {
    if (node.type === "element" && node.tag === "a" && node.attrs?.href) {
      const href = node.attrs.href.trim();
      if (href && !href.startsWith("#") && !/^javascript:/i.test(href) && !/^mailto:/i.test(href)) {
        try {
          const resolved = new URL(href, base);
          resolved.hash = "";
          if (resolved.origin === base.origin && !seen.has(resolved.toString())) {
            seen.add(resolved.toString());
            out.push(resolved.toString());
          }
        } catch {
          // Ignore malformed href
        }
      }
    }
    for (const child of node.children) walk(child);
  };
  walk(tree);
  return out;
}

export interface DefuddleOptions {
  spawnFn?: typeof spawnSync;
  timeoutMs?: number;
}

export function extractWithDefuddle(url: string, options: DefuddleOptions = {}): string | null {
  const spawn = options.spawnFn ?? spawnSync;
  const res = spawn("defuddle", ["parse", url, "--md"], {
    shell: false,
    encoding: "utf-8",
    timeout: options.timeoutMs ?? 8000,
  });
  if (res.error || res.status !== 0) {
    return null;
  }
  const out = (res.stdout ?? "").trim();
  return out.length > 0 ? out : null;
}

export interface RankedPassage {
  heading?: string;
  text: string;
  score: number;
}

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "what",
  "when",
  "where",
  "which",
  "who",
  "how",
  "why",
  "are",
  "was",
  "were",
  "have",
  "has",
  "had",
  "not",
  "but",
  "can",
  "use",
  "using",
  "about",
]);

export function slicePassages(text: string, query: string, maxPassages = 3, maxChars = 700): RankedPassage[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const queryTerms = [...new Set(
    query
      .toLowerCase()
      .split(/[^a-z0-9_.-]+/)
      .filter((t) => t.length >= 2 && !STOPWORDS.has(t)),
  )];

  const lines = trimmed.split("\n");
  const blocks: Array<{ heading?: string; text: string }> = [];
  let currentHeading: string | undefined;
  let currentParas: string[] = [];

  const flush = (): void => {
    const joined = currentParas.join("\n").trim();
    if (!joined) {
      currentParas = [];
      return;
    }
    if (joined.length <= maxChars) {
      blocks.push({ heading: currentHeading, text: joined });
    } else {
      const paras = joined.split(/\n\n+/);
      let buf = "";
      for (const p of paras) {
        if (buf && buf.length + p.length + 2 > maxChars) {
          blocks.push({ heading: currentHeading, text: buf.trim() });
          buf = p;
        } else {
          buf = buf ? `${buf}\n\n${p}` : p;
        }
      }
      if (buf.trim()) {
        blocks.push({ heading: currentHeading, text: buf.trim() });
      }
    }
    currentParas = [];
  };

  let inFence = false;
  for (const line of lines) {
    if (/^(```|~~~)/.test(line.trim())) {
      inFence = !inFence;
      currentParas.push(line);
      continue;
    }
    if (!inFence) {
      const hMatch = /^#{1,6}\s+(.+)$/.exec(line.trim());
      if (hMatch) {
        flush();
        currentHeading = hMatch[1].trim();
        continue;
      }
    }
    currentParas.push(line);
  }
  flush();

  const scored: RankedPassage[] = blocks.map((b) => {
    const haystack = `${b.heading ?? ""} ${b.text}`.toLowerCase();
    let score = 0;
    for (const term of queryTerms) {
      if (haystack.includes(term)) {
        score += 1;
        if ((b.heading ?? "").toLowerCase().includes(term)) {
          score += 0.5;
        }
      }
    }
    if (queryTerms.length > 0 && haystack.includes(queryTerms.join(" "))) {
      score += 2;
    }
    return {
      heading: b.heading,
      text: b.text,
      score: Math.round(score * 100) / 100,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxPassages);
}
