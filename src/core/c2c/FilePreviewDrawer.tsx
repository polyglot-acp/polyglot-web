import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  FileCode2,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  X,
} from "lucide-react";

import type { RemoteFileReadResult } from "../api/types";
import type { Messages } from "../i18n/messages";
import { MarkdownView } from "../ui/MarkdownView";
import { pathBasename } from "../ui/TranscriptEntryList";
import type { RemoteFilePreviewRequest } from "./useC2CRemote";

export interface FilePreviewDrawerProps {
  request: RemoteFilePreviewRequest | null;
  loading: boolean;
  file: RemoteFileReadResult | null;
  error: string | null;
  nodeName?: string;
  messages: Messages;
  onRefresh: () => void;
  onClose: () => void;
  onOpenFile?: (path: string, line?: number) => void;
}

type PreviewTab = "rendered" | "raw" | "diff";

function formatByteSize(bytes?: number | null): string | null {
  if (typeof bytes !== "number" || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isMarkdownFile(path: string, mime?: string | null): boolean {
  const lower = path.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".mdx")) {
    return true;
  }
  return Boolean(mime && mime.toLowerCase().includes("markdown"));
}

function isImagePreview(file: RemoteFileReadResult): boolean {
  const mime = (file.mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) {
    return Boolean(file.base64Bytes || (mime === "image/svg+xml" && file.text));
  }
  const lower = (file.resolvedPath || file.path).toLowerCase();
  return (
    Boolean(file.base64Bytes) &&
    (lower.endsWith(".png") ||
      lower.endsWith(".jpg") ||
      lower.endsWith(".jpeg") ||
      lower.endsWith(".gif") ||
      lower.endsWith(".webp"))
  );
}

function buildImageSrc(file: RemoteFileReadResult): string | null {
  const mime = file.mimeType || "image/png";
  if (file.base64Bytes) {
    return `data:${mime};base64,${file.base64Bytes}`;
  }
  if (mime.toLowerCase() === "image/svg+xml" && file.text) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.text)}`;
  }
  return null;
}

export function FilePreviewDrawer({
  request,
  loading,
  file,
  error,
  nodeName,
  messages,
  onRefresh,
  onClose,
  onOpenFile,
}: FilePreviewDrawerProps) {
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<PreviewTab>("raw");
  const [drawerWidth, setDrawerWidth] = useState<number>(660);
  const [resizing, setResizing] = useState(false);
  const highlightRowRef = useRef<HTMLDivElement | null>(null);

  function handleDrawerResizeStart(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = drawerWidth;
    setResizing(true);
    document.body.classList.add("col-resizing");

    function onMove(ev: PointerEvent) {
      const maxW = Math.max(420, Math.floor(window.innerWidth * 0.9));
      const next = Math.min(maxW, Math.max(380, startW + (startX - ev.clientX)));
      setDrawerWidth(next);
    }
    function onUp() {
      setResizing(false);
      document.body.classList.remove("col-resizing");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  const isMarkdown = useMemo(
    () => (file ? isMarkdownFile(file.resolvedPath || file.path, file.mimeType) : false),
    [file],
  );
  const hasDiff = Boolean(
    file &&
      typeof file.diffBaselineText === "string" &&
      typeof file.text === "string" &&
      file.diffBaselineText !== file.text,
  );

  // Reset active view mode when switching files
  useEffect(() => {
    if (!file) return;
    if (isMarkdown && !request?.line) {
      setTab("rendered");
    } else {
      setTab("raw");
    }
  }, [file?.resolvedPath, isMarkdown, request?.line]);

  // Escape closes drawer
  useEffect(() => {
    if (!request) return;
    function onKey(ev: KeyboardEvent) {
      if (ev.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [request, onClose]);

  // Auto-scroll target line into view
  useEffect(() => {
    if (
      tab === "raw" &&
      request?.line &&
      typeof highlightRowRef.current?.scrollIntoView === "function"
    ) {
      highlightRowRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [file?.text, request?.line, tab]);

  if (!request) return null;

  const displayName = pathBasename(file?.resolvedPath || request.path);
  const displayPath = file?.resolvedPath || request.path;
  const sizeLabel = formatByteSize(file?.byteSize);
  const imageMode = Boolean(file && file.exists && isImagePreview(file));
  const imageSrc = file && imageMode ? buildImageSrc(file) : null;
  const lines = typeof file?.text === "string" ? file.text.split("\n") : [];

  function handleMarkdownOpenFile(targetPath: string, line?: number) {
    if (!onOpenFile) return;
    const trimmed = targetPath.trim();
    const isAbs = trimmed.startsWith("/") || /^[A-Za-z]:[\\/]/.test(trimmed);
    if (isAbs || !file?.resolvedPath) {
      onOpenFile(trimmed, line);
      return;
    }
    const normalizedBase = file.resolvedPath.replaceAll("\\", "/");
    const slashIdx = normalizedBase.lastIndexOf("/");
    const baseDir = slashIdx > 0 ? normalizedBase.slice(0, slashIdx) : "";
    onOpenFile(baseDir ? `${baseDir}/${trimmed.replace(/^\.\//, "")}` : trimmed, line);
  }

  async function handleCopy() {
    if (!file?.text) return;
    try {
      await navigator.clipboard.writeText(file.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  }

  return (
    <div className="file-preview-layer" role="dialog" aria-label={displayName}>
      <div className="file-preview-backdrop" onClick={onClose} />
      <aside
        className={`file-preview-drawer ${resizing ? "resizing" : ""}`}
        style={{ width: `min(${drawerWidth}px, 94vw)` }}
      >
        <div
          className="panel-resizer left"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize file preview"
          title="Drag to resize · Double-click to reset"
          onPointerDown={handleDrawerResizeStart}
          onDoubleClick={() => setDrawerWidth(660)}
        />
        <div className="file-preview-header">
          <div className="file-preview-title-block">
            <div className="file-preview-title-row">
              {imageMode ? (
                <ImageIcon size={14} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
              ) : isMarkdown ? (
                <FileText size={14} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
              ) : (
                <FileCode2 size={14} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
              )}
              <span className="file-preview-name">{displayName}</span>
              {request.line ? <span className="pill accent mono">L{request.line}</span> : null}
            </div>
            <div className="file-preview-path" title={displayPath}>
              {nodeName ? `${nodeName} · ` : ""}
              {displayPath}
            </div>
          </div>

          <div className="file-preview-actions">
            {file?.text && (
              <button
                type="button"
                className="icon-btn"
                title={copied ? messages.copied : messages.copyCode}
                aria-label={messages.copyCode}
                onClick={() => void handleCopy()}
              >
                {copied ? <Check size={14} className="icon-status-ok" /> : <Copy size={14} />}
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              title={messages.refresh}
              aria-label={messages.refresh}
              onClick={onRefresh}
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? "spin-icon" : ""} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Close"
              aria-label="Close file preview"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="file-preview-meta-bar">
          <div className="file-preview-badges">
            {file?.mimeType && <span className="pill mono">{file.mimeType}</span>}
            {sizeLabel && <span className="pill mono">{sizeLabel}</span>}
            {lines.length > 0 && !imageMode && (
              <span className="pill mono">{lines.length} lines</span>
            )}
            {file?.truncated && (
              <span className="pill accent mono">{messages.truncatedBadge}</span>
            )}
            {file?.isBinary && <span className="pill mono">{messages.binaryBadge}</span>}
          </div>

          {!imageMode && file?.exists && (isMarkdown || hasDiff) && (
            <div className="file-preview-tabs">
              {isMarkdown && (
                <button
                  type="button"
                  className={`file-preview-tab ${tab === "rendered" ? "active" : ""}`}
                  onClick={() => setTab("rendered")}
                >
                  {messages.renderedPreview}
                </button>
              )}
              <button
                type="button"
                className={`file-preview-tab ${tab === "raw" ? "active" : ""}`}
                onClick={() => setTab("raw")}
              >
                {messages.rawSource}
              </button>
              {hasDiff && (
                <button
                  type="button"
                  className={`file-preview-tab ${tab === "diff" ? "active" : ""}`}
                  onClick={() => setTab("diff")}
                >
                  {messages.diffPreview}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="file-preview-body">
          {loading ? (
            <div className="file-preview-empty">
              <span className="status-dot accent pulse" />
              <span>{messages.loadingFile}</span>
            </div>
          ) : error && !file?.text && !imageSrc ? (
            <div className="file-preview-error">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          ) : file && !file.exists ? (
            <div className="file-preview-error">
              <AlertTriangle size={16} />
              <span>{file.error || messages.fileNotFound}</span>
            </div>
          ) : imageSrc ? (
            <div className="file-preview-image-stage">
              <img src={imageSrc} alt={displayName} className="file-preview-image" />
            </div>
          ) : tab === "rendered" && file?.text ? (
            <div className="file-preview-markdown">
              <MarkdownView
                content={file.text}
                copyLabel={messages.copyCode}
                copiedLabel={messages.copied}
                onOpenFile={onOpenFile ? handleMarkdownOpenFile : undefined}
              />
            </div>
          ) : tab === "diff" && hasDiff && file ? (
            <pre className="file-preview-diff">
              {(file.diffBaselineText ?? "").split("\n").map((line, i) => (
                <span key={`b-${i}`} className="diff-line-del">
                  - {line}
                  {"\n"}
                </span>
              ))}
              {(file.text ?? "").split("\n").map((line, i) => (
                <span key={`n-${i}`} className="diff-line-add">
                  + {line}
                  {"\n"}
                </span>
              ))}
            </pre>
          ) : typeof file?.text === "string" ? (
            <div className="file-preview-code" role="region" aria-label="File source">
              {lines.map((lineText, idx) => {
                const lineNum = idx + 1;
                const isTarget = request.line === lineNum;
                return (
                  <div
                    key={lineNum}
                    ref={isTarget ? highlightRowRef : undefined}
                    className={`code-line-row ${isTarget ? "highlighted" : ""}`}
                  >
                    <span className="code-line-num">{lineNum}</span>
                    <span className="code-line-text">{lineText || " "}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="file-preview-empty">
              <span>{file?.error || messages.binaryBadge}</span>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
