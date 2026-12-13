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
import { Image as ImageIcon, ImageOff, Maximize2 } from "lucide-react";
import { Marked } from "marked";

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

  // Strip `file://` scheme (e.g. `file:///C:/Users/.../a.md#L10-L20` or `file:///tmp/a.go`)
  if (/^file:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^file:\/\/(?:localhost)?/i, "");
    if (/^\/[A-Za-z](?::|%3A)[\\/]/i.test(candidate)) {
      candidate = candidate.slice(1);
    }
    if (/^[A-Za-z]%3A[\\/]/i.test(candidate)) {
      candidate = `${candidate[0]}:${candidate.slice(4)}`;
    }
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate) && !WINDOWS_DRIVE_RE.test(candidate)) {
    // Unknown non-file URI scheme (e.g. `javascript:`, `vscode:`, `conversation://`)
    return null;
  }

  // Extract `#L12` or `#L12-L20` hash suffix
  const hashIdx = candidate.indexOf("#");
  if (hashIdx >= 0) {
    const hash = candidate.slice(hashIdx + 1);
    const lineMatch = hash.match(/^L?(\d+)(?:-L?\d+)?$/i);
    if (lineMatch) {
      line = Number(lineMatch[1]);
    }
    candidate = candidate.slice(0, hashIdx);
  }

  // Strip query string if any
  const qIdx = candidate.indexOf("?");
  if (qIdx >= 0) {
    candidate = candidate.slice(0, qIdx);
  }

  // Only percent-decode paths that do not contain literal encoded path
  // separators (`%3A`, `%5C`, `%2F`) inside path segments. Literal OS paths
  // (e.g. Grok CLI's `C:\Users\...\.grok\sessions\C%3A%5CUsers%5C...\images\foo.jpg`)
  // must keep their exact percent-encoded directory names intact.
  const bodyAfterDrive = candidate.replace(/^[A-Za-z]:[\\/]/, "");
  const shouldDecode =
    !options?.literalPath &&
    candidate.includes("%") &&
    !ENCODED_PATH_SEPARATOR_RE.test(bodyAfterDrive);
  candidate = (shouldDecode ? safeDecode(candidate) : candidate).trim();
  if (!candidate) return null;

  // Extract trailing `:line` (preserving Windows drive prefix like `C:\...`)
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
 * file path (e.g. `images/hakimi-portrait.jpg`, `C:\Users\...\foo.md`,
 * `src/App.tsx:42`) while ignoring API routes, CLI commands, and identifiers.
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

const md = new Marked({
  gfm: true,
  breaks: true,
});

md.use({
  renderer: {
    code({ text, lang }) {
      const label = (lang || "text").trim();
      const safeLang = escapeHtml(label);
      const safeCode = escapeHtml(text);
      return `<div class="code-block-shell"><div class="code-block-header"><span>${safeLang}</span><button type="button" class="code-copy-btn" data-copy-code="true">Copy</button></div><pre><code>${safeCode}</code></pre></div>`;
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
}

interface LocalImageSlot {
  key: string;
  el: HTMLElement;
  path: string;
  alt: string;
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

/**
 * CommonMark treats `\.`, `\-`, `\_`, etc. inside link/image destinations as
 * backslash escapes, which silently corrupts Windows dot-directories such as
 * `![img](C:\Users\dev\.grok\sessions\...)` into `C:\Users\dev.grok\...`.
 * Escape single backslashes preceding ASCII punctuation inside Windows-drive
 * Markdown link/image destinations outside fenced code blocks.
 */
function preserveWindowsLinkDestinations(markdown: string): string {
  const lines = markdown.split("\n");
  let inFence = false;
  let fenceChar = "";
  const out = lines.map((line) => {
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
      return line;
    }
    if (inFence || !line.includes("](")) return line;
    return line.replace(
      /(\]\(<?)([A-Za-z]:\\[^\r\n)>]+)(>?\))/g,
      (_full, prefix: string, dest: string, suffix: string) => {
        let escaped = "";
        for (let i = 0; i < dest.length; i++) {
          const ch = dest[i];
          if (ch === "\\" && i + 1 < dest.length) {
            const next = dest[i + 1];
            if (next === "\\") {
              // Already doubled backslash — preserve pair as-is
              escaped += "\\\\";
              i += 1;
              continue;
            }
            if (COMMONMARK_ASCII_PUNCT_RE.test(next)) {
              escaped += "\\\\";
              continue;
            }
          }
          escaped += ch;
        }
        return `${prefix}${escaped}${suffix}`;
      },
    );
  });
  return out.join("\n");
}

const MarkdownHtmlLayer = memo(function MarkdownHtmlLayer({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
});

function InlineLocalImage({
  path,
  alt,
  imageResolver,
  onOpenFile,
  labels,
}: {
  path: string;
  alt: string;
  imageResolver?: RemoteImageResolver;
  onOpenFile?: (path: string, line?: number) => void;
  labels?: MarkdownImageLabels;
}) {
  const cachedInitial = imageResolver?.getCached?.(path);
  const [result, setResult] = useState<InlineImageResult | null>(cachedInitial ?? null);
  const [loading, setLoading] = useState<boolean>(
    Boolean(imageResolver) && cachedInitial === undefined,
  );
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (!imageResolver) {
      setResult(null);
      setLoading(false);
      return;
    }
    const syncCached = imageResolver.getCached?.(path);
    if (syncCached !== undefined) {
      setResult(syncCached);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void imageResolver
      .load(path)
      .then((res) => {
        if (cancelled) return;
        setResult(res ?? { exists: false, src: null });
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
  }, [imageResolver, path]);

  const baseName = imagePathBasename(path);
  const displayTitle = alt.trim() || baseName;
  const showSecondaryName = Boolean(alt.trim()) && alt.trim() !== baseName;
  const shortPath = shortImageDisplayPath(path);
  const sizeLabel = formatCompactBytes(result?.byteSize);
  const inspectLabel = labels?.inspect ?? "Inspect";
  const notFoundLabel = labels?.notFound ?? "Not found";
  const loadingLabel = labels?.loading ?? "Loading image…";

  function handleOpen(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    onOpenFile?.(path);
  }

  // Static / Cloud fallback when no remote node image loader is available
  if (!imageResolver) {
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

export const MarkdownView = memo(function MarkdownView({
  content,
  streaming = false,
  copyLabel = "Copy",
  copiedLabel = "Copied",
  imageLabels,
  onOpenFile,
  imageResolver,
}: MarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [imageSlots, setImageSlots] = useState<LocalImageSlot[]>([]);
  const slotGenRef = useRef(0);

  const sanitizedHtml = useMemo(() => {
    const stripped = preserveWindowsLinkDestinations(content.replace(/<!--[\s\S]*?-->/g, ""));
    const rawHtml = md.parse(stripped, { async: false });
    const wrappedTables = rawHtml
      .replace(/<table(\b[^>]*)>/g, '<div class="md-table-wrap"><table$1>')
      .replace(/<\/table>/g, "</table></div>");
    return DOMPurify.sanitize(wrappedTables, {
      ADD_ATTR: [
        "data-copy-code",
        "data-file-path",
        "data-file-line",
        "data-md-local-img",
        "data-image-alt",
        "target",
        "rel",
      ],
    });
  }, [content]);

  useLayoutEffect(() => {
    const root = containerRef.current;
    if (!root) {
      setImageSlots([]);
      return;
    }
    const hosts = Array.from(root.querySelectorAll<HTMLElement>('[data-md-local-img="true"]'));
    if (hosts.length === 0) {
      setImageSlots((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const gen = ++slotGenRef.current;
    setImageSlots(
      hosts.map((el, idx) => ({
        key: `${gen}-${idx}-${el.getAttribute("data-file-path") ?? ""}`,
        el,
        path: el.getAttribute("data-file-path") ?? "",
        alt: el.getAttribute("data-image-alt") ?? "",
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
          // Always prevent relative file links from navigating the browser away to 404.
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
      ref={containerRef}
      className={`markdown-body ${onOpenFile ? "has-file-preview" : ""}`}
      onClick={handleClick}
    >
      <MarkdownHtmlLayer html={sanitizedHtml} />
      {imageSlots.map((slot) =>
        slot.el.isConnected
          ? createPortal(
              <InlineLocalImage
                path={slot.path}
                alt={slot.alt}
                imageResolver={imageResolver}
                onOpenFile={onOpenFile}
                labels={imageLabels}
              />,
              slot.el,
              slot.key,
            )
          : null,
      )}
      {streaming && <span className="streaming-cursor" aria-label="streaming" />}
    </div>
  );
});
