import type { RefObject } from "react";

import type {
  BackgroundTaskRecord,
  BranchReturnPolicy,
  BranchTargetSpec,
  BroadcastTargetSlot,
  ComposerAttachment,
  ComposerWorkflowModeId,
  HubNodeAgent,
  ModePreference,
  NodeFileTransferResultFile,
  PromptDispatchMode,
  PromptQueueControlAction,
  QueuedPromptItem,
  RemoteCommandSummary,
  RemoteConfigOption,
  RemoteSkillSummary,
  ShellCompletionItem,
  ShellCompletionResult,
  ShellHighlightResult,
  SteerPhase,
  UiBranchReturnPolicy,
} from "../api/types";
import type { Locale, Messages } from "../i18n/messages";
import type { UniversalCommandActionId } from "./composerCatalog";
import type { SessionReferenceOption } from "./ComposerOverlays";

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
  onCancelBackgroundTask?: (taskId: string) => void;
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
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  locale?: Locale;
  messages: Messages;
}

export const FAST_SPEED_ENABLED_VALUES = new Set<string>(["on", "true", "fast", "enabled"]);

export function isFastSpeedEnabled(opt: RemoteConfigOption | null): boolean {
  if (!opt) return false;
  return FAST_SPEED_ENABLED_VALUES.has(opt.currentValue.toLowerCase().trim());
}
