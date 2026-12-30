import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  X,
} from "lucide-react";

import type { RemoteFileReadResult } from "../api/types";
import type { Messages } from "../i18n/messages";
import type { InlineImageResult, RemoteImageResolver } from "../ui/MarkdownView";
import { AERO_SNAPPY, AERO_SPRING, AeroPresence } from "../ui/motionPresets";
import { pathBasename } from "../ui/TranscriptEntryList";
import { buildPreviewImageSrc, isPreviewableImageFile } from "./remoteSessionState";
import { defaultPreviewPlugins, isMarkdownFilePath } from "./preview/registry";
import type { PreviewTabMode } from "./preview/types";
import type { RemoteFilePreviewRequest } from "./useC2CRemote";

const STORAGE_DRAWER_WIDTH = "polyglot.web.filePreviewWidth.v1";
const DEFAULT_DRAWER_WIDTH = 720;
const MIN_DRAWER_WIDTH = 420;
const MAX_DRAWER_WIDTH = 1200;

function readInitialDrawerWidth(): number {
  try {
    const raw = Number(localStorage.getItem(STORAGE_DRAWER_WIDTH));
    if (Number.isFinite(raw) && raw >= MIN_DRAWER_WIDTH && raw <= MAX_DRAWER_WIDTH) {
      return Math.round(raw);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_DRAWER_WIDTH;
}

export interface FilePreviewDrawerProps {
  request: RemoteFilePreviewRequest | null;
  nodeName?: string;
  loading: boolean;
  file: RemoteFileReadResult | null;
  error: string | null;
  resolvedTheme: "dark" | "light";
  messages: Messages;
  onClose: () => void;
  onRefresh: () => void;
  onOpenFile?: (path: string, line?: number) => void;
  getCachedRemoteImage?: (path: string, workspacePath?: string) => InlineImageResult | undefined;
  loadRemoteImage?: (path: string, workspacePath?: string) => Promise<InlineImageResult | null>;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
}

function formatByteSize(bytes?: number | null): string | null {
  if (typeof bytes !== "number" || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isAbsoluteOrSchemePath(p: string): boolean {
  const t = p.trim();
  if (!t) return false;
  if (/^[a-zA-Z]:[\\/]/.test(t)) return true;
  if (t.startsWith("/") || t.startsWith("\\\\")) return true;
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(t);
}

function resolveRelativeToFile(targetPath: string, currentFilePath?: string): string {
  const trimmed = targetPath.trim();
  if (!trimmed || !currentFilePath || isAbsoluteOrSchemePath(trimmed)) {
    return trimmed;
  }
  const useBackslash = currentFilePath.includes("\\") && !currentFilePath.includes("/");
  const sep = useBackslash ? "\\" : "/";
  const normalizedBase = currentFilePath.replaceAll("\\", "/");
  const lastSlash = normalizedBase.lastIndexOf("/");
  if (lastSlash < 0) return trimmed;
  const dir = normalizedBase.slice(0, lastSlash);
  const parts = `${dir}/${trimmed.replaceAll("\\", "/")}`.split("/");
  const resolved: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === ".") {
      if (resolved.length === 0 && normalizedBase.startsWith("/")) {
        resolved.push("");
      }
      continue;
    }
    if (seg === "..") {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== "") {
        resolved.pop();
      }
      continue;
    }
    resolved.push(seg);
  }
  return resolved.join(sep);
}

// eslint-disable-next-line complexity -- legacy drawer view (83/30); split in follow-up refactor.
export function FilePreviewDrawer({
  request,
  nodeName,
  loading,
  file,
  error,
  resolvedTheme,
  messages,
  onClose,
  onRefresh,
  onOpenFile,
  getCachedRemoteImage,
  loadRemoteImage,
  onOpenLightbox,
}: FilePreviewDrawerProps) {
  const [tab, setTab] = useState<PreviewTabMode>("rendered");
  const [copiedText, setCopiedText] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const [drawerWidth, setDrawerWidth] = useState<number>(readInitialDrawerWidth);
  const [resizing, setResizing] = useState(false);
  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;

  function handleDrawerResizeStart(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = drawerWidthRef.current;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    function onMove(ev: PointerEvent) {
      const maxAllowed = Math.min(
        MAX_DRAWER_WIDTH,
        Math.max(MIN_DRAWER_WIDTH, Math.round(window.innerWidth * 0.92)),
      );
      const next = Math.max(
        MIN_DRAWER_WIDTH,
        Math.min(maxAllowed, Math.round(startW + (startX - ev.clientX))),
      );
      drawerWidthRef.current = next;
      setDrawerWidth(next);
    }

    function onUp() {
      setResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      try {
        localStorage.setItem(STORAGE_DRAWER_WIDTH, String(drawerWidthRef.current));
      } catch {
        // ignore
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleResetDrawerWidth() {
    drawerWidthRef.current = DEFAULT_DRAWER_WIDTH;
    setDrawerWidth(DEFAULT_DRAWER_WIDTH);
    try {
      localStorage.setItem(STORAGE_DRAWER_WIDTH, String(DEFAULT_DRAWER_WIDTH));
    } catch {
      // ignore
    }
  }

  const isMarkdown = Boolean(
    file && isMarkdownFilePath(file.resolvedPath || file.path, file.mimeType),
  );
  const hasDiff = Boolean(
    file &&
      typeof file.diffBaselineText === "string" &&
      typeof file.text === "string" &&
      file.diffBaselineText !== file.text,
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
  }, [
    file?.path,
    file?.resolvedPath,
    getCachedRemoteImage,
    loadRemoteImage,
    request?.workspacePath,
  ]);

  useEffect(() => {
    setNaturalDims(null);
    if (!file) return;
    if (isMarkdown && !request?.line) {
      setTab("rendered");
    } else {
      setTab("raw");
    }
  }, [file?.resolvedPath, file?.path, isMarkdown, request?.line]);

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

  const displayName = request ? pathBasename(file?.resolvedPath || request.path) : "";
  const displayPath = request ? file?.resolvedPath || request.path : "";
  const sizeLabel = formatByteSize(file?.byteSize);
  const imageMode = Boolean(file && isPreviewableImageFile(file));
  const imageSrc = file && imageMode ? buildPreviewImageSrc(file) : null;
  const lineCount = typeof file?.text === "string" ? file.text.split("\n").length : 0;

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
      // ignore
    }
  }

  async function handleCopyPath() {
    if (!displayPath) return;
    try {
      await navigator.clipboard.writeText(displayPath);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1600);
    } catch {
      // ignore
    }
  }

  const pluginCtx =
    request && file && file.exists
      ? {
          file,
          tab,
          resolvedTheme,
          targetLine: request.line,
          messages,
          onOpenFile: handleMarkdownOpenFile,
          markdownImageResolver,
          onOpenLightbox,
          onNaturalDimensions: setNaturalDims,
        }
      : null;
  const activePlugin = pluginCtx ? defaultPreviewPlugins.resolve(pluginCtx) : null;

  return (
    <AeroPresence>
      {request && (
        <div className="file-preview-layer" role="dialog" aria-label={displayName}>
          <motion.div
            className="file-preview-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
          />
          <motion.aside
            className={`file-preview-drawer ${resizing ? "resizing" : ""}`}
            style={{ width: `min(${drawerWidth}px, 94vw)` }}
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={AERO_SNAPPY}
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
              <a
                href={imageSrc}
                download={displayName}
                className="icon-btn"
                title={messages.download}
                aria-label={messages.download}
              >
                <Download size={14} />
              </a>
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
            {lineCount > 0 && !imageMode && (
              <span className="pill mono">{lineCount} lines</span>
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
                  {tab === "rendered" && (
                    <motion.span
                      layoutId="preview-tab-bg"
                      className="file-preview-tab-bg"
                      transition={AERO_SPRING}
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{messages.renderedPreview}</span>
                </button>
              )}
              <button
                type="button"
                className={`file-preview-tab ${tab === "raw" ? "active" : ""}`}
                onClick={() => setTab("raw")}
              >
                {tab === "raw" && (
                  <motion.span
                    layoutId="preview-tab-bg"
                    className="file-preview-tab-bg"
                    transition={AERO_SPRING}
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{messages.rawSource}</span>
              </button>
              {hasDiff && (
                <button
                  type="button"
                  className={`file-preview-tab ${tab === "diff" ? "active" : ""}`}
                  onClick={() => setTab("diff")}
                >
                  {tab === "diff" && (
                    <motion.span
                      layoutId="preview-tab-bg"
                      className="file-preview-tab-bg"
                      transition={AERO_SPRING}
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{messages.diffPreview}</span>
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
          ) : error && !file?.text && !imageSrc && !file?.base64Bytes ? (
            <div className="file-preview-error">
              <AlertCircle size={15} />
              <span>{error}</span>
            </div>
          ) : !file || !file.exists ? (
            <div className="file-preview-error">
              <AlertCircle size={15} />
              <span>{file?.error || error || messages.fileNotFound}</span>
            </div>
          ) : activePlugin && pluginCtx ? (
            activePlugin.render(pluginCtx)
          ) : (
            <div className="file-preview-empty">
              <span>{file.error || "Binary file preview unavailable"}</span>
            </div>
          )}
        </div>
          </motion.aside>
        </div>
      )}
    </AeroPresence>
  );
}
