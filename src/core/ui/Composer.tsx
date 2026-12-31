import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { GitBranch, Maximize2, Paperclip, Upload } from "lucide-react";

import type {
  ComposerAttachment,
  ComposerShellMode,
  PromptDispatchMode,
  ShellCompletionItem,
  ShellCompletionResult,
} from "../api/types";
import {
  resolveRemoteConfigSlots,
  type ResolvedRemoteConfigSlots,
} from "../c2c/remoteSessionState";
import type { Messages } from "../i18n/messages";
import { PROVIDER_CATALOG } from "../theme/presets";
import type {
  MentionMatchToken,
  ShellStyledSegment,
  SlashCommandCatalogResult,
  SlashCommandEntry,
  WorkflowModeMeta,
} from "./composerCatalog";
import {
  CloudControlsStrip,
  ComposerActionButton,
  RemoteControlsStrip,
} from "./ComposerControlsBar";
import { ComposerFocusModal } from "./ComposerFocusModal";
import { ComposerBusyStatusStrips, ComposerModeStrips } from "./ComposerModeStrips";
import {
  MentionPickerPopover,
  ShellCompletionPopover,
  SlashCommandPopover,
  type SessionReferenceOption,
} from "./ComposerOverlays";
import {
  isFastSpeedEnabled,
  type ComposerBroadcastSpec,
  type ComposerForkContext,
  type ComposerProps,
  type ComposerRemoteContext,
  type ComposerSubmitPayload,
} from "./composerTypes";
import { useComposerAttachments } from "./useComposerAttachments";
import { useComposerBroadcast } from "./useComposerBroadcast";
import { useComposerCompletion } from "./useComposerCompletion";
import { useComposerShell } from "./useComposerShell";

export {
  isFastSpeedEnabled,
  type ComposerBroadcastSpec,
  type ComposerForkContext,
  type ComposerProps,
  type ComposerRemoteContext,
  type ComposerSubmitPayload,
};

function resolveComposerPlaceholder({
  shellMode,
  forkContext,
  broadcastEnabled,
  canBroadcast,
  broadcastSlotsCount,
  workflowMode,
  canDispatchWhileBusy,
  remoteNodeName,
  messages,
}: {
  shellMode: ComposerShellMode | null;
  forkContext: ComposerForkContext | null;
  broadcastEnabled: boolean;
  canBroadcast: boolean;
  broadcastSlotsCount: number;
  workflowMode: WorkflowModeMeta | null;
  canDispatchWhileBusy: boolean;
  remoteNodeName: string | null;
  messages: Messages;
}): string {
  if (shellMode === "localOnly") return messages.shellPrivatePlaceholder;
  if (shellMode === "agentAware") return messages.shellSharedPlaceholder;
  if (forkContext && canBroadcast && broadcastSlotsCount > 0) {
    return messages.composerForkPlaceholder(broadcastSlotsCount);
  }
  if (broadcastEnabled && canBroadcast && broadcastSlotsCount > 0) {
    return messages.composerBroadcastPlaceholder(broadcastSlotsCount);
  }
  if (workflowMode) return workflowMode.hintText;
  if (canDispatchWhileBusy) return messages.remoteBusyPlaceholder;
  if (remoteNodeName) return messages.remoteComposerPlaceholder(remoteNodeName);
  return messages.composerPlaceholder;
}

function resolveShellCardClass({
  shellMode,
  isRemoteShell,
  isLocalOnlyShell,
  workflowMode,
  isRemoteUplinkCard,
}: {
  shellMode: ComposerShellMode | null;
  isRemoteShell: boolean;
  isLocalOnlyShell: boolean;
  workflowMode: WorkflowModeMeta | null;
  isRemoteUplinkCard: boolean;
}): string {
  if (shellMode !== null) {
    const tone = isRemoteShell ? "shell-remote" : isLocalOnlyShell ? "shell-private" : "shell-shared";
    return `shell-mode ${tone}`;
  }
  if (workflowMode !== null) return "workflow-mode";
  return isRemoteUplinkCard ? "remote-uplink" : "";
}

function resolveRemoteShellSubtitle(
  shellTargetLabel: string | null | undefined,
  isLocalOnlyShell: boolean,
  messages: Messages,
): string {
  const base = isLocalOnlyShell ? messages.shellPrivateSubtitle : messages.shellSharedSubtitle;
  return shellTargetLabel ? `${shellTargetLabel} · ${base}` : base;
}

function resolveIsDisabledSend({
  shellMode,
  isOffline,
  runningShell,
  value,
  hasPendingUploads,
  attachmentsCount,
  workflowMode,
}: {
  shellMode: ComposerShellMode | null;
  isOffline: boolean;
  runningShell: boolean;
  value: string;
  hasPendingUploads: boolean;
  attachmentsCount: number;
  workflowMode: WorkflowModeMeta | null;
}): boolean {
  if (shellMode !== null) {
    return isOffline || runningShell || value.trim().length === 0;
  }
  return (
    isOffline ||
    hasPendingUploads ||
    (value.trim().length === 0 && attachmentsCount === 0 && !workflowMode)
  );
}

function resolveActiveModelDisplayLabel(
  remoteContext: ComposerRemoteContext | null,
  slots: ResolvedRemoteConfigSlots,
  model: string,
): string | null {
  if (remoteContext) {
    if (!slots.model?.currentValue) return null;
    return (
      slots.model.options.find((c) => c.value === slots.model!.currentValue)?.name ||
      slots.model.currentValue
    );
  }
  return model || null;
}

function createAttachmentPreviewHandler(
  onPreviewFile?: (path: string) => void,
): ((att: ComposerAttachment) => void) | undefined {
  if (!onPreviewFile) return undefined;
  return (att) => {
    const targetPath = att.path || att.relativePath;
    if (targetPath && (att.kind === "file" || att.kind === "image")) {
      onPreviewFile(targetPath);
    }
  };
}

function ComposerActivePopover({
  hasShellCompletion,
  shellCompletion,
  shellCompIdx,
  onShellHover,
  onShellSelect,
  hasSlashPopover,
  slashCatalog,
  slashSelectedIdx,
  onSlashHover,
  onSlashSelect,
  hasMentionPopover,
  activeMention,
  mentionSessions,
  mentionFiles,
  mentionScanning,
  mentionSelectedIdx,
  onMentionHover,
  onSelectMentionSession,
  onSelectMentionFile,
  activeAgentId,
  activeAgentName,
  messages,
}: {
  hasShellCompletion: boolean;
  shellCompletion: ShellCompletionResult | null;
  shellCompIdx: number;
  onShellHover: (index: number) => void;
  onShellSelect: (comp: ShellCompletionResult, item: ShellCompletionItem) => void;
  hasSlashPopover: boolean;
  slashCatalog: SlashCommandCatalogResult;
  slashSelectedIdx: number;
  onSlashHover: (index: number) => void;
  onSlashSelect: (entry: SlashCommandEntry) => void;
  hasMentionPopover: boolean;
  activeMention: MentionMatchToken | null;
  mentionSessions: SessionReferenceOption[];
  mentionFiles: ShellCompletionItem[];
  mentionScanning: boolean;
  mentionSelectedIdx: number;
  onMentionHover: (index: number) => void;
  onSelectMentionSession: (sess: SessionReferenceOption) => void;
  onSelectMentionFile: (item: ShellCompletionItem) => void;
  activeAgentId: string;
  activeAgentName: string;
  messages: Messages;
}) {
  if (hasShellCompletion && shellCompletion) {
    return (
      <ShellCompletionPopover
        items={shellCompletion.items}
        prefix={shellCompletion.prefix}
        selectedIndex={shellCompIdx}
        messages={messages}
        onHover={onShellHover}
        onSelect={(item) => onShellSelect(shellCompletion, item)}
      />
    );
  }
  if (hasSlashPopover) {
    return (
      <SlashCommandPopover
        catalog={slashCatalog}
        selectedIndex={slashSelectedIdx}
        agentId={activeAgentId}
        agentName={activeAgentName}
        messages={messages}
        onHover={onSlashHover}
        onSelect={onSlashSelect}
      />
    );
  }
  if (hasMentionPopover && activeMention) {
    return (
      <MentionPickerPopover
        query={activeMention.query}
        sessions={mentionSessions}
        files={mentionFiles}
        loading={mentionScanning}
        selectedIndex={mentionSelectedIdx}
        messages={messages}
        onHover={onMentionHover}
        onSelectSession={onSelectMentionSession}
        onSelectFile={onSelectMentionFile}
      />
    );
  }
  return null;
}

function ShellHighlightLayer({
  heroMode,
  segments,
  value,
}: {
  heroMode: boolean;
  segments: ShellStyledSegment[];
  value: string;
}) {
  return (
    <div
      className={`composer-shell-highlight ${heroMode ? "hero" : "docked"}`}
      aria-hidden="true"
    >
      {segments.map((seg, idx) => (
        <span
          key={idx}
          style={{
            color: seg.color,
            backgroundColor: seg.background,
            fontWeight: seg.bold ? 600 : undefined,
            fontStyle: seg.italic ? "italic" : undefined,
            textDecoration: seg.underline ? "underline" : undefined,
            opacity: seg.faint ? 0.65 : undefined,
          }}
        >
          {seg.text}
        </span>
      ))}
      {value.endsWith("\n") ? " " : null}
    </div>
  );
}

function ComposerTextareaInput({
  activeRef,
  heroMode,
  shellMode,
  isRemoteShell,
  isLocalOnlyShell,
  shellSegments,
  hasShellSpans,
  placeholder,
  value,
  isOffline,
  onTextChange,
  onCursorSelectionChange,
  onPaste,
  onKeyDown,
}: {
  activeRef: RefObject<HTMLTextAreaElement | null>;
  heroMode: boolean;
  shellMode: ComposerShellMode | null;
  isRemoteShell: boolean;
  isLocalOnlyShell: boolean;
  shellSegments: ShellStyledSegment[];
  hasShellSpans: boolean;
  placeholder: string;
  value: string;
  isOffline: boolean;
  onTextChange: (nextRaw: string, selectionStart: number) => void;
  onCursorSelectionChange: (el: HTMLTextAreaElement) => void;
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const hasHighlightLayer = shellMode !== null && shellSegments.length > 0 && hasShellSpans;
  const prefixTone = isRemoteShell ? "remote" : isLocalOnlyShell ? "private" : "shared";

  return (
    <div className={`composer-input-row ${shellMode !== null ? "shell-active" : ""}`}>
      {shellMode !== null && (
        <span className={`composer-shell-prefix ${prefixTone}`} aria-hidden="true">
          {isLocalOnlyShell ? "!! $" : "! $"}
        </span>
      )}
      <div className="composer-input-stack">
        {hasHighlightLayer && (
          <ShellHighlightLayer heroMode={heroMode} segments={shellSegments} value={value} />
        )}
        <textarea
          ref={activeRef}
          className={`composer-textarea ${heroMode ? "hero" : "docked"} ${
            shellMode !== null ? "shell-mono" : ""
          } ${hasHighlightLayer ? "has-shell-highlight" : ""}`}
          placeholder={placeholder}
          value={value}
          onChange={(e) =>
            onTextChange(e.target.value, e.target.selectionStart ?? e.target.value.length)
          }
          onSelect={(e) => onCursorSelectionChange(e.currentTarget)}
          onClick={(e) => onCursorSelectionChange(e.currentTarget)}
          onPaste={onPaste}
          onKeyDown={onKeyDown}
          rows={heroMode ? 3 : 1}
          disabled={isOffline}
          aria-label={placeholder}
        />
      </div>
    </div>
  );
}

function ComposerToolbarRightActions({
  hasRemoteContext,
  canBroadcast,
  isMultiTargetPanelOpen,
  broadcastSlotsCount,
  onToggleBroadcast,
  shellMode,
  hasUploadHandler,
  onOpenFilePicker,
  onOpenFocusModal,
  isOffline,
  messages,
  trailingAction,
}: {
  hasRemoteContext: boolean;
  canBroadcast: boolean;
  isMultiTargetPanelOpen: boolean;
  broadcastSlotsCount: number;
  onToggleBroadcast: () => void;
  shellMode: ComposerShellMode | null;
  hasUploadHandler: boolean;
  onOpenFilePicker: () => void;
  onOpenFocusModal: () => void;
  isOffline: boolean;
  messages: Messages;
  trailingAction?: React.ReactNode;
}) {
  return (
    <div className="composer-toolbar-right">
      {hasRemoteContext && canBroadcast && (
        <button
          type="button"
          data-testid="composer-broadcast-toggle"
          className={`composer-ghost-toggle composer-broadcast-toggle-btn ${
            isMultiTargetPanelOpen ? "active" : ""
          }`}
          disabled={isOffline}
          aria-label={messages.composerBroadcastTooltip}
          title={messages.composerBroadcastTooltip}
          onClick={onToggleBroadcast}
        >
          <GitBranch size={12.5} />
          <span className="composer-broadcast-toggle-label">
            {messages.composerBroadcastToggle}
          </span>
          {isMultiTargetPanelOpen && broadcastSlotsCount > 0 && (
            <span className="composer-broadcast-toggle-count">{broadcastSlotsCount}</span>
          )}
        </button>
      )}
      {shellMode === null && hasUploadHandler && (
        <button
          type="button"
          className="composer-ghost-icon-btn composer-attach-btn"
          disabled={isOffline}
          title={messages.attachFilesTooltip}
          aria-label={messages.attachFilesAction}
          onClick={onOpenFilePicker}
        >
          <Paperclip size={13.5} />
        </button>
      )}
      {shellMode === null && (
        <button
          type="button"
          className="composer-ghost-icon-btn composer-focus-expand-btn"
          disabled={isOffline}
          title={messages.focusModeTooltip}
          aria-label={messages.focusModeOpen}
          onClick={onOpenFocusModal}
        >
          <Maximize2 size={13} />
        </button>
      )}
      {trailingAction}
    </div>
  );
}

function resolveComposerView({
  shellMode,
  remoteContext,
  remoteTheme,
  providerId,
  heroMode,
  busy,
  value,
  workflowMode,
  hasPendingUploads,
  attachmentsCount,
  isDraggingFiles,
  forkContext,
  broadcastEnabled,
  canBroadcast,
  broadcastSlotsCount,
  messages,
}: {
  shellMode: ComposerShellMode | null;
  remoteContext: ComposerRemoteContext | null;
  remoteTheme?: boolean;
  providerId: string;
  heroMode: boolean;
  busy: boolean;
  value: string;
  workflowMode: WorkflowModeMeta | null;
  hasPendingUploads: boolean;
  attachmentsCount: number;
  isDraggingFiles: boolean;
  forkContext: ComposerForkContext | null;
  broadcastEnabled: boolean;
  canBroadcast: boolean;
  broadcastSlotsCount: number;
  messages: Messages;
}) {
  const isOffline = Boolean(remoteContext?.offline);
  const canDispatchWhileBusy = Boolean(
    busy && !heroMode && remoteContext?.allowBusyDispatch && !isOffline && shellMode === null,
  );
  const isLocalOnlyShell = shellMode === "localOnly";
  const isRemoteShell = Boolean(shellMode !== null && remoteContext);
  const isDisabledSend = resolveIsDisabledSend({
    shellMode,
    isOffline,
    runningShell: Boolean(remoteContext?.runningShell),
    value,
    hasPendingUploads,
    attachmentsCount,
    workflowMode,
  });
  const placeholder = resolveComposerPlaceholder({
    shellMode,
    forkContext,
    broadcastEnabled,
    canBroadcast,
    broadcastSlotsCount,
    workflowMode,
    canDispatchWhileBusy,
    remoteNodeName: remoteContext?.nodeName ?? null,
    messages,
  });
  const remoteShellSub = resolveRemoteShellSubtitle(
    remoteContext?.shellTargetLabel,
    isLocalOnlyShell,
    messages,
  );
  const shellCardClass = resolveShellCardClass({
    shellMode,
    isRemoteShell,
    isLocalOnlyShell,
    workflowMode,
    isRemoteUplinkCard: shellMode === null && Boolean(remoteTheme ?? remoteContext),
  });
  const cardClassName = [
    "composer-card",
    heroMode ? "hero" : "docked",
    shellCardClass,
    busy ? "is-busy" : "",
    !heroMode && canDispatchWhileBusy ? "can-busy-dispatch" : "",
    isDraggingFiles ? "is-drag-over" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    activeAgentId: remoteContext?.agentId || providerId,
    isOffline,
    canDispatchWhileBusy,
    isLocalOnlyShell,
    isRemoteShell,
    isDisabledSend,
    placeholder,
    remoteShellSub,
    cardClassName,
  };
}

function ComposerHiddenFileInput({
  enabled,
  fileInputRef,
  onFilesSelected,
}: {
  enabled: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onFilesSelected: (files: FileList) => void;
}) {
  if (!enabled) return null;
  return (
    <input
      ref={fileInputRef}
      type="file"
      multiple
      className="composer-file-input-hidden"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        if (e.target.files && e.target.files.length > 0) {
          onFilesSelected(e.target.files);
        }
        e.target.value = "";
      }}
    />
  );
}

function ComposerDropOverlay({
  visible,
  messages,
}: {
  visible: boolean;
  messages: Messages;
}) {
  if (!visible) return null;
  return (
    <div className="composer-drop-overlay" aria-live="polite">
      <Upload size={16} />
      <div className="composer-drop-overlay-text">
        <span className="composer-drop-overlay-title">{messages.dropFilesOverlayTitle}</span>
        <span className="composer-drop-overlay-sub">{messages.dropFilesOverlaySubtitle}</span>
      </div>
    </div>
  );
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
  heroMode = false,
  remoteTheme,
  providerId,
  model,
  modePreference,
  enableGoogleSearch,
  onSelectProvider,
  onSelectModel,
  onSelectMode,
  onToggleGoogleSearch,
  lockSessionConfig = false,
  remoteContext = null,
  availableSessions = [],
  incomingAttachments,
  onConsumeIncomingAttachments,
  onJumpToQuote,
  onUniversalCommand,
  textareaRef,
  locale = "zh",
  messages,
}: ComposerProps) {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const activeRef = textareaRef ?? internalRef;

  // Shared root-owned state (single source of truth)
  const [shellMode, setShellMode] = useState<ComposerShellMode | null>(null);
  const [workflowMode, setWorkflowMode] = useState<WorkflowModeMeta | null>(null);
  const [cursorOffset, setCursorOffset] = useState(value.length);
  const attCounterRef = useRef(0);
  const [focusModalOpen, setFocusModalOpen] = useState(false);

  const setValueAndCursor = useCallback(
    (nextText: string, nextCursor?: number) => {
      onChange(nextText);
      const pos = nextCursor ?? nextText.length;
      setCursorOffset(pos);
      window.requestAnimationFrame(() => {
        const el = activeRef.current;
        if (el) {
          el.focus();
          try {
            el.setSelectionRange(pos, pos);
          } catch {
            // ignore in non-selectable inputs
          }
        }
      });
    },
    [activeRef, onChange],
  );

  const providerMeta =
    PROVIDER_CATALOG.find((p) => p.id === providerId) ?? PROVIDER_CATALOG[0];

  const activeAgentName = useMemo(() => {
    if (remoteContext?.agentId) {
      const found = remoteContext.agents?.find((a) => a.id === remoteContext.agentId);
      return found?.name || remoteContext.agentId;
    }
    return providerMeta.label;
  }, [providerMeta.label, remoteContext?.agentId, remoteContext?.agents]);

  const broadcast = useComposerBroadcast({
    shellMode,
    activeRef,
    remoteContext,
  });

  const shell = useComposerShell({
    value,
    onChange,
    shellMode,
    setShellMode,
    activeRef,
    setValueAndCursor,
    remoteContext,
  });

  const attachmentsState = useComposerAttachments({
    shellMode,
    remoteContext,
    attCounterRef,
    incomingAttachments,
    onConsumeIncomingAttachments,
    uploadFailedShort: messages.uploadFailedShort,
  });

  const completion = useComposerCompletion({
    value,
    cursorOffset,
    shellMode,
    workflowMode,
    setWorkflowMode,
    activeAgentName,
    locale,
    remoteContext,
    availableSessions,
    attCounterRef,
    addAttachment: attachmentsState.addAttachment,
    setValueAndCursor,
    onUniversalCommand,
  });

  // Exact Desktop slot deduplication: max 1 model, 1 thought (+folded speed), 1 mode (+folded collab)
  const slots = useMemo(
    () => resolveRemoteConfigSlots(remoteContext?.configOptions ?? []),
    [remoteContext?.configOptions],
  );

  useEffect(() => {
    const el = activeRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxH = heroMode ? 240 : 180;
    const nextH = Math.min(el.scrollHeight, maxH);
    el.style.height = `${nextH}px`;
    el.style.overflowY = value.length > 0 && el.scrollHeight > maxH ? "auto" : "hidden";
  }, [value, activeRef, heroMode, shellMode]);

  const view = resolveComposerView({
    shellMode,
    remoteContext,
    remoteTheme,
    providerId,
    heroMode,
    busy,
    value,
    workflowMode,
    hasPendingUploads: attachmentsState.hasPendingUploads,
    attachmentsCount: attachmentsState.attachments.length,
    isDraggingFiles: attachmentsState.isDraggingFiles,
    forkContext: broadcast.forkContext,
    broadcastEnabled: broadcast.broadcastEnabled,
    canBroadcast: broadcast.canBroadcast,
    broadcastSlotsCount: broadcast.broadcastSlots.length,
    messages,
  });

  const handleTextChange = useCallback(
    (nextRaw: string, selectionStart: number) => {
      completion.resetDismissedPopovers();
      shell.clearShellCompletion();
      shell.resetHistoryNavigation();

      // 1. `!` / `!!` shell mode entry & escalation (mirrors Desktop composer_bar.dart)
      if (shell.tryEnterOrEscalateShell(nextRaw, selectionStart, () => setWorkflowMode(null))) {
        return;
      }

      // 2. Auto-promote `/<workflow> <rest>` into a calm WorkflowModePill
      if (completion.tryPromoteWorkflowPill(nextRaw)) {
        return;
      }

      onChange(nextRaw);
      setCursorOffset(selectionStart);
    },
    [completion, onChange, shell],
  );

  const handleCursorSelectionChange = useCallback(
    (el: HTMLTextAreaElement) => {
      const start = el.selectionStart ?? value.length;
      const end = el.selectionEnd ?? start;
      setCursorOffset(start);
      shell.handleSelectionChange(start, end);
    },
    [shell, value.length],
  );

  const handleDispatchSubmit = useCallback(
    (overrideDispatchMode?: PromptDispatchMode) => {
      if (shellMode !== null) {
        shell.submitShellCommand();
        return;
      }

      if (
        overrideDispatchMode === "steer" &&
        view.isDisabledSend &&
        remoteContext?.steerPhase === "awaiting_tool_boundary" &&
        remoteContext.onForceInterruptSteer
      ) {
        remoteContext.onForceInterruptSteer();
        return;
      }

      if ((busy && !view.canDispatchWhileBusy) || view.isDisabledSend) return;
      const dispatchMode =
        overrideDispatchMode ?? (view.canDispatchWhileBusy ? "enqueue" : undefined);
      const forceInterrupt =
        dispatchMode === "steer" && remoteContext?.steerPhase === "awaiting_tool_boundary";
      const normalizedAttachments = attachmentsState.normalizeAttachmentsForSubmit();
      const activeBroadcast = broadcast.buildBroadcastSpec();

      const payload: ComposerSubmitPayload = {
        text: value,
        attachments: normalizedAttachments,
        workflowModeName: workflowMode?.slashName,
        ...(dispatchMode ? { dispatchMode } : {}),
        ...(forceInterrupt ? { forceInterrupt: true } : {}),
        ...(activeBroadcast ? { broadcast: activeBroadcast } : {}),
      };
      shell.invalidateShellCompletionEpoch();
      // Synchronously relinquish ownership of submitted local blob: URLs before clearing
      // attachments and calling onSubmit, so a parent unmount in the same React batch
      // never revokes handed-off previews.
      attachmentsState.relinquishSubmittedBlobUrls(normalizedAttachments);
      attachmentsState.clearAttachmentsAfterSubmit();
      setWorkflowMode(null);
      broadcast.clearAfterSubmit(Boolean(activeBroadcast));
      onSubmit(payload);
    },
    [
      attachmentsState,
      broadcast,
      busy,
      onSubmit,
      remoteContext,
      shell,
      shellMode,
      value,
      view.canDispatchWhileBusy,
      view.isDisabledSend,
      workflowMode,
    ],
  );

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Strict CJK IME composition guard matching polyglot-client.
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }

    // 1. Active Shell Completion Popover navigation
    if (shell.handleShellPopoverKeyDown(e)) return;

    // 2. Active `/` Slash Command Popover navigation
    if (completion.handleSlashPopoverKeyDown(e)) return;

    // 3. Active `@` Mention Picker Popover navigation
    if (completion.handleMentionPopoverKeyDown(e)) return;

    // 4. Shell Mode special keys (Tab autocomplete, Backspace step-down, Esc exit, ↑↓ history)
    if (shell.handleShellModeKeyDown(e)) return;

    // 5. Workflow Mode Pill Backspace/Escape step-down on empty draft
    if (workflowMode !== null && value.length === 0 && (e.key === "Backspace" || e.key === "Escape")) {
      e.preventDefault();
      setWorkflowMode(null);
      return;
    }

    // 5a. Escape on empty draft dismisses Fork Context Strip
    if (broadcast.forkContext !== null && value.length === 0 && e.key === "Escape") {
      e.preventDefault();
      remoteContext?.onDismissForkContext?.();
      return;
    }

    // 5b. Ctrl/Cmd+Shift+E opens Focused Prompt Editor (mirrors Desktop)
    if (
      shellMode === null &&
      (e.metaKey || e.ctrlKey) &&
      e.shiftKey &&
      e.key.toLowerCase() === "e"
    ) {
      e.preventDefault();
      setFocusModalOpen(true);
      return;
    }

    // 6. Enter to submit (Shift+Enter inserts newline; Ctrl/Cmd+Enter steers while busy)
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (view.canDispatchWhileBusy && (e.ctrlKey || e.metaKey)) {
        handleDispatchSubmit("steer");
      } else {
        handleDispatchSubmit();
      }
    }
  }

  const activeModelDisplayLabel = useMemo(
    () => resolveActiveModelDisplayLabel(remoteContext, slots, model),
    [model, remoteContext, slots],
  );
  const handlePreviewAttachment = useMemo(
    () => createAttachmentPreviewHandler(remoteContext?.onPreviewFile),
    [remoteContext?.onPreviewFile],
  );

  const controlsStrip = (
    <div className="composer-toolbar-left">
      {remoteContext ? (
        <RemoteControlsStrip
          remoteContext={remoteContext}
          slots={slots}
          busy={busy}
          heroMode={heroMode}
          locale={locale}
          messages={messages}
        />
      ) : (
        <CloudControlsStrip
          providerId={providerId}
          model={model}
          modePreference={modePreference}
          enableGoogleSearch={enableGoogleSearch}
          lockSessionConfig={lockSessionConfig}
          busy={busy}
          onSelectProvider={onSelectProvider}
          onSelectModel={onSelectModel}
          onSelectMode={onSelectMode}
          onToggleGoogleSearch={onToggleGoogleSearch}
          messages={messages}
        />
      )}
    </div>
  );

  const actionButton = (
    <ComposerActionButton
      shellMode={shellMode}
      busy={busy}
      canDispatchWhileBusy={view.canDispatchWhileBusy}
      isDisabledSend={view.isDisabledSend}
      forkContext={broadcast.forkContext}
      broadcastEnabled={broadcast.broadcastEnabled}
      canBroadcast={broadcast.canBroadcast}
      broadcastSlotsCount={broadcast.broadcastSlots.length}
      onDispatchSubmit={handleDispatchSubmit}
      onStop={onStop}
      messages={messages}
    />
  );

  const textareaElement = (
    <ComposerTextareaInput
      activeRef={activeRef}
      heroMode={heroMode}
      shellMode={shellMode}
      isRemoteShell={view.isRemoteShell}
      isLocalOnlyShell={view.isLocalOnlyShell}
      shellSegments={shell.shellSegments}
      hasShellSpans={shell.shellSpans.length > 0}
      placeholder={view.placeholder}
      value={value}
      isOffline={view.isOffline}
      onTextChange={handleTextChange}
      onCursorSelectionChange={handleCursorSelectionChange}
      onPaste={attachmentsState.handlePaste}
      onKeyDown={handleKeyDown}
    />
  );

  return (
    <div className="composer-anchor">
      <ComposerHiddenFileInput
        enabled={Boolean(remoteContext?.onUploadFile)}
        fileInputRef={attachmentsState.fileInputRef}
        onFilesSelected={attachmentsState.enqueueLocalFiles}
      />
      <ComposerActivePopover
        hasShellCompletion={shell.hasShellCompletion}
        shellCompletion={shell.shellCompletion}
        shellCompIdx={shell.shellCompIdx}
        onShellHover={shell.setShellCompIdx}
        onShellSelect={shell.applyShellCompletionItem}
        hasSlashPopover={completion.hasSlashPopover}
        slashCatalog={completion.slashCatalog}
        slashSelectedIdx={completion.slashSelectedIdx}
        onSlashHover={completion.setSlashSelectedIdx}
        onSlashSelect={completion.handleSelectSlashEntry}
        hasMentionPopover={completion.hasMentionPopover}
        activeMention={completion.activeMention}
        mentionSessions={completion.mentionSessions}
        mentionFiles={completion.mentionFiles}
        mentionScanning={completion.mentionScanning}
        mentionSelectedIdx={completion.mentionSelectedIdx}
        onMentionHover={completion.setMentionSelectedIdx}
        onSelectMentionSession={completion.handleSelectMentionSession}
        onSelectMentionFile={(item) => completion.handleSelectMentionFile(item, false)}
        activeAgentId={view.activeAgentId}
        activeAgentName={activeAgentName}
        messages={messages}
      />
      <ComposerBusyStatusStrips
        heroMode={heroMode}
        remoteContext={remoteContext}
        messages={messages}
      />
      <div
        className={view.cardClassName}
        onDragEnter={attachmentsState.handleDragEnter}
        onDragOver={attachmentsState.handleDragOver}
        onDragLeave={attachmentsState.handleDragLeave}
        onDrop={attachmentsState.handleDrop}
      >
        <ComposerDropOverlay visible={attachmentsState.isDraggingFiles} messages={messages} />
        <ComposerModeStrips
          shellMode={shellMode}
          isRemoteShell={view.isRemoteShell}
          remoteShellSub={view.remoteShellSub}
          onToggleShellPrivacy={shell.toggleShellPrivacy}
          onExitShellMode={shell.exitShellMode}
          workflowMode={workflowMode}
          onExitWorkflowMode={() => {
            setWorkflowMode(null);
            activeRef.current?.focus();
          }}
          isMultiTargetPanelOpen={broadcast.isMultiTargetPanelOpen}
          forkContext={broadcast.forkContext}
          availableBroadcastAgents={broadcast.availableBroadcastAgents}
          broadcastSlots={broadcast.broadcastSlots}
          broadcastReturnPolicy={broadcast.broadcastReturnPolicy}
          onChangeBroadcastSlots={broadcast.handleChangeBroadcastSlots}
          onSelectBroadcastReturnPolicy={broadcast.selectBroadcastReturnPolicy}
          onDismissBroadcastPanel={broadcast.dismissBroadcastPanel}
          onDismissForkContext={remoteContext?.onDismissForkContext}
          offline={view.isOffline}
          nonQuoteAttachments={attachmentsState.nonQuoteAttachments}
          quoteAttachments={attachmentsState.quoteAttachments}
          latestAddedQuoteId={attachmentsState.latestAddedQuoteId}
          onRemoveAttachment={attachmentsState.handleRemoveAttachment}
          onRetryAttachment={attachmentsState.handleRetryAttachment}
          onUpdateQuoteComment={attachmentsState.handleUpdateQuoteComment}
          onPreviewFile={remoteContext?.onPreviewFile}
          onJumpToQuote={onJumpToQuote}
          onSubmit={() => handleDispatchSubmit()}
          messages={messages}
        />
        {heroMode ? (
          <div className="composer-hero-input-wrap">{textareaElement}</div>
        ) : (
          <div className="composer-docked-row">
            {textareaElement}
            {actionButton}
          </div>
        )}
        <div className={`composer-toolbar ${heroMode ? "hero" : "docked"}`}>
          {controlsStrip}
          <ComposerToolbarRightActions
            hasRemoteContext={Boolean(remoteContext)}
            canBroadcast={broadcast.canBroadcast}
            isMultiTargetPanelOpen={broadcast.isMultiTargetPanelOpen}
            broadcastSlotsCount={broadcast.broadcastSlots.length}
            onToggleBroadcast={broadcast.toggleBroadcastMode}
            shellMode={shellMode}
            hasUploadHandler={Boolean(remoteContext?.onUploadFile)}
            onOpenFilePicker={attachmentsState.openFilePicker}
            onOpenFocusModal={() => setFocusModalOpen(true)}
            isOffline={view.isOffline}
            messages={messages}
            trailingAction={heroMode ? actionButton : undefined}
          />
        </div>
      </div>
      <ComposerFocusModal
        open={focusModalOpen}
        value={value}
        onChange={onChange}
        onClose={() => {
          setFocusModalOpen(false);
          window.requestAnimationFrame(() => activeRef.current?.focus());
        }}
        onSubmit={() => handleDispatchSubmit()}
        onSteer={view.canDispatchWhileBusy ? () => handleDispatchSubmit("steer") : undefined}
        onStop={onStop}
        onPaste={attachmentsState.handlePaste}
        busy={busy}
        canDispatchWhileBusy={view.canDispatchWhileBusy}
        disabledSend={view.isDisabledSend}
        agentId={view.activeAgentId}
        agentName={activeAgentName}
        modelLabel={activeModelDisplayLabel}
        remoteNodeName={remoteContext?.nodeName ?? null}
        workflowMode={workflowMode}
        onClearWorkflowMode={() => setWorkflowMode(null)}
        attachments={attachmentsState.attachments}
        onRemoveAttachment={attachmentsState.handleRemoveAttachment}
        onUpdateQuoteComment={attachmentsState.handleUpdateQuoteComment}
        onJumpToQuote={onJumpToQuote}
        onRetryAttachment={attachmentsState.handleRetryAttachment}
        onPickFiles={attachmentsState.openFilePicker}
        canPickFiles={attachmentsState.canUploadFiles}
        onClickAttachment={handlePreviewAttachment}
        messages={messages}
      />
    </div>
  );
}
