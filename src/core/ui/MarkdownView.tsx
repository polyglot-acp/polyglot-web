import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import DOMPurify from "dompurify";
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
        const label = escapeHtml(text || localRef.path);
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : ` title="${safePath}"`;
        return `<button type="button" class="md-image-chip" data-file-path="${safePath}"${titleAttr}>${label}</button>`;
      }
      const safeHref = escapeHtml(href || "");
      const safeAlt = escapeHtml(text || "");
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<img src="${safeHref}" alt="${safeAlt}"${titleAttr} />`;
    },
  },
});

export interface MarkdownViewProps {
  content: string;
  streaming?: boolean;
  copyLabel?: string;
  copiedLabel?: string;
  onOpenFile?: (path: string, line?: number) => void;
}

export const MarkdownView = memo(function MarkdownView({
  content,
  streaming = false,
  copyLabel = "Copy",
  copiedLabel = "Copied",
  onOpenFile,
}: MarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  const sanitizedHtml = useMemo(() => {
    const stripped = content.replace(/<!--[\s\S]*?-->/g, "");
    const rawHtml = md.parse(stripped, { async: false });
    return DOMPurify.sanitize(rawHtml, {
      ADD_ATTR: ["data-copy-code", "data-file-path", "data-file-line", "target", "rel"],
    });
  }, [content]);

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
      <div dangerouslySetInnerHTML={{ __html: sanitizedHtml }} />
      {streaming && <span className="streaming-cursor" aria-label="streaming" />}
    </div>
  );
});
