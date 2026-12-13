import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import DOMPurify from "dompurify";
import katex from "katex";
import { Code2, Eye, Image as ImageIcon, ImageOff, Maximize2 } from "lucide-react";
import { Marked } from "marked";

import { hljs } from "./hljsCore";

const EXTERNAL_SCHEME_RE = /^(?:https?:|mailto:|tel:|data:|blob:)/i;
const WINDOWS_DRIVE_RE = /^[A-Za-z]:[\\/]/;
const FILE_PATH_EXT_RE = /\.[A-Za-z0-9]{1,10}$/;
const ENCODED_PATH_SEPARATOR_RE = /%(?:2f|3a|5c)/i;

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export interface ParsedLocalFileRef {
  path: string;
  line?: number;
}

/**
 * Parses a Markdown href into a local/workspace file reference (stripping
 * `file://` prefixes and extracting `#L12` or `:12` line targets). Returns
 * `null` for external web URLs, mailto links, or in-page `#anchors`.
 */
export function parseLocalFileHref(
  rawHref?: string | null,
  options?: { literalPath?: boolean },
): ParsedLocalFileRef | null {
  const trimmed = (rawHref ?? "").trim();
  if (!trimmed || trimmed.startsWith("#") || EXTERNAL_SCHEME_RE.test(trimmed)) {
    return null;
  }

  let candidate = trimmed;
  let line: number | undefined;

  if (/^file:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^file:\/\/(?:localhost)?/i, "");
    if (/^\/[A-Za-z](?::|%3A)[\\/]/i.test(candidate)) {
      candidate = candidate.slice(1);
    }
    if (/^[A-Za-z]%3A[\\/]/i.test(candidate)) {
      candidate = `${candidate[0]}:${candidate.slice(4)}`;
    }
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate) && !WINDOWS_DRIVE_RE.test(candidate)) {
    return null;
  }

  const hashIdx = candidate.indexOf("#");
  if (hashIdx >= 0) {
    const hash = candidate.slice(hashIdx + 1);
    const lineMatch = hash.match(/^L?(\d+)(?:-L?\d+)?$/i);
    if (lineMatch) {
      line = Number(lineMatch[1]);
    }
    candidate = candidate.slice(0, hashIdx);
  }

  const qIdx = candidate.indexOf("?");
  if (qIdx >= 0) {
    candidate = candidate.slice(0, qIdx);
  }

  const bodyAfterDrive = candidate.replace(/^[A-Za-z]:[\\/]/, "");
  const shouldDecode =
    !options?.literalPath &&
    candidate.includes("%") &&
    !ENCODED_PATH_SEPARATOR_RE.test(bodyAfterDrive);
  candidate = (shouldDecode ? safeDecode(candidate) : candidate).trim();
  if (!candidate) return null;

  if (line === undefined) {
    const colonMatch = candidate.match(/^(.*):(\d+)(?::\d+)?$/);
    if (colonMatch && colonMatch[1].length > 1) {
      candidate = colonMatch[1];
      line = Number(colonMatch[2]);
    }
  }

  return candidate ? { path: candidate, line } : null;
}

/**
 * Detects whether an inline backtick code span represents a local/workspace
 * file path while ignoring API routes, CLI commands, and identifiers.
 */
export function parseInlineCodeFilePath(rawText: string): ParsedLocalFileRef | null {
  const trimmed = rawText.trim();
  if (
    trimmed.length < 3 ||
    trimmed.length > 260 ||
    /[\r\n\t]/.test(trimmed) ||
    EXTERNAL_SCHEME_RE.test(trimmed) ||
    trimmed.startsWith("-") ||
    trimmed.startsWith("$") ||
    trimmed.startsWith("//")
  ) {
    return null;
  }
  if (!trimmed.includes("/") && !trimmed.includes("\\")) {
    return null;
  }
  if (/\s/.test(trimmed) && !WINDOWS_DRIVE_RE.test(trimmed)) {
    return null;
  }

  const parsed = parseLocalFileHref(trimmed, { literalPath: true });
  if (!parsed) return null;
  if (!FILE_PATH_EXT_RE.test(parsed.path)) return null;
  return parsed;
}

function highlightCodeHtml(text: string, lang?: string): string {
  const cleanLang = (lang || "").trim().toLowerCase();
  if (!cleanLang || cleanLang === "text" || cleanLang === "plaintext") {
    return escapeHtml(text);
  }
  try {
    if (hljs.getLanguage(cleanLang)) {
      return hljs.highlight(text, { language: cleanLang, ignoreIllegals: true }).value;
    }
  } catch {
    // fall through to escaped plaintext
  }
  return escapeHtml(text);
}

function renderKatexSafe(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      output: "htmlAndMathml",
    });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

function encodeBase64Utf8(raw: string): string {
  try {
    const bytes = new TextEncoder().encode(raw);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 1) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  } catch {
    return "";
  }
}

function decodeBase64Utf8(b64: string): string {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

const md = new Marked({
  gfm: true,
  breaks: true,
});

md.use({
  extensions: [
    {
      name: "mathBlock",
      level: "block",
      start(src: string) {
        return src.match(/(?:\$\$|\\\[)/)?.index;
      },
      tokenizer(src: string) {
        const dollarMatch = src.match(/^\$\$([\s\S]+?)\$\$(?:\n|$)/);
        if (dollarMatch) {
          return {
            type: "mathBlock",
            raw: dollarMatch[0],
            text: dollarMatch[1].trim(),
          };
        }
        const bracketMatch = src.match(/^\\\[([\s\S]+?)\\\](?:\n|$)/);
        if (bracketMatch) {
          return {
            type: "mathBlock",
            raw: bracketMatch[0],
            text: bracketMatch[1].trim(),
          };
        }
        return undefined;
      },
      renderer(token) {
        return `<div class="md-math-block">${renderKatexSafe(String(token.text ?? ""), true)}</div>`;
      },
    },
    {
      name: "mathInline",
      level: "inline",
      start(src: string) {
        return src.match(/(?:\$|\\\()/)?.index;
      },
      tokenizer(src: string) {
        const parenMatch = src.match(/^\\\(([^\n]+?)\\\)/);
        if (parenMatch) {
          return {
            type: "mathInline",
            raw: parenMatch[0],
            text: parenMatch[1].trim(),
          };
        }
        // Match $expr$ while avoiding currency like "$100" followed by space or digit-only amounts.
        const dollarMatch = src.match(/^\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/);
        if (dollarMatch) {
          const inner = dollarMatch[1];
          if (/^\d[\d,.\s]*$/.test(inner)) return undefined;
          return {
            type: "mathInline",
            raw: dollarMatch[0],
            text: inner.trim(),
          };
        }
        return undefined;
      },
      renderer(token) {
        return `<span class="md-math-inline">${renderKatexSafe(String(token.text ?? ""), false)}</span>`;
      },
    },
  ],
  renderer: {
    code({ text, lang }) {
      const label = (lang || "text").trim();
      const lower = label.toLowerCase();
      if (lower === "mermaid") {
        const b64 = encodeBase64Utf8(text);
        return `<div class="md-widget-host" data-md-mermaid="true" data-widget-b64="${escapeHtml(b64)}"></div>`;
      }
      if (lower === "html" && text.trim().length > 0) {
        const b64 = encodeBase64Utf8(text);
        return `<div class="md-widget-host" data-md-html-preview="true" data-widget-b64="${escapeHtml(b64)}"></div>`;
      }
      const safeLang = escapeHtml(label);
      const highlighted = highlightCodeHtml(text, label);
      return `<div class="code-block-shell"><div class="code-block-header"><span>${safeLang}</span><button type="button" class="code-copy-btn" data-copy-code="true">Copy</button></div><pre><code class="hljs language-${safeLang}">${highlighted}</code></pre></div>`;
    },
    codespan({ text }) {
      const safeText = escapeHtml(text);
      const fileRef = parseInlineCodeFilePath(text);
      if (fileRef) {
        const lineAttr = fileRef.line ? ` data-file-line="${fileRef.line}"` : "";
        return `<code class="md-code-file" data-file-path="${escapeHtml(fileRef.path)}"${lineAttr}>${safeText}</code>`;
      }
      return `<code>${safeText}</code>`;
    },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens);
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      const localRef = parseLocalFileHref(href);
      if (localRef) {
        const lineAttr = localRef.line ? ` data-file-line="${localRef.line}"` : "";
        const safePath = escapeHtml(localRef.path);
        return `<a href="#file-preview" class="md-file-link" data-file-path="${safePath}"${lineAttr}${titleAttr || ` title="${safePath}"`}>${label}</a>`;
      }
      const safeHref = escapeHtml(href || "");
      if (EXTERNAL_SCHEME_RE.test(href || "")) {
        return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer"${titleAttr}>${label}</a>`;
      }
      return `<a href="${safeHref}"${titleAttr}>${label}</a>`;
    },
    image({ href, title, text }) {
      const localRef = parseLocalFileHref(href);
      if (localRef) {
        const safePath = escapeHtml(localRef.path);
        const safeAlt = escapeHtml(text || "");
        const safeTitle = escapeHtml(title || localRef.path);
        return `<span class="md-inline-image-host" data-md-local-img="true" data-file-path="${safePath}" data-image-alt="${safeAlt}" title="${safeTitle}"></span>`;
      }
      const safeHref = escapeHtml(href || "");
      const safeAlt = escapeHtml(text || "");
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<img src="${safeHref}" alt="${safeAlt}"${titleAttr} />`;
    },
  },
});

export interface InlineImageResult {
  exists: boolean;
  src: string | null;
  resolvedPath?: string;
  byteSize?: number | null;
  mimeType?: string | null;
  error?: string | null;
}

export interface RemoteImageResolver {
  getCached?: (path: string) => InlineImageResult | undefined;
  load: (path: string) => Promise<InlineImageResult | null>;
}

export interface MarkdownImageLabels {
  inspect?: string;
  notFound?: string;
  loading?: string;
}

export interface MarkdownViewProps {
  content: string;
  streaming?: boolean;
  copyLabel?: string;
  copiedLabel?: string;
  imageLabels?: MarkdownImageLabels;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
}

interface LocalImageSlot {
  key: string;
  el: HTMLElement;
  path: string;
  alt: string;
}

interface WidgetSlot {
  key: string;
  el: HTMLElement;
  kind: "mermaid" | "html";
  source: string;
}

function imagePathBasename(rawPath: string): string {
  const parts = rawPath.replaceAll("\\", "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? rawPath;
}

function shortImageDisplayPath(rawPath: string): string {
  const normalized = rawPath.replaceAll("\\", "/").trim();
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 2) return normalized;
  return `…/${parts.slice(-2).join("/")}`;
}

function formatCompactBytes(bytes?: number | null): string | null {
  if (typeof bytes !== "number" || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const COMMONMARK_ASCII_PUNCT_RE = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;

function preserveWindowsLinkDestinations(markdown: string): string {
  if (!markdown.includes(":\\")) return markdown;
  const lines = markdown.split("\n");
  let inFence = false;
  let fenceChar = "";

  for (let li = 0; li < lines.length; li += 1) {
    const line = lines[li];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence || !line.includes(":\\")) continue;

    lines[li] = line.replace(
      /(\]\()([A-Za-z]:\\[^)\r\n]+)(\))/g,
      (_match, open: string, dest: string, close: string) => {
        let escaped = "";
        for (let i = 0; i < dest.length; i += 1) {
          const ch = dest[i];
          if (ch === "\\" && i + 1 < dest.length && COMMONMARK_ASCII_PUNCT_RE.test(dest[i + 1])) {
            escaped += "\\\\";
          } else {
            escaped += ch;
          }
        }
        return `${open}${escaped}${close}`;
      },
    );
  }
  return lines.join("\n");
}

function InlineRemoteImageCard({
  path,
  alt,
  resolver,
  labels,
  onOpenFile,
  onOpenLightbox,
}: {
  path: string;
  alt: string;
  resolver?: RemoteImageResolver;
  labels?: MarkdownImageLabels;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
}) {
  const cached = resolver?.getCached?.(path);
  const [result, setResult] = useState<InlineImageResult | null>(cached ?? null);
  const [loading, setLoading] = useState<boolean>(Boolean(resolver && !cached));
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (!resolver) {
      setResult(null);
      setLoading(false);
      return;
    }
    const existing = resolver.getCached?.(path);
    if (existing) {
      setResult(existing);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void resolver
      .load(path)
      .then((res) => {
        if (cancelled) return;
        setResult(res);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setResult({ exists: false, src: null });
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, resolver]);

  const baseName = imagePathBasename(path);
  const displayTitle = alt.trim() || baseName;
  const showSecondaryName =
    alt.trim().length > 0 && alt.trim().toLowerCase() !== baseName.toLowerCase();
  const shortPath = shortImageDisplayPath(result?.resolvedPath || path);
  const sizeLabel = formatCompactBytes(result?.byteSize);
  const inspectLabel = labels?.inspect ?? "Inspect";
  const notFoundLabel = labels?.notFound ?? "Not found";
  const loadingLabel = labels?.loading ?? "Loading image…";

  const handleOpen = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (result?.exists && result.src && onOpenLightbox) {
      onOpenLightbox(result.src, displayTitle, result.resolvedPath || path);
      return;
    }
    onOpenFile?.(path);
  };

  if (!resolver) {
    return (
      <button
        type="button"
        className="md-image-chip"
        data-file-path={path}
        title={path}
        onClick={handleOpen}
      >
        <ImageIcon size={13} className="md-image-chip-icon" />
        <span className="md-image-chip-label">{displayTitle}</span>
        {showSecondaryName && <span className="md-image-chip-path">{baseName}</span>}
      </button>
    );
  }

  if (loading) {
    return (
      <button
        type="button"
        className="md-inline-image-loading"
        data-file-path={path}
        title={path}
        onClick={handleOpen}
      >
        <div className="md-inline-image-shimmer">
          <ImageIcon size={16} />
          <span>{loadingLabel}</span>
        </div>
        <div className="md-inline-image-caption">
          <span className="md-inline-image-title">{displayTitle}</span>
          <span className="md-inline-image-meta">{shortPath}</span>
        </div>
      </button>
    );
  }

  if (result && result.exists && result.src) {
    const metaParts: string[] = [];
    if (dims) metaParts.push(`${dims.w}×${dims.h}`);
    if (sizeLabel) metaParts.push(sizeLabel);
    return (
      <button
        type="button"
        className="md-inline-image-card"
        data-file-path={path}
        title={result.resolvedPath || path}
        onClick={handleOpen}
      >
        <span className="md-inline-image-frame">
          <img
            src={result.src}
            alt={displayTitle}
            loading="lazy"
            className="md-inline-image-img"
            onLoad={(ev) => {
              const img = ev.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setDims({ w: img.naturalWidth, h: img.naturalHeight });
              }
            }}
          />
          <span className="md-inline-image-zoom" aria-hidden="true">
            <Maximize2 size={11} />
            <span>{inspectLabel}</span>
          </span>
        </span>
        <span className="md-inline-image-caption">
          <span className="md-inline-image-caption-left">
            <ImageIcon size={12} className="md-image-chip-icon" />
            <span className="md-inline-image-title">{displayTitle}</span>
            {showSecondaryName && <span className="md-inline-image-file">{baseName}</span>}
          </span>
          {metaParts.length > 0 && (
            <span className="md-inline-image-meta">{metaParts.join(" · ")}</span>
          )}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className="md-inline-image-missing"
      data-file-path={path}
      title={result?.error || path}
      onClick={handleOpen}
    >
      <span className="md-inline-image-missing-icon" aria-hidden="true">
        <ImageOff size={15} />
      </span>
      <span className="md-inline-image-missing-body">
        <span className="md-inline-image-title">{displayTitle}</span>
        <span className="md-inline-image-missing-path">{shortPath}</span>
      </span>
      <span className="md-inline-image-missing-badge">{notFoundLabel}</span>
    </button>
  );
}

let mermaidSeq = 0;

function MermaidDiagramCard({
  source,
  copyLabel,
  copiedLabel,
}: {
  source: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [mode, setMode] = useState<"diagram" | "source">("diagram");
  const [svg, setSvg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (mode !== "diagram") return;
    if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
      return;
    }
    let cancelled = false;
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    void import("mermaid")
      .then(async (mod) => {
        const mermaid = mod.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: isLight ? "default" : "dark",
        });
        const id = `polyglot_mmd_${++mermaidSeq}`;
        const out = await mermaid.render(id, source);
        if (!cancelled) {
          setSvg(DOMPurify.sanitize(out.svg, { USE_PROFILES: { svg: true, svgFilters: true } }));
          setErr(null);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : "Mermaid render failed");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mode, source]);

  return (
    <div className="code-block-shell">
      <div className="code-block-header">
        <span>mermaid</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="code-copy-btn inline-flex items-center gap-1"
            onClick={() => setMode((m) => (m === "diagram" ? "source" : "diagram"))}
          >
            {mode === "diagram" ? <Code2 size={11} /> : <Eye size={11} />}
            <span>{mode === "diagram" ? "Source" : "Diagram"}</span>
          </button>
          <button
            type="button"
            className="code-copy-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(source);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1400);
            }}
          >
            {copied ? copiedLabel : copyLabel}
          </button>
        </div>
      </div>
      {mode === "diagram" && svg && !err ? (
        <div
          className="md-mermaid-stage"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <pre>
          <code>{source}</code>
        </pre>
      )}
    </div>
  );
}

function HtmlSandboxCard({
  source,
  copyLabel,
  copiedLabel,
}: {
  source: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [mode, setMode] = useState<"source" | "preview">("source");
  const [copied, setCopied] = useState(false);

  return (
    <div className="code-block-shell">
      <div className="code-block-header">
        <span>html</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="code-copy-btn inline-flex items-center gap-1"
            onClick={() => setMode((m) => (m === "source" ? "preview" : "source"))}
          >
            {mode === "source" ? <Eye size={11} /> : <Code2 size={11} />}
            <span>{mode === "source" ? "Preview" : "Source"}</span>
          </button>
          <button
            type="button"
            className="code-copy-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(source);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1400);
            }}
          >
            {copied ? copiedLabel : copyLabel}
          </button>
        </div>
      </div>
      {mode === "preview" ? (
        <iframe
          sandbox="allow-scripts"
          srcDoc={source}
          title="HTML preview"
          className="w-full h-72 border-0 bg-white block"
        />
      ) : (
        <pre>
          <code
            className="hljs language-html"
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(highlightCodeHtml(source, "html")),
            }}
          />
        </pre>
      )}
    </div>
  );
}

export const MarkdownView = memo(function MarkdownView({
  content,
  streaming = false,
  copyLabel = "Copy",
  copiedLabel = "Copied",
  imageLabels,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
}: MarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [imageSlots, setImageSlots] = useState<LocalImageSlot[]>([]);
  const [widgetSlots, setWidgetSlots] = useState<WidgetSlot[]>([]);
  const slotGenRef = useRef(0);

  const sanitizedHtml = useMemo(() => {
    const stripped = preserveWindowsLinkDestinations(content.replace(/<!--[\s\S]*?-->/g, ""));
    const rawHtml = md.parse(stripped, { async: false });
    const wrappedTables = rawHtml
      .replace(/<table(\b[^>]*)>/g, '<div class="md-table-wrap"><table$1>')
      .replace(/<\/table>/g, "</table></div>");
    return DOMPurify.sanitize(wrappedTables, {
      ADD_TAGS: [
        "math",
        "semantics",
        "mrow",
        "mi",
        "mo",
        "mn",
        "msup",
        "msub",
        "mfrac",
        "msqrt",
        "mroot",
        "mtable",
        "mtr",
        "mtd",
        "mtext",
        "annotation",
      ],
      ADD_ATTR: [
        "data-copy-code",
        "data-file-path",
        "data-file-line",
        "data-md-local-img",
        "data-image-alt",
        "data-md-mermaid",
        "data-md-html-preview",
        "data-widget-b64",
        "target",
        "rel",
        "aria-hidden",
        "style",
        "encoding",
        "xmlns",
      ],
    });
  }, [content]);

  useLayoutEffect(() => {
    const root = containerRef.current;
    if (!root) {
      setImageSlots([]);
      setWidgetSlots([]);
      return;
    }
    const gen = ++slotGenRef.current;

    const imgHosts = Array.from(root.querySelectorAll<HTMLElement>('[data-md-local-img="true"]'));
    setImageSlots(
      imgHosts.length === 0
        ? []
        : imgHosts.map((el, idx) => ({
            key: `img-${gen}-${idx}-${el.getAttribute("data-file-path") ?? ""}`,
            el,
            path: el.getAttribute("data-file-path") ?? "",
            alt: el.getAttribute("data-image-alt") ?? "",
          })),
    );

    const wHosts = Array.from(
      root.querySelectorAll<HTMLElement>('[data-md-mermaid="true"], [data-md-html-preview="true"]'),
    );
    setWidgetSlots(
      wHosts.length === 0
        ? []
        : wHosts.map((el, idx) => ({
            key: `w-${gen}-${idx}`,
            el,
            kind: el.getAttribute("data-md-mermaid") === "true" ? "mermaid" : "html",
            source: decodeBase64Utf8(el.getAttribute("data-widget-b64") ?? ""),
          })),
    );
  }, [sanitizedHtml]);

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const copyBtn = target.closest<HTMLButtonElement>('button[data-copy-code="true"]');
      if (copyBtn) {
        const codeEl = copyBtn.closest(".code-block-shell")?.querySelector("pre code");
        if (!codeEl) return;
        const text = codeEl.textContent ?? "";
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(text);
        }
        copyBtn.textContent = copiedLabel;
        window.setTimeout(() => {
          copyBtn.textContent = copyLabel;
        }, 1400);
        return;
      }

      const fileEl = target.closest<HTMLElement>("[data-file-path]");
      if (fileEl) {
        const isLinkOrChip = fileEl.tagName === "A" || fileEl.tagName === "BUTTON";
        if (isLinkOrChip) {
          e.preventDefault();
        }
        if (onOpenFile) {
          const path = fileEl.getAttribute("data-file-path")?.trim();
          const lineRaw = fileEl.getAttribute("data-file-line");
          const line = lineRaw ? Number(lineRaw) : undefined;
          if (path) {
            e.preventDefault();
            onOpenFile(path, Number.isFinite(line) ? line : undefined);
          }
        }
      }
    },
    [copiedLabel, copyLabel, onOpenFile],
  );

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLButtonElement>('button[data-copy-code="true"]').forEach((btn) => {
      if (btn.textContent !== copiedLabel) {
        btn.textContent = copyLabel;
      }
    });
  }, [sanitizedHtml, copyLabel, copiedLabel]);

  return (
    <div
      className={`markdown-body md-body ${onOpenFile ? "has-file-preview" : ""}`}
      onClick={handleClick}
    >
      <div
        ref={containerRef}
        className="md-html-host"
        dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
      />
      {imageSlots.map((slot) =>
        createPortal(
          <InlineRemoteImageCard
            path={slot.path}
            alt={slot.alt}
            resolver={imageResolver}
            labels={imageLabels}
            onOpenFile={onOpenFile}
            onOpenLightbox={onOpenLightbox}
          />,
          slot.el,
          slot.key,
        ),
      )}
      {widgetSlots.map((slot) =>
        createPortal(
          slot.kind === "mermaid" ? (
            <MermaidDiagramCard
              source={slot.source}
              copyLabel={copyLabel}
              copiedLabel={copiedLabel}
            />
          ) : (
            <HtmlSandboxCard
              source={slot.source}
              copyLabel={copyLabel}
              copiedLabel={copiedLabel}
            />
          ),
          slot.el,
          slot.key,
        ),
      )}
      {streaming && <span className="streaming-cursor" aria-hidden="true" />}
    </div>
  );
});
