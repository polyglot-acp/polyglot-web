import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Eye,
  FolderGit2,
  GitMerge,
  Loader2,
  Lock,
  MoreHorizontal,
  Pin,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Tag,
  Trash2,
  Undo2,
  X,
} from "lucide-react";

import type {
  BranchPeekResult,
  ComposerAttachment,
  EntryDetailController,
  SideBranchRecord,
  TranscriptEntry,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import {
  countMainlineTurnsAfterAnchor,
  isBranchMultiTurnOrLong,
  isImeComposing,
  resolveAgentDisplayName,
  resolveBranchDisplayLabel,
} from "./branchHelpers";
import type { RemoteImageResolver } from "./MarkdownView";
import { ProviderGlyph } from "./ProviderGlyph";
import { groupTranscriptBlocks } from "./transcriptBlocks";
import { BranchThreadBlocksView } from "./TranscriptTracePrimitives";

export interface BranchMetadataUpdate {
  title?: string;
  pinned?: boolean;
  tags?: string[];
}

export interface BranchInspectorDrawerProps {
  branch: SideBranchRecord | null;
  entries: TranscriptEntry[];
  sessionId?: string;
  workspacePath?: string;
  showThoughts?: boolean;
  siblingBranches?: SideBranchRecord[];
  agentNameById?: ReadonlyMap<string, string>;
  nodeNameById?: ReadonlyMap<string, string>;
  isStreaming?: boolean;
  isLanding?: boolean;
  initialReopened?: boolean;
  messages: Messages;
  detailController?: EntryDetailController;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
  onClose: () => void;
  onLand?: (branchId: string, options?: { switchAdopted?: boolean }) => void;
  onPrune?: (branchId: string) => void;
  onRestoreBranch?: (branchId: string) => void;
  onUpdateBranch?: (branchId: string, update: BranchMetadataUpdate) => void;
  onSendBranchPrompt?: (branchId: string, prompt: string) => void;
  onCancelBranch?: (branchId: string) => void;
  onPeekBranch?: (branchId: string) => Promise<BranchPeekResult | null>;
  onSelectBranch?: (branchId: string) => void;
  onSelectEntry?: (entryId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
  onQuote?: (attachment: ComposerAttachment) => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
}

export function BranchInspectorDrawer({
  branch,
  entries,
  sessionId,
  workspacePath,
  showThoughts = true,
  siblingBranches = [],
  agentNameById,
  nodeNameById,
  isStreaming = false,
  isLanding = false,
  initialReopened = false,
  messages,
  detailController,
  onOpenChildSession,
  onClose,
  onLand,
  onPrune,
  onRestoreBranch,
  onUpdateBranch,
  onSendBranchPrompt,
  onCancelBranch,
  onPeekBranch,
  onSelectBranch,
  onSelectEntry,
  onOpenTurnGraph,
  onQuote,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
}: BranchInspectorDrawerProps) {
  const [followupDraft, setFollowupDraft] = useState("");
  const [editingMeta, setEditingMeta] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState("");
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [peekLoading, setPeekLoading] = useState(false);
  const [peekResult, setPeekResult] = useState<BranchPeekResult | null>(null);
  const [reopened, setReopened] = useState(Boolean(initialReopened));
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const followupInputRef = useRef<HTMLTextAreaElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const branchId = branch?.branchId ?? null;

  useEffect(() => {
    setFollowupDraft("");
    setEditingMeta(false);
    setConfirmReplace(false);
    setPeekResult(null);
    setMoreMenuOpen(false);
    setReopened(Boolean(initialReopened));
  }, [branchId, initialReopened]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [moreMenuOpen]);

  useEffect(() => {
    if (!branch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (moreMenuOpen) {
          setMoreMenuOpen(false);
        } else if (editingMeta) {
          setEditingMeta(false);
        } else if (confirmReplace) {
          setConfirmReplace(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [branch, confirmReplace, editingMeta, moreMenuOpen, onClose]);

  const branchBlocks = useMemo(() => {
    if (!branch) return [];
    return groupTranscriptBlocks(entries, {
      branchId: branch.branchId,
      includeDetached: branch.status === "detached",
      showThoughts,
    });
  }, [branch, entries, showThoughts]);

  const branchEntryCount = useMemo(() => {
    if (!branch) return 0;
    return entries.filter(
      (e) =>
        e.branchId === branch.branchId &&
        (branch.status === "detached" || !e.detached),
    ).length;
  }, [branch, entries]);

  const willSummarize = useMemo(() => {
    if (!branch) return false;
    return isBranchMultiTurnOrLong(entries, branch.branchId);
  }, [branch, entries]);

  const mainlineTurnsSinceFork = useMemo(() => {
    if (!branch) return 0;
    return countMainlineTurnsAfterAnchor(entries, branch.anchorEntryId);
  }, [branch, entries]);

  const hasLandedSibling = useMemo(() => {
    if (!branch) return false;
    return siblingBranches.some(
      (s) =>
        s.branchId !== branch.branchId &&
        s.anchorEntryId === branch.anchorEntryId &&
        s.status === "landed",
    );
  }, [branch, siblingBranches]);

  const startMetaEdit = useCallback(() => {
    if (!branch) return;
    setTitleDraft(branch.title ?? "");
    setTagsDraft((branch.tags ?? []).join(", "));
    setEditingMeta(true);
    setMoreMenuOpen(false);
  }, [branch]);

  const commitMetaEdit = useCallback(() => {
    if (!branch || !onUpdateBranch) return;
    const parsedTags = tagsDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateBranch(branch.branchId, {
      title: titleDraft.trim(),
      tags: parsedTags,
    });
    setEditingMeta(false);
  }, [branch, onUpdateBranch, tagsDraft, titleDraft]);

  const submitFollowup = useCallback(() => {
    if (!branch || !onSendBranchPrompt) return;
    const text = followupDraft.trim();
    if (!text) return;
    onSendBranchPrompt(branch.branchId, text);
    setFollowupDraft("");
  }, [branch, followupDraft, onSendBranchPrompt]);

  const handlePeek = useCallback(async () => {
    if (!branch || !onPeekBranch) return;
    setPeekLoading(true);
    try {
      const res = await onPeekBranch(branch.branchId);
      setPeekResult(res);
    } finally {
      setPeekLoading(false);
    }
  }, [branch, onPeekBranch]);

  const handleReopen = useCallback(() => {
    setReopened(true);
    setMoreMenuOpen(false);
    window.setTimeout(() => followupInputRef.current?.focus(), 0);
  }, []);

  if (!branch) return null;

  const displayLabel = resolveBranchDisplayLabel(branch, agentNameById, messages);
  const policyLabel =
    branch.returnPolicy === "direct"
      ? messages.branchCardPolicyDirect
      : branch.returnPolicy === "manual" || branch.returnPolicy === "agent_decided"
        ? messages.branchCardPolicyManual
        : null;

  // #2: Landed branches default to read-only archive until explicitly reopened
  const isReadOnlyLanded =
    branch.status === "landed" && !reopened && !branch.hasUnlandedUpdates;

  const hasOverflowActions = Boolean(
    (isReadOnlyLanded && onSendBranchPrompt) ||
      (onLand && branch.status === "active" && hasLandedSibling) ||
      (onPrune && branch.status === "active"),
  );

  const drawerNode = (
    <div
      className="branch-drawer-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="branch-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={displayLabel}
        data-testid="tg-branch-checkout"
      >
        <div className="branch-drawer-header">
          <div className="branch-drawer-top">
            <div className="branch-drawer-title-wrap">
              <ProviderGlyph agentId={branch.agentProfileId} size={16} branded />
              <span className="branch-drawer-title">{displayLabel}</span>
              <span className="tg-status-chip">
                {messages.turnGraphBranchEntriesCount(branchEntryCount)}
              </span>
            </div>
            <button
              type="button"
              className="tg-icon-btn"
              aria-label={messages.turnGraphCloseInspector}
              title={messages.turnGraphCloseInspector}
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>

          <div className="branch-drawer-meta-row">
            <div className="branch-drawer-badges">
              <span
                className={`tg-status-chip ${
                  isStreaming
                    ? "streaming"
                    : branch.status === "landed"
                      ? "landed"
                      : ""
                }`}
              >
                {isStreaming
                  ? messages.turnGraphStatusStreaming
                  : branch.status === "landed"
                    ? messages.turnGraphStatusLanded
                    : branch.status === "detached"
                      ? messages.turnGraphStatusDetached
                      : messages.turnGraphStatusActive}
              </span>
              {branch.landedBy === "agent" && (
                <span className="tg-status-chip agent-returned">
                  {messages.branchCardReturnedByAgent}
                </span>
              )}
              {branch.landedBy === "auto" && (
                <span className="tg-status-chip">
                  {messages.branchCardAutoLanded}
                </span>
              )}
              {policyLabel && <span className="tg-status-chip">{policyLabel}</span>}
              {mainlineTurnsSinceFork > 0 && (
                <span className="tg-status-chip warn">
                  {messages.turnGraphMainlineStaleHint(mainlineTurnsSinceFork)}
                </span>
              )}
              {branch.worktreePath && (
                <span className="tg-status-chip" title={branch.worktreePath}>
                  <FolderGit2 size={10} />
                  {messages.turnGraphWorktreeBadge}
                </span>
              )}
              {(branch.suppressedQuestionsCount ?? 0) > 0 && (
                <span className="tg-status-chip warn">
                  {messages.branchCardSuppressedQuestions(
                    branch.suppressedQuestionsCount ?? 0,
                  )}
                </span>
              )}
              {branch.tags?.map((tag) => (
                <span key={tag} className="tg-tag">
                  #{tag}
                </span>
              ))}
            </div>

            <div className="branch-drawer-actions" ref={moreMenuRef}>
              {onPeekBranch && branch.status !== "detached" && (
                <button
                  type="button"
                  className="tg-action-btn"
                  disabled={peekLoading}
                  onClick={() => void handlePeek()}
                >
                  {peekLoading ? (
                    <Loader2 size={12} className="spin-icon" />
                  ) : (
                    <Eye size={12} />
                  )}
                  <span>
                    {peekLoading
                      ? messages.turnGraphPeekingPeers
                      : messages.turnGraphPeekPeers}
                  </span>
                </button>
              )}
              {onUpdateBranch && branch.status !== "detached" && (
                <>
                  <button
                    type="button"
                    className={`tg-icon-btn ${branch.pinned ? "accent" : ""}`}
                    aria-label={
                      branch.pinned
                        ? messages.turnGraphUnpinTooltip
                        : messages.turnGraphPinTooltip
                    }
                    title={
                      branch.pinned
                        ? messages.turnGraphUnpinTooltip
                        : messages.turnGraphPinTooltip
                    }
                    onClick={() =>
                      onUpdateBranch(branch.branchId, { pinned: !branch.pinned })
                    }
                  >
                    <Pin size={12} />
                  </button>
                  <button
                    type="button"
                    className="tg-icon-btn"
                    aria-label={messages.turnGraphRenameTagTooltip}
                    title={messages.turnGraphRenameTagTooltip}
                    onClick={startMetaEdit}
                  >
                    <Tag size={12} />
                  </button>
                </>
              )}
              {isStreaming && onCancelBranch && (
                <button
                  type="button"
                  className="tg-action-btn"
                  onClick={() => onCancelBranch(branch.branchId)}
                >
                  <Square size={10} fill="currentColor" />
                  <span>{messages.stop}</span>
                </button>
              )}
              {onLand && branch.status === "active" && (
                <button
                  type="button"
                  className="tg-action-btn primary"
                  disabled={isLanding}
                  onClick={() =>
                    onLand(branch.branchId, { switchAdopted: false })
                  }
                >
                  {isLanding ? (
                    <Loader2 size={12} className="spin-icon" />
                  ) : (
                    <GitMerge size={12} />
                  )}
                  <span>
                    {isLanding
                      ? willSummarize
                        ? messages.branchSummarizingLand
                        : messages.branchLandingProgress
                      : hasLandedSibling
                        ? messages.turnGraphAlsoLandAction
                        : messages.turnGraphAdoptAction}
                  </span>
                </button>
              )}
              {onLand &&
                branch.status === "landed" &&
                branch.hasUnlandedUpdates && (
                  <button
                    type="button"
                    className="tg-action-btn primary"
                    disabled={isLanding}
                    onClick={() =>
                      onLand(branch.branchId, { switchAdopted: false })
                    }
                  >
                    {isLanding ? (
                      <Loader2 size={12} className="spin-icon" />
                    ) : (
                      <RefreshCw size={12} />
                    )}
                    <span>
                      {isLanding
                        ? willSummarize
                          ? messages.branchSummarizingLand
                          : messages.branchLandingProgress
                        : messages.turnGraphRelandAction}
                    </span>
                  </button>
                )}
              {branch.status === "landed" &&
                branch.summaryEntryId &&
                onSelectEntry && (
                  <button
                    type="button"
                    className="tg-action-btn"
                    onClick={() => {
                      onSelectEntry(branch.summaryEntryId!);
                      onClose();
                    }}
                  >
                    <Check size={12} />
                    <span>{messages.quoteJumpToSource}</span>
                  </button>
                )}
              {onRestoreBranch && branch.status === "detached" && (
                <button
                  type="button"
                  className="tg-action-btn primary"
                  onClick={() => onRestoreBranch(branch.branchId)}
                >
                  <Undo2 size={12} />
                  <span>{messages.turnGraphRestoreTooltip}</span>
                </button>
              )}
              {hasOverflowActions && (
                <button
                  type="button"
                  className="tg-icon-btn"
                  data-testid="branch-drawer-more-btn"
                  aria-label={messages.branchCardMoreActions}
                  title={messages.branchCardMoreActions}
                  aria-expanded={moreMenuOpen}
                  onClick={() => setMoreMenuOpen((v) => !v)}
                >
                  <MoreHorizontal size={13} />
                </button>
              )}

              {moreMenuOpen && (
                <div className="branch-overflow-menu drawer-menu" role="menu">
                  {isReadOnlyLanded && onSendBranchPrompt && (
                    <button
                      type="button"
                      className="branch-overflow-item"
                      role="menuitem"
                      data-testid="branch-reopen-btn"
                      onClick={handleReopen}
                    >
                      <RotateCcw size={12} />
                      <span>{messages.branchReopenAction}</span>
                    </button>
                  )}
                  {onLand && branch.status === "active" && hasLandedSibling && (
                    <button
                      type="button"
                      className="branch-overflow-item"
                      role="menuitem"
                      onClick={() => {
                        setConfirmReplace(true);
                        setMoreMenuOpen(false);
                      }}
                    >
                      <GitMerge size={12} />
                      <span>{messages.turnGraphReplaceAdoptedAction}</span>
                    </button>
                  )}
                  {onPrune && branch.status === "active" && (
                    <button
                      type="button"
                      className="branch-overflow-item danger"
                      role="menuitem"
                      onClick={() => {
                        onPrune(branch.branchId);
                        setMoreMenuOpen(false);
                      }}
                    >
                      <Trash2 size={12} />
                      <span>{messages.turnGraphPruneTooltip}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {confirmReplace && onLand && (
            <div className="tg-confirm-banner">
              <div className="tg-confirm-body">
                {messages.turnGraphReplaceAdoptedConfirm}
              </div>
              <div className="tg-confirm-actions">
                <button
                  type="button"
                  className="tg-action-btn"
                  onClick={() => setConfirmReplace(false)}
                >
                  {messages.cancel}
                </button>
                <button
                  type="button"
                  className="tg-action-btn danger"
                  onClick={() => {
                    onLand(branch.branchId, { switchAdopted: true });
                    setConfirmReplace(false);
                  }}
                >
                  {messages.turnGraphReplaceAdoptedAction}
                </button>
              </div>
            </div>
          )}

          {editingMeta && onUpdateBranch && (
            <div className="tg-editor" data-testid="tg-branch-editor">
              <input
                className="tg-input"
                aria-label={messages.turnGraphBranchTitlePlaceholder}
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeComposing(e)) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitMetaEdit();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setEditingMeta(false);
                  }
                }}
                placeholder={messages.turnGraphBranchTitlePlaceholder}
              />
              <input
                className="tg-input"
                aria-label={messages.turnGraphBranchTagsPlaceholder}
                value={tagsDraft}
                onChange={(e) => setTagsDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeComposing(e)) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitMetaEdit();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setEditingMeta(false);
                  }
                }}
                placeholder={messages.turnGraphBranchTagsPlaceholder}
              />
              <div className="tg-confirm-actions">
                <button
                  type="button"
                  className="tg-action-btn"
                  onClick={() => setEditingMeta(false)}
                >
                  {messages.cancel}
                </button>
                <button
                  type="button"
                  className="tg-action-btn primary"
                  onClick={commitMetaEdit}
                >
                  {messages.save}
                </button>
              </div>
            </div>
          )}
        </div>

        {peekResult && (
          <div className="branch-drawer-peek" data-testid="branch-peek-panel">
            <div className="branch-drawer-top">
              <span className="branch-strip-title">
                <Eye size={12} />
                <span>{messages.turnGraphPeekTitle}</span>
                <span className="tg-status-chip">
                  {messages.turnGraphPeekMainlineDelta(
                    peekResult.mainlineDelta.length,
                  )}
                </span>
                <span className="tg-status-chip">
                  {messages.turnGraphPeekSiblings(
                    peekResult.siblingSummaries.length,
                  )}
                </span>
              </span>
              <button
                type="button"
                className="tg-icon-btn"
                aria-label={messages.turnGraphCloseInspector}
                onClick={() => setPeekResult(null)}
              >
                <X size={13} />
              </button>
            </div>
            {peekResult.siblingSummaries.length === 0 &&
            peekResult.mainlineDelta.length === 0 ? (
              <div className="branch-card-empty">{messages.turnGraphPeekEmpty}</div>
            ) : (
              <div className="branch-drawer-peek-list">
                {peekResult.siblingSummaries.map((sib) => (
                  <div
                    key={sib.branchId}
                    className="branch-peek-card"
                    style={{
                      cursor: onSelectBranch ? "pointer" : undefined,
                    }}
                    onClick={() => onSelectBranch?.(sib.branchId)}
                  >
                    <div className="tg-row-headline">
                      <ProviderGlyph agentId={sib.agentProfileId} size={12} branded />
                      <span className="tg-row-label">
                        {sib.title ||
                          resolveAgentDisplayName(sib.agentProfileId, agentNameById)}
                      </span>
                      <span
                        className={`tg-status-chip ${sib.status === "landed" ? "landed" : ""}`}
                      >
                        {sib.status === "landed"
                          ? messages.turnGraphStatusLanded
                          : sib.status === "detached"
                            ? messages.turnGraphStatusDetached
                            : messages.turnGraphStatusActive}
                      </span>
                    </div>
                    <div className="tg-row-preview">
                      {sib.summaryPreview || messages.turnGraphStatusReady}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="branch-drawer-body" ref={bodyRef}>
          {branchBlocks.length === 0 ? (
            <div className="tg-empty">{messages.turnGraphStatusReady}</div>
          ) : (
            <BranchThreadBlocksView
              blocks={branchBlocks}
              fallbackAgentId={branch.agentProfileId}
              agentNameById={agentNameById}
              nodeNameById={nodeNameById}
              sessionId={sessionId}
              workspacePath={workspacePath}
              sessionSettled={!isStreaming}
              messages={messages}
              detailController={detailController}
              onOpenChildSession={onOpenChildSession}
              onOpenFile={onOpenFile}
              imageResolver={imageResolver}
              onOpenLightbox={onOpenLightbox}
              onQuote={onQuote}
              onInspectBranch={onSelectBranch}
              onOpenTurnGraph={onOpenTurnGraph}
            />
          )}
        </div>

        <div className="branch-drawer-footer">
          {branch.status === "detached" ? (
            <div className="branch-drawer-detached-bar">
              <span>{messages.turnGraphDetachedBanner}</span>
              {onRestoreBranch && (
                <button
                  type="button"
                  className="tg-action-btn primary"
                  onClick={() => onRestoreBranch(branch.branchId)}
                >
                  <Undo2 size={12} />
                  <span>{messages.turnGraphRestoreTooltip}</span>
                </button>
              )}
            </div>
          ) : isReadOnlyLanded ? (
            <div
              className="branch-drawer-readonly-bar"
              data-testid="branch-readonly-archive-bar"
            >
              <Lock size={12.5} />
              <span>{messages.branchReadOnlyArchiveBadge}</span>
            </div>
          ) : (
            onSendBranchPrompt && (
              <div className="branch-drawer-compose">
                <textarea
                  ref={followupInputRef}
                  className="branch-drawer-textarea"
                  rows={2}
                  aria-label={messages.turnGraphFollowupAria}
                  value={followupDraft}
                  onChange={(e) => setFollowupDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (isImeComposing(e)) return;
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      submitFollowup();
                    }
                  }}
                  placeholder={messages.turnGraphFollowupPlaceholder}
                />
                <button
                  type="button"
                  className="tg-action-btn primary"
                  disabled={!followupDraft.trim()}
                  title={messages.turnGraphFollowupSend}
                  aria-label={messages.turnGraphFollowupSend}
                  onClick={submitFollowup}
                >
                  <Send size={13} />
                  <span>{messages.send}</span>
                </button>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(drawerNode, document.body);
  }
  return drawerNode;
}
