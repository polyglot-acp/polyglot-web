import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Clock,
  CornerDownLeft,
  EyeOff,
  Flag,
  GitBranch,
  Globe,
  ListChecks,
  Maximize2,
  Paperclip,
  Pause,
  Play,
  Satellite,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Upload,
  Users,
  X,
  Zap,
} from "lucide-react";

import {
  MAX_BROADCAST_TARGETS,
  type BackgroundTaskRecord,
  type BranchReturnPolicy,
  type BranchTargetSpec,
  type BroadcastTargetSlot,
  type ComposerAttachment,
  type ComposerShellMode,
  type ComposerWorkflowModeId,
  type HubNodeAgent,
  type ModePreference,
  type NodeFileTransferResultFile,
  type PromptDispatchMode,
  type PromptQueueControlAction,
  type QueuedPromptItem,
  type RemoteCommandSummary,
  type RemoteConfigOption,
  type RemoteSkillSummary,
  type ShellCompletionItem,
  type ShellCompletionResult,
  type ShellHighlightResult,
  type ShellHighlightSpan,
  type SteerPhase,
  type UiBranchReturnPolicy,
} from "../api/types";
import {
  BYPASS_PERMISSIONS_MODE_ID,
  resolveRemoteConfigSlots,
} from "../c2c/remoteSessionState";
import { generateTransferId } from "../c2c/fileTransfer";
import type { Locale, Messages } from "../i18n/messages";
import { PROVIDER_CATALOG } from "../theme/presets";
import { AerospaceSelect, type AerospaceSelectOption } from "./AerospaceSelect";
import { isAgentAvailable } from "./branchHelpers";
import {
  BroadcastSlotPicker,
  sanitizeBroadcastSlots,
  slotToBranchTargetSpec,
} from "./BroadcastSlotPicker";
import {
  buildShellHighlightedSegments,
  buildSlashCommandCatalog,
  extractActiveMentionToken,
  workflowModeFromName,
  type SlashCommandEntry,
  type UniversalCommandActionId,
  type WorkflowModeMeta,
} from "./composerCatalog";
import {
  ComposerAttachmentStrip,
  ComposerQuoteCommentList,
  MentionPickerPopover,
  ShellCompletionPopover,
  SlashCommandPopover,
  type SessionReferenceOption,
} from "./ComposerOverlays";
import { ComposerFocusModal } from "./ComposerFocusModal";
import { LunarPhaseGlyph, lunarPhaseForChoice } from "./LunarPhaseGlyph";
import { ProviderGlyph } from "./ProviderGlyph";

export interface ComposerForkContext {
  anchorEntryId: string;
  turnIndex: number;
  snippet: string;
}

export interface ComposerBroadcastSpec {
  targets: BranchTargetSpec[];
  anchorEntryId?: string;
  autoLand: boolean;
  returnPolicy: UiBranchReturnPolicy;
  maxRounds?: number;
}

export interface ComposerSubmitPayload {
  text: string;
  attachments: ComposerAttachment[];
  workflowModeName?: ComposerWorkflowModeId;
  dispatchMode?: PromptDispatchMode;
  forceInterrupt?: boolean;
  broadcast?: ComposerBroadcastSpec;
}

export interface ComposerRemoteContext {
  nodeName: string;
  agentId?: string;
  agentMenuLabel?: string;
  offline?: boolean;
  allowBusyDispatch?: boolean;
  agents?: HubNodeAgent[];
  configOptions?: RemoteConfigOption[];
  updatingConfigId?: string | null;
  switchingProvider?: boolean;
  runningShell?: boolean;
  shellTargetLabel?: string | null;
  skills?: RemoteSkillSummary[];
  commands?: RemoteCommandSummary[];
  queuedPrompts?: QueuedPromptItem[];
  isQueuePaused?: boolean;
  queuePauseReason?: string | null;
  steerPhase?: SteerPhase;
  steerBuffer?: QueuedPromptItem[];
  backgroundTasks?: BackgroundTaskRecord[];
  broadcastSupported?: boolean;
  broadcastToggleSeq?: number;
  defaultBranchReturnPolicy?: BranchReturnPolicy;
  savedBroadcastTargets?: BroadcastTargetSlot[];
  onChangeSavedBroadcastTargets?: (slots: BroadcastTargetSlot[]) => void;
  forkContext?: ComposerForkContext | null;
  onDismissForkContext?: () => void;
  onForceInterruptSteer?: () => void;
  onSetConfig?: (configId: string, value: string) => void;
  onSwitchProvider?: (targetAgentId: string) => void;
  onControlQueue?: (
    action: PromptQueueControlAction,
    opts?: { itemId?: string; text?: string },
  ) => void;
  onRunShellCommand?: (command: string, sharedWithAgent: boolean) => Promise<boolean> | void;
  onHighlightShell?: (command: string) => Promise<ShellHighlightResult>;
  onCompleteShell?: (command: string, cursorOffset: number) => Promise<ShellCompletionResult>;
  onSearchWorkspaceFiles?: (query: string) => Promise<ShellCompletionItem[]>;
  onPreviewFile?: (path: string) => void;
  onUploadFile?: (
    file: File,
    opts: {
      transferId?: string;
      onProgress: (percent: number) => void;
      signal: AbortSignal;
    },
  ) => Promise<NodeFileTransferResultFile>;
  onAbortFileTransfer?: (transferId: string) => void;
}

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (payload?: ComposerSubmitPayload) => void;
  onStop: () => void;
  busy: boolean;
  heroMode?: boolean;
  remoteTheme?: boolean;
  providerId: string;
  model: string;
  modePreference: ModePreference;
  enableGoogleSearch: boolean;
  onSelectProvider: (providerId: string) => void;
  onSelectModel: (model: string) => void;
  onSelectMode: (mode: ModePreference) => void;
  onToggleGoogleSearch: () => void;
  lockSessionConfig?: boolean;
  remoteContext?: ComposerRemoteContext | null;
  availableSessions?: SessionReferenceOption[];
  incomingAttachments?: ComposerAttachment[];
  onConsumeIncomingAttachments?: () => void;
  onJumpToQuote?: (attachment: ComposerAttachment) => void;
  onUniversalCommand?: (actionId: UniversalCommandActionId) => void;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  locale?: Locale;
  messages: Messages;
}

const FAST_SPEED_ENABLED_VALUES = new Set<string>(["on", "true", "fast", "enabled"]);

export function isFastSpeedEnabled(opt: RemoteConfigOption | null): boolean {
  if (!opt) return false;
  return FAST_SPEED_ENABLED_VALUES.has(opt.currentValue.toLowerCase().trim());
}

function revokeBlobUrl(url: string | undefined): void {
  if (
    url?.startsWith("blob:") &&
    typeof URL !== "undefined" &&
    typeof URL.revokeObjectURL === "function"
  ) {
    URL.revokeObjectURL(url);
  }
}

function WorkflowModeIcon({ id }: { id: ComposerWorkflowModeId }) {
  switch (id) {
    case "goal":
      return <Flag size={12.5} />;
    case "plan":
      return <ListChecks size={12.5} />;
    case "browser":
      return <Globe size={12.5} />;
    case "schedule":
      return <Clock size={12.5} />;
    case "teamwork":
      return <Users size={12.5} />;
    case "boost":
      return <Sparkles size={12.5} />;
  }
}

function ExtraOptionsMenu({
  options,
  disabled,
  updatingConfigId,
  onSetConfig,
}: {
  options: RemoteConfigOption[];
  disabled: boolean;
  updatingConfigId?: string | null;
  onSetConfig?: (configId: string, value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(ev: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (options.length === 0) return null;

  return (
    <div ref={rootRef} className="aero-select variant-ghost">
      <button
        type="button"
        className={`composer-ghost-icon-btn ${open ? "open" : ""}`}
        disabled={disabled}
        aria-label="Additional options"
        aria-expanded={open}
        title={options.map((o) => o.name).join(" · ")}
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal size={12.5} />
      </button>

      {open && (
        <div className="aero-select-menu placement-top align-right composer-extras-menu">
          {options.map((opt) => (
            <div key={opt.id} className="composer-extra-section">
              <div className="composer-extra-title">{opt.name}</div>
              <div className="composer-extra-choices">
                {opt.options.map((c) => {
                  const active = c.value === opt.currentValue;
                  return (
                    <button
                      key={c.value}
                      type="button"
                      disabled={updatingConfigId === opt.id}
                      className={`composer-extra-chip ${active ? "active" : ""}`}
                      onClick={() => {
                        onSetConfig?.(opt.id, c.value);
                      }}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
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

  // `!` / `!!` Shell Mode state
  const [shellMode, setShellMode] = useState<ComposerShellMode | null>(null);
  const [shellSpans, setShellSpans] = useState<ShellHighlightSpan[]>([]);
  const [shellCompletion, setShellCompletion] = useState<ShellCompletionResult | null>(null);
  const [shellCompIdx, setShellCompIdx] = useState(0);
  const shellHighlightEpochRef = useRef(0);
  const shellCompEpochRef = useRef(0);
  const shellCompSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const shellHistoryRef = useRef<Array<{ cmd: string; mode: ComposerShellMode }>>([]);
  const [shellHistoryIdx, setShellHistoryIdx] = useState(-1);
  const shellDraftBeforeHistoryRef = useRef("");

  // `/` Slash Command & Workflow Mode Pill state
  const [workflowMode, setWorkflowMode] = useState<WorkflowModeMeta | null>(null);
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
  const [dismissedSlashToken, setDismissedSlashToken] = useState<string | null>(null);

  // `@` Context & Attachment Strip state
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [latestAddedQuoteId, setLatestAddedQuoteId] = useState<string | null>(null);
  const [cursorOffset, setCursorOffset] = useState(value.length);
  const [dismissedMentionKey, setDismissedMentionKey] = useState<string | null>(null);
  const [mentionFiles, setMentionFiles] = useState<ShellCompletionItem[]>([]);
  const [mentionScanning, setMentionScanning] = useState(false);
  const [mentionSelectedIdx, setMentionSelectedIdx] = useState(0);
  const mentionEpochRef = useRef(0);
  const attCounterRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadJobsRef = useRef<
    Map<string, { file: File; transferId: string; controller: AbortController }>
  >(new Map());
  const ownedBlobUrlsRef = useRef<Map<string, string>>(new Map());
  const dragDepthRef = useRef(0);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  // Focused Prompt Editor modal state (mirrors Desktop ComposerFocusDialog)
  const [focusModalOpen, setFocusModalOpen] = useState(false);

  // ADR 0007 v2 Multi-Model Broadcast & Unified Fork Strip state
  const availableBroadcastAgents = useMemo(() => {
    const raw = remoteContext?.agents ?? [];
    return raw.filter(isAgentAvailable);
  }, [remoteContext?.agents]);
  const forkContext = remoteContext?.forkContext ?? null;
  const canBroadcast = Boolean(
    remoteContext &&
      remoteContext.broadcastSupported !== false &&
      availableBroadcastAgents.length > 0 &&
      shellMode === null,
  );
  const defaultReturnPolicy: UiBranchReturnPolicy =
    remoteContext?.defaultBranchReturnPolicy === "manual" ||
    remoteContext?.defaultBranchReturnPolicy === "agent_decided"
      ? "manual"
      : "direct";

  const [broadcastEnabled, setBroadcastEnabled] = useState(false);
  const [broadcastSlots, setBroadcastSlots] = useState<BroadcastTargetSlot[]>([]);
  const [broadcastReturnPolicy, setBroadcastReturnPolicy] =
    useState<UiBranchReturnPolicy>(defaultReturnPolicy);
  const broadcastPolicyTouchedRef = useRef(false);
  const lastBroadcastToggleSeqRef = useRef(remoteContext?.broadcastToggleSeq ?? 0);
  const lastForkAnchorIdRef = useRef<string | null>(null);

  const isMultiTargetPanelOpen = Boolean(
    shellMode === null && canBroadcast && (broadcastEnabled || forkContext !== null),
  );

  useEffect(() => {
    if (!broadcastPolicyTouchedRef.current && !forkContext) {
      setBroadcastReturnPolicy(defaultReturnPolicy);
    }
  }, [defaultReturnPolicy, forkContext]);

  useEffect(() => {
    if (!canBroadcast && broadcastEnabled) {
      setBroadcastEnabled(false);
    }
  }, [broadcastEnabled, canBroadcast]);

  const restoreBroadcastSlots = useCallback(() => {
    const next = sanitizeBroadcastSlots(
      remoteContext?.savedBroadcastTargets,
      availableBroadcastAgents,
      remoteContext?.agentId,
    );
    setBroadcastSlots(next);
  }, [
    availableBroadcastAgents,
    remoteContext?.agentId,
    remoteContext?.savedBroadcastTargets,
  ]);

  // Restore persisted slots whenever Fork Context opens on a turn
  useEffect(() => {
    const anchorId = forkContext?.anchorEntryId ?? null;
    if (anchorId && anchorId !== lastForkAnchorIdRef.current) {
      lastForkAnchorIdRef.current = anchorId;
      restoreBroadcastSlots();
      broadcastPolicyTouchedRef.current = false;
      // Forking from a historical turn defaults naturally to interactive side branches
      setBroadcastReturnPolicy("manual");
      window.setTimeout(() => activeRef.current?.focus(), 0);
    } else if (!anchorId) {
      lastForkAnchorIdRef.current = null;
    }
  }, [activeRef, forkContext?.anchorEntryId, restoreBroadcastSlots]);

  // Keep open slots valid if node inventory updates available agents
  useEffect(() => {
    if (!isMultiTargetPanelOpen) return;
    setBroadcastSlots((prev) => {
      if (prev.length === 0) {
        return sanitizeBroadcastSlots(
          remoteContext?.savedBroadcastTargets,
          availableBroadcastAgents,
          remoteContext?.agentId,
        );
      }
      const validIds = new Set(availableBroadcastAgents.map((a) => a.id));
      const filtered = prev.filter((s) => validIds.has(s.agentId));
      return filtered.length === prev.length
        ? prev
        : sanitizeBroadcastSlots(
            filtered,
            availableBroadcastAgents,
            remoteContext?.agentId,
          );
    });
  }, [
    availableBroadcastAgents,
    isMultiTargetPanelOpen,
    remoteContext?.agentId,
    remoteContext?.savedBroadcastTargets,
  ]);

  const handleChangeBroadcastSlots = useCallback(
    (next: BroadcastTargetSlot[]) => {
      const capped = next.slice(0, MAX_BROADCAST_TARGETS);
      setBroadcastSlots(capped);
      remoteContext?.onChangeSavedBroadcastTargets?.(capped);
    },
    [remoteContext],
  );

  const toggleBroadcastMode = useCallback(() => {
    if (!canBroadcast) return;
    if (forkContext) {
      remoteContext?.onDismissForkContext?.();
      return;
    }
    setBroadcastEnabled((prev) => {
      const next = !prev;
      if (next) {
        restoreBroadcastSlots();
        broadcastPolicyTouchedRef.current = false;
        setBroadcastReturnPolicy(defaultReturnPolicy);
      }
      return next;
    });
  }, [
    canBroadcast,
    defaultReturnPolicy,
    forkContext,
    remoteContext,
    restoreBroadcastSlots,
  ]);

  useEffect(() => {
    const seq = remoteContext?.broadcastToggleSeq ?? 0;
    if (seq > lastBroadcastToggleSeqRef.current) {
      lastBroadcastToggleSeqRef.current = seq;
      toggleBroadcastMode();
    }
  }, [remoteContext?.broadcastToggleSeq, toggleBroadcastMode]);

  const canUseShell = Boolean(remoteContext?.onRunShellCommand);
  const canUploadFiles = Boolean(
    remoteContext?.onUploadFile && !remoteContext.offline && shellMode === null,
  );
  const hasPendingUploads = attachments.some(
    (a) => a.uploadStatus === "uploading" || a.uploadStatus === "error",
  );

  const invalidateShellCompletionEpoch = useCallback(() => {
    shellCompEpochRef.current += 1;
    shellCompSelectionRef.current = null;
  }, []);

  const clearShellCompletion = useCallback(() => {
    invalidateShellCompletionEpoch();
    setShellCompletion(null);
  }, [invalidateShellCompletionEpoch]);

  const prevShellCompDepsRef = useRef<{
    value: string;
    shellMode: ComposerShellMode | null;
  }>({ value, shellMode });

  useEffect(() => {
    if (
      prevShellCompDepsRef.current.value !== value ||
      prevShellCompDepsRef.current.shellMode !== shellMode
    ) {
      prevShellCompDepsRef.current = { value, shellMode };
      invalidateShellCompletionEpoch();
    }
  }, [invalidateShellCompletionEpoch, shellMode, value]);

  // Exit shell mode cleanly if leaving a C2C remote session
  useEffect(() => {
    if (!canUseShell && shellMode !== null) {
      setShellMode(null);
      setShellSpans([]);
      clearShellCompletion();
    }
  }, [canUseShell, clearShellCompletion, shellMode]);

  const providerMeta =
    PROVIDER_CATALOG.find((p) => p.id === providerId) ?? PROVIDER_CATALOG[0];

  const activeAgentId = remoteContext?.agentId || providerId;
  const activeAgentName = useMemo(() => {
    if (remoteContext?.agentId) {
      const found = remoteContext.agents?.find((a) => a.id === remoteContext.agentId);
      return found?.name || remoteContext.agentId;
    }
    return providerMeta.label;
  }, [providerMeta.label, remoteContext?.agentId, remoteContext?.agents]);

  // ── `/` Slash command token detection ──────────────────────────────────────
  const slashQuery = useMemo(() => {
    if (shellMode !== null || workflowMode !== null) return null;
    if (!value.startsWith("/")) return null;
    if (/\s/.test(value)) return null;
    const token = value.slice(1);
    if (dismissedSlashToken !== null && dismissedSlashToken === value) return null;
    return token;
  }, [dismissedSlashToken, shellMode, value, workflowMode]);

  const slashCatalog = useMemo(() => {
    if (slashQuery === null) return { entries: [], sections: [] };
    return buildSlashCommandCatalog({
      query: slashQuery,
      agentName: activeAgentName,
      commands: remoteContext?.commands ?? [],
      skills: remoteContext?.skills ?? [],
      isRemote: Boolean(remoteContext),
      locale,
    });
  }, [
    activeAgentName,
    locale,
    remoteContext,
    slashQuery,
  ]);

  const hasSlashPopover = slashQuery !== null && slashCatalog.entries.length > 0;

  useEffect(() => {
    setSlashSelectedIdx(0);
  }, [slashQuery, slashCatalog.entries.length]);

  // ── `@` Mention token detection & live remote file search ──────────────────
  const activeMention = useMemo(() => {
    if (shellMode !== null || hasSlashPopover) return null;
    const tok = extractActiveMentionToken(value, cursorOffset);
    if (!tok) return null;
    const key = `${tok.start}:${tok.query}`;
    if (dismissedMentionKey === key) return null;
    return tok;
  }, [cursorOffset, dismissedMentionKey, hasSlashPopover, shellMode, value]);

  const mentionSessions = useMemo(() => {
    if (!activeMention) return [];
    const q = activeMention.query.trim().toLowerCase();
    return availableSessions
      .filter((s) => {
        if (!q) return true;
        return (
          s.title.toLowerCase().includes(q) ||
          (s.projectName ?? "").toLowerCase().includes(q) ||
          (s.remoteNodeName ?? "").toLowerCase().includes(q) ||
          (s.worktreeBranch ?? "").toLowerCase().includes(q)
        );
      })
      .slice(0, 8);
  }, [activeMention, availableSessions]);

  const onSearchWorkspaceFiles = remoteContext?.onSearchWorkspaceFiles;

  useEffect(() => {
    if (!activeMention) {
      setMentionFiles([]);
      setMentionScanning(false);
      return;
    }
    setMentionSelectedIdx(0);
    if (!onSearchWorkspaceFiles) {
      setMentionFiles([]);
      setMentionScanning(false);
      return;
    }
    const epoch = ++mentionEpochRef.current;
    setMentionScanning(true);
    const timer = window.setTimeout(() => {
      void onSearchWorkspaceFiles(activeMention.query)
        .then((items) => {
          if (mentionEpochRef.current !== epoch) return;
          setMentionFiles(items);
          setMentionScanning(false);
        })
        .catch(() => {
          if (mentionEpochRef.current !== epoch) return;
          setMentionFiles([]);
          setMentionScanning(false);
        });
    }, 95);
    return () => {
      window.clearTimeout(timer);
    };
  }, [activeMention?.query, activeMention?.start, onSearchWorkspaceFiles]);

  const hasMentionPopover = activeMention !== null;
  const mentionTotalCount = mentionSessions.length + mentionFiles.length;

  // ── `!` / `!!` Live host-side shell syntax highlighting ────────────────────
  const onHighlightShell = remoteContext?.onHighlightShell;

  useEffect(() => {
    if (shellMode === null || !value.trim() || !onHighlightShell) {
      setShellSpans([]);
      return;
    }
    const epoch = ++shellHighlightEpochRef.current;
    const timer = window.setTimeout(() => {
      void onHighlightShell(value)
        .then((res) => {
          if (shellHighlightEpochRef.current !== epoch) return;
          setShellSpans(res.spans ?? []);
        })
        .catch(() => {
          if (shellHighlightEpochRef.current !== epoch) return;
          setShellSpans([]);
        });
    }, 75);
    return () => {
      window.clearTimeout(timer);
    };
  }, [onHighlightShell, shellMode, value]);

  const shellSegments = useMemo(
    () => (shellMode !== null ? buildShellHighlightedSegments(value, shellSpans) : []),
    [shellMode, shellSpans, value],
  );

  const hasShellCompletion = Boolean(
    shellMode !== null && shellCompletion && shellCompletion.items.length > 0,
  );

  const [queueCollapsed, setQueueCollapsed] = useState(false);

  const canDispatchWhileBusy = Boolean(
    busy &&
      !heroMode &&
      remoteContext?.allowBusyDispatch &&
      !remoteContext.offline &&
      shellMode === null,
  );

  const placeholder =
    shellMode === "localOnly"
      ? messages.shellPrivatePlaceholder
      : shellMode === "agentAware"
        ? messages.shellSharedPlaceholder
        : forkContext && canBroadcast && broadcastSlots.length > 0
          ? messages.composerForkPlaceholder(broadcastSlots.length)
          : broadcastEnabled && canBroadcast && broadcastSlots.length > 0
            ? messages.composerBroadcastPlaceholder(broadcastSlots.length)
            : workflowMode
              ? workflowMode.hintText
              : canDispatchWhileBusy
                ? messages.remoteBusyPlaceholder
                : remoteContext
                  ? messages.remoteComposerPlaceholder(remoteContext.nodeName)
                  : messages.composerPlaceholder;

  const isDisabledSend =
    shellMode !== null
      ? Boolean(remoteContext?.offline) ||
        Boolean(remoteContext?.runningShell) ||
        value.trim().length === 0
      : Boolean(remoteContext?.offline) ||
        hasPendingUploads ||
        (value.trim().length === 0 && attachments.length === 0 && !workflowMode);

  const providerOptions = useMemo<AerospaceSelectOption[]>(
    () =>
      PROVIDER_CATALOG.map((p) => ({
        value: p.id,
        label: p.label,
        icon: <ProviderGlyph agentId={p.id} size={13} branded />,
      })),
    [],
  );

  const modelOptions = useMemo<AerospaceSelectOption[]>(
    () =>
      providerMeta.suggestedModels.map((m) => ({
        value: m,
        label: m,
      })),
    [providerMeta],
  );

  const trackOptions = useMemo<AerospaceSelectOption[]>(
    () => [
      { value: "auto", label: messages.trackAuto },
      { value: "direct", label: messages.trackDirect },
      { value: "worker", label: messages.trackWorker },
      { value: "c2c", label: messages.trackC2C },
    ],
    [messages],
  );

  const remoteAgentOptions = useMemo<AerospaceSelectOption[]>(() => {
    const agents = remoteContext?.agents ?? [];
    if (agents.length === 0) return [];
    return agents.map((a) => ({
      value: a.id,
      label: a.name || a.id,
      icon: (
        <ProviderGlyph
          agentId={a.id}
          providerKind={a.providerKind}
          size={13}
          branded={a.installed !== false}
        />
      ),
      badge: a.installed === false ? messages.notInstalled : a.tierLabel ?? a.version ?? null,
      disabled: a.installed === false && a.id !== remoteContext?.agentId,
    }));
  }, [remoteContext?.agents, remoteContext?.agentId, messages.notInstalled]);

  const agentSelectLabel =
    remoteContext?.agentMenuLabel ?? (heroMode ? messages.agentLabel : messages.switchAgentLabel);

  // Exact Desktop slot deduplication: max 1 model, 1 thought (+folded speed), 1 mode (+folded collab)
  const slots = useMemo(
    () => resolveRemoteConfigSlots(remoteContext?.configOptions ?? []),
    [remoteContext?.configOptions],
  );

  const thoughtPhase = useMemo(
    () =>
      slots.thought
        ? lunarPhaseForChoice(slots.thought.options, slots.thought.currentValue)
        : 0.5,
    [slots.thought],
  );

  const fastActive = isFastSpeedEnabled(slots.speed);

  useEffect(() => {
    const el = activeRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxH = heroMode ? 240 : 180;
    const nextH = Math.min(el.scrollHeight, maxH);
    el.style.height = `${nextH}px`;
    el.style.overflowY = value.length > 0 && el.scrollHeight > maxH ? "auto" : "hidden";
  }, [value, activeRef, heroMode, shellMode]);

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

  const addAttachment = useCallback((next: ComposerAttachment) => {
    setAttachments((prev) => {
      const dup = prev.some((a) => {
        if (a.kind !== next.kind) return false;
        if (next.kind === "quote") {
          return (
            a.sourceEntryId === next.sourceEntryId &&
            a.quotedText === next.quotedText &&
            (a.comment ?? "") === (next.comment ?? "")
          );
        }
        return (
          (Boolean(a.sourceSessionId) && a.sourceSessionId === next.sourceSessionId) ||
          (Boolean(a.path) && a.path === next.path)
        );
      });
      return dup ? prev : [...prev, next];
    });
  }, []);

  useEffect(() => {
    if (!incomingAttachments || incomingAttachments.length === 0) return;
    let nextFocusQuoteId: string | null = null;
    for (const att of incomingAttachments) {
      addAttachment(att);
      if (att.kind === "quote" && !att.comment?.trim()) {
        nextFocusQuoteId = att.id;
      }
    }
    if (nextFocusQuoteId) {
      setLatestAddedQuoteId(nextFocusQuoteId);
    }
    onConsumeIncomingAttachments?.();
  }, [incomingAttachments, addAttachment, onConsumeIncomingAttachments]);

  const handleUpdateQuoteComment = useCallback((quoteId: string, nextComment: string) => {
    setAttachments((prev) =>
      prev.map((a) => (a.id === quoteId ? { ...a, comment: nextComment } : a)),
    );
  }, []);

  const onUploadFile = remoteContext?.onUploadFile;
  const onAbortFileTransfer = remoteContext?.onAbortFileTransfer;
  const onAbortFileTransferRef = useRef(onAbortFileTransfer);
  onAbortFileTransferRef.current = onAbortFileTransfer;

  useEffect(() => {
    const uploadJobs = uploadJobsRef.current;
    const ownedBlobUrls = ownedBlobUrlsRef.current;
    return () => {
      shellCompEpochRef.current += 1;
      shellCompSelectionRef.current = null;
      for (const job of uploadJobs.values()) {
        job.controller.abort();
        onAbortFileTransferRef.current?.(job.transferId);
      }
      uploadJobs.clear();
      for (const url of ownedBlobUrls.values()) {
        revokeBlobUrl(url);
      }
      ownedBlobUrls.clear();
    };
  }, []);

  const startUploadForAttachment = useCallback(
    (attId: string, file: File, transferId: string) => {
      if (!onUploadFile) return;
      const controller = new AbortController();
      uploadJobsRef.current.set(attId, { file, transferId, controller });
      void onUploadFile(file, {
        transferId,
        signal: controller.signal,
        onProgress: (percent) => {
          if (controller.signal.aborted) return;
          setAttachments((prev) =>
            prev.map((a) =>
              a.id === attId ? { ...a, uploadStatus: "uploading", uploadProgress: percent } : a,
            ),
          );
        },
      })
        .then((staged) => {
          if (controller.signal.aborted) return;
          uploadJobsRef.current.delete(attId);
          setAttachments((prev) =>
            prev.map((a) =>
              a.id === attId
                ? {
                    ...a,
                    kind: staged.isImage ? "image" : "file",
                    displayName: staged.displayName || file.name,
                    path: staged.resolvedPath,
                    mimeType: staged.mimeType || file.type || a.mimeType,
                    byteSize: staged.byteSize,
                    uploadStatus: "ready",
                    uploadProgress: 100,
                    uploadError: undefined,
                  }
                : a,
            ),
          );
        })
        .catch((err) => {
          if (
            controller.signal.aborted ||
            (err instanceof DOMException && err.name === "AbortError")
          ) {
            return;
          }
          const msg = err instanceof Error ? err.message : messages.uploadFailedShort;
          setAttachments((prev) =>
            prev.map((a) =>
              a.id === attId
                ? {
                    ...a,
                    uploadStatus: "error",
                    uploadError: msg,
                  }
                : a,
            ),
          );
        });
    },
    [messages.uploadFailedShort, onUploadFile],
  );

  const enqueueLocalFiles = useCallback(
    (files: FileList | File[]) => {
      if (!onUploadFile) return;
      const list = Array.from(files);
      for (const file of list) {
        attCounterRef.current += 1;
        const id = `att_upload_${attCounterRef.current}`;
        const transferId = generateTransferId();
        const isImage = file.type.startsWith("image/");
        const previewUrl =
          isImage && typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(file)
            : undefined;
        if (previewUrl?.startsWith("blob:")) {
          ownedBlobUrlsRef.current.set(id, previewUrl);
        }
        setAttachments((prev) => [
          ...prev,
          {
            id,
            kind: isImage ? "image" : "file",
            displayName: file.name || `upload-${attCounterRef.current}`,
            mimeType: file.type || undefined,
            byteSize: file.size,
            previewUrl,
            transferId,
            uploadStatus: "uploading",
            uploadProgress: 0,
          },
        ]);
        startUploadForAttachment(id, file, transferId);
      }
    },
    [onUploadFile, startUploadForAttachment],
  );

  const handleRemoveAttachment = useCallback(
    (id: string) => {
      const job = uploadJobsRef.current.get(id);
      if (job) {
        job.controller.abort();
        uploadJobsRef.current.delete(id);
        onAbortFileTransfer?.(job.transferId);
      }
      const ownedUrl = ownedBlobUrlsRef.current.get(id);
      if (ownedUrl) {
        ownedBlobUrlsRef.current.delete(id);
        revokeBlobUrl(ownedUrl);
      }
      setAttachments((prev) => {
        const target = prev.find((a) => a.id === id);
        if (!ownedUrl) {
          revokeBlobUrl(target?.previewUrl);
        }
        return prev.filter((a) => a.id !== id);
      });
      setLatestAddedQuoteId((prev) => (prev === id ? null : prev));
    },
    [onAbortFileTransfer],
  );

  const handleRetryAttachment = useCallback(
    (id: string) => {
      const job = uploadJobsRef.current.get(id);
      if (!job) return;
      setAttachments((prev) =>
        prev.map((a) =>
          a.id === id
            ? { ...a, uploadStatus: "uploading", uploadError: undefined }
            : a,
        ),
      );
      startUploadForAttachment(id, job.file, job.transferId);
    },
    [startUploadForAttachment],
  );

  const openFilePicker = useCallback(() => {
    if (!canUploadFiles) return;
    fileInputRef.current?.click();
  }, [canUploadFiles]);

  const handleDragEnter = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!canUploadFiles) return;
      if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    },
    [canUploadFiles],
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!canUploadFiles) return;
      if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    [canUploadFiles],
  );

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!canUploadFiles) return;
      const dropped = e.dataTransfer?.files;
      if (!dropped || dropped.length === 0) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      enqueueLocalFiles(dropped);
    },
    [canUploadFiles, enqueueLocalFiles],
  );

  const handleTextChange = useCallback(
    (nextRaw: string, selectionStart: number) => {
      setDismissedSlashToken(null);
      setDismissedMentionKey(null);
      clearShellCompletion();
      setShellHistoryIdx(-1);

      // 1. `!` / `!!` shell mode entry & escalation (mirrors Desktop composer_bar.dart)
      if (canUseShell) {
        if (shellMode === null && nextRaw.startsWith("!")) {
          if (nextRaw.startsWith("!!")) {
            setShellMode("localOnly");
            setWorkflowMode(null);
            setValueAndCursor(nextRaw.slice(2), Math.max(0, selectionStart - 2));
            return;
          }
          setShellMode("agentAware");
          setWorkflowMode(null);
          setValueAndCursor(nextRaw.slice(1), Math.max(0, selectionStart - 1));
          return;
        }
        if (shellMode === "agentAware" && nextRaw.startsWith("!")) {
          setShellMode("localOnly");
          setValueAndCursor(nextRaw.slice(1), Math.max(0, selectionStart - 1));
          return;
        }
      }

      // 2. Auto-promote `/<workflow> <rest>` into a calm WorkflowModePill
      if (shellMode === null && workflowMode === null && nextRaw.startsWith("/")) {
        const wfMatch = nextRaw.match(/^\/([a-zA-Z0-9_-]+)\s+([\s\S]*)$/);
        if (wfMatch) {
          const mode = workflowModeFromName(wfMatch[1]);
          if (mode) {
            setWorkflowMode(mode);
            const remainder = wfMatch[2] ?? "";
            setValueAndCursor(remainder, remainder.length);
            return;
          }
        }
      }

      onChange(nextRaw);
      setCursorOffset(selectionStart);
    },
    [canUseShell, clearShellCompletion, onChange, setValueAndCursor, shellMode, workflowMode],
  );

  const handleCursorSelectionChange = useCallback(
    (el: HTMLTextAreaElement) => {
      const start = el.selectionStart ?? value.length;
      const end = el.selectionEnd ?? start;
      setCursorOffset(start);
      const pendingSel = shellCompSelectionRef.current;
      if (pendingSel && (start !== pendingSel.start || end !== pendingSel.end)) {
        clearShellCompletion();
      }
    },
    [clearShellCompletion, value.length],
  );

  const handleSelectSlashEntry = useCallback(
    (entry: SlashCommandEntry) => {
      setDismissedSlashToken(null);
      if (entry.universalActionId) {
        setValueAndCursor("", 0);
        onUniversalCommand?.(entry.universalActionId);
        return;
      }
      if (entry.workflowMode) {
        setWorkflowMode(entry.workflowMode);
        setValueAndCursor("", 0);
        return;
      }
      setValueAndCursor(`/${entry.name} `);
    },
    [onUniversalCommand, setValueAndCursor],
  );

  const stripMentionAndAdvance = useCallback(
    (replacement = "") => {
      if (!activeMention) return;
      const before = value.slice(0, activeMention.start);
      const after = value.slice(activeMention.end);
      const next = `${before}${replacement}${after}`;
      const pos = before.length + replacement.length;
      setValueAndCursor(next, pos);
    },
    [activeMention, setValueAndCursor, value],
  );

  const handleSelectMentionSession = useCallback(
    (sess: SessionReferenceOption) => {
      attCounterRef.current += 1;
      addAttachment({
        id: `att_sess_${attCounterRef.current}`,
        kind: "session",
        displayName: sess.title,
        sourceSessionId: sess.id,
        sourceNodeId: sess.remoteNodeId,
        sourceNodeName: sess.remoteNodeName,
        projectName: sess.projectName,
        workspacePath: sess.workspacePath,
      });
      stripMentionAndAdvance("");
    },
    [addAttachment, stripMentionAndAdvance],
  );

  const handleSelectMentionFile = useCallback(
    (item: ShellCompletionItem, drillDirectory = false) => {
      const cleanPath = item.value.replace(/^["']|["']$/g, "");
      if (drillDirectory && item.kind === "directory") {
        const nextDir = cleanPath.endsWith("/") || cleanPath.endsWith("\\") ? cleanPath : `${cleanPath}/`;
        stripMentionAndAdvance(`@${nextDir}`);
        return;
      }
      const normalized = cleanPath.replaceAll("\\", "/");
      const trimmed = normalized.replace(/\/+$/, "");
      const base = trimmed.split("/").pop() || cleanPath;
      attCounterRef.current += 1;
      addAttachment({
        id: `att_file_${attCounterRef.current}`,
        kind: item.kind === "directory" ? "folder" : "file",
        displayName: item.kind === "directory" ? `${base}/` : base,
        path: cleanPath,
        relativePath: cleanPath,
      });
      stripMentionAndAdvance("");
    },
    [addAttachment, stripMentionAndAdvance],
  );

  const applyShellCompletionItem = useCallback(
    (comp: ShellCompletionResult, item: ShellCompletionItem) => {
      const before = value.slice(0, comp.replaceStart);
      const after = value.slice(comp.replaceEnd);
      const suffix = item.appendSpaceOnComplete === false ? "" : " ";
      const inserted = `${item.value}${suffix}`;
      const next = `${before}${inserted}${after}`;
      setShellCompletion(null);
      setShellCompIdx(0);
      setValueAndCursor(next, before.length + inserted.length);
    },
    [setValueAndCursor, value],
  );

  const triggerShellTabCompletion = useCallback(async () => {
    if (!remoteContext?.onCompleteShell) return;
    const el = activeRef.current;
    const pos = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? pos;
    const epoch = ++shellCompEpochRef.current;
    shellCompSelectionRef.current = { start: pos, end };
    let res: ShellCompletionResult | null | undefined;
    try {
      res = await remoteContext.onCompleteShell(value, pos);
    } catch {
      if (shellCompEpochRef.current === epoch) {
        shellCompSelectionRef.current = null;
      }
      return;
    }
    if (shellCompEpochRef.current !== epoch) return;
    shellCompSelectionRef.current = null;
    if (!res || res.items.length === 0) {
      setShellCompletion(null);
      return;
    }
    if (res.items.length === 1) {
      applyShellCompletionItem(res, res.items[0]);
      return;
    }
    if (res.commonPrefix.length > res.prefix.length) {
      const before = value.slice(0, res.replaceStart);
      const after = value.slice(res.replaceEnd);
      const next = `${before}${res.commonPrefix}${after}`;
      const nextPos = before.length + res.commonPrefix.length;
      setValueAndCursor(next, nextPos);
      setShellCompletion({
        ...res,
        replaceEnd: nextPos,
        prefix: res.commonPrefix,
      });
      setShellCompIdx(0);
      return;
    }
    setShellCompletion(res);
    setShellCompIdx(0);
  }, [activeRef, applyShellCompletionItem, remoteContext, setValueAndCursor, value]);

  const handleDispatchSubmit = useCallback(
    (overrideDispatchMode?: PromptDispatchMode) => {
      if (shellMode !== null) {
        const cmd = value.trim();
        if (!cmd || !remoteContext?.onRunShellCommand || remoteContext.offline || remoteContext.runningShell) {
          return;
        }
        const mode = shellMode;
        shellHistoryRef.current = [
          { cmd, mode },
          ...shellHistoryRef.current.filter((h) => h.cmd !== cmd),
        ].slice(0, 40);
        setShellHistoryIdx(-1);
        clearShellCompletion();
        setShellSpans([]);
        setShellMode(null);
        onChange("");
        void remoteContext.onRunShellCommand(cmd, mode === "agentAware");
        return;
      }

      if (
        overrideDispatchMode === "steer" &&
        isDisabledSend &&
        remoteContext?.steerPhase === "awaiting_tool_boundary" &&
        remoteContext.onForceInterruptSteer
      ) {
        remoteContext.onForceInterruptSteer();
        return;
      }

      if ((busy && !canDispatchWhileBusy) || isDisabledSend) return;
      const dispatchMode =
        overrideDispatchMode ?? (canDispatchWhileBusy ? "enqueue" : undefined);
      const forceInterrupt =
        dispatchMode === "steer" &&
        remoteContext?.steerPhase === "awaiting_tool_boundary";
      const normalizedAttachments = attachments.map((a) => {
        if (a.kind !== "quote") return a;
        const trimmedComment = a.comment?.trim();
        if (trimmedComment) {
          return trimmedComment === a.comment ? a : { ...a, comment: trimmedComment };
        }
        const { comment: _unused, ...rest } = a;
        return rest;
      });
      const effectiveBroadcastSlots = isMultiTargetPanelOpen
        ? broadcastSlots
            .filter((slot) => availableBroadcastAgents.some((a) => a.id === slot.agentId))
            .slice(0, MAX_BROADCAST_TARGETS)
        : [];
      const activeBroadcast: ComposerBroadcastSpec | undefined =
        effectiveBroadcastSlots.length > 0
          ? {
              targets: effectiveBroadcastSlots.map((slot) =>
                slotToBranchTargetSpec(slot, availableBroadcastAgents),
              ),
              ...(forkContext ? { anchorEntryId: forkContext.anchorEntryId } : {}),
              autoLand: broadcastReturnPolicy === "direct",
              returnPolicy: broadcastReturnPolicy,
              ...(broadcastReturnPolicy === "direct" ? { maxRounds: 1 } : {}),
            }
          : undefined;

      const payload: ComposerSubmitPayload = {
        text: value,
        attachments: normalizedAttachments,
        workflowModeName: workflowMode?.slashName,
        ...(dispatchMode ? { dispatchMode } : {}),
        ...(forceInterrupt ? { forceInterrupt: true } : {}),
        ...(activeBroadcast ? { broadcast: activeBroadcast } : {}),
      };
      invalidateShellCompletionEpoch();
      // Synchronously relinquish ownership of submitted local blob: URLs before onSubmit,
      // so a parent unmount in the same React batch never revokes handed-off previews.
      for (const att of normalizedAttachments) {
        ownedBlobUrlsRef.current.delete(att.id);
      }
      setAttachments([]);
      setLatestAddedQuoteId(null);
      setWorkflowMode(null);
      if (forkContext) {
        remoteContext?.onDismissForkContext?.();
      } else if (activeBroadcast) {
        setBroadcastEnabled(false);
      }
      onSubmit(payload);
    },
    [
      attachments,
      availableBroadcastAgents,
      broadcastReturnPolicy,
      broadcastSlots,
      busy,
      canDispatchWhileBusy,
      clearShellCompletion,
      forkContext,
      invalidateShellCompletionEpoch,
      isDisabledSend,
      isMultiTargetPanelOpen,
      onChange,
      onSubmit,
      remoteContext,
      shellMode,
      value,
      workflowMode,
    ],
  );

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length === 0) return;
    if (onUploadFile && !remoteContext?.offline && shellMode === null) {
      e.preventDefault();
      enqueueLocalFiles(pastedFiles);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Strict CJK IME composition guard matching polyglot-client.
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }

    // 1. Active Shell Completion Popover navigation
    if (hasShellCompletion && shellCompletion) {
      const total = shellCompletion.items.length;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setShellCompIdx((i) => (i + 1) % total);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setShellCompIdx((i) => (i - 1 + total) % total);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const item = shellCompletion.items[Math.min(shellCompIdx, total - 1)];
        if (item) applyShellCompletionItem(shellCompletion, item);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        clearShellCompletion();
        return;
      }
    }

    // 2. Active `/` Slash Command Popover navigation
    if (hasSlashPopover) {
      const total = slashCatalog.entries.length;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashSelectedIdx((i) => (i + 1) % total);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashSelectedIdx((i) => (i - 1 + total) % total);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const entry = slashCatalog.entries[Math.min(slashSelectedIdx, total - 1)];
        if (entry) handleSelectSlashEntry(entry);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedSlashToken(value);
        return;
      }
    }

    // 3. Active `@` Mention Picker Popover navigation
    if (hasMentionPopover && activeMention) {
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedMentionKey(`${activeMention.start}:${activeMention.query}`);
        return;
      }
      if (mentionTotalCount > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setMentionSelectedIdx((i) => (i + 1) % mentionTotalCount);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setMentionSelectedIdx((i) => (i - 1 + mentionTotalCount) % mentionTotalCount);
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          const idx = Math.min(mentionSelectedIdx, mentionTotalCount - 1);
          if (idx < mentionSessions.length) {
            handleSelectMentionSession(mentionSessions[idx]);
          } else {
            const fileItem = mentionFiles[idx - mentionSessions.length];
            if (fileItem) {
              handleSelectMentionFile(fileItem, e.key === "Tab" && fileItem.kind === "directory");
            }
          }
          return;
        }
      }
    }

    // 4. Shell Mode special keys (Tab autocomplete, Backspace step-down, Esc exit, ↑↓ history)
    if (shellMode !== null) {
      if (e.key === "Tab") {
        e.preventDefault();
        void triggerShellTabCompletion();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setShellMode(null);
        setShellSpans([]);
        clearShellCompletion();
        setShellHistoryIdx(-1);
        return;
      }
      if (
        e.key === "Backspace" &&
        value.length === 0 &&
        (activeRef.current?.selectionStart ?? 0) === 0
      ) {
        e.preventDefault();
        clearShellCompletion();
        if (shellMode === "localOnly") {
          setShellMode("agentAware");
        } else {
          setShellMode(null);
          setShellSpans([]);
        }
        return;
      }
      if (e.key === "ArrowUp" && shellHistoryRef.current.length > 0 && !value.includes("\n")) {
        e.preventDefault();
        clearShellCompletion();
        if (shellHistoryIdx === -1) {
          shellDraftBeforeHistoryRef.current = value;
        }
        const nextIdx = Math.min(shellHistoryIdx + 1, shellHistoryRef.current.length - 1);
        setShellHistoryIdx(nextIdx);
        const item = shellHistoryRef.current[nextIdx];
        if (item) {
          setShellMode(item.mode);
          setValueAndCursor(item.cmd);
        }
        return;
      }
      if (e.key === "ArrowDown" && shellHistoryIdx >= 0 && !value.includes("\n")) {
        e.preventDefault();
        clearShellCompletion();
        const nextIdx = shellHistoryIdx - 1;
        setShellHistoryIdx(nextIdx);
        if (nextIdx < 0) {
          setValueAndCursor(shellDraftBeforeHistoryRef.current);
        } else {
          const item = shellHistoryRef.current[nextIdx];
          if (item) {
            setShellMode(item.mode);
            setValueAndCursor(item.cmd);
          }
        }
        return;
      }
    }

    // 5. Workflow Mode Pill Backspace/Escape step-down on empty draft
    if (workflowMode !== null && value.length === 0 && (e.key === "Backspace" || e.key === "Escape")) {
      e.preventDefault();
      setWorkflowMode(null);
      return;
    }

    // 5a. Escape on empty draft dismisses Fork Context Strip
    if (forkContext !== null && value.length === 0 && e.key === "Escape") {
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
      if (canDispatchWhileBusy && (e.ctrlKey || e.metaKey)) {
        handleDispatchSubmit("steer");
      } else {
        handleDispatchSubmit();
      }
    }
  }

  const isLocalOnlyShell = shellMode === "localOnly";
  const isRemoteShell = Boolean(shellMode !== null && remoteContext);
  const remoteShellSub = remoteContext?.shellTargetLabel
    ? `${remoteContext.shellTargetLabel} · ${isLocalOnlyShell ? messages.shellPrivateSubtitle : messages.shellSharedSubtitle}`
    : isLocalOnlyShell
      ? messages.shellPrivateSubtitle
      : messages.shellSharedSubtitle;

  const actionButton =
    shellMode !== null ? (
      <button
        type="button"
        className={`composer-action-btn shell-run ${isLocalOnlyShell ? "private" : "shared"}`}
        disabled={isDisabledSend}
        onClick={() => handleDispatchSubmit()}
        title={messages.shellRunAction}
        aria-label={messages.shellRunAction}
      >
        <Play size={13} fill="currentColor" />
      </button>
    ) : busy ? (
      canDispatchWhileBusy && !isDisabledSend ? (
        <div className="composer-busy-actions">
          <button
            type="button"
            className="composer-action-btn steer"
            onClick={() => handleDispatchSubmit("steer")}
            title={messages.composerSteer}
            aria-label={messages.composerSteer}
          >
            <CornerDownLeft size={13.5} />
          </button>
          <button
            type="button"
            className="composer-action-btn send"
            onClick={() => handleDispatchSubmit("enqueue")}
            title={messages.composerEnqueue}
            aria-label={messages.composerEnqueue}
          >
            <ArrowUp size={15} strokeWidth={2.25} />
          </button>
          <button
            type="button"
            className="composer-action-btn stop"
            onClick={onStop}
            title={messages.stop}
            aria-label={messages.stop}
          >
            <Square size={11.5} fill="currentColor" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="composer-action-btn stop"
          onClick={onStop}
          title={messages.stop}
          aria-label={messages.stop}
        >
          <Square size={12} fill="currentColor" />
        </button>
      )
    ) : (
      <button
        type="button"
        className="composer-action-btn send"
        disabled={isDisabledSend}
        onClick={() => handleDispatchSubmit()}
        title={
          forkContext && canBroadcast && broadcastSlots.length > 0
            ? messages.composerForkSendAction(broadcastSlots.length)
            : broadcastEnabled && canBroadcast && broadcastSlots.length > 0
              ? messages.composerBroadcastSendAction(broadcastSlots.length)
              : messages.send
        }
        aria-label={
          forkContext && canBroadcast && broadcastSlots.length > 0
            ? messages.composerForkSendAction(broadcastSlots.length)
            : broadcastEnabled && canBroadcast && broadcastSlots.length > 0
              ? messages.composerBroadcastSendAction(broadcastSlots.length)
              : messages.send
        }
      >
        <ArrowUp size={15} strokeWidth={2.25} />
      </button>
    );

  const speedFooter =
    slots.speed && slots.speed.options.length >= 2 ? (
      <div className="composer-menu-toggle-row">
        <span className="composer-menu-toggle-label">
          <Zap size={12} className={fastActive ? "fast-bolt-active" : ""} />
          <span>{slots.speed.name || "Fast mode"}</span>
        </span>
        <div className="composer-extra-choices">
          {slots.speed.options.map((c) => (
            <button
              key={c.value}
              type="button"
              className={`composer-extra-chip ${
                c.value === slots.speed!.currentValue ? "active" : ""
              }`}
              disabled={remoteContext?.updatingConfigId === slots.speed!.id}
              onClick={() => remoteContext?.onSetConfig?.(slots.speed!.id, c.value)}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>
    ) : undefined;

  const collabFooter =
    slots.collaboration && slots.collaboration.options.length >= 2 ? (
      <div className="composer-menu-toggle-row">
        <span className="composer-menu-toggle-label">
          <span>{slots.collaboration.name || "Collaboration"}</span>
        </span>
        <div className="composer-extra-choices">
          {slots.collaboration.options.map((c) => (
            <button
              key={c.value}
              type="button"
              className={`composer-extra-chip ${
                c.value === slots.collaboration!.currentValue ? "active" : ""
              }`}
              disabled={remoteContext?.updatingConfigId === slots.collaboration!.id}
              onClick={() =>
                remoteContext?.onSetConfig?.(slots.collaboration!.id, c.value)
              }
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>
    ) : undefined;

  const controlsStrip = (
    <div className="composer-toolbar-left">
      {remoteContext ? (
        <>
          {remoteAgentOptions.length > 0 && remoteContext.onSwitchProvider ? (
            <AerospaceSelect
              ariaLabel={agentSelectLabel}
              value={remoteContext.agentId ?? remoteAgentOptions[0].value}
              options={remoteAgentOptions}
              variant="ghost"
              placement="top"
              menuHeader={agentSelectLabel}
              disabled={busy || Boolean(remoteContext.offline)}
              busy={Boolean(remoteContext.switchingProvider)}
              title={
                remoteContext.switchingProvider
                  ? messages.switchingAgent
                  : agentSelectLabel
              }
              onChange={(nextAgent) => remoteContext.onSwitchProvider?.(nextAgent)}
            />
          ) : (
            remoteContext.agentId && (
              <span className="composer-static-agent">
                <ProviderGlyph
                  agentId={remoteContext.agentId}
                  providerKind={
                    remoteContext.agents?.find((a) => a.id === remoteContext.agentId)
                      ?.providerKind
                  }
                  size={13}
                  branded
                />
                <span>{remoteContext.agentId}</span>
              </span>
            )
          )}

          {slots.model && (
            <>
              <span className="composer-micro-dot" aria-hidden="true" />
              <AerospaceSelect
                ariaLabel={messages.modelLabel}
                value={slots.model.currentValue}
                options={slots.model.options.map((c) => ({
                  value: c.value,
                  label: c.name,
                  description: c.description,
                  group: c.group,
                }))}
                variant="ghost"
                placement="top"
                menuHeader={slots.model.name || messages.modelLabel}
                disabled={Boolean(remoteContext.offline)}
                busy={
                  Boolean(remoteContext.switchingProvider) ||
                  remoteContext.updatingConfigId === slots.model.id
                }
                title={slots.model.description || slots.model.name}
                onChange={(val) => remoteContext.onSetConfig?.(slots.model!.id, val)}
              />
            </>
          )}

          {slots.thought && (
            <>
              <span className="composer-micro-dot" aria-hidden="true" />
              <AerospaceSelect
                ariaLabel={messages.reasoningEffortLabel}
                value={slots.thought.currentValue}
                options={slots.thought.options.map((c) => ({
                  value: c.value,
                  label: c.name,
                  description: c.description,
                  group: c.group,
                  icon: (
                    <LunarPhaseGlyph
                      phase={lunarPhaseForChoice(slots.thought!.options, c.value)}
                      size={13}
                    />
                  ),
                }))}
                variant="ghost"
                placement="top"
                icon={<LunarPhaseGlyph phase={thoughtPhase} size={13} />}
                trailingBadge={
                  fastActive ? <Zap size={10.5} className="fast-bolt-active" /> : undefined
                }
                menuHeader={slots.thought.name || messages.reasoningEffortLabel}
                menuFooter={speedFooter}
                disabled={Boolean(remoteContext.offline)}
                busy={
                  Boolean(remoteContext.switchingProvider) ||
                  remoteContext.updatingConfigId === slots.thought.id
                }
                title={slots.thought.description || slots.thought.name}
                onChange={(val) => remoteContext.onSetConfig?.(slots.thought!.id, val)}
              />
            </>
          )}

          {slots.mode && (
            <>
              <span className="composer-micro-dot" aria-hidden="true" />
              <AerospaceSelect
                ariaLabel={messages.executionModeLabel}
                value={slots.mode.currentValue}
                options={(() => {
                  const base = slots.mode!.options.map((c) => ({
                    value: c.value,
                    label: c.name,
                    description: c.description,
                    group: c.group,
                  }));
                  if (!base.some((c) => c.value === BYPASS_PERMISSIONS_MODE_ID)) {
                    base.push({
                      value: BYPASS_PERMISSIONS_MODE_ID,
                      label: locale === "zh" ? "跳过权限审批" : "Bypass Permissions",
                      description:
                        locale === "zh"
                          ? "自动放行全部编辑、命令与工具调用（无需确认）"
                          : "Auto-approve all edits, commands, and tool calls",
                      group: null,
                    });
                  }
                  return base;
                })()}
                variant="ghost"
                placement="top"
                align="right"
                className={
                  slots.mode.currentValue === BYPASS_PERMISSIONS_MODE_ID
                    ? "composer-mode-bypass"
                    : undefined
                }
                icon={<Shield size={11.5} />}
                menuHeader={slots.mode.name || messages.executionModeLabel}
                menuFooter={collabFooter}
                disabled={Boolean(remoteContext.offline)}
                busy={
                  Boolean(remoteContext.switchingProvider) ||
                  remoteContext.updatingConfigId === slots.mode.id
                }
                title={slots.mode.description || slots.mode.name}
                onChange={(val) => remoteContext.onSetConfig?.(slots.mode!.id, val)}
              />
            </>
          )}

          {slots.extras.length > 0 && (
            <ExtraOptionsMenu
              options={slots.extras}
              disabled={
                Boolean(remoteContext.offline) ||
                Boolean(remoteContext.switchingProvider)
              }
              updatingConfigId={remoteContext.updatingConfigId}
              onSetConfig={remoteContext.onSetConfig}
            />
          )}
        </>
      ) : (
        <>
          <AerospaceSelect
            ariaLabel="Provider"
            value={providerId}
            options={providerOptions}
            variant="ghost"
            placement="top"
            disabled={lockSessionConfig || busy}
            onChange={onSelectProvider}
          />

          <span className="composer-micro-dot" aria-hidden="true" />

          <AerospaceSelect
            ariaLabel="Model"
            value={model}
            options={modelOptions}
            variant="ghost"
            placement="top"
            disabled={busy}
            onChange={onSelectModel}
          />

          {!lockSessionConfig && (
            <>
              <span className="composer-micro-dot" aria-hidden="true" />
              <AerospaceSelect
                ariaLabel="Execution Track"
                value={modePreference}
                options={trackOptions}
                variant="ghost"
                placement="top"
                disabled={busy}
                onChange={(val) => onSelectMode(val as ModePreference)}
              />
            </>
          )}

          {providerId === "gemini" && (
            <>
              <span className="composer-micro-dot" aria-hidden="true" />
              <button
                type="button"
                className={`composer-ghost-toggle ${enableGoogleSearch ? "active" : ""}`}
                onClick={onToggleGoogleSearch}
                disabled={busy}
                title={messages.googleSearch}
              >
                <Globe size={12.5} />
                <span>{messages.googleSearch}</span>
              </button>
            </>
          )}
        </>
      )}
    </div>
  );

  const nonQuoteAttachments = useMemo(
    () => attachments.filter((a) => a.kind !== "quote"),
    [attachments],
  );
  const quoteAttachments = useMemo(
    () => attachments.filter((a) => a.kind === "quote"),
    [attachments],
  );

  const modePillsAndAttachments = (
    <>
      {shellMode !== null && (
        <div className="composer-mode-strip">
          <button
            type="button"
            className={`composer-shell-pill ${isRemoteShell ? "remote" : isLocalOnlyShell ? "private" : "shared"}`}
            title={isLocalOnlyShell ? messages.shellToggleToShared : messages.shellToggleToPrivate}
            onClick={() => {
              clearShellCompletion();
              setShellMode((m) => (m === "localOnly" ? "agentAware" : "localOnly"));
              activeRef.current?.focus();
            }}
          >
            {isRemoteShell ? (
              <Satellite size={12.5} />
            ) : isLocalOnlyShell ? (
              <EyeOff size={12.5} />
            ) : (
              <Terminal size={12.5} />
            )}
            <span className="composer-shell-pill-label">
              {isLocalOnlyShell ? messages.shellPrivatePill : messages.shellSharedPill}
            </span>
            <span className="composer-shell-pill-sub">{remoteShellSub}</span>
          </button>
          <button
            type="button"
            className="composer-mode-exit-btn"
            title={messages.shellExitTooltip}
            aria-label={messages.shellExitTooltip}
            onClick={() => {
              setShellMode(null);
              setShellSpans([]);
              clearShellCompletion();
              activeRef.current?.focus();
            }}
          >
            <X size={12} />
          </button>
        </div>
      )}

      {shellMode === null && workflowMode !== null && (
        <div className="composer-mode-strip">
          <div className="composer-workflow-pill">
            <WorkflowModeIcon id={workflowMode.id} />
            <span className="composer-workflow-pill-label">{workflowMode.label}</span>
            <span className="composer-workflow-pill-sub">{workflowMode.subtitle}</span>
            <button
              type="button"
              className="composer-workflow-exit-btn"
              aria-label={`Exit ${workflowMode.label}`}
              onClick={() => {
                setWorkflowMode(null);
                activeRef.current?.focus();
              }}
            >
              <X size={11.5} />
            </button>
          </div>
        </div>
      )}

      {isMultiTargetPanelOpen && (
        <div
          className={`composer-broadcast-strip ${forkContext ? "is-fork-context" : ""}`}
          data-testid={forkContext ? "composer-fork-strip" : "composer-broadcast-strip"}
        >
          {forkContext && (
            <div className="composer-fork-header-row" data-testid="composer-fork-context-banner">
              <span className="composer-fork-badge">
                <GitBranch size={11.5} />
                <span>{messages.composerForkStripTitle(forkContext.turnIndex)}</span>
              </span>
              {forkContext.snippet && (
                <span className="composer-fork-snippet" title={forkContext.snippet}>
                  · {forkContext.snippet}
                </span>
              )}
              <button
                type="button"
                className="composer-mode-exit-btn"
                title={messages.composerForkDismissTooltip}
                aria-label={messages.composerForkDismissTooltip}
                onClick={() => remoteContext?.onDismissForkContext?.()}
              >
                <X size={12} />
              </button>
            </div>
          )}

          <div className="composer-broadcast-row">
            <span className="composer-broadcast-label">
              {!forkContext && <GitBranch size={11.5} />}
              <span>{messages.composerBroadcastTargetsLabel}</span>
              <span className="composer-broadcast-meta mono">
                {messages.composerBroadcastTargetsCount(broadcastSlots.length)} ·{" "}
                {messages.composerBroadcastMaxTargetsHint}
              </span>
            </span>
            {!forkContext && (
              <button
                type="button"
                className="composer-mode-exit-btn"
                style={{ marginLeft: "auto" }}
                aria-label={messages.cancel}
                onClick={() => setBroadcastEnabled(false)}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <BroadcastSlotPicker
            agents={availableBroadcastAgents}
            slots={broadcastSlots}
            onChangeSlots={handleChangeBroadcastSlots}
            disabled={Boolean(remoteContext?.offline)}
            messages={messages}
          />

          <div className="composer-broadcast-row composer-broadcast-policy-row">
            <span className="composer-broadcast-label">
              {messages.composerBroadcastPolicyLabel}
            </span>
            <div
              className="composer-broadcast-segmented"
              role="group"
              aria-label={messages.composerBroadcastPolicyLabel}
            >
              {(
                [
                  { id: "direct", label: messages.composerBroadcastPolicyDirect },
                  { id: "manual", label: messages.composerBroadcastPolicyManual },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`composer-broadcast-seg-btn ${broadcastReturnPolicy === opt.id ? "active" : ""}`}
                  aria-pressed={broadcastReturnPolicy === opt.id}
                  onClick={() => {
                    broadcastPolicyTouchedRef.current = true;
                    setBroadcastReturnPolicy(opt.id);
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="composer-broadcast-hint">
            {broadcastReturnPolicy === "direct"
              ? messages.composerBroadcastHintDirect
              : messages.composerBroadcastHintManual}
          </div>
        </div>
      )}

      {shellMode === null && nonQuoteAttachments.length > 0 && (
        <ComposerAttachmentStrip
          attachments={nonQuoteAttachments}
          messages={messages}
          onRemove={handleRemoveAttachment}
          onRetryAttachment={handleRetryAttachment}
          onClickAttachment={
            remoteContext?.onPreviewFile
              ? (att) => {
                  const targetPath = att.path || att.relativePath;
                  if (targetPath && (att.kind === "file" || att.kind === "image")) {
                    remoteContext.onPreviewFile?.(targetPath);
                  }
                }
              : undefined
          }
        />
      )}

      {shellMode === null && quoteAttachments.length > 0 && (
        <ComposerQuoteCommentList
          quotes={quoteAttachments}
          messages={messages}
          autoFocusQuoteId={latestAddedQuoteId}
          onCommentChanged={handleUpdateQuoteComment}
          onRemove={handleRemoveAttachment}
          onJumpToQuote={onJumpToQuote}
          onSubmit={() => handleDispatchSubmit()}
        />
      )}
    </>
  );

  const activePopover = hasShellCompletion && shellCompletion ? (
    <ShellCompletionPopover
      items={shellCompletion.items}
      prefix={shellCompletion.prefix}
      selectedIndex={shellCompIdx}
      messages={messages}
      onHover={setShellCompIdx}
      onSelect={(item) => applyShellCompletionItem(shellCompletion, item)}
    />
  ) : hasSlashPopover ? (
    <SlashCommandPopover
      catalog={slashCatalog}
      selectedIndex={slashSelectedIdx}
      agentId={activeAgentId}
      agentName={activeAgentName}
      messages={messages}
      onHover={setSlashSelectedIdx}
      onSelect={handleSelectSlashEntry}
    />
  ) : hasMentionPopover && activeMention ? (
    <MentionPickerPopover
      query={activeMention.query}
      sessions={mentionSessions}
      files={mentionFiles}
      loading={mentionScanning}
      selectedIndex={mentionSelectedIdx}
      messages={messages}
      onHover={setMentionSelectedIdx}
      onSelectSession={handleSelectMentionSession}
      onSelectFile={(item) => handleSelectMentionFile(item, false)}
    />
  ) : null;

  const hasHighlightLayer = shellMode !== null && shellSegments.length > 0 && shellSpans.length > 0;

  const textareaElement = (
    <div className={`composer-input-row ${shellMode !== null ? "shell-active" : ""}`}>
      {shellMode !== null && (
        <span
          className={`composer-shell-prefix ${isRemoteShell ? "remote" : isLocalOnlyShell ? "private" : "shared"}`}
          aria-hidden="true"
        >
          {isLocalOnlyShell ? "!! $" : "! $"}
        </span>
      )}
      <div className="composer-input-stack">
        {hasHighlightLayer && (
          <div className={`composer-shell-highlight ${heroMode ? "hero" : "docked"}`} aria-hidden="true">
            {shellSegments.map((seg, idx) => (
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
        )}
        <textarea
          ref={activeRef}
          className={`composer-textarea ${heroMode ? "hero" : "docked"} ${
            shellMode !== null ? "shell-mono" : ""
          } ${hasHighlightLayer ? "has-shell-highlight" : ""}`}
          placeholder={placeholder}
          value={value}
          onChange={(e) => handleTextChange(e.target.value, e.target.selectionStart ?? e.target.value.length)}
          onSelect={(e) => handleCursorSelectionChange(e.currentTarget)}
          onClick={(e) => handleCursorSelectionChange(e.currentTarget)}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
          rows={heroMode ? 3 : 1}
          disabled={Boolean(remoteContext?.offline)}
          aria-label={placeholder}
        />
      </div>
    </div>
  );

  const isRemoteUplinkCard =
    shellMode === null && Boolean(remoteTheme ?? remoteContext);
  const shellCardClass =
    shellMode !== null
      ? `shell-mode ${isRemoteShell ? "shell-remote" : isLocalOnlyShell ? "shell-private" : "shell-shared"}`
      : workflowMode !== null
        ? "workflow-mode"
        : isRemoteUplinkCard
          ? "remote-uplink"
          : "";

  const activeModelDisplayLabel = useMemo(() => {
    if (remoteContext) {
      if (slots.model?.currentValue) {
        return (
          slots.model.options.find((c) => c.value === slots.model!.currentValue)?.name ||
          slots.model.currentValue
        );
      }
      return null;
    }
    return model || null;
  }, [model, remoteContext, slots.model]);

  const attachFilesButton =
    shellMode === null && remoteContext?.onUploadFile ? (
      <button
        type="button"
        className="composer-ghost-icon-btn composer-attach-btn"
        disabled={Boolean(remoteContext.offline)}
        title={messages.attachFilesTooltip}
        aria-label={messages.attachFilesAction}
        onClick={openFilePicker}
      >
        <Paperclip size={13.5} />
      </button>
    ) : null;

  const hiddenFileInput = remoteContext?.onUploadFile ? (
    <input
      ref={fileInputRef}
      type="file"
      multiple
      className="composer-file-input-hidden"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        if (e.target.files && e.target.files.length > 0) {
          enqueueLocalFiles(e.target.files);
        }
        e.target.value = "";
      }}
    />
  ) : null;

  const dropOverlay = isDraggingFiles ? (
    <div className="composer-drop-overlay" aria-live="polite">
      <Upload size={16} />
      <div className="composer-drop-overlay-text">
        <span className="composer-drop-overlay-title">{messages.dropFilesOverlayTitle}</span>
        <span className="composer-drop-overlay-sub">{messages.dropFilesOverlaySubtitle}</span>
      </div>
    </div>
  ) : null;

  const focusExpandButton =
    shellMode === null ? (
      <button
        type="button"
        className="composer-ghost-icon-btn composer-focus-expand-btn"
        disabled={Boolean(remoteContext?.offline)}
        title={messages.focusModeTooltip}
        aria-label={messages.focusModeOpen}
        onClick={() => setFocusModalOpen(true)}
      >
        <Maximize2 size={13} />
      </button>
    ) : null;

  const queuedPrompts = (remoteContext?.queuedPrompts ?? []).filter(
    (item) => !item.isChildCompletionNotification,
  );
  const isQueuePaused = Boolean(remoteContext?.isQueuePaused);
  const steerPhase = remoteContext?.steerPhase ?? "idle";
  const steerBuffer = remoteContext?.steerBuffer ?? [];
  const runningBackgroundTasks = (remoteContext?.backgroundTasks ?? []).filter(
    (t) => t.status === "running",
  );

  const backgroundTasksStrip =
    !heroMode && runningBackgroundTasks.length > 0 ? (
      <div className="composer-bg-tasks-strip" data-testid="background-tasks-strip">
        {runningBackgroundTasks.map((task) => (
          <span key={task.id} className="composer-bg-task-chip" title={task.title}>
            <Clock size={11} />
            <span className="composer-bg-task-kind">
              {messages.backgroundTaskRunningLabel}
            </span>
            <span className="composer-bg-task-title">{task.title}</span>
          </span>
        ))}
      </div>
    ) : null;

  const steerBufferStrip =
    !heroMode && (steerPhase !== "idle" || steerBuffer.length > 0) ? (
      <div
        className={`composer-steer-strip ${
          steerPhase === "awaiting_tool_boundary" ? "is-awaiting" : "is-cancelling"
        }`}
        data-testid="steer-buffer-strip"
      >
        <div className="composer-steer-main">
          <CornerDownLeft size={12.5} />
          <span className="composer-steer-status">
            {steerPhase === "awaiting_tool_boundary"
              ? messages.steerAwaitingToolBoundary
              : messages.steerCancelling}
          </span>
          {steerBuffer[0]?.text && (
            <span className="composer-steer-preview" title={steerBuffer[0].text}>
              {steerBuffer[0].text}
            </span>
          )}
          {steerBuffer.length > 1 && (
            <span className="composer-queue-badge">+{steerBuffer.length - 1}</span>
          )}
        </div>
        {steerPhase === "awaiting_tool_boundary" &&
          remoteContext?.onForceInterruptSteer && (
            <button
              type="button"
              className="composer-steer-force-btn"
              disabled={Boolean(remoteContext.offline)}
              onClick={() => remoteContext.onForceInterruptSteer?.()}
            >
              <CornerDownLeft size={11} />
              <span>{messages.steerForceInterruptNow}</span>
            </button>
          )}
      </div>
    ) : null;

  const queueStrip =
    !heroMode && queuedPrompts.length > 0 ? (
      <div className="composer-queue-strip">
        <div className="composer-queue-header">
          <button
            type="button"
            className="composer-queue-toggle"
            aria-expanded={!queueCollapsed}
            onClick={() => setQueueCollapsed((prev) => !prev)}
          >
            {queueCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            <span className="composer-queue-title">
              {messages.queueHeaderCount(queuedPrompts.length)}
            </span>
            <span className={`composer-queue-hint ${isQueuePaused ? "is-paused" : ""}`}>
              {isQueuePaused ? messages.queuePausedLabel : messages.queueAutoSendHint}
            </span>
          </button>

          {remoteContext?.onControlQueue && (
            <div className="composer-queue-header-actions">
              <button
                type="button"
                className="composer-queue-ctrl-btn"
                disabled={Boolean(remoteContext.offline)}
                onClick={() =>
                  remoteContext.onControlQueue?.(isQueuePaused ? "resume" : "pause")
                }
              >
                {isQueuePaused ? <Play size={11} /> : <Pause size={11} />}
                <span>
                  {isQueuePaused ? messages.queueResumeAction : messages.queuePauseAction}
                </span>
              </button>
              <button
                type="button"
                className="composer-queue-ctrl-btn danger"
                disabled={Boolean(remoteContext.offline)}
                onClick={() => remoteContext.onControlQueue?.("clear")}
              >
                <span>{messages.queueClearAction}</span>
              </button>
            </div>
          )}
        </div>

        {!queueCollapsed && (
          <div className="composer-queue-items">
            {queuedPrompts.map((item, idx) => (
              <div key={item.id} className="composer-queue-item">
                <span className="composer-queue-index">{idx + 1}</span>
                <span className="composer-queue-text" title={item.text}>
                  {item.workflowModeName ? `/${item.workflowModeName} ` : ""}
                  {item.text}
                </span>
                {item.configOverrides?.model && (
                  <span className="composer-queue-badge model">
                    {item.configOverrides.model}
                  </span>
                )}
                {item.attachments && item.attachments.length > 0 && (
                  <span className="composer-queue-badge">
                    <Paperclip size={10} />
                    {item.attachments.length}
                  </span>
                )}
                {remoteContext?.onControlQueue && (
                  <div className="composer-queue-item-actions">
                    <button
                      type="button"
                      className="composer-queue-icon-btn remove"
                      disabled={Boolean(remoteContext.offline)}
                      title={messages.queueRemoveTooltip}
                      aria-label={messages.queueRemoveTooltip}
                      onClick={() =>
                        remoteContext.onControlQueue?.("remove", { itemId: item.id })
                      }
                    >
                      <X size={11.5} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    ) : null;

  const focusModal = (
    <ComposerFocusModal
      open={focusModalOpen}
      value={value}
      onChange={onChange}
      onClose={() => {
        setFocusModalOpen(false);
        window.requestAnimationFrame(() => activeRef.current?.focus());
      }}
      onSubmit={() => handleDispatchSubmit()}
      onSteer={canDispatchWhileBusy ? () => handleDispatchSubmit("steer") : undefined}
      onStop={onStop}
      onPaste={handlePaste}
      busy={busy}
      canDispatchWhileBusy={canDispatchWhileBusy}
      disabledSend={isDisabledSend}
      agentId={activeAgentId}
      agentName={activeAgentName}
      modelLabel={activeModelDisplayLabel}
      remoteNodeName={remoteContext?.nodeName ?? null}
      workflowMode={workflowMode}
      onClearWorkflowMode={() => setWorkflowMode(null)}
      attachments={attachments}
      onRemoveAttachment={handleRemoveAttachment}
      onUpdateQuoteComment={handleUpdateQuoteComment}
      onJumpToQuote={onJumpToQuote}
      onRetryAttachment={handleRetryAttachment}
      onPickFiles={openFilePicker}
      canPickFiles={canUploadFiles}
      onClickAttachment={
        remoteContext?.onPreviewFile
          ? (att) => {
              const targetPath = att.path || att.relativePath;
              if (targetPath && (att.kind === "file" || att.kind === "image")) {
                remoteContext.onPreviewFile?.(targetPath);
              }
            }
          : undefined
      }
      messages={messages}
    />
  );

  const broadcastToggleButton =
    remoteContext && canBroadcast ? (
      <button
        type="button"
        data-testid="composer-broadcast-toggle"
        className={`composer-ghost-toggle composer-broadcast-toggle-btn ${
          isMultiTargetPanelOpen ? "active" : ""
        }`}
        disabled={Boolean(remoteContext.offline)}
        aria-label={messages.composerBroadcastTooltip}
        title={messages.composerBroadcastTooltip}
        onClick={toggleBroadcastMode}
      >
        <GitBranch size={12.5} />
        <span className="composer-broadcast-toggle-label">
          {messages.composerBroadcastToggle}
        </span>
        {isMultiTargetPanelOpen && broadcastSlots.length > 0 && (
          <span className="composer-broadcast-toggle-count">
            {broadcastSlots.length}
          </span>
        )}
      </button>
    ) : null;

  if (heroMode) {
    return (
      <div className="composer-anchor">
        {hiddenFileInput}
        {activePopover}
        <div
          className={`composer-card hero ${shellCardClass} ${busy ? "is-busy" : ""} ${
            isDraggingFiles ? "is-drag-over" : ""
          }`}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {dropOverlay}
          {modePillsAndAttachments}
          <div className="composer-hero-input-wrap">{textareaElement}</div>
          <div className="composer-toolbar hero">
            {controlsStrip}
            <div className="composer-toolbar-right">
              {broadcastToggleButton}
              {attachFilesButton}
              {focusExpandButton}
              {actionButton}
            </div>
          </div>
        </div>
        {focusModal}
      </div>
    );
  }

  return (
    <div className="composer-anchor">
      {hiddenFileInput}
      {activePopover}
      {backgroundTasksStrip}
      {steerBufferStrip}
      {queueStrip}
      <div
        className={`composer-card docked ${shellCardClass} ${busy ? "is-busy" : ""} ${
          canDispatchWhileBusy ? "can-busy-dispatch" : ""
        } ${isDraggingFiles ? "is-drag-over" : ""}`}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {dropOverlay}
        {modePillsAndAttachments}
        <div className="composer-docked-row">
          {textareaElement}
          {actionButton}
        </div>
        <div className="composer-toolbar docked">
          {controlsStrip}
          <div className="composer-toolbar-right">
            {broadcastToggleButton}
            {attachFilesButton}
            {focusExpandButton}
          </div>
        </div>
      </div>
      {focusModal}
    </div>
  );
}
