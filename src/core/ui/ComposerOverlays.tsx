import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  FileCode2,
  Folder,
  FunctionSquare,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Play,
  Quote,
  RotateCw,
  Terminal,
  X,
  Zap,
} from "lucide-react";

import type {
  ComposerAttachment,
  ShellCompletionItem,
  ShellCompletionKind,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import type { SlashCommandCatalogResult, SlashCommandEntry } from "./composerCatalog";
import { ProviderGlyph } from "./ProviderGlyph";

export interface SessionReferenceOption {
  id: string;
  title: string;
  projectName?: string;
  workspacePath?: string;
  worktreeBranch?: string;
  agentId?: string;
  remoteNodeId?: string;
  remoteNodeName?: string;
}

function AttachmentKindIcon({ attachment }: { attachment: ComposerAttachment }) {
  if (attachment.uploadStatus === "uploading") {
    return <Loader2 size={13} className="attachment-icon accent spin" />;
  }
  if (attachment.uploadStatus === "error") {
    return <AlertCircle size={13} className="attachment-icon error" />;
  }
  switch (attachment.kind) {
    case "image":
      if (attachment.previewUrl) {
        return (
          <img
            src={attachment.previewUrl}
            alt={attachment.displayName}
            className="attachment-thumb"
          />
        );
      }
      if (attachment.bytesBase64 && attachment.mimeType) {
        return (
          <img
            src={`data:${attachment.mimeType};base64,${attachment.bytesBase64}`}
            alt={attachment.displayName}
            className="attachment-thumb"
          />
        );
      }
      return <ImageIcon size={13} className="attachment-icon accent" />;
    case "folder":
      return <Folder size={13} className="attachment-icon folder" />;
    case "session":
      return (
        <MessageSquare
          size={13}
          className={`attachment-icon ${attachment.sourceNodeId ? "remote" : "accent"}`}
        />
      );
    case "quote":
      return <Quote size={13} className="attachment-icon accent" />;
    default:
      return <FileCode2 size={13} className="attachment-icon" />;
  }
}

function formatShortSize(bytes?: number): string | null {
  if (typeof bytes !== "number" || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Inline 1:1 bound quote-comment editor list rendered above the composer input,
 * matching Desktop's `ComposerQuoteCommentList`. Each quoted excerpt owns a
 * dedicated inline comment input and supports click-to-jump back to its source
 * transcript entry.
 */
export function ComposerQuoteCommentList({
  quotes,
  messages,
  onCommentChanged,
  onRemove,
  onJumpToQuote,
  onSubmit,
  autoFocusQuoteId,
}: {
  quotes: ComposerAttachment[];
  messages: Messages;
  onCommentChanged: (quoteId: string, comment: string) => void;
  onRemove: (quoteId: string) => void;
  onJumpToQuote?: (quote: ComposerAttachment) => void;
  onSubmit?: () => void;
  autoFocusQuoteId?: string | null;
}) {
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const lastFocusedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!autoFocusQuoteId || autoFocusQuoteId === lastFocusedIdRef.current) {
      return;
    }
    const target = inputRefs.current.get(autoFocusQuoteId);
    if (!target) return;
    lastFocusedIdRef.current = autoFocusQuoteId;
    window.requestAnimationFrame(() => {
      target.focus();
    });
  }, [autoFocusQuoteId, quotes]);

  if (quotes.length === 0) return null;

  return (
    <div className="composer-quote-list" role="list" aria-label={messages.quoteMessage}>
      {quotes.map((att) => {
        const fullExcerpt = att.quotedText?.trim() || att.displayName;
        const canJump = Boolean(onJumpToQuote && att.sourceEntryId);
        return (
          <div
            key={att.id}
            role="listitem"
            className="composer-quote-card"
            data-quote-card-id={att.id}
          >
            <div className="composer-quote-card-rail" aria-hidden="true" />
            <div className="composer-quote-card-body">
              <div className="composer-quote-card-header">
                <Quote size={12.5} className="composer-quote-card-icon" />
                {canJump ? (
                  <button
                    type="button"
                    className="composer-quote-card-excerpt clickable"
                    title={`${fullExcerpt}\n(${messages.quoteJumpToSource})`}
                    onClick={() => onJumpToQuote?.(att)}
                  >
                    {att.displayName}
                  </button>
                ) : (
                  <span className="composer-quote-card-excerpt" title={fullExcerpt}>
                    {att.displayName}
                  </span>
                )}
                <button
                  type="button"
                  className="composer-quote-card-remove"
                  aria-label={`Remove ${att.displayName}`}
                  onClick={() => onRemove(att.id)}
                >
                  <X size={11.5} />
                </button>
              </div>
              <input
                ref={(el) => {
                  if (el) {
                    inputRefs.current.set(att.id, el);
                  } else {
                    inputRefs.current.delete(att.id);
                  }
                }}
                type="text"
                className="composer-quote-card-input"
                value={att.comment ?? ""}
                placeholder={messages.quoteCardCommentPlaceholder}
                aria-label={`${messages.quoteComment}: ${att.displayName}`}
                onChange={(e) => onCommentChanged(att.id, e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === "Enter" && !e.shiftKey && onSubmit) {
                    e.preventDefault();
                    onSubmit();
                  }
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Uniform 28px single-line attachment strip matching Desktop's
 * `ComposerAttachmentStrip` with automatic `+N more` overflow collapse.
 */
export function ComposerAttachmentStrip({
  attachments,
  messages,
  onRemove,
  onRetryAttachment,
  onClickAttachment,
  maxVisible = 3,
}: {
  attachments: ComposerAttachment[];
  messages: Messages;
  onRemove: (id: string) => void;
  onRetryAttachment?: (id: string) => void;
  onClickAttachment?: (attachment: ComposerAttachment) => void;
  maxVisible?: number;
}) {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const overflowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!overflowOpen) return;
    function onDocDown(e: MouseEvent) {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [overflowOpen]);

  if (attachments.length === 0) return null;

  const visible = attachments.slice(0, maxVisible);
  const overflowCount = attachments.length - visible.length;

  return (
    <div className="composer-attachment-strip">
      <div className="composer-attachment-row">
        {visible.map((att) => {
          const isUploading = att.uploadStatus === "uploading";
          const isError = att.uploadStatus === "error";
          const sizeLabel = formatShortSize(att.byteSize);
          const progressPct = Math.max(0, Math.min(100, Math.round(att.uploadProgress ?? 0)));
          const clickable =
            !isUploading &&
            !isError &&
            Boolean(onClickAttachment && (att.path || att.relativePath));
          const titleText = isError
            ? att.uploadError || messages.uploadFailedShort
            : att.kind === "quote"
              ? [att.quotedText || att.displayName, att.comment ? `Comment: ${att.comment}` : ""]
                  .filter(Boolean)
                  .join("\n")
              : att.path || att.relativePath || att.displayName;
          return (
            <div
              key={att.id}
              className={`composer-attachment-chip ${clickable ? "clickable" : ""} ${
                isUploading ? "is-uploading" : ""
              } ${isError ? "is-error" : ""}`}
              title={titleText}
              onClick={clickable ? () => onClickAttachment?.(att) : undefined}
            >
              <AttachmentKindIcon attachment={att} />
              <span className="composer-attachment-name">{att.displayName}</span>
              {att.kind === "quote" && att.comment?.trim() && (
                <span className="composer-attachment-comment-badge">
                  {att.comment.trim()}
                </span>
              )}
              {att.kind === "session" && att.sourceNodeId && (
                <span className="composer-attachment-remote-badge">
                  {att.sourceNodeName || att.sourceNodeId}
                </span>
              )}
              {isUploading ? (
                <span className="composer-attachment-progress-text">{progressPct}%</span>
              ) : isError ? (
                <span className="composer-attachment-error-text">
                  {messages.uploadFailedShort}
                </span>
              ) : (
                sizeLabel && <span className="composer-attachment-size">{sizeLabel}</span>
              )}
              {isError && onRetryAttachment && (
                <button
                  type="button"
                  className="composer-attachment-retry"
                  title={messages.uploadRetryTooltip}
                  aria-label={`${messages.uploadRetryTooltip}: ${att.displayName}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetryAttachment(att.id);
                  }}
                >
                  <RotateCw size={11} />
                </button>
              )}
              <button
                type="button"
                className="composer-attachment-remove"
                aria-label={`Remove ${att.displayName}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(att.id);
                }}
              >
                <X size={11.5} />
              </button>
              {isUploading && (
                <span
                  className="composer-attachment-progress-bar"
                  style={{ width: `${progressPct}%` }}
                  aria-hidden="true"
                />
              )}
            </div>
          );
        })}

        {overflowCount > 0 && (
          <div ref={overflowRef} className="composer-attachment-overflow">
            <button
              type="button"
              className="composer-attachment-more-btn"
              onClick={() => setOverflowOpen((v) => !v)}
            >
              <span>{messages.moreAttachments(overflowCount)}</span>
              <ChevronDown size={11.5} />
            </button>
            {overflowOpen && (
              <div className="composer-overflow-menu">
                {attachments.map((att) => (
                  <div key={att.id} className="composer-overflow-row">
                    <AttachmentKindIcon attachment={att} />
                    <span className="composer-overflow-name" title={att.path || att.displayName}>
                      {att.displayName}
                    </span>
                    <button
                      type="button"
                      className="composer-attachment-remove"
                      onClick={() => onRemove(att.id)}
                    >
                      <X size={11.5} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Grouped `/` slash command & Skills Hub popover matching Desktop's
 * `SlashCommandPopover` (`BUILT-IN WORKFLOWS`, `POLYGLOT UNIVERSAL COMMANDS`,
 * `SKILLS HUB · CROSS-PROVIDER`) with footer hint bar.
 */
export function SlashCommandPopover({
  catalog,
  selectedIndex,
  agentId,
  agentName,
  messages,
  onHover,
  onSelect,
}: {
  catalog: SlashCommandCatalogResult;
  selectedIndex: number;
  agentId: string;
  agentName: string;
  messages: Messages;
  onHover: (idx: number) => void;
  onSelect: (entry: SlashCommandEntry) => void;
}) {
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (typeof activeRowRef.current?.scrollIntoView === "function") {
      activeRowRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, catalog.entries.length]);

  if (catalog.entries.length === 0) return null;

  const clamped = Math.max(0, Math.min(selectedIndex, catalog.entries.length - 1));
  const selectedEntry = catalog.entries[clamped];

  return (
    <div className="composer-popover slash-popover" role="listbox" aria-label="Slash commands">
      <div className="composer-popover-header">
        <span className="composer-popover-title">
          <ProviderGlyph agentId={agentId} size={12} branded />
          <span>{messages.slashHeaderTitle(agentName)}</span>
        </span>
        <span className="composer-popover-kbd">↑↓ · Tab/Enter · Esc</span>
      </div>

      <div className="composer-popover-list">
        {catalog.sections.map((group) => (
          <div key={group.section} className="composer-popover-section">
            <div className="composer-popover-section-head">
              <span>{group.headerLabel}</span>
              <span>{group.entries.length}</span>
            </div>
            {group.entries.map((entry, localIdx) => {
              const flatIdx = group.startIndex + localIdx;
              const active = flatIdx === clamped;
              return (
                <button
                  key={entry.id}
                  ref={active ? activeRowRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`composer-popover-row ${active ? "active" : ""}`}
                  onMouseEnter={() => onHover(flatIdx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelect(entry);
                  }}
                >
                  <span className="slash-row-name">/{entry.name}</span>
                  {entry.argHint && <span className="slash-arg-pill">{entry.argHint}</span>}
                  <span className="slash-row-desc">{entry.description}</span>
                  {entry.badgeLabel && (
                    <span
                      className={`slash-origin-badge ${
                        entry.origin === "polyglotUniversal"
                          ? "universal"
                          : entry.section === "skills"
                            ? "skill"
                            : "workflow"
                      }`}
                    >
                      {entry.badgeLabel}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {selectedEntry?.footerHint && (
        <div className="composer-popover-footer">{selectedEntry.footerHint}</div>
      )}
    </div>
  );
}

/**
 * Unified `@` context & mention popover matching Desktop's
 * `WorkspaceMentionPopover` (remote/cloud Sessions + live Workspace files & folders).
 */
export function MentionPickerPopover({
  query,
  sessions,
  files,
  loading,
  selectedIndex,
  messages,
  onHover,
  onSelectSession,
  onSelectFile,
}: {
  query: string;
  sessions: SessionReferenceOption[];
  files: ShellCompletionItem[];
  loading: boolean;
  selectedIndex: number;
  messages: Messages;
  onHover: (idx: number) => void;
  onSelectSession: (session: SessionReferenceOption) => void;
  onSelectFile: (file: ShellCompletionItem) => void;
}) {
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const total = sessions.length + files.length;

  useEffect(() => {
    if (typeof activeRowRef.current?.scrollIntoView === "function") {
      activeRowRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, total]);

  const clamped = total > 0 ? Math.max(0, Math.min(selectedIndex, total - 1)) : 0;

  return (
    <div className="composer-popover mention-popover" role="listbox" aria-label="Add context">
      <div className="composer-popover-header">
        <span className="composer-popover-title">{messages.mentionHeaderTitle(query)}</span>
        <span className="composer-popover-kbd">
          {loading ? messages.mentionScanning : messages.mentionMatches(total)}
        </span>
      </div>

      {total === 0 && !loading ? (
        <div className="composer-popover-empty">{messages.mentionEmpty}</div>
      ) : (
        <div className="composer-popover-list">
          {sessions.length > 0 && (
            <div className="composer-popover-section">
              <div className="composer-popover-section-head">
                <span>{messages.mentionSectionSessions}</span>
                <span>{sessions.length}</span>
              </div>
              {sessions.map((sess, idx) => {
                const active = idx === clamped;
                const sub = [sess.projectName, sess.worktreeBranch].filter(Boolean).join(" · ");
                return (
                  <button
                    key={`${sess.remoteNodeId ?? "cloud"}:${sess.id}`}
                    ref={active ? activeRowRef : undefined}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`composer-popover-row ${active ? "active" : ""}`}
                    onMouseEnter={() => onHover(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelectSession(sess);
                    }}
                  >
                    <MessageSquare
                      size={13.5}
                      className={`mention-row-icon ${sess.remoteNodeId ? "remote" : "accent"}`}
                    />
                    <span className="mention-row-title">{sess.title}</span>
                    {sub && <span className="mention-row-sub">{sub}</span>}
                    <span className={`mention-badge ${sess.remoteNodeId ? "remote" : "accent"}`}>
                      {sess.remoteNodeName || sess.remoteNodeId || "Session"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {files.length > 0 && (
            <div className="composer-popover-section">
              <div className="composer-popover-section-head">
                <span>{messages.mentionSectionFiles}</span>
                <span>{files.length}</span>
              </div>
              {files.map((item, localIdx) => {
                const flatIdx = sessions.length + localIdx;
                const active = flatIdx === clamped;
                const isDir = item.kind === "directory";
                const normalized = item.label.replaceAll("\\", "/");
                const parts = normalized.replace(/\/$/, "").split("/");
                const name = parts[parts.length - 1] || normalized;
                const parent = parts.length > 1 ? parts.slice(0, -1).join("/") : item.detail || "";
                return (
                  <button
                    key={`${item.kind}:${item.value}`}
                    ref={active ? activeRowRef : undefined}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`composer-popover-row ${active ? "active" : ""}`}
                    onMouseEnter={() => onHover(flatIdx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelectFile(item);
                    }}
                  >
                    {isDir ? (
                      <Folder size={13.5} className="mention-row-icon folder" />
                    ) : (
                      <FileCode2 size={13.5} className="mention-row-icon" />
                    )}
                    <span className="mention-row-title mono">
                      {isDir && !name.endsWith("/") ? `${name}/` : name}
                    </span>
                    {parent && <span className="mention-row-sub mono">{parent}</span>}
                    <span className="mention-badge muted">{isDir ? "dir" : "file"}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ShellKindIcon({ kind }: { kind: ShellCompletionKind }) {
  switch (kind) {
    case "directory":
      return <Folder size={13.5} className="shell-kind-icon folder" />;
    case "file":
      return <FileCode2 size={13.5} className="shell-kind-icon" />;
    case "alias":
      return <Zap size={13.5} className="shell-kind-icon accent" />;
    case "function":
      return <FunctionSquare size={13.5} className="shell-kind-icon secondary" />;
    case "branch":
      return <GitBranch size={13.5} className="shell-kind-icon accent" />;
    case "script":
      return <Play size={13.5} className="shell-kind-icon ok" />;
    default:
      return <Terminal size={13} className="shell-kind-icon" />;
  }
}

const SHELL_KIND_LABELS: Record<ShellCompletionKind, string> = {
  alias: "alias",
  function: "fn",
  command: "cmd",
  directory: "dir",
  file: "file",
  branch: "branch",
  script: "script",
};

/**
 * Floating Tab-completion popover matching Desktop's `ShellCompletionPopover`.
 */
export function ShellCompletionPopover({
  items,
  prefix,
  selectedIndex,
  messages,
  onHover,
  onSelect,
}: {
  items: ShellCompletionItem[];
  prefix: string;
  selectedIndex: number;
  messages: Messages;
  onHover: (idx: number) => void;
  onSelect: (item: ShellCompletionItem) => void;
}) {
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (typeof activeRowRef.current?.scrollIntoView === "function") {
      activeRowRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, items.length]);

  if (items.length === 0) return null;

  const clamped = Math.max(0, Math.min(selectedIndex, items.length - 1));
  const lowerPrefix = prefix.toLowerCase();

  return (
    <div className="composer-popover shell-popover" role="listbox" aria-label="Shell completions">
      <div className="composer-popover-header">
        <span className="composer-popover-title">
          <Terminal size={11.5} />
          <span>{messages.shellCompleteHeader}</span>
        </span>
        <span className="composer-popover-kbd">↑↓ · Tab/Enter · Esc</span>
      </div>

      <div className="composer-popover-list">
        {items.map((item, idx) => {
          const active = idx === clamped;
          const matchesPrefix =
            prefix.length > 0 && item.label.toLowerCase().startsWith(lowerPrefix);
          return (
            <button
              key={`${item.kind}:${item.value}:${idx}`}
              ref={active ? activeRowRef : undefined}
              type="button"
              role="option"
              aria-selected={active}
              className={`composer-popover-row ${active ? "active" : ""}`}
              onMouseEnter={() => onHover(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
            >
              <ShellKindIcon kind={item.kind} />
              <span className="shell-comp-label">
                {matchesPrefix ? (
                  <>
                    <span className="shell-comp-match">{item.label.slice(0, prefix.length)}</span>
                    <span>{item.label.slice(prefix.length)}</span>
                  </>
                ) : (
                  item.label
                )}
              </span>
              {item.detail && <span className="shell-comp-detail">{item.detail}</span>}
              <span className={`shell-comp-badge kind-${item.kind}`}>
                {SHELL_KIND_LABELS[item.kind]}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
