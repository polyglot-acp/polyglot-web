import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import {
  ArrowUp,
  Bold,
  Code,
  Columns2,
  CornerDownLeft,
  Eye,
  FileCode2,
  Heading2,
  Italic,
  Link2,
  List,
  Minimize2,
  Paperclip,
  PenLine,
  Quote,
  Satellite,
  Square,
  X,
} from "lucide-react";

import type { ComposerAttachment } from "../api/types";
import type { Messages } from "../i18n/messages";
import type { WorkflowModeMeta } from "./composerCatalog";
import { ComposerAttachmentStrip, ComposerQuoteCommentList } from "./ComposerOverlays";
import { MarkdownView } from "./MarkdownView";
import {
  AERO_ACCORDION,
  AERO_GENTLE,
  AERO_SNAPPY,
  AeroPresence,
} from "./motionPresets";
import { ProviderGlyph } from "./ProviderGlyph";

export type ComposerFocusViewMode = "write" | "split" | "preview";

export interface ComposerFocusModalProps {
  open: boolean;
  value: string;
  onChange: (next: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  onSteer?: () => void;
  onStop: () => void;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  busy: boolean;
  canDispatchWhileBusy?: boolean;
  disabledSend: boolean;
  agentId: string;
  agentName: string;
  modelLabel?: string | null;
  remoteNodeName?: string | null;
  workflowMode?: WorkflowModeMeta | null;
  onClearWorkflowMode?: () => void;
  attachments?: ComposerAttachment[];
  onRemoveAttachment?: (id: string) => void;
  onUpdateQuoteComment?: (quoteId: string, comment: string) => void;
  onJumpToQuote?: (att: ComposerAttachment) => void;
  onRetryAttachment?: (id: string) => void;
  onClickAttachment?: (att: ComposerAttachment) => void;
  onPickFiles?: () => void;
  canPickFiles?: boolean;
  messages: Messages;
}

function defaultViewMode(): ComposerFocusViewMode {
  if (typeof window !== "undefined" && window.innerWidth >= 760) {
    return "split";
  }
  return "write";
}

// eslint-disable-next-line complexity -- legacy modal view (35/30); split in follow-up refactor.
export function ComposerFocusModal({
  open,
  value,
  onChange,
  onClose,
  onSubmit,
  onSteer,
  onStop,
  onPaste,
  busy,
  canDispatchWhileBusy = false,
  disabledSend,
  agentId,
  agentName,
  modelLabel,
  remoteNodeName,
  workflowMode,
  onClearWorkflowMode,
  attachments = [],
  onRemoveAttachment,
  onUpdateQuoteComment,
  onJumpToQuote,
  onRetryAttachment,
  onClickAttachment,
  onPickFiles,
  canPickFiles = false,
  messages,
}: ComposerFocusModalProps) {
  const [viewMode, setViewMode] = useState<ComposerFocusViewMode>(defaultViewMode);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const deferredPreviewText = useDeferredValue(value);

  useEffect(() => {
    if (!open) return;
    setViewMode(defaultViewMode());
    const raf = window.requestAnimationFrame(() => {
      const el = editorRef.current;
      if (el) {
        el.focus();
        const end = el.value.length;
        try {
          el.setSelectionRange(end, end);
        } catch {
          // ignore
        }
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  // Global Esc & Ctrl/Cmd+Shift+E handler while modal is open
  useEffect(() => {
    if (!open) return;
    function onWindowKeyDown(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [onClose, open]);

  const applyWrap = useCallback(
    (prefix: string, suffix: string, placeholder: string) => {
      const el = editorRef.current;
      const start = el?.selectionStart ?? value.length;
      const end = el?.selectionEnd ?? value.length;
      const selected = value.slice(start, end);
      const before = value.slice(0, start);
      const after = value.slice(end);

      // Toggle off when the selection is already wrapped with identical markers.
      if (
        before.endsWith(prefix) &&
        after.startsWith(suffix) &&
        selected.length > 0
      ) {
        const next = `${before.slice(0, before.length - prefix.length)}${selected}${after.slice(suffix.length)}`;
        const nextStart = start - prefix.length;
        const nextEnd = nextStart + selected.length;
        onChange(next);
        window.requestAnimationFrame(() => {
          el?.focus();
          try {
            el?.setSelectionRange(nextStart, nextEnd);
          } catch {
            // ignore
          }
        });
        return;
      }

      const inner = selected || placeholder;
      const next = `${before}${prefix}${inner}${suffix}${after}`;
      const selStart = start + prefix.length;
      const selEnd = selStart + inner.length;
      onChange(next);
      window.requestAnimationFrame(() => {
        el?.focus();
        try {
          el?.setSelectionRange(selStart, selEnd);
        } catch {
          // ignore
        }
      });
    },
    [onChange, value],
  );

  const applyLinePrefix = useCallback(
    (prefix: string) => {
      const el = editorRef.current;
      const start = el?.selectionStart ?? value.length;
      const end = el?.selectionEnd ?? value.length;
      const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const lineEndIdx = value.indexOf("\n", end);
      const blockEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
      const block = value.slice(lineStart, blockEnd);
      const lines = block.split("\n");
      const allPrefixed = lines.every((l) => l.startsWith(prefix));
      const transformed = lines
        .map((l) => (allPrefixed ? l.slice(prefix.length) : `${prefix}${l}`))
        .join("\n");
      const next = `${value.slice(0, lineStart)}${transformed}${value.slice(blockEnd)}`;
      const nextCursor = lineStart + transformed.length;
      onChange(next);
      window.requestAnimationFrame(() => {
        el?.focus();
        try {
          el?.setSelectionRange(nextCursor, nextCursor);
        } catch {
          // ignore
        }
      });
    },
    [onChange, value],
  );

  const applyCodeBlock = useCallback(() => {
    const el = editorRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || "code";
    const needsLeadingNewline = start > 0 && value[start - 1] !== "\n";
    const prefix = `${needsLeadingNewline ? "\n" : ""}\`\`\`\n`;
    const suffix = "\n```";
    const next = `${value.slice(0, start)}${prefix}${selected}${suffix}${value.slice(end)}`;
    const selStart = start + prefix.length;
    const selEnd = selStart + selected.length;
    onChange(next);
    window.requestAnimationFrame(() => {
      el?.focus();
      try {
        el?.setSelectionRange(selStart, selEnd);
      } catch {
        // ignore
      }
    });
  }, [onChange, value]);

  const handleDispatch = useCallback(() => {
    if ((busy && !canDispatchWhileBusy) || disabledSend) return;
    onSubmit();
    onClose();
  }, [busy, canDispatchWhileBusy, disabledSend, onClose, onSubmit]);

  const handleSteerDispatch = useCallback(() => {
    if (!canDispatchWhileBusy || disabledSend || !onSteer) return;
    onSteer();
    onClose();
  }, [canDispatchWhileBusy, disabledSend, onClose, onSteer]);

  const handleEditorKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === "Enter") {
        e.preventDefault();
        handleDispatch();
        return;
      }
      if (mod && !e.shiftKey) {
        const lower = e.key.toLowerCase();
        if (lower === "b") {
          e.preventDefault();
          applyWrap("**", "**", "bold");
          return;
        }
        if (lower === "i") {
          e.preventDefault();
          applyWrap("*", "*", "italic");
          return;
        }
        if (lower === "e") {
          e.preventDefault();
          applyWrap("`", "`", "code");
          return;
        }
      }
      // Note: plain Enter inserts a newline freely in Focus Mode.
    },
    [applyWrap, handleDispatch],
  );

  const stats = useMemo(() => {
    const chars = value.length;
    const lines = value.length === 0 ? 1 : value.split("\n").length;
    return { chars, lines };
  }, [value]);

  const showEditor = viewMode === "write" || viewMode === "split";
  const showPreview = viewMode === "preview" || viewMode === "split";
  const nonQuoteAttachments = useMemo(
    () => attachments.filter((a) => a.kind !== "quote"),
    [attachments],
  );
  const quoteAttachments = useMemo(
    () => attachments.filter((a) => a.kind === "quote"),
    [attachments],
  );

  const dialog = (
    <AeroPresence>
      {open && (
        <motion.div
          key="composer-focus-backdrop"
          className="modal-backdrop composer-focus-backdrop"
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={AERO_GENTLE}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            key="composer-focus-modal"
            className={`composer-focus-modal ${remoteNodeName ? "remote" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-label={messages.focusModeOpen}
            initial={{ opacity: 0, scale: 0.965, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={AERO_SNAPPY}
          >
            <div className="composer-focus-header">
              <div className="composer-focus-identity">
                <ProviderGlyph agentId={agentId} size={15} branded />
                <span className="composer-focus-agent">{agentName}</span>
                {modelLabel && <span className="composer-focus-badge">{modelLabel}</span>}
                {remoteNodeName && (
                  <span className="composer-focus-badge remote">
                    <Satellite size={11} />
                    <span>{remoteNodeName}</span>
                  </span>
                )}
              </div>

              <div
                className="composer-focus-mode-tabs"
                role="tablist"
                aria-label={messages.focusModeOpen}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "write"}
                  className={`composer-focus-mode-tab ${viewMode === "write" ? "active" : ""}`}
                  onClick={() => setViewMode("write")}
                >
                  <PenLine size={12} />
                  <span>{messages.focusModeWrite}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "split"}
                  className={`composer-focus-mode-tab ${viewMode === "split" ? "active" : ""}`}
                  onClick={() => setViewMode("split")}
                >
                  <Columns2 size={12} />
                  <span>{messages.focusModeSplit}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "preview"}
                  className={`composer-focus-mode-tab ${viewMode === "preview" ? "active" : ""}`}
                  onClick={() => setViewMode("preview")}
                >
                  <Eye size={12} />
                  <span>{messages.focusModePreview}</span>
                </button>
              </div>

              <div className="composer-focus-header-right">
                <button
                  type="button"
                  className="icon-btn composer-focus-close-btn"
                  onClick={onClose}
                  title={messages.focusModeClose}
                  aria-label={messages.focusModeClose}
                >
                  <Minimize2 size={14} />
                </button>
              </div>
            </div>

            {(workflowMode || attachments.length > 0) && (
              <div className="composer-focus-context-strip">
                {workflowMode && (
                  <div className="composer-workflow-pill">
                    <span className="composer-workflow-pill-label">{workflowMode.label}</span>
                    <span className="composer-workflow-pill-sub">{workflowMode.subtitle}</span>
                    {onClearWorkflowMode && (
                      <button
                        type="button"
                        className="composer-workflow-exit-btn"
                        aria-label={`Exit ${workflowMode.label}`}
                        onClick={onClearWorkflowMode}
                      >
                        <X size={11.5} />
                      </button>
                    )}
                  </div>
                )}
                {nonQuoteAttachments.length > 0 && onRemoveAttachment && (
                  <ComposerAttachmentStrip
                    attachments={nonQuoteAttachments}
                    messages={messages}
                    onRemove={onRemoveAttachment}
                    onRetryAttachment={onRetryAttachment}
                    onClickAttachment={onClickAttachment}
                  />
                )}
                {quoteAttachments.length > 0 && onRemoveAttachment && onUpdateQuoteComment && (
                  <ComposerQuoteCommentList
                    quotes={quoteAttachments}
                    messages={messages}
                    onCommentChanged={onUpdateQuoteComment}
                    onRemove={onRemoveAttachment}
                    onJumpToQuote={
                      onJumpToQuote
                        ? (att) => {
                            onClose();
                            onJumpToQuote(att);
                          }
                        : undefined
                    }
                    onSubmit={handleDispatch}
                  />
                )}
              </div>
            )}

            <AeroPresence initial={false}>
              {showEditor && (
                <motion.div
                  key="composer-focus-format-bar"
                  className="composer-focus-format-bar-wrap"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={AERO_ACCORDION}
                  style={{ overflow: "hidden", flexShrink: 0 }}
                >
                  <div
                    className="composer-focus-format-bar"
                    role="toolbar"
                    aria-label="Markdown formatting"
                  >
                    <button
                      type="button"
                      className="composer-focus-fmt-btn"
                      title="Bold (Ctrl+B)"
                      aria-label="Bold"
                      onClick={() => applyWrap("**", "**", "bold")}
                    >
                      <Bold size={13} />
                    </button>
                    <button
                      type="button"
                      className="composer-focus-fmt-btn"
                      title="Italic (Ctrl+I)"
                      aria-label="Italic"
                      onClick={() => applyWrap("*", "*", "italic")}
                    >
                      <Italic size={13} />
                    </button>
                    <button
                      type="button"
                      className="composer-focus-fmt-btn"
                      title="Inline code (Ctrl+E)"
                      aria-label="Inline code"
                      onClick={() => applyWrap("`", "`", "code")}
                    >
                      <Code size={13} />
                    </button>
                    <button
                      type="button"
                      className="composer-focus-fmt-btn"
                      title="Code block"
                      aria-label="Code block"
                      onClick={applyCodeBlock}
                    >
                      <FileCode2 size={13} />
                    </button>
                    <span className="composer-focus-fmt-sep" aria-hidden="true" />
                    <button
                      type="button"
                      className="composer-focus-fmt-btn"
                      title="Heading"
                      aria-label="Heading"
                      onClick={() => applyLinePrefix("## ")}
                    >
                      <Heading2 size={13} />
                    </button>
                    <button
                      type="button"
                      className="composer-focus-fmt-btn"
                      title="Bullet list"
                      aria-label="Bullet list"
                      onClick={() => applyLinePrefix("- ")}
                    >
                      <List size={13} />
                    </button>
                    <button
                      type="button"
                      className="composer-focus-fmt-btn"
                      title="Blockquote"
                      aria-label="Blockquote"
                      onClick={() => applyLinePrefix("> ")}
                    >
                      <Quote size={13} />
                    </button>
                    <button
                      type="button"
                      className="composer-focus-fmt-btn"
                      title="Link"
                      aria-label="Link"
                      onClick={() => applyWrap("[", "](https://)", "link")}
                    >
                      <Link2 size={13} />
                    </button>
                    {canPickFiles && onPickFiles && (
                      <>
                        <span className="composer-focus-fmt-sep" aria-hidden="true" />
                        <button
                          type="button"
                          className="composer-focus-fmt-btn"
                          title={messages.attachFilesTooltip}
                          aria-label={messages.attachFilesAction}
                          onClick={onPickFiles}
                        >
                          <Paperclip size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </motion.div>
              )}
            </AeroPresence>

            <div className={`composer-focus-body mode-${viewMode}`}>
              <AeroPresence initial={false}>
                {showEditor && (
                  <motion.div
                    key="composer-focus-editor-pane"
                    className="composer-focus-pane editor"
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -8 }}
                    transition={AERO_GENTLE}
                  >
                    <textarea
                      ref={editorRef}
                      className="composer-focus-textarea"
                      value={value}
                      onChange={(e) => onChange(e.target.value)}
                      onKeyDown={handleEditorKeyDown}
                      onPaste={onPaste}
                      placeholder={messages.focusModePlaceholder}
                      aria-label={messages.focusModePlaceholder}
                    />
                  </motion.div>
                )}

                {showPreview && (
                  <motion.div
                    key="composer-focus-preview-pane"
                    className="composer-focus-pane preview"
                    aria-label={messages.focusModePreview}
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 8 }}
                    transition={AERO_GENTLE}
                  >
                    {deferredPreviewText.trim().length > 0 ? (
                      <MarkdownView
                        content={deferredPreviewText}
                        copyLabel={messages.copyCode}
                        copiedLabel={messages.copied}
                      />
                    ) : (
                      <div className="composer-focus-preview-empty">
                        {messages.focusModePreviewEmpty}
                      </div>
                    )}
                  </motion.div>
                )}
              </AeroPresence>
            </div>

            <div className="composer-focus-footer">
              <div className="composer-focus-meta">
                <span className="mono">{messages.focusModeStats(stats.chars, stats.lines)}</span>
                <span className="composer-focus-meta-sep" aria-hidden="true">·</span>
                <span>{messages.focusModeShortcutHint}</span>
              </div>

              <div className="composer-focus-actions">
                {busy && canDispatchWhileBusy ? (
                  <>
                    {onSteer && (
                      <button
                        type="button"
                        className="composer-focus-submit-btn steer"
                        disabled={disabledSend}
                        onClick={handleSteerDispatch}
                        title={messages.composerSteer}
                      >
                        <CornerDownLeft size={13} />
                        <span>{messages.composerSteerShort}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="composer-focus-submit-btn send"
                      disabled={disabledSend}
                      onClick={handleDispatch}
                      title={messages.composerEnqueue}
                    >
                      <ArrowUp size={14} strokeWidth={2.25} />
                      <span>{messages.composerQueueShort}</span>
                    </button>
                    <button
                      type="button"
                      className="composer-focus-submit-btn stop"
                      onClick={onStop}
                    >
                      <Square size={12} fill="currentColor" />
                      <span>{messages.stop}</span>
                    </button>
                  </>
                ) : busy ? (
                  <button
                    type="button"
                    className="composer-focus-submit-btn stop"
                    onClick={onStop}
                  >
                    <Square size={12} fill="currentColor" />
                    <span>{messages.stop}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="composer-focus-submit-btn send"
                    disabled={disabledSend}
                    onClick={handleDispatch}
                  >
                    <ArrowUp size={14} strokeWidth={2.25} />
                    <span>{messages.send}</span>
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AeroPresence>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(dialog, document.body);
  }
  return dialog;
}
