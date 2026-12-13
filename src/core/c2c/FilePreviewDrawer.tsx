import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import type { RemoteFileReadResult } from "../api/types";
import type { Messages } from "../i18n/messages";
import {
  MarkdownView,
  type InlineImageResult,
  type RemoteImageResolver,
} from "../ui/MarkdownView";
import { pathBasename } from "../ui/TranscriptEntryList";
import { buildPreviewImageSrc, isPreviewableImageFile } from "./remoteSessionState";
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
  getCachedRemoteImage?: (
    path: string,
    workspacePathOverride?: string,
  ) => InlineImageResult | undefined;
  loadRemoteImage?: (
    path: string,
    workspacePathOverride?: string,
  ) => Promise<InlineImageResult | null>;
}

type PreviewTab = "rendered" | "raw" | "diff";

const STORAGE_PREVIEW_W = "polyglot_web_preview_w_v1";
const DEFAULT_PREVIEW_W = 660;
const MIN_PREVIEW_W = 380;

function loadStoredPreviewWidth(): number {
  try {
    const raw = Number(localStorage.getItem(STORAGE_PREVIEW_W));
    if (Number.isFinite(raw) && raw >= MIN_PREVIEW_W && raw <= 1600) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_PREVIEW_W;
}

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

function resolveRelativeToFile(targetPath: string, baseFilePath?: string): string {
  const trimmed = targetPath.trim();
  const isAbs = trimmed.startsWith("/") || /^[A-Za-z]:[\\/]/.test(trimmed);
  if (isAbs || !baseFilePath) {
    return trimmed;
  }
  const normalizedBase = baseFilePath.replaceAll("\\", "/");
  const slashIdx = normalizedBase.lastIndexOf("/");
  const baseDir = slashIdx > 0 ? normalizedBase.slice(0, slashIdx) : "";
  return baseDir ? `${baseDir}/${trimmed.replace(/^\.\//, "")}` : trimmed;
}

interface DiffOp {
  kind: "ctx" | "del" | "add";
  oldLine?: number;
  newLine?: number;
  text: string;
}

/**
 * Computes a clean LCS line diff for reasonable file sizes, falling back to a
 * sequential before/after diff on very large files to keep UI render instant.
 */
function computeLineDiff(beforeText: string, afterText: string): DiffOp[] {
  const a = beforeText.split("\n");
  const b = afterText.split("\n");

  if (a.length * b.length > 600_000) {
    return [
      ...a.map((text, idx) => ({ kind: "del" as const, oldLine: idx + 1, text })),
      ...b.map((text, idx) => ({ kind: "add" as const, newLine: idx + 1, text })),
    ];
  }

  const m = a.length;
  const n = b.length;
  const dp = new Int32Array((m + 1) * (n + 1));
  const stride = n + 1;

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * stride + j];
        const right = dp[i * stride + (j + 1)];
        dp[i * stride + j] = down >= right ? down : right;
      }
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ kind: "ctx", oldLine: i + 1, newLine: j + 1, text: a[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
      ops.push({ kind: "del", oldLine: i + 1, text: a[i] });
      i++;
    } else {
      ops.push({ kind: "add", newLine: j + 1, text: b[j] });
      j++;
    }
  }
  while (i < m) {
    ops.push({ kind: "del", oldLine: i + 1, text: a[i] });
    i++;
  }
  while (j < n) {
    ops.push({ kind: "add", newLine: j + 1, text: b[j] });
    j++;
  }
  return ops;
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
  getCachedRemoteImage,
  loadRemoteImage,
}: FilePreviewDrawerProps) {
  const [copiedText, setCopiedText] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [tab, setTab] = useState<PreviewTab>("raw");
  const [zoomed, setZoomed] = useState(false);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const [drawerWidth, setDrawerWidth] = useState<number>(loadStoredPreviewWidth);
  const [resizing, setResizing] = useState(false);
  const highlightRowRef = useRef<HTMLDivElement | null>(null);

  function handleDrawerResizeStart(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = drawerWidth;
    let latestW = startW;
    setResizing(true);
    document.body.classList.add("col-resizing");

    function onMove(ev: PointerEvent) {
      const maxW = Math.max(420, Math.floor(window.innerWidth * 0.9));
      latestW = Math.min(maxW, Math.max(MIN_PREVIEW_W, startW + (startX - ev.clientX)));
      setDrawerWidth(latestW);
    }
    function onUp() {
      setResizing(false);
      document.body.classList.remove("col-resizing");
      try {
        localStorage.setItem(STORAGE_PREVIEW_W, String(Math.round(latestW)));
      } catch {
        // ignore
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleResetDrawerWidth() {
    setDrawerWidth(DEFAULT_PREVIEW_W);
    try {
      localStorage.setItem(STORAGE_PREVIEW_W, String(DEFAULT_PREVIEW_W));
    } catch {
      // ignore
    }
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

  const diffOps = useMemo(
    () =>
      tab === "diff" && hasDiff && file
        ? computeLineDiff(file.diffBaselineText ?? "", file.text ?? "")
        : [],
    [tab, hasDiff, file],
  );

  const markdownImageResolver = useMemo<RemoteImageResolver | undefined>(() => {
    if (!loadRemoteImage) return undefined;
    const baseFile = file?.resolvedPath || file?.path;
    return {
      getCached: (targetPath: string) => {
        const resolved = resolveRelativeToFile(targetPath, baseFile);
        return getCachedRemoteImage?.(resolved, request?.workspacePath);
      },
      load: (targetPath: string) => {
        const resolved = resolveRelativeToFile(targetPath, baseFile);
        return loadRemoteImage(resolved, request?.workspacePath);
      },
    };
  }, [file?.path, file?.resolvedPath, getCachedRemoteImage, loadRemoteImage, request?.workspacePath]);

  // Reset active view mode and image zoom state when switching files
  useEffect(() => {
    setZoomed(false);
    setNaturalDims(null);
    if (!file) return;
    if (isMarkdown && !request?.line) {
      setTab("rendered");
    } else {
      setTab("raw");
    }
  }, [file?.resolvedPath, file?.path, isMarkdown, request?.line]);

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
  const imageMode = Boolean(file && isPreviewableImageFile(file));
  const imageSrc = file && imageMode ? buildPreviewImageSrc(file) : null;
  const lines = typeof file?.text === "string" ? file.text.split("\n") : [];

  function handleMarkdownOpenFile(targetPath: string, line?: number) {
    if (!onOpenFile) return;
    onOpenFile(resolveRelativeToFile(targetPath, file?.resolvedPath || file?.path), line);
  }

  async function handleCopyText() {
    if (!file?.text) return;
    try {
      await navigator.clipboard.writeText(file.text);
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 1600);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  }

  async function handleCopyPath() {
    if (!displayPath) return;
    try {
      await navigator.clipboard.writeText(displayPath);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1600);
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
          onDoubleClick={handleResetDrawerWidth}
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
            <button
              type="button"
              className="file-preview-path-btn"
              title={copiedPath ? messages.pathCopied : `${messages.copyPath}: ${displayPath}`}
              onClick={() => void handleCopyPath()}
            >
              <span className="file-preview-path">
                {nodeName ? `${nodeName} · ` : ""}
                {displayPath}
              </span>
              <span className="file-preview-path-copy" aria-hidden="true">
                {copiedPath ? <Check size={11} className="icon-status-ok" /> : <Copy size={11} />}
              </span>
            </button>
          </div>

          <div className="file-preview-actions">
            {imageSrc && (
              <>
                <button
                  type="button"
                  className={`icon-btn ${zoomed ? "active" : ""}`}
                  title={zoomed ? messages.zoomFit : messages.zoomActual}
                  aria-label={zoomed ? messages.zoomFit : messages.zoomActual}
                  onClick={() => setZoomed((v) => !v)}
                >
                  {zoomed ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
                </button>
                <a
                  href={imageSrc}
                  download={displayName}
                  className="icon-btn"
                  title={messages.download}
                  aria-label={messages.download}
                >
                  <Download size={14} />
                </a>
              </>
            )}
            {file?.text && !imageMode && (
              <button
                type="button"
                className="icon-btn"
                title={copiedText ? messages.copied : messages.copyCode}
                aria-label={messages.copyCode}
                onClick={() => void handleCopyText()}
              >
                {copiedText ? <Check size={14} className="icon-status-ok" /> : <Copy size={14} />}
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
            {imageMode && naturalDims && (
              <span className="pill mono">
                {naturalDims.w} × {naturalDims.h}
              </span>
            )}
            {lines.length > 0 && !imageMode && (
              <span className="pill mono">{lines.length} lines</span>
            )}
            {file?.truncated && (
              <span className="pill accent mono">{messages.truncatedBadge}</span>
            )}
            {file?.isBinary && !imageMode && (
              <span className="pill mono">{messages.binaryBadge}</span>
            )}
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
            <div className={`file-preview-image-stage ${zoomed ? "zoomed" : ""}`}>
              <img
                src={imageSrc}
                alt={displayName}
                className={`file-preview-image ${zoomed ? "zoomed" : ""}`}
                title={zoomed ? messages.zoomFit : messages.zoomActual}
                onClick={() => setZoomed((v) => !v)}
                onLoad={(ev) => {
                  const img = ev.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setNaturalDims({ w: img.naturalWidth, h: img.naturalHeight });
                  }
                }}
              />
            </div>
          ) : tab === "rendered" && file?.text ? (
            <div className="file-preview-markdown">
              <MarkdownView
                content={file.text}
                copyLabel={messages.copyCode}
                copiedLabel={messages.copied}
                imageLabels={{
                  inspect: messages.inspectImage,
                  notFound: messages.imageNotFound,
                  loading: messages.loadingImage,
                }}
                onOpenFile={onOpenFile ? handleMarkdownOpenFile : undefined}
                imageResolver={markdownImageResolver}
              />
            </div>
          ) : tab === "diff" && hasDiff && file ? (
            <div className="file-preview-diff-list" role="region" aria-label="Unified diff">
              {diffOps.map((op, i) => (
                <div key={i} className={`diff-row diff-row-${op.kind}`}>
                  <span className="diff-gutter-num">{op.oldLine ?? ""}</span>
                  <span className="diff-gutter-num">{op.newLine ?? ""}</span>
                  <span className="diff-gutter-sig">
                    {op.kind === "del" ? "-" : op.kind === "add" ? "+" : " "}
                  </span>
                  <span className="diff-row-text">{op.text || " "}</span>
                </div>
              ))}
            </div>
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
