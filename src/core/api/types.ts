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

export interface TextByteSlice {
  offsetBytes: number;
  lengthBytes: number;
  totalBytes: number;
  isComplete: boolean;
}

export type DiffTextSection = "old" | "new";

export interface DiffTextSlice {
  section: DiffTextSection;
  offsetBytes: number;
  lengthBytes: number;
  totalOldBytes: number;
  totalNewBytes: number;
  isComplete: boolean;
}

export interface CatalogPageCursor {
  entrySeq: number;
  textEndByte: number | null;
}

export interface DetailPageCursor {
  partIndex: number;
  partGeneration: string;
  byteOffset: number;
}

export type DetailKind =
  | "tool_input"
  | "tool_output"
  | "diff"
  | "terminal"
  | "thought"
  | "shell_stdout"
  | "shell_stderr"
  | "image";

export interface DetailPartSummary {
  kind: DetailKind;
  byteSize: number;
  count: number;
}

export interface ToolFileChangeSummary {
  path: string;
  addedLines: number;
  removedLines: number;
  isDeleted: boolean;
}

export type ToolCallKind =
  | "read"
  | "edit"
  | "delete"
  | "move"
  | "search"
  | "execute"
  | "think"
  | "fetch"
  | "switch_mode"
  | "other";

export type SessionPortalAction =
  | "create_session"
  | "send_to_session"
  | "read_session"
  | "read_session_diffs"
  | "branch_fanout"
  | "branch_peek"
  | "branch_return";

export type SessionPortalOutcome =
  | "pending"
  | "ok"
  | "dispatched"
  | "queued"
  | "denied"
  | "failed";

export interface SessionPortalBranchRef {
  branchId: string;
  agentProfileId?: string | null;
  title?: string | null;
}

export interface SessionPortalMeta {
  action: SessionPortalAction;
  outcome: SessionPortalOutcome;
  targetSessionId?: string | null;
  targetNodeId?: string | null;
  targetNodeName?: string | null;
  targetTitle?: string | null;
  branchId?: string | null;
  branches?: SessionPortalBranchRef[];
  diffCount?: number | null;
}

export interface EntryAssetSource {
  kind: "entry_asset";
  sessionId: string;
  entryId: string;
  traceEntryId: string | null;
  assetId: string;
}

export type DetailTarget =
  | {
      kind: "entry";
      entryId: string;
      traceEntryId: string | null;
    }
  | {
      kind: "approval";
      approvalId: string;
    };

export interface ToolInputDetailItem {
  kind: "tool_input";
  partIndex: number;
  partGeneration: string;
  replaced: boolean;
  encoding: "json" | "text";
  data: string;
  slice: TextByteSlice;
}

export interface ToolOutputDetailItem {
  kind: "tool_output";
  partIndex: number;
  partGeneration: string;
  replaced: boolean;
  origin: "raw_output" | "content_text";
  encoding: "json" | "text";
  data: string;
  slice: TextByteSlice;
}

export interface DiffDetailItem {
  kind: "diff";
  partIndex: number;
  partGeneration: string;
  replaced: boolean;
  path: string;
  isDeleted: boolean;
  addedLines: number;
  removedLines: number;
  oldText: string | null;
  newText: string;
  slice: DiffTextSlice;
}

export interface TerminalDetailItem {
  kind: "terminal";
  partIndex: number;
  partGeneration: string;
  replaced: boolean;
  terminalId: string;
  command: string | null;
  exitCode: number | null;
  output: string;
  slice: TextByteSlice;
}

export interface ThoughtDetailItem {
  kind: "thought";
  partIndex: number;
  partGeneration: string;
  replaced: boolean;
  text: string;
  slice: TextByteSlice;
}

export interface ShellStreamDetailItem {
  kind: "shell_stdout" | "shell_stderr";
  partIndex: number;
  partGeneration: string;
  replaced: boolean;
  data: string;
  slice: TextByteSlice;
}

export interface ImageAssetRef {
  kind: "image";
  partIndex: number;
  partGeneration: string;
  replaced: boolean;
  assetId: string;
  mimeType: string;
  byteSize: number;
  width?: number | null;
  height?: number | null;
  sha256?: string | null;
  source: EntryAssetSource;
}

export type DetailPageItem =
  | ToolInputDetailItem
  | ToolOutputDetailItem
  | DiffDetailItem
  | TerminalDetailItem
  | ThoughtDetailItem
  | ShellStreamDetailItem
  | ImageAssetRef;

export interface SessionEntryDetailGetRequest {
  nodeId: string;
  sessionId: string;
  target: DetailTarget;
  kinds?: DetailKind[] | null;
  cursor: DetailPageCursor | null;
  ifNoneMatchTag?: string | null;
}

export interface SessionEntryDetailResult {
  sessionId: string;
  target: DetailTarget;
  detailTag: string;
  notModified: boolean;
  resetToStart: boolean;
  items: DetailPageItem[];
  hasMore: boolean;
  nextCursor: DetailPageCursor | null;
}

export interface ReassembledDetailPart {
  readonly partIndex: number;
  readonly kind: DetailKind;
  readonly partGeneration: string;
  readonly encoding?: "json" | "text";
  readonly toolOutputOrigin?: "raw_output" | "content_text";
  readonly text: string;
  readonly terminalId?: string;
  readonly terminalCommand?: string | null;
  readonly terminalExitCode?: number | null;
  readonly diffPath?: string;
  readonly diffIsDeleted?: boolean;
  readonly diffAddedLines?: number;
  readonly diffRemovedLines?: number;
  readonly diffOldText?: string | null;
  readonly diffNewText?: string;
  readonly image?: ImageAssetRef;
  readonly assembledBytes: number;
  readonly totalBytes: number;
  readonly isComplete: boolean;
  readonly fault: string | null;
}

export interface EntryDetailViewSnapshot {
  readonly isExpanded: boolean;
  readonly isLoading: boolean;
  readonly parts: ReassembledDetailPart[];
  readonly detailTag: string | null;
  readonly hasMore: boolean;
  readonly isIncomplete: boolean;
  readonly isStale: boolean;
  readonly hasCrossPageTagMismatch: boolean;
  readonly error: string | null;
  readonly isTimedOut: boolean;
}

export interface EntryDetailController {
  readonly getEntryDetailState: (
    entryId: string,
    traceEntryId?: string | null,
  ) => EntryDetailViewSnapshot | null;
  readonly expandEntryDetail: (
    entryId: string,
    detailTag?: string | null,
    traceEntryId?: string | null,
  ) => void;
  readonly collapseEntryDetail: (
    entryId: string,
    traceEntryId?: string | null,
  ) => void;
  readonly retryEntryDetail: (
    entryId: string,
    detailTag?: string | null,
    traceEntryId?: string | null,
  ) => void;
  readonly loadEntryAssetImage?: (
    source: EntryAssetSource,
    maxWidth?: number,
  ) => Promise<{ ok: boolean; src?: string; error?: string }>;
}

export interface ApprovalDetailViewSnapshot {
  readonly approvalId: string;
  readonly isLoading: boolean;
  readonly parts: ReassembledDetailPart[];
  readonly promptText?: string;
  readonly hasMore: boolean;
  readonly nextCursor: DetailPageCursor | null;
  readonly isIncomplete: boolean;
  readonly error: string | null;
  readonly isTimedOut: boolean;
}

export type TurnOrigin = "user" | "host";

export type TurnPresentation = "bubble" | "pill" | "hidden";

export interface HostTurnPillMeta {
  label: string;
  icon?: string | null;
  undoToken?: string | null;
}

export interface HostTurnMeta {
  origin?: TurnOrigin;
  presentation?: TurnPresentation | null;
  touchActivityTimestamp?: boolean | null;
  hostTurnId?: string | null;
  pillMeta?: HostTurnPillMeta | null;
}

export interface UserPromptEntry {
  type: "user_prompt";
  id: string;
  seq?: number;
  timestamp?: string;
  text: string;
  textSlice?: TextByteSlice;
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
  turnMeta?: HostTurnMeta | null;
}

export interface AssistantMessageEntry {
  type: "assistant_message";
  id: string;
  seq?: number;
  timestamp?: string;
  text: string;
  textSlice?: TextByteSlice;
  isStreaming?: boolean;
  messageId?: string | null;
  agentId?: string | null;
  modelId?: string | null;
  modelLabel?: string | null;
  turnUsage?: TurnUsage | null;
  turnDurationMs?: number | null;
  branchId?: string | null;
  subagentId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
  summaryOfBranchId?: string | null;
  mergeGroupId?: string | null;
  landedBy?: BranchLandedBy;
  /**
   * Self-contained catalog snapshot of executed `thought` and `tool_call`
   * entries carried from the originating side branch at land time (ADR 0007).
   */
  landedTrace?: Array<ThoughtEntry | ToolCallEntry>;
  turnMeta?: HostTurnMeta | null;
}

export interface ThoughtEntry {
  type: "thought";
  id: string;
  seq?: number;
  timestamp?: string;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  details: DetailPartSummary[];
  detailTag: string;
  agentId?: string | null;
  modelId?: string | null;
  modelLabel?: string | null;
  branchId?: string | null;
  subagentId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
  turnMeta?: HostTurnMeta | null;
}

export interface ToolCallEntry {
  type: "tool_call";
  id: string;
  seq?: number;
  timestamp?: string;
  toolCallId: string;
  title: string;
  kind: ToolCallKind;
  status: "pending" | "in_progress" | "completed" | "failed";
  durationMs: number | null;
  changedFiles: ToolFileChangeSummary[];
  details: DetailPartSummary[];
  detailTag: string;
  agentId?: string | null;
  toolName?: string | null;
  portal?: SessionPortalMeta | null;
  branchId?: string | null;
  subagentId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
  turnMeta?: HostTurnMeta | null;
}

export interface LocalShellEntry {
  type: "local_shell";
  id: string;
  seq?: number;
  timestamp?: string;
  command: string;
  workingDirectory: string;
  exitCode: number | null;
  isRunning: boolean;
  durationMs: number | null;
  sharedWithAgent: boolean;
  contextDelivered?: boolean;
  details: DetailPartSummary[];
  detailTag: string;
  branchId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
}

export interface ProviderHandoffEntry {
  type: "provider_handoff";
  id: string;
  seq?: number;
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

export type CompactionStatus =
  | "in_progress"
  | "completed"
  | "failed"
  | "cancelled";

export type CompactionTrigger = "manual" | "auto" | "idle" | "unknown";

export interface CompactionEntry {
  type: "compaction";
  id: string;
  seq?: number;
  timestamp?: string;
  status: CompactionStatus;
  trigger?: CompactionTrigger;
  summary?: string | null;
  summarySlice?: TextByteSlice | null;
  tokensBefore?: number | null;
  tokensAfter?: number | null;
  error?: string | null;
  branchId?: string | null;
  detached?: boolean;
  detachedAtEpoch?: number | null;
}

export type ChildCompletionStatus = "completed" | "failed" | "cancelled";

export interface ChildCompletionEntry {
  type: "child_completion";
  id: string;
  seq?: number;
  timestamp?: string;
  childSessionId: string;
  childTitle?: string | null;
  sourceNodeId: string;
  status: ChildCompletionStatus;
  summary?: string | null;
  summarySlice?: TextByteSlice | null;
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
  | CompactionEntry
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
  noteFieldId?: string | null;
  otherSentinelValue?: string | null;
  isSecret?: boolean;
  isBoolean?: boolean;
  isNumeric?: boolean;
}

export interface PaginatedPendingPermissionPayload {
  toolCallId?: string | null;
  toolName?: string | null;
  title?: string | null;
  kind?: string | null;
  commandPreview?: string | null;
  options: PermissionOption[];
  changedFiles: ToolFileChangeSummary[];
  details: DetailPartSummary[];
  inlineDetail: DetailPageItem[];
  hasMoreDetail: boolean;
  nextDetailCursor: DetailPageCursor | null;
  totalDetailBytes: number;
}

export interface PaginatedPendingCrossSessionDispatch {
  id: string;
  callerSessionId?: string | null;
  callerSessionTitle?: string | null;
  targetSessionId?: string | null;
  targetSessionTitle: string;
  targetWorkspacePath?: string | null;
  targetProjectName?: string | null;
  prompt: string;
  promptSlice: TextByteSlice;
  delegationChain: string[];
  delegationDepth: number;
  maxDelegationDepth: number;
  isSameProject: boolean;
  willCreateSession: boolean;
  hasMoreDetail: boolean;
  nextDetailCursor: DetailPageCursor | null;
  totalDetailBytes: number;
}

export interface RemoteApprovalRequest {
  approvalId: string;
  nodeId?: string;
  sessionId: string;
  branchId?: string | null;
  kind: "permission" | "question" | "cross_session_dispatch" | string;
  receivedAt: string;
  expiresAt?: string | null;
  permission?: PaginatedPendingPermissionPayload;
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
  crossSessionDispatch?: PaginatedPendingCrossSessionDispatch;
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
  | "tool_call"
  | "other";

export type BackgroundTaskStatus =
  | "running"
  | "completed"
  | "failed"
  | "stopped"
  | "cancelled";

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
  totalEntryCount: number;
  hasMoreBefore: boolean;
  nextBeforeCursor: CatalogPageCursor | null;
  pendingApprovalIds: string[];
  touchedFiles?: ToolFileChangeSummary[];
  configOptions?: unknown[];
  queuedPrompts?: QueuedPromptItem[];
  isQueuePaused?: boolean;
  queuePauseReason?: string | null;
  steerPhase?: SteerPhase;
  steerBuffer?: QueuedPromptItem[];
  backgroundTasks?: BackgroundTaskRecord[];
  sideBranches?: SideBranchRecord[];
  branchHandles?: BranchHandleRecord[];
  subagents?: SubagentRecord[];
  mainlineEpoch?: number;
  plan?: RemotePlanEntry[];
  usage?: RemoteSessionUsage;
  error?: RemoteSessionError | null;
  recoveryNotice?: string | null;
  deletedFilePaths?: string[];
}

export interface RemoteEntriesPageResult {
  sessionId: string;
  entries: TranscriptEntry[];
  totalEntryCount: number;
  hasMoreBefore: boolean;
  nextBeforeCursor: CatalogPageCursor | null;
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
  field?: "text";
  delta?: string;
  text?: string;
  isStreaming?: boolean;
  completedAt?: string | null;
  exitCode?: number | null;
  isRunning?: boolean;
  durationMs?: number | null;
  turnUsage?: TurnUsage | null;
  turnDurationMs?: number | null;
  toolCallId?: string;
  title?: string | null;
  kind?: ToolCallKind | string;
  status?: string;
  activityState?: string;
  detail?: string | null;
  changedFiles?: ToolFileChangeSummary[];
  details?: DetailPartSummary[];
  detailTag?: string;
  toolName?: string | null;
  portal?: SessionPortalMeta | null;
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
  recoveryNotice?: string | null;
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
  subagents?: SubagentRecord[];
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
  nextBeforeCursor?: CatalogPageCursor | null;
  pendingApprovalIds?: string[];
  touchedFiles?: ToolFileChangeSummary[];
  /**
   * Internal UTF-8 byte-span buffers for prose entries (`user_prompt`,
   * `assistant_message`, `compaction`, `child_completion`) that arrive sliced
   * across multiple reverse history pages (`ADR 0007 §4.2`).
   */
  proseSlicesByEntryId?: Record<
    string,
    {
      totalBytes: number;
      spans: Array<{ offset: number; bytes: Uint8Array }>;
    }
  >;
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
  subagents?: SubagentRecord[];
  plan: RemotePlanEntry[];
  usage?: RemoteSessionUsage;
  error?: RemoteSessionError | null;
  loading: boolean;
  subscribeTimedOut?: boolean;
}

export type SubagentStatus =
  | "running"
  | "idle"
  | "completed"
  | "failed"
  | "cancelled";

export interface SubagentRecord {
  id: string;
  title?: string | null;
  description?: string | null;
  status: SubagentStatus;
  parentToolCallId?: string | null;
  cwd?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  entryCount: number;
}

export function getEntrySubagentId(entry: TranscriptEntry): string | null {
  if (
    entry.type === "assistant_message" ||
    entry.type === "thought" ||
    entry.type === "tool_call"
  ) {
    const raw = entry.subagentId;
    return typeof raw === "string" && raw.trim().length > 0 ? raw : null;
  }
  return null;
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
