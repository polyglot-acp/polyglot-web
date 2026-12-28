export interface CapabilityPolicy {
  allowedProviders?: string[];
  allowedModels?: string[];
  allowShell: boolean;
  allowFileWrite: boolean;
  allowNetwork: boolean;
  allowComputerUse: boolean;
  monthlyBudgetCents: number;
}

export interface HealthResponse {
  ok: boolean;
  service: string;
  version: string;
  protocolVersion: number;
  onlineNodes: number;
  storageDriver?: string;
  vaultConfigured?: boolean;
  workerLauncher?: {
    enabled: boolean;
    activeWorkers: number;
  };
  directLLM?: {
    providers: string[];
    defaultGeminiModel: string;
    persistent?: boolean;
  };
}

export interface WSTicketResponse {
  ok: boolean;
  ticket: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface RoleRecord {
  id: string;
  name: string;
  baseTier: "SA" | "A" | "M";
  isPreset: boolean;
  createdByUserId?: string;
  permissions: string[];
  capabilityPolicy: CapabilityPolicy;
  createdAt: string;
  updatedAt: string;
}

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  roleId: string;
  disabledAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceView {
  id: string;
  userId?: string;
  name: string;
  role: string;
  createdAt: string;
  lastSeenAt?: string | null;
  revokedAt?: string | null;
}

export interface ProfileRecord {
  id: string;
  userId: string;
  name: string;
  isDefault: boolean;
  capabilityPolicy: CapabilityPolicy;
  createdAt: string;
  updatedAt: string;
}

export interface CredentialBindingView {
  id: string;
  profileId: string;
  providerId: string;
  mode: "remote_node" | "oauth_home" | "api_key";
  keyVersion: number;
  hasSecret: boolean;
  meta?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface MeResponse {
  ok: boolean;
  device: DeviceView;
  user: UserRecord;
  role: RoleRecord;
  profiles?: ProfileRecord[];
  storageDriver?: string;
  vaultConfigured: boolean;
}

export interface HubNodeAgent {
  id: string;
  name: string;
  providerKind?: string;
  installed?: boolean;
  version?: string | null;
  authStatus?: string;
  tierLabel?: string | null;
  configOptions?: RemoteConfigOption[];
  modelConfigOptions?: Record<string, RemoteConfigOption[]>;
  availableCommands?: RemoteCommandSummary[];
  supportsNativeSteer?: boolean;
}

export interface HubNodeWorktree {
  path: string;
  kind?: string;
  branch?: string | null;
  displayLabel?: string;
  exists?: boolean;
  sessionCount?: number;
}

export interface HubNodeProject {
  id?: string;
  name?: string | null;
  displayName?: string;
  rootPath?: string;
  path?: string;
  isGitRepo?: boolean;
  pinned?: boolean;
  workspaces?: HubNodeWorktree[];
}

export interface RemoteSessionHeader {
  id: string;
  nodeId?: string;
  title?: string;
  customTitle?: string | null;
  projectId?: string | null;
  workspacePath?: string;
  worktreeBranch?: string | null;
  hasWorkspace?: boolean;
  agentId?: string;
  pinned?: boolean;
  status?: string;
  activityState?: string;
  isActive?: boolean;
  entryCount?: number;
  queuedPromptCount?: number;
  hasPendingPermission?: boolean;
  hasPendingQuestion?: boolean;
  currentModelId?: string | null;
  mainlineEpoch?: number;
  activeBranchCount?: number;
  currentModelLabel?: string | null;
  currentModeId?: string | null;
  currentThoughtLevelLabel?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface HubNodeCapabilities {
  supportsWorktrees?: boolean;
  supportsLocalShell?: boolean;
  supportsCrossSession?: boolean;
  supportsFtsSearch?: boolean;
  knowledgeAuthority?: boolean;
  maxConcurrentSessions?: number;
}

export interface HubNodeInfo {
  nodeId: string;
  deviceId?: string;
  name: string;
  kind?: string;
  role?: string;
  capabilities?: HubNodeCapabilities;
  platform?: string;
  arch?: string;
  appVersion?: string;
  online?: boolean;
  status?: string;
  lastSeenAt?: string;
  activeWorkspacePath?: string | null;
  activeSessionId?: string | null;
  activeSessionCount?: number;
  totalSessionCount?: number;
  hasMoreSessions?: boolean;
  runningSessionCount?: number;
  pendingApprovalCount?: number;
  agents?: HubNodeAgent[];
  projects?: HubNodeProject[];
  sessions?: RemoteSessionHeader[];
}

// ============================================================================
// Hub Protocol v1 Wire Envelopes & Canonical Transcript Entries
// Aligned with polyglot-acpd/spec/hub-protocol-v1.schema.json & polyglot-server
// ============================================================================

export interface HubEnvelope<TPayload = Record<string, unknown>> {
  version: number;
  id: string;
  type: string;
  timestamp: string;
  nodeId?: string;
  correlationId?: string;
  payload: TPayload;
}

export interface PromptAttachmentSummary {
  kind: string;
  displayName: string;
  path?: string | null;
  sizeLabel?: string | null;
  sourceEntryId?: string | null;
  turnIndex?: number | null;
  endTurnIndex?: number | null;
  quotedText?: string | null;
  comment?: string | null;
}

export interface ToolCallLocation {
  path: string;
  line?: number | null;
}

export type ToolCallContent =
  | {
      type: "content";
      content: Record<string, unknown>;
    }
  | {
      type: "diff";
      path: string;
      oldText?: string | null;
      newText: string;
    }
  | {
      type: "terminal";
      terminalId: string;
      command?: string | null;
      output?: string | null;
      exitCode?: number | null;
    };

export type BranchReturnPolicy = "direct" | "manual" | "agent_decided";
export type UiBranchReturnPolicy = "direct" | "manual";
export type BranchLandedBy = "user" | "agent" | "auto";
export type BranchTurnStatus = "idle" | "running" | "error";
export type SessionSearchScope = "mainline" | "branch" | "all_active";

export const MAX_BROADCAST_TARGETS = 10;

export interface BroadcastTargetSlot {
  agentId: string;
  modelId?: string;
  modelName?: string;
  thoughtLevel?: string;
}

export interface SideBranchRecord {
  branchId: string;
  anchorEntryId: string;
  agentProfileId: string;
  status: "active" | "landed" | "detached";
  mainlineEpoch: number;
  title?: string | null;
  worktreePath?: string | null;
  summaryEntryId?: string | null;
  mergeGroupId?: string | null;
  detachedAtEpoch?: number | null;
  pinned?: boolean;
  tags?: string[];
  returnPolicy?: BranchReturnPolicy;
  landedBy?: BranchLandedBy;
  turnStatus?: BranchTurnStatus;
  suppressedQuestionsCount?: number;
  hasUnlandedUpdates?: boolean;
  createdAt: string;
  updatedAt?: string | null;
}

export interface BranchHandleRecord {
  branchId: string;
  agentProfileId: string;
  mainlineEpoch: number;
  acpSessionId: string;
  syncedEntryCount: number;
  syncedUpToEntryId?: string | null;
  status: "active" | "invalidated" | "disposed";
}

export interface BranchTargetSpec {
  agentProfileId: string;
  title?: string | null;
  worktreePath?: string | null;
  bypassPermissions?: boolean;
  configOverrides?: Record<string, string>;
}

export interface SideBranchSummaryIndex {
  branchId: string;
  agentProfileId: string;
  status: "active" | "landed" | "detached";
  anchorEntryId: string;
  summaryEntryId?: string | null;
  summaryPreview?: string | null;
  title?: string | null;
  turnStatus?: BranchTurnStatus;
  messageCount?: number;
}

export interface BranchBroadcastRequest {
  nodeId?: string;
  sessionId: string;
  prompt: string;
  targets: BranchTargetSpec[];
  anchorEntryId?: string | null;
  autoLand?: boolean;
  returnPolicy?: BranchReturnPolicy;
  maxRounds?: number;
  fanoutDepth?: number;
  blocks?: Record<string, unknown>[];
  attachments?: PromptAttachmentSummary[];
}

export interface BranchBroadcastResult {
  sessionId: string;
  anchorEntryId: string;
  mainlineEpoch: number;
  branches: SideBranchRecord[];
}

export interface BranchForkRequest {
  nodeId?: string;
  sessionId: string;
  anchorEntryId: string;
  agentProfileId: string;
  prompt?: string | null;
  title?: string | null;
  worktreePath?: string | null;
  bypassPermissions?: boolean;
  autoLand?: boolean;
  returnPolicy?: BranchReturnPolicy;
  configOverrides?: Record<string, string>;
  systemPrompt?: string | null;
}

export interface BranchSendRequest {
  nodeId?: string;
  sessionId: string;
  branchId: string;
  prompt: string;
  blocks?: Record<string, unknown>[];
  attachments?: PromptAttachmentSummary[];
}

export interface BranchLandRequest {
  nodeId?: string;
  sessionId: string;
  branchId: string;
  summaryText?: string | null;
  switchAdopted?: boolean;
  directInsertMaxChars?: number;
  disposeUpstream?: boolean;
  landedBy?: BranchLandedBy;
  mergeGroupId?: string | null;
  skipSummarization?: boolean;
}

export interface BranchLandResult {
  sessionId: string;
  branchId: string;
  summaryEntryId: string;
  directInserted: boolean;
  disposedUpstream: boolean;
  disposalDeferred?: boolean;
  mainlineEpoch?: number;
  replacedExisting?: boolean;
  mergeGroupId?: string | null;
  summarized?: boolean;
}

export interface BranchLandBatchRequest {
  nodeId?: string;
  sessionId: string;
  branchIds: string[];
  switchAdopted?: boolean;
  summaryTexts?: Record<string, string>;
  directInsertMaxChars?: number;
  disposeUpstream?: boolean;
  landedBy?: BranchLandedBy;
  mergeGroupId?: string | null;
  skipSummarization?: boolean;
}

export interface BranchLandBatchItemResult {
  branchId: string;
  summaryEntryId: string;
  directInserted: boolean;
  disposedUpstream: boolean;
  disposalDeferred?: boolean;
  replacedExisting?: boolean;
  mergeGroupId?: string | null;
  summarized?: boolean;
}

export interface BranchLandBatchResult {
  sessionId: string;
  mainlineEpoch?: number;
  mergeGroupId?: string | null;
  items: BranchLandBatchItemResult[];
}

export interface BranchCancelRequest {
  nodeId?: string;
  sessionId: string;
  branchId: string;
}

export interface BranchPruneRequest {
  nodeId?: string;
  sessionId: string;
  branchId: string;
  reason?: string;
}

export interface BranchRestoreRequest {
  nodeId?: string;
  sessionId: string;
  branchId: string;
}

export interface BranchUpdateRequest {
  nodeId?: string;
  sessionId: string;
  branchId: string;
  title?: string;
  pinned?: boolean;
  tags?: string[];
}

export interface BranchPeekRequest {
  nodeId?: string;
  sessionId: string;
  branchId?: string | null;
  includeSiblingSummaries?: boolean;
  sinceEntryId?: string | null;
  maxEntries?: number;
}

export interface BranchPeekResult {
  sessionId: string;
  mainlineEpoch: number;
  mainlineDelta: TranscriptEntry[];
  siblingSummaries: SideBranchSummaryIndex[];
}

export interface BranchDisposeRequest {
  nodeId?: string;
  sessionId: string;
  branchId: string;
  agentProfileId?: string;
  reason?: string;
}

export interface BranchDisposedPayload {
  nodeId?: string;
  sessionId: string;
  branchId: string;
  agentProfileId?: string;
  acpSessionId?: string | null;
  reason?: string;
  closedUpstream?: boolean;
  deleteOutcome?: string | null;
}

export interface MainlineResetRequest {
  nodeId?: string;
  sessionId: string;
  anchorEntryId: string;
  reason?: string;
  includeAnchor?: boolean;
}

export interface MainlineResetResult {
  sessionId: string;
  anchorEntryId: string;
  previousEpoch: number;
  mainlineEpoch: number;
  detachedEntryIds: string[];
  detachedBranchIds: string[];
  unlandedBranchIds?: string[];
  invalidatedHandleKeys: string[];
  noOp?: boolean;
}

export interface MainlineUndoResetRequest {
  nodeId?: string;
  sessionId: string;
}

export interface UserPromptEntry {
  type: "user_prompt";
  id: string;
  timestamp?: string;
  text: string;
  attachments?: PromptAttachmentSummary[];
  invokedSkillLabel?: string | null;
  compatNotice?: string | null;
  isSteered?: boolean;
  sourceSessionId?: string | null;
  sourceSessionTitle?: string | null;
  delegationDepth?: number | null;
  branchId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
}

export interface AssistantMessageEntry {
  type: "assistant_message";
  id: string;
  timestamp?: string;
  text: string;
  isStreaming?: boolean;
  messageId?: string | null;
  agentId?: string | null;
  modelId?: string | null;
  modelLabel?: string | null;
  turnUsage?: TurnUsage | null;
  turnDurationMs?: number | null;
  branchId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
  summaryOfBranchId?: string | null;
  mergeGroupId?: string | null;
  landedBy?: BranchLandedBy;
  /**
   * Self-contained immutable snapshot of executed `thought` and `tool_call`
   * entries carried from the originating side branch at land time (ADR 0003 §2.3).
   */
  landedTrace?: Array<ThoughtEntry | ToolCallEntry>;
}

export interface ThoughtEntry {
  type: "thought";
  id: string;
  timestamp?: string;
  text: string;
  startedAt?: string;
  completedAt?: string | null;
  agentId?: string | null;
  modelId?: string | null;
  modelLabel?: string | null;
  branchId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
}

export interface ToolCallEntry {
  type: "tool_call";
  id: string;
  timestamp?: string;
  toolCallId: string;
  title: string;
  kind?: string | null;
  status: "pending" | "in_progress" | "completed" | "failed" | string;
  locations?: ToolCallLocation[];
  content?: ToolCallContent[];
  rawInput?: unknown;
  rawOutput?: unknown;
  output?: string;
  diffFiles?: string[];
  agentId?: string | null;
  branchId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
}

export interface LocalShellEntry {
  type: "local_shell";
  id: string;
  timestamp?: string;
  command: string;
  workingDirectory?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  isRunning?: boolean;
  sharedWithAgent?: boolean;
  durationMs?: number | null;
  branchId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
}

export interface ProviderHandoffEntry {
  type: "provider_handoff";
  id: string;
  timestamp?: string;
  fromAgentId: string;
  toAgentId: string;
  toAgentName: string;
  toModelLabel?: string | null;
  summaryNote?: string | null;
  branchId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
}

export type ChildCompletionStatus = "completed" | "failed" | "cancelled";

export interface ChildCompletionEntry {
  type: "child_completion";
  id: string;
  timestamp?: string;
  childSessionId: string;
  childTitle?: string | null;
  sourceNodeId: string;
  status: ChildCompletionStatus;
  summary?: string | null;
  error?: string | null;
  branchId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
}

export interface OrchestrationChildCompletedEvent {
  parentNodeId?: string | null;
  parentSessionId: string;
  childSessionId: string;
  childTitle?: string | null;
  sourceNodeId: string;
  sourceSessionId?: string;
  status: ChildCompletionStatus;
  summary?: string;
  completedAt: string;
  notifyParentOnComplete?: boolean;
}

export type TranscriptEntry =
  | UserPromptEntry
  | AssistantMessageEntry
  | ThoughtEntry
  | ToolCallEntry
  | LocalShellEntry
  | ProviderHandoffEntry
  | ChildCompletionEntry;

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface RemoteQuestionOption {
  optionId?: string;
  value?: string;
  label?: string;
  name?: string;
  description?: string | null;
  isRecommended?: boolean;
}

export interface RemoteQuestionItem {
  id: string;
  question: string;
  header?: string | null;
  options?: RemoteQuestionOption[];
  isMultiSelect?: boolean;
  allowOther?: boolean;
}

export interface RemoteApprovalRequest {
  approvalId: string;
  nodeId?: string;
  sessionId: string;
  branchId?: string | null;
  kind: "permission" | "question" | "cross_session_dispatch" | string;
  receivedAt?: string;
  expiresAt?: string | null;
  permission?: {
    toolCallId?: string | null;
    toolName?: string | null;
    title?: string | null;
    kind?: string | null;
    commandPreview?: string | null;
    toolCall?: Record<string, unknown>;
    options?: PermissionOption[];
  };
  question?: {
    id?: string;
    mode?: string;
    title?: string;
    prompt?: string;
    message?: string | null;
    url?: string | null;
    options?: RemoteQuestionOption[];
    questions?: RemoteQuestionItem[];
  };
  crossSessionDispatch?: {
    id: string;
    callerSessionTitle?: string | null;
    targetSessionTitle: string;
    prompt: string;
    delegationDepth?: number;
    maxDelegationDepth?: number;
  };
}

export type ApprovalOutcome =
  | { kind: "permission_selected"; optionId: string }
  | { kind: "permission_cancelled" }
  | { kind: "elicitation_accept"; content?: Record<string, unknown> }
  | { kind: "elicitation_decline" }
  | { kind: "elicitation_cancel" }
  | {
      kind: "cross_session_decision";
      decision: "allow_once" | "allow_same_project" | "allow_all" | "deny";
    };

export interface ApprovalResolvedPayload {
  approvalId: string;
  nodeId?: string;
  sessionId?: string;
  winnerDeviceId?: string | null;
  resolvedAt?: string;
  outcome?: ApprovalOutcome;
  alreadyResolved?: boolean;
}

export interface RemotePlanEntry {
  content: string;
  status: string;
  priority?: string | null;
}

export interface RemoteSessionUsage {
  contextUsed?: number;
  contextSize?: number;
  lastTurnUsage?: TurnUsage | null;
}

export interface RemoteSessionError {
  message: string;
  isAuthError?: boolean;
  isUnexpectedExit?: boolean;
  exitCode?: number | null;
  fixHint?: string | null;
}

export interface RemoteConfigOptionChoice {
  value: string;
  name: string;
  description?: string | null;
  group?: string | null;
}

export interface RemoteConfigOption {
  id: string;
  name: string;
  category?: string | null;
  description?: string | null;
  type?: string;
  currentValue: string;
  options: RemoteConfigOptionChoice[];
}

export interface RemoteFileReadResult {
  path: string;
  resolvedPath: string;
  exists: boolean;
  isBinary: boolean;
  mimeType?: string | null;
  byteSize?: number | null;
  truncated?: boolean;
  text?: string | null;
  base64Bytes?: string | null;
  diffBaselineText?: string | null;
  modifiedAtMs?: number | null;
  error?: string | null;
}

export type PromptDispatchMode = "normal" | "enqueue" | "steer";

export type SteerPhase = "idle" | "awaiting_tool_boundary" | "cancelling";

export type BackgroundTaskKind =
  | "timer"
  | "cron"
  | "daemon"
  | "monitor"
  | "subagent"
  | "terminal"
  | "other";

export type BackgroundTaskStatus = "running" | "completed" | "failed" | "cancelled";

export interface BackgroundTaskRecord {
  id: string;
  kind: BackgroundTaskKind;
  title: string;
  status: BackgroundTaskStatus;
  toolCallId?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
}

export type PromptQueueControlAction =
  | "pause"
  | "resume"
  | "remove"
  | "clear"
  | "update";

export interface QueuedPromptItem {
  id: string;
  text: string;
  attachments?: PromptAttachmentSummary[];
  workflowModeName?: string | null;
  senderDeviceName?: string | null;
  sourceSessionId?: string | null;
  sourceSessionTitle?: string | null;
  isChildCompletionNotification?: boolean;
  configOverrides?: Record<string, string>;
  restoreConfigAfterTurn?: Record<string, string>;
  createdAt?: string;
  createdAtMs?: number | null;
}

export interface RemoteSessionSnapshot {
  header: RemoteSessionHeader;
  seq: number;
  entries: TranscriptEntry[];
  totalEntryCount?: number;
  hasMoreBefore?: boolean;
  oldestSeq?: number | null;
  configOptions?: unknown[];
  pendingApproval?: RemoteApprovalRequest | null;
  pendingApprovals?: RemoteApprovalRequest[];
  queuedPrompts?: QueuedPromptItem[];
  isQueuePaused?: boolean;
  queuePauseReason?: string | null;
  steerPhase?: SteerPhase;
  steerBuffer?: QueuedPromptItem[];
  backgroundTasks?: BackgroundTaskRecord[];
  sideBranches?: SideBranchRecord[];
  branchHandles?: BranchHandleRecord[];
  plan?: RemotePlanEntry[];
  usage?: RemoteSessionUsage;
  error?: RemoteSessionError | null;
}

export interface RemoteEntriesPageResult {
  sessionId: string;
  entries: TranscriptEntry[];
  totalEntryCount: number;
  hasMoreBefore: boolean;
  oldestSeq: number | null;
}

export interface RemoteNodeSessionsPageResult {
  sessions: RemoteSessionHeader[];
  totalCount: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  nextOffset: number;
}

export interface DeltaOp {
  op: string;
  entry?: TranscriptEntry;
  entryId?: string;
  field?: "text" | "stdout" | "stderr" | string;
  delta?: string;
  text?: string;
  isStreaming?: boolean;
  completedAt?: string | null;
  exitCode?: number | null;
  durationMs?: number | null;
  turnUsage?: TurnUsage | null;
  turnDurationMs?: number | null;
  toolCallId?: string;
  title?: string | null;
  kind?: string;
  status?: string;
  activityState?: string;
  detail?: string | null;
  locations?: ToolCallLocation[];
  content?: ToolCallContent[];
  rawInput?: unknown;
  rawOutput?: unknown;
  terminalOutputDelta?: string;
  terminalMetaId?: string;
  terminalExitCode?: number;
  entries?: RemotePlanEntry[];
  queuedPrompts?: QueuedPromptItem[];
  isPaused?: boolean;
  isQueuePaused?: boolean;
  pauseReason?: string | null;
  queuePauseReason?: string | null;
  phase?: SteerPhase;
  bufferedPrompts?: QueuedPromptItem[];
  tasks?: BackgroundTaskRecord[];
  configOptions?: unknown[];
  usage?: RemoteSessionUsage;
  error?: RemoteSessionError | null;
  agentId?: string;
  customTitle?: string | null;
  updatedAt?: string;
  anchorEntryId?: string;
  previousEpoch?: number;
  restoredEpoch?: number;
  mainlineEpoch?: number;
  detachedEntryIds?: string[];
  detachedBranchIds?: string[];
  unlandedBranchIds?: string[];
  restoredEntryIds?: string[];
  restoredBranchIds?: string[];
  sideBranches?: SideBranchRecord[];
  branchHandles?: BranchHandleRecord[];
}

export interface SessionDeltaPayload {
  nodeId?: string;
  sessionId: string;
  seq: number;
  coalesceWindowMs?: number;
  ops: DeltaOp[];
}

export interface NodePresencePayload {
  nodes: HubNodeInfo[];
}

export interface NodeInventoryPayload {
  nodeId: string;
  projects?: HubNodeProject[];
  sessions?: RemoteSessionHeader[];
  totalSessionCount?: number;
  hasMoreSessions?: boolean;
  agents?: HubNodeAgent[];
  activeWorkspacePath?: string | null;
  activeSessionId?: string | null;
}

export interface RemoteSessionRef {
  nodeId: string;
  sessionId: string;
}

export interface RemoteSessionState {
  nodeId: string;
  sessionId: string;
  header: RemoteSessionHeader;
  seq: number;
  entries: TranscriptEntry[];
  totalEntryCount?: number;
  hasMoreBefore?: boolean;
  oldestSeq?: number | null;
  loadingMoreBefore?: boolean;
  loadMoreError?: string | null;
  configOptions: RemoteConfigOption[];
  pendingApprovals: RemoteApprovalRequest[];
  queuedPrompts: QueuedPromptItem[];
  isQueuePaused: boolean;
  queuePauseReason?: string | null;
  steerPhase: SteerPhase;
  steerBuffer: QueuedPromptItem[];
  backgroundTasks: BackgroundTaskRecord[];
  transientChildCompletions?: OrchestrationChildCompletedEvent[];
  mainlineEpoch?: number;
  sideBranches?: SideBranchRecord[];
  branchHandles?: BranchHandleRecord[];
  plan: RemotePlanEntry[];
  usage?: RemoteSessionUsage;
  error?: RemoteSessionError | null;
  loading: boolean;
  subscribeTimedOut?: boolean;
}

export type ComposerShellMode = "agentAware" | "localOnly";

export type ComposerWorkflowModeId =
  | "goal"
  | "plan"
  | "browser"
  | "schedule"
  | "teamwork"
  | "boost";

export type ComposerAttachmentKind = "file" | "folder" | "image" | "session" | "quote";

export type ComposerAttachmentUploadStatus = "uploading" | "ready" | "error";

export interface NodeFileTransferResultFile {
  transferId: string;
  resolvedPath: string;
  displayName: string;
  sanitizedFilename: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
  isImage: boolean;
}

export interface NodeFileTransferInitResult {
  transferId: string;
  transport: string;
  chunkSize: number;
  maxBytes: number;
  resumeOffset: number;
  alreadyCommitted: boolean;
  file?: NodeFileTransferResultFile;
}

export interface NodeFileTransferChunkResult {
  ok: boolean;
  transferId: string;
  receivedOffset: number;
  byteSize: number;
}

export interface NodeFileTransferCommitResult {
  transferId: string;
  file: NodeFileTransferResultFile;
}

export interface ComposerAttachment {
  id: string;
  kind: ComposerAttachmentKind;
  displayName: string;
  path?: string;
  relativePath?: string;
  mimeType?: string;
  byteSize?: number;
  bytesBase64?: string;
  sourceSessionId?: string;
  sourceEntryId?: string;
  sourceEntryIds?: string[];
  sourceNodeId?: string;
  sourceNodeName?: string;
  turnIndex?: number;
  endTurnIndex?: number;
  agentId?: string;
  quotedText?: string;
  comment?: string;
  projectName?: string;
  workspacePath?: string;
  /** Client-only UI state (stripped before sending over Hub Protocol v1). */
  previewUrl?: string;
  transferId?: string;
  uploadStatus?: ComposerAttachmentUploadStatus;
  uploadProgress?: number;
  uploadError?: string;
}

export interface ShellHighlightSpan {
  start: number;
  end: number;
  fg?: string | null;
  bg?: string | null;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  faint?: boolean;
}

export interface ShellHighlightResult {
  platform?: string;
  shellName?: string;
  spans: ShellHighlightSpan[];
}

export type ShellCompletionKind =
  | "alias"
  | "function"
  | "command"
  | "directory"
  | "file"
  | "branch"
  | "script";

export interface ShellCompletionItem {
  value: string;
  label: string;
  kind: ShellCompletionKind;
  detail?: string | null;
  appendSpaceOnComplete?: boolean;
}

export interface ShellCompletionResult {
  replaceStart: number;
  replaceEnd: number;
  prefix: string;
  commonPrefix: string;
  items: ShellCompletionItem[];
}

export interface RemoteSkillSummary {
  slug: string;
  name: string;
  description: string;
  sourceId: string;
  argumentHint?: string | null;
  requiredMcpHints?: string[];
  tags?: string[];
}

export interface RemoteCommandSummary {
  name: string;
  description: string;
  inputHint?: string | null;
}

export interface NodeSkillsListResult {
  skills: RemoteSkillSummary[];
  commands: RemoteCommandSummary[];
}

// ============================================================================
// Cloud Sessions & Direct Streaming Types
// ============================================================================

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
}

export type ExecutionTrack = "direct" | "worker" | "c2c";
export type ModePreference = "auto" | "direct" | "worker" | "c2c";

export interface TurnUsage {
  inputTokens?: number | null;
  outputTokens?: number | null;
  cachedReadTokens?: number | null;
  cachedWriteTokens?: number | null;
  thoughtTokens?: number | null;
  totalTokens?: number | null;
}

export interface TurnResult {
  providerId: string;
  model: string;
  text: string;
  finishReason?: string;
  usage?: TurnUsage;
  groundingSources?: string[];
}

export interface CloudSessionRecord {
  id: string;
  userId: string;
  profileId?: string;
  title: string;
  track: ExecutionTrack;
  modePreference: ModePreference;
  routingReason?: string;
  providerId: string;
  model?: string;
  systemPrompt?: string;
  enableGoogleSearch: boolean;
  workerId?: string;
  nodeId?: string;
  upgradedFrom?: string;
  hydrated?: boolean;
  entryCount?: number;
  entriesLoaded?: boolean;
  hasMoreBefore?: boolean;
  oldestSeq?: number | null;
  entries: TranscriptEntry[];
  transcript: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface CloudSessionsPageResult {
  sessions: CloudSessionRecord[];
  providers: string[];
  totalCount: number;
  hasMore: boolean;
  nextOffset: number;
}

export interface CloudSessionDetailPageResult {
  session: CloudSessionRecord;
  totalEntryCount: number;
  hasMoreBefore: boolean;
  oldestSeq: number | null;
}

export interface SessionTelemetry {
  lastUsage?: TurnUsage;
  totalInputTokens: number;
  totalOutputTokens: number;
  groundingSources: string[];
  trackEvents: Array<{ from: string; to: string; at: string }>;
}

export interface ConnectionConfig {
  hubUrl: string;
  token: string;
  demoMode: boolean;
}
