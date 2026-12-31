import { useCallback, useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import { utf8ByteLength } from "../api/catalogProtocol";
import type {
  BranchBroadcastResult,
  BranchLandBatchResult,
  BranchLandResult,
  BranchLandedBy,
  BranchPeekResult,
  BranchReturnPolicy,
  BranchTargetSpec,
  HubNodeAgent,
  HubNodeInfo,
  MainlineResetResult,
  PromptAttachmentSummary,
  RemoteSessionHeader,
  RemoteSessionRef,
  RemoteSessionState,
  SessionEntryDetailResult,
  SideBranchRecord,
  SideBranchSummaryIndex,
} from "../api/types";
import { buildDemoConfigOptions } from "../demo/fixtures";
import {
  countActiveBranches,
  createInitialRemoteSessionState,
  extractHeaderConfigSummary,
  isActiveMainlineEntry,
  projectAgentConfigOptions,
  remoteSessionKey,
  upsertNodeSessionHeader,
} from "./remoteSessionState";
import type { DemoResetUndoRecord } from "./c2cTypes";

type SessionEntry = RemoteSessionState["entries"][number];
type AssistantEntry = Extract<SessionEntry, { type: "assistant_message" }>;
type TraceEntry = Extract<SessionEntry, { type: "thought" | "tool_call" }>;

const DEMO_AGENT_ID_ALIASES: Record<string, string[]> = {
  antigravity: ["agy"],
  agy: ["antigravity"],
  "claude-code": ["claude"],
  claude: ["claude-code"],
};

function getMainlineEpoch(session: RemoteSessionState): number {
  return session.mainlineEpoch ?? session.header.mainlineEpoch ?? 0;
}

function withDemoSessionBranchState(
  session: RemoteSessionState,
  entries: SessionEntry[],
  sideBranches: SideBranchRecord[],
  mainlineEpoch?: number,
): RemoteSessionState {
  const epoch = mainlineEpoch ?? getMainlineEpoch(session);
  return {
    ...session,
    seq: session.seq + 1,
    ...(mainlineEpoch !== undefined ? { mainlineEpoch: epoch } : {}),
    entries,
    sideBranches,
    header: {
      ...session.header,
      ...(mainlineEpoch !== undefined ? { mainlineEpoch: epoch } : {}),
      activeBranchCount: countActiveBranches(sideBranches),
    },
  };
}

function buildDemoAgentNameMap(agents?: HubNodeAgent[]): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(agents)) return map;
  for (const agent of agents) {
    if (!agent.id) continue;
    const display = agent.name?.trim() || agent.id;
    map.set(agent.id, display);
    for (const alias of DEMO_AGENT_ID_ALIASES[agent.id.toLowerCase()] ?? []) {
      if (!map.has(alias)) map.set(alias, display);
    }
  }
  return map;
}

function resolveDemoAgentDisplayName(
  agentId: string | null | undefined,
  agentNameById?: ReadonlyMap<string, string>,
): string {
  if (!agentId) return "Agent";
  const direct = agentNameById?.get(agentId);
  if (direct) return direct;
  for (const alias of DEMO_AGENT_ID_ALIASES[agentId.toLowerCase()] ?? []) {
    const hit = agentNameById?.get(alias);
    if (hit) return hit;
  }
  return agentId;
}

function stripDemoMarkdownForPreview(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(^|\n)\s{0,3}#{1,6}\s+/g, "$1")
    .replace(/(^|\n)\s{0,3}>\s?/g, "$1")
    .replace(/(^|\n)\s*[-*+]\s+/g, "$1")
    .replace(/[`*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface DemoLandBranchOptions {
  switchAdopted?: boolean;
  summaryText?: string;
  landedBy?: BranchLandedBy;
  mergeGroupId?: string | null;
  skipSummarization?: boolean;
}

export interface DemoLandBranchesBatchOptions {
  switchAdopted?: boolean;
  summaryTexts?: Record<string, string>;
  landedBy?: BranchLandedBy;
  mergeGroupId?: string | null;
  skipSummarization?: boolean;
}

export interface DemoBroadcastInput {
  prompt: string;
  targets: BranchTargetSpec[];
  anchorEntryId?: string | null;
  autoLand: boolean;
  returnPolicy: BranchReturnPolicy;
  attachments?: PromptAttachmentSummary[];
}

export interface DemoCreateBroadcastSessionInput {
  nodeId: string;
  projectId?: string;
  workspacePath?: string;
  modelId?: string;
  thoughtLevel?: string;
  modeId?: string;
}

export interface UseC2CDemoBranchEngineOptions {
  activeRemoteRefCurrent: MutableRefObject<RemoteSessionRef | null>;
  remoteSessionsRef: MutableRefObject<Record<string, RemoteSessionState>>;
  setRemoteSessionsByKey: Dispatch<SetStateAction<Record<string, RemoteSessionState>>>;
  nodesRef: MutableRefObject<HubNodeInfo[]>;
  setNodes: Dispatch<SetStateAction<HubNodeInfo[]>>;
  onErrorRef: MutableRefObject<(message: string | null) => void>;
  demoDynamicDetailsRef: MutableRefObject<Map<string, SessionEntryDetailResult>>;
}

function buildDemoThoughtEntryDetail(
  sessionId: string,
  thoughtId: string,
  thoughtText: string,
): { detail: SessionEntryDetailResult; byteSize: number } {
  const byteSize = utf8ByteLength(thoughtText);
  return {
    byteSize,
    detail: {
      sessionId,
      target: { kind: "entry", entryId: thoughtId, traceEntryId: null },
      detailTag: `sha256:${thoughtId}`,
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "thought",
          partIndex: 0,
          partGeneration: `sha256:${thoughtId}`,
          replaced: false,
          text: thoughtText,
          slice: { offsetBytes: 0, lengthBytes: byteSize, totalBytes: byteSize, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    },
  };
}

function resolveTargetModelLabel(
  demoNode: HubNodeInfo | undefined,
  agentProfileId: string,
  modelId: string | undefined,
): string | undefined {
  const modelOpt = demoNode?.agents
    ?.find((a) => a.id === agentProfileId)
    ?.configOptions?.find((o) => o.category === "model" || o.id === "model");
  if (modelId) return modelOpt?.options.find((c) => c.value === modelId)?.name || modelId;
  return modelOpt?.options.find((c) => c.value === modelOpt.currentValue)?.name || undefined;
}

function buildBroadcastTargetArtifacts(p: {
  sessionId: string;
  anchorId: string;
  epoch: number;
  nowMs: number;
  nowIso: string;
  trimmedPrompt: string;
  returnPolicy: BranchReturnPolicy;
  autoLand: boolean;
  sharedMergeGroupId: string | null;
  demoNode: HubNodeInfo | undefined;
  demoAgentNames: ReadonlyMap<string, string>;
  target: BranchTargetSpec;
  idx: number;
  demoDynamicDetails: Map<string, SessionEntryDetailResult>;
}): { branch: SideBranchRecord; entries: SessionEntry[] } {
  const branchId = `demo-br-${p.nowMs}-${p.idx}`;
  const replyId = `demo-br-msg-${p.nowMs}-${p.idx}`;
  const summaryId = `demo-land-${p.nowMs}-${p.idx}`;
  const modelId = p.target.configOverrides?.model || undefined;
  const effort = p.target.configOverrides?.thought_level || undefined;
  const modelLabel = resolveTargetModelLabel(p.demoNode, p.target.agentProfileId, modelId);
  const displayAgent =
    p.target.title || modelLabel || resolveDemoAgentDisplayName(p.target.agentProfileId, p.demoAgentNames);
  const replyText =
    `### ${displayAgent} perspective\n\n` +
    `Evaluated **"${p.trimmedPrompt.slice(0, 80)}"** on isolated side branch \`${branchId}\`.\n\n` +
    `- **Policy**: \`${p.returnPolicy}\`${effort ? ` · **Effort**: \`${effort}\`` : ""}\n` +
    `- **Recommendation**: Keep mainline linear and adopt selectively or combine findings across peers.`;
  const turnDurationMs = 1100 + p.idx * 240;
  const startedIso = new Date(p.nowMs - turnDurationMs).toISOString();
  const turnUsage = { inputTokens: 480 + p.idx * 65, outputTokens: 142 + p.idx * 18, totalTokens: 622 + p.idx * 83 };
  const thoughtId = `demo-br-th-${p.nowMs}-${p.idx}`;
  const { detail, byteSize } = buildDemoThoughtEntryDetail(
    p.sessionId,
    thoughtId,
    `Inspecting workspace state for **${displayAgent}** before drafting side-branch recommendation.`,
  );
  p.demoDynamicDetails.set(thoughtId, detail);

  const entries: SessionEntry[] = [
    {
      type: "thought", id: thoughtId, timestamp: startedIso, startedAt: startedIso,
      completedAt: p.nowIso, durationMs: turnDurationMs, agentId: p.target.agentProfileId,
      modelId, modelLabel, branchId, detailTag: `sha256:${thoughtId}`,
      details: [{ kind: "thought", byteSize, count: 1 }],
    },
    {
      type: "assistant_message", id: replyId, timestamp: p.nowIso, agentId: p.target.agentProfileId,
      modelId, modelLabel, turnDurationMs, turnUsage, branchId, isStreaming: false, text: replyText,
    },
  ];
  const branch: SideBranchRecord = {
    branchId, anchorEntryId: p.anchorId, agentProfileId: p.target.agentProfileId,
    status: p.autoLand ? "landed" : "active", mainlineEpoch: p.epoch,
    title: p.target.title ?? (modelLabel ? `${modelLabel}${effort ? ` · ${effort}` : ""}` : null),
    worktreePath: p.target.worktreePath ?? null, summaryEntryId: p.autoLand ? summaryId : null,
    ...(p.sharedMergeGroupId ? { mergeGroupId: p.sharedMergeGroupId } : {}),
    returnPolicy: p.returnPolicy, ...(p.autoLand ? { landedBy: "auto" as const } : {}),
    turnStatus: "idle", createdAt: p.nowIso, updatedAt: p.nowIso,
  };
  if (p.autoLand) {
    entries.push({
      type: "assistant_message", id: summaryId, timestamp: p.nowIso, agentId: p.target.agentProfileId,
      modelId, modelLabel, turnDurationMs, turnUsage, summaryOfBranchId: branchId,
      ...(p.sharedMergeGroupId ? { mergeGroupId: p.sharedMergeGroupId } : {}),
      landedBy: "auto", isStreaming: false, text: replyText,
    });
  }
  return { branch, entries };
}

interface DemoLandSiblingPlan {
  nextEpoch: number;
  replacedExisting: boolean;
  detachedSummaryIds: Set<string>;
  supersededBranchIds: Set<string>;
  existingGroupId: string | null;
  siblingIdsToStamp: Set<string>;
  siblingSummaryIdsToStamp: Set<string>;
}

function listLandedSiblingsAtAnchor(
  sideBranches: SideBranchRecord[] | undefined,
  branch: SideBranchRecord,
): SideBranchRecord[] {
  return (sideBranches ?? []).filter(
    (s) => s.branchId !== branch.branchId && s.anchorEntryId === branch.anchorEntryId && s.status === "landed",
  );
}

function resolveDemoMergeGroupId(overrideGroupId: string | null | undefined, siblings: SideBranchRecord[]): string | null {
  if (overrideGroupId) return overrideGroupId;
  const inherited = siblings.find((s) => Boolean(s.mergeGroupId))?.mergeGroupId;
  return inherited || (siblings.length > 0 ? `demo-mg-${Date.now()}` : null);
}

function buildDemoLandSiblingPlan(
  session: RemoteSessionState,
  branch: SideBranchRecord,
  options?: DemoLandBranchOptions,
): DemoLandSiblingPlan {
  const landedSiblings = listLandedSiblingsAtAnchor(session.sideBranches, branch);
  const detachedSummaryIds = new Set<string>();
  const supersededBranchIds = new Set<string>();
  let nextEpoch = getMainlineEpoch(session);
  let replacedExisting = false;
  let keptSiblings: SideBranchRecord[] = landedSiblings;

  if (options?.switchAdopted && landedSiblings.length > 0) {
    replacedExisting = true;
    nextEpoch += 1;
    keptSiblings = [];
    for (const sibling of landedSiblings) {
      supersededBranchIds.add(sibling.branchId);
      if (sibling.summaryEntryId) detachedSummaryIds.add(sibling.summaryEntryId);
    }
  }
  if (branch.status === "landed" && branch.summaryEntryId) {
    detachedSummaryIds.add(branch.summaryEntryId);
    replacedExisting = true;
  }

  const existingGroupId = resolveDemoMergeGroupId(options?.mergeGroupId, keptSiblings);
  const stampSiblings = Boolean(existingGroupId && keptSiblings.length > 0);
  const siblingIdsToStamp = stampSiblings ? new Set(keptSiblings.map((s) => s.branchId)) : new Set<string>();
  const siblingSummaryIdsToStamp = stampSiblings
    ? new Set(keptSiblings.map((s) => s.summaryEntryId).filter((id): id is string => Boolean(id)))
    : new Set<string>();
  return { nextEpoch, replacedExisting, detachedSummaryIds, supersededBranchIds, existingGroupId, siblingIdsToStamp, siblingSummaryIdsToStamp };
}

function resolveDemoLandSummaryText(
  branch: SideBranchRecord,
  latestAssistant: AssistantEntry | null,
  shouldSummarize: boolean,
  hasTrace: boolean,
  overrideSummary?: string,
): string {
  const custom = overrideSummary?.trim();
  if (custom) return custom;
  if (shouldSummarize && latestAssistant) return `${stripDemoMarkdownForPreview(latestAssistant.text).slice(0, 260)}…`;
  if (latestAssistant) return latestAssistant.text;
  return hasTrace ? "" : `Landed findings from ${branch.title || branch.agentProfileId}.`;
}

function collectBranchAssistantEntries(entries: SessionEntry[], branchId: string): AssistantEntry[] {
  return entries.filter(
    (e): e is AssistantEntry =>
      e.branchId === branchId && !e.detached && e.type === "assistant_message" && e.text.trim().length > 0,
  );
}

function collectBranchLandedTrace(entries: SessionEntry[], branchId: string): TraceEntry[] {
  return entries
    .filter((e): e is TraceEntry => e.branchId === branchId && !e.detached && (e.type === "thought" || e.type === "tool_call"))
    .map((e) => ({ ...e, branchId: undefined, detached: false, detachedAtEpoch: undefined }));
}

function buildLandedSummaryEntry(p: {
  branch: SideBranchRecord;
  latestAssistant: AssistantEntry | null;
  summaryEntryId: string;
  nowIso: string;
  summaryText: string;
  landedBy: BranchLandedBy;
  existingGroupId: string | null;
  landedTrace: TraceEntry[];
}): AssistantEntry {
  return {
    type: "assistant_message", id: p.summaryEntryId, timestamp: p.nowIso, agentId: p.branch.agentProfileId,
    modelId: p.latestAssistant?.modelId, modelLabel: p.latestAssistant?.modelLabel,
    turnDurationMs: p.latestAssistant?.turnDurationMs, turnUsage: p.latestAssistant?.turnUsage,
    summaryOfBranchId: p.branch.branchId,
    ...(p.existingGroupId ? { mergeGroupId: p.existingGroupId } : {}),
    ...(p.landedTrace.length > 0 ? { landedTrace: p.landedTrace } : {}),
    landedBy: p.landedBy, isStreaming: false, text: p.summaryText,
  };
}

function applyDemoLandEntries(entries: SessionEntry[], plan: DemoLandSiblingPlan, summaryEntry: AssistantEntry): SessionEntry[] {
  return [
    ...entries.map((e) => {
      if (plan.detachedSummaryIds.has(e.id)) return { ...e, detached: true, detachedAtEpoch: plan.nextEpoch };
      if (plan.existingGroupId && e.type === "assistant_message" && plan.siblingSummaryIdsToStamp.has(e.id)) {
        return { ...e, mergeGroupId: plan.existingGroupId };
      }
      return e;
    }),
    summaryEntry,
  ];
}

function applyDemoLandBranches(
  sideBranches: SideBranchRecord[] | undefined,
  branchId: string,
  summaryEntryId: string,
  plan: DemoLandSiblingPlan,
  landedBy: BranchLandedBy,
  nowIso: string,
): SideBranchRecord[] {
  return (sideBranches ?? []).map((b) => {
    if (b.branchId === branchId) {
      return {
        ...b, status: "landed" as const, summaryEntryId, mergeGroupId: plan.existingGroupId,
        landedBy, hasUnlandedUpdates: false, updatedAt: nowIso,
      };
    }
    if (plan.supersededBranchIds.has(b.branchId)) {
      return { ...b, status: "active" as const, summaryEntryId: null, mergeGroupId: null, updatedAt: nowIso };
    }
    if (plan.existingGroupId && plan.siblingIdsToStamp.has(b.branchId)) {
      return { ...b, mergeGroupId: plan.existingGroupId };
    }
    return b;
  });
}

function shouldSummarizeDemoBranch(
  assistantEntries: AssistantEntry[],
  latestAssistant: AssistantEntry | null,
  options?: DemoLandBranchOptions,
): boolean {
  if (options?.summaryText?.trim() || options?.skipSummarization) return false;
  return assistantEntries.length > 1 || (latestAssistant?.text.length ?? 0) > 2000;
}

function landBranchDemoState(
  session: RemoteSessionState,
  branchId: string,
  options?: DemoLandBranchOptions,
): { next: RemoteSessionState; result: BranchLandResult } | null {
  const branch = (session.sideBranches ?? []).find((b) => b.branchId === branchId);
  if (!branch) return null;
  const nowIso = new Date().toISOString();
  const assistantEntries = collectBranchAssistantEntries(session.entries, branchId);
  const latestAssistant = assistantEntries[assistantEntries.length - 1] ?? null;
  const shouldSummarize = shouldSummarizeDemoBranch(assistantEntries, latestAssistant, options);
  const landedTrace = collectBranchLandedTrace(session.entries, branchId);
  const summaryText = resolveDemoLandSummaryText(branch, latestAssistant, shouldSummarize, landedTrace.length > 0, options?.summaryText);
  const summaryEntryId = `demo-land-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const plan = buildDemoLandSiblingPlan(session, branch, options);
  const landedBy: BranchLandedBy = options?.landedBy ?? "user";
  const summaryEntry = buildLandedSummaryEntry({
    branch, latestAssistant, summaryEntryId, nowIso, summaryText, landedBy, existingGroupId: plan.existingGroupId, landedTrace,
  });
  const nextEntries = applyDemoLandEntries(session.entries, plan, summaryEntry);
  const nextBranches = applyDemoLandBranches(session.sideBranches, branchId, summaryEntryId, plan, landedBy, nowIso);
  const next = withDemoSessionBranchState(session, nextEntries, nextBranches, plan.nextEpoch);
  return {
    next,
    result: {
      sessionId: session.sessionId, branchId, summaryEntryId, directInserted: !shouldSummarize,
      disposedUpstream: true, disposalDeferred: false, mainlineEpoch: plan.nextEpoch, replacedExisting: plan.replacedExisting,
      ...(plan.existingGroupId ? { mergeGroupId: plan.existingGroupId } : {}),
      ...(shouldSummarize ? { summarized: true } : {}),
    },
  };
}

function buildDemoSiblingSummary(session: RemoteSessionState, branch: SideBranchRecord): SideBranchSummaryIndex {
  const branchEntries = session.entries.filter((e) => e.branchId === branch.branchId && !e.detached);
  const latestAssistant = [...branchEntries].reverse().find((e) => e.type === "assistant_message" && e.text.trim().length > 0);
  return {
    branchId: branch.branchId, agentProfileId: branch.agentProfileId, status: branch.status,
    anchorEntryId: branch.anchorEntryId, summaryEntryId: branch.summaryEntryId ?? null,
    title: branch.title ?? null, turnStatus: branch.turnStatus ?? "idle",
    messageCount: branchEntries.filter((e) => e.type === "user_prompt" || e.type === "assistant_message").length,
    summaryPreview:
      latestAssistant && latestAssistant.type === "assistant_message"
        ? stripDemoMarkdownForPreview(latestAssistant.text).slice(0, 240)
        : null,
  };
}

interface DemoResetTargets {
  detachedEntryIds: string[];
  detachedEntrySet: Set<string>;
  detachedBranchIds: string[];
  detachedBranchSet: Set<string>;
  unlandedBranches: DemoResetUndoRecord["unlandedBranches"];
  unlandedBranchSet: Set<string>;
}

function collectDemoResetTargets(session: RemoteSessionState, startIdx: number): DemoResetTargets {
  const detachedEntryIds: string[] = [];
  const detachedEntrySet = new Set<string>();
  for (let i = startIdx; i < session.entries.length; i += 1) {
    const e = session.entries[i];
    if (!e.detached && !e.branchId) {
      detachedEntryIds.push(e.id);
      detachedEntrySet.add(e.id);
    }
  }
  const detachedBranchIds: string[] = [];
  const detachedBranchSet = new Set<string>();
  for (const b of session.sideBranches ?? []) {
    if (b.status !== "detached" && detachedEntrySet.has(b.anchorEntryId)) {
      detachedBranchIds.push(b.branchId);
      detachedBranchSet.add(b.branchId);
    }
  }
  const unlandedBranches: DemoResetUndoRecord["unlandedBranches"] = [];
  const unlandedBranchSet = new Set<string>();
  for (const b of session.sideBranches ?? []) {
    if (!detachedBranchSet.has(b.branchId) && b.status === "landed" && b.summaryEntryId && detachedEntrySet.has(b.summaryEntryId)) {
      unlandedBranchSet.add(b.branchId);
      unlandedBranches.push({
        branchId: b.branchId, summaryEntryId: b.summaryEntryId ?? null,
        mergeGroupId: b.mergeGroupId ?? null, landedBy: b.landedBy,
      });
    }
  }
  return { detachedEntryIds, detachedEntrySet, detachedBranchIds, detachedBranchSet, unlandedBranches, unlandedBranchSet };
}

export function useC2CDemoBranchEngine({
  activeRemoteRefCurrent,
  remoteSessionsRef,
  setRemoteSessionsByKey,
  nodesRef,
  setNodes,
  onErrorRef,
  demoDynamicDetailsRef,
}: UseC2CDemoBranchEngineOptions) {
  const demoResetUndoRef = useRef<Map<string, DemoResetUndoRecord>>(new Map());

  const clearDemoResetUndo = useCallback(() => {
    demoResetUndoRef.current.clear();
  }, []);

  const updateActiveSessionDemo = useCallback(
    (updater: (session: RemoteSessionState) => RemoteSessionState): RemoteSessionState | null => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref) return null;
      const key = remoteSessionKey(ref.nodeId, ref.sessionId);
      const base = remoteSessionsRef.current[key];
      if (!base) return null;
      const next = updater(base);
      if (next !== base) {
        remoteSessionsRef.current = { ...remoteSessionsRef.current, [key]: next };
        setRemoteSessionsByKey((prev) => ({ ...prev, [key]: next }));
        setNodes((prev) =>
          upsertNodeSessionHeader(prev, ref.nodeId, {
            id: ref.sessionId, nodeId: ref.nodeId,
            activeBranchCount: countActiveBranches(next.sideBranches),
            mainlineEpoch: getMainlineEpoch(next),
          }),
        );
      }
      return next;
    },
    [activeRemoteRefCurrent, remoteSessionsRef, setNodes, setRemoteSessionsByKey],
  );

  const broadcastBranchesDemo = useCallback(
    (ref: RemoteSessionRef, input: DemoBroadcastInput): BranchBroadcastResult | null => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const cur = remoteSessionsRef.current[remoteSessionKey(ref.nodeId, ref.sessionId)];
      if (!cur) return null;

      const epoch = getMainlineEpoch(cur);
      const anchorId = input.anchorEntryId || `demo-anchor-${nowMs}`;
      const createdBranches: SideBranchRecord[] = [];
      const newEntries: SessionEntry[] = [];
      if (!input.anchorEntryId) {
        newEntries.push({
          type: "user_prompt", id: anchorId, timestamp: nowIso, text: input.prompt,
          ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        });
      }

      const demoNode = nodesRef.current.find((n) => n.nodeId === ref.nodeId);
      const demoAgentNames = buildDemoAgentNameMap(demoNode?.agents);
      const sharedMergeGroupId = input.autoLand && input.targets.length >= 2 ? `demo-mg-${nowMs}` : null;
      input.targets.forEach((target, idx) => {
        const built = buildBroadcastTargetArtifacts({
          sessionId: ref.sessionId, anchorId, epoch, nowMs, nowIso, trimmedPrompt: input.prompt,
          returnPolicy: input.returnPolicy, autoLand: input.autoLand, sharedMergeGroupId,
          demoNode, demoAgentNames, target, idx, demoDynamicDetails: demoDynamicDetailsRef.current,
        });
        createdBranches.push(built.branch);
        newEntries.push(...built.entries);
      });

      updateActiveSessionDemo((session) =>
        withDemoSessionBranchState(session, [...session.entries, ...newEntries], [...(session.sideBranches ?? []), ...createdBranches]),
      );
      return { sessionId: ref.sessionId, anchorEntryId: anchorId, mainlineEpoch: epoch, branches: createdBranches };
    },
    [demoDynamicDetailsRef, nodesRef, remoteSessionsRef, updateActiveSessionDemo],
  );

  const createDemoSessionForBroadcast = useCallback(
    (
      input: DemoCreateBroadcastSessionInput,
      title: string,
      primaryAgent: string,
      onSelectSession: (nodeId: string, sessionId: string) => void,
    ): string => {
      const sessionId = `sess_demo_${Date.now()}`;
      const demoAgent = nodesRef.current.find((n) => n.nodeId === input.nodeId)?.agents?.find((a) => a.id === primaryAgent);
      const projectedOpts = demoAgent?.configOptions?.length
        ? projectAgentConfigOptions(demoAgent, { modelId: input.modelId, thoughtLevel: input.thoughtLevel, modeId: input.modeId })
        : buildDemoConfigOptions(primaryAgent);
      const createdHeader: RemoteSessionHeader = {
        id: sessionId, nodeId: input.nodeId, title, projectId: input.projectId,
        workspacePath: input.workspacePath || "/workspace/polyglot-server", worktreeBranch: "main",
        agentId: primaryAgent, status: "idle", entryCount: 0, ...extractHeaderConfigSummary(projectedOpts),
      };
      const initialState: RemoteSessionState = {
        ...createInitialRemoteSessionState(input.nodeId, sessionId, createdHeader),
        loading: false, configOptions: projectedOpts,
      };
      const key = remoteSessionKey(input.nodeId, sessionId);
      remoteSessionsRef.current = { ...remoteSessionsRef.current, [key]: initialState };
      setNodes((prev) => upsertNodeSessionHeader(prev, input.nodeId, createdHeader));
      setRemoteSessionsByKey((prev) => ({ ...prev, [key]: initialState }));
      onSelectSession(input.nodeId, sessionId);
      return sessionId;
    },
    [nodesRef, remoteSessionsRef, setNodes, setRemoteSessionsByKey],
  );

  const sendBranchPromptDemo = useCallback(
    (ref: RemoteSessionRef, branchId: string, prompt: string) => {
      const nowIso = new Date().toISOString();
      const thoughtId = `demo-br-t-${Date.now()}`;
      const { detail, byteSize } = buildDemoThoughtEntryDetail(
        ref.sessionId,
        thoughtId,
        "Cross-checking branch context against mainline anchor before answering follow-up.",
      );
      demoDynamicDetailsRef.current.set(thoughtId, detail);

      updateActiveSessionDemo((session) => {
        const branch = (session.sideBranches ?? []).find((b) => b.branchId === branchId);
        if (!branch) return session;
        const nextEntries: SessionEntry[] = [
          ...session.entries,
          { type: "user_prompt", id: `demo-br-u-${Date.now()}`, timestamp: nowIso, branchId, text: prompt },
          {
            type: "thought", id: thoughtId, timestamp: nowIso, startedAt: nowIso, completedAt: nowIso,
            durationMs: 120, agentId: branch.agentProfileId, branchId, detailTag: `sha256:${thoughtId}`,
            details: [{ kind: "thought", byteSize, count: 1 }],
          },
          {
            type: "assistant_message", id: `demo-br-a-${Date.now()}`, timestamp: nowIso,
            agentId: branch.agentProfileId, branchId, isStreaming: false,
            text: `Follow-up in **${branch.title || branch.agentProfileId}**:\n\nConfirmed \`${prompt}\`. Ready to land or re-land onto mainline whenever you choose.`,
          },
        ];
        const nextBranches = (session.sideBranches ?? []).map((b) =>
          b.branchId === branchId
            ? { ...b, updatedAt: nowIso, hasUnlandedUpdates: b.status === "landed" ? true : b.hasUnlandedUpdates }
            : b,
        );
        return { ...session, seq: session.seq + 1, entries: nextEntries, sideBranches: nextBranches };
      });
    },
    [demoDynamicDetailsRef, updateActiveSessionDemo],
  );

  const landSingleBranchDemo = useCallback(
    (ref: RemoteSessionRef, branchId: string, options?: DemoLandBranchOptions): BranchLandResult | null => {
      const base = remoteSessionsRef.current[remoteSessionKey(ref.nodeId, ref.sessionId)];
      if (!base) return null;
      const applied = landBranchDemoState(base, branchId, options);
      if (!applied) return null;
      updateActiveSessionDemo(() => applied.next);
      return applied.result;
    },
    [remoteSessionsRef, updateActiveSessionDemo],
  );

  const landBranchesBatchDemo = useCallback(
    (ref: RemoteSessionRef, branchIds: string[], options?: DemoLandBranchesBatchOptions): BranchLandBatchResult | null => {
      const base = remoteSessionsRef.current[remoteSessionKey(ref.nodeId, ref.sessionId)];
      if (!base) return null;
      const items: BranchLandBatchResult["items"] = [];
      let finalEpoch = getMainlineEpoch(base);
      const batchGroupId = options?.mergeGroupId || `demo-mg-${Date.now()}`;
      let cur = base;
      branchIds.forEach((id, idx) => {
        const applied = landBranchDemoState(cur, id, {
          switchAdopted: idx === 0 ? Boolean(options?.switchAdopted) : false,
          summaryText: options?.summaryTexts?.[id],
          landedBy: options?.landedBy,
          mergeGroupId: batchGroupId,
          skipSummarization: options?.skipSummarization,
        });
        if (!applied) return;
        cur = applied.next;
        finalEpoch = applied.result.mainlineEpoch ?? cur.mainlineEpoch ?? 0;
        const r = applied.result;
        items.push({
          branchId: r.branchId, summaryEntryId: r.summaryEntryId, directInserted: r.directInserted,
          disposedUpstream: r.disposedUpstream, disposalDeferred: r.disposalDeferred,
          replacedExisting: r.replacedExisting, mergeGroupId: r.mergeGroupId ?? batchGroupId, summarized: r.summarized,
        });
      });
      if (cur !== base) updateActiveSessionDemo(() => cur);
      return { sessionId: ref.sessionId, mainlineEpoch: finalEpoch, mergeGroupId: batchGroupId, items };
    },
    [remoteSessionsRef, updateActiveSessionDemo],
  );

  const cancelBranchDemo = useCallback(
    (branchId: string) => {
      const nowIso = new Date().toISOString();
      updateActiveSessionDemo((session) => ({
        ...session,
        entries: session.entries.map((e) => {
          if (e.branchId !== branchId) return e;
          if (e.type === "assistant_message" && e.isStreaming) return { ...e, isStreaming: false };
          if (e.type === "thought" && !e.completedAt) return { ...e, completedAt: nowIso };
          return e;
        }),
        sideBranches: (session.sideBranches ?? []).map((b) =>
          b.branchId === branchId ? { ...b, turnStatus: "idle" as const } : b,
        ),
      }));
    },
    [updateActiveSessionDemo],
  );

  const pruneBranchDemo = useCallback(
    (branchId: string) => {
      updateActiveSessionDemo((session) => {
        const epoch = getMainlineEpoch(session);
        const nextBranches = (session.sideBranches ?? []).map((b) =>
          b.branchId === branchId ? { ...b, status: "detached" as const, detachedAtEpoch: epoch } : b,
        );
        const nextEntries = session.entries.map((e) =>
          e.branchId === branchId ? { ...e, detached: true, detachedAtEpoch: epoch } : e,
        );
        return withDemoSessionBranchState(session, nextEntries, nextBranches);
      });
    },
    [updateActiveSessionDemo],
  );

  const restoreBranchDemo = useCallback(
    (branchId: string) => {
      updateActiveSessionDemo((session) => {
        const nextBranches = (session.sideBranches ?? []).map((b) =>
          b.branchId === branchId
            ? { ...b, status: b.summaryEntryId ? ("landed" as const) : ("active" as const), detachedAtEpoch: null }
            : b,
        );
        const nextEntries = session.entries.map((e) =>
          e.branchId === branchId ? { ...e, detached: false, detachedAtEpoch: null } : e,
        );
        return withDemoSessionBranchState(session, nextEntries, nextBranches);
      });
    },
    [updateActiveSessionDemo],
  );

  const updateBranchDemo = useCallback(
    (branchId: string, update: { title?: string; pinned?: boolean; tags?: string[] }) => {
      const nowIso = new Date().toISOString();
      updateActiveSessionDemo((session) => ({
        ...session,
        seq: session.seq + 1,
        sideBranches: (session.sideBranches ?? []).map((b) =>
          b.branchId === branchId
            ? {
                ...b,
                ...(update.title !== undefined ? { title: update.title || null } : {}),
                ...(update.pinned !== undefined ? { pinned: update.pinned } : {}),
                ...(update.tags !== undefined ? { tags: update.tags } : {}),
                updatedAt: nowIso,
              }
            : b,
        ),
      }));
    },
    [updateActiveSessionDemo],
  );

  const peekBranchDemo = useCallback(
    (ref: RemoteSessionRef, branchId?: string): BranchPeekResult | null => {
      const session = remoteSessionsRef.current[remoteSessionKey(ref.nodeId, ref.sessionId)];
      if (!session) return null;
      const target = branchId ? (session.sideBranches ?? []).find((b) => b.branchId === branchId) : null;
      const mainline = session.entries.filter(isActiveMainlineEntry);
      const anchorIdx = target ? mainline.findIndex((e) => e.id === target.anchorEntryId) : -1;
      const mainlineDelta = anchorIdx >= 0 ? mainline.slice(anchorIdx + 1) : mainline.slice(-6);
      const siblingSummaries = (session.sideBranches ?? [])
        .filter(
          (b) =>
            b.status !== "detached" &&
            (!branchId || b.branchId !== branchId) &&
            (!target || b.anchorEntryId === target.anchorEntryId),
        )
        .map((b) => buildDemoSiblingSummary(session, b));
      return { sessionId: ref.sessionId, mainlineEpoch: getMainlineEpoch(session), mainlineDelta, siblingSummaries };
    },
    [remoteSessionsRef],
  );

  const resetMainlineDemo = useCallback(
    (ref: RemoteSessionRef, anchorEntryId: string, includeAnchor: boolean): MainlineResetResult | null => {
      const sessionKey = remoteSessionKey(ref.nodeId, ref.sessionId);
      const session = remoteSessionsRef.current[sessionKey];
      if (!session) return null;

      const prevEpoch = getMainlineEpoch(session);
      const anchorIdx = session.entries.findIndex((e) => e.id === anchorEntryId);
      if (anchorIdx < 0) return null;

      if (includeAnchor && !session.entries.slice(0, anchorIdx).some((e) => !e.branchId && !e.detached)) {
        onErrorRef.current("cannot_reset_first_turn");
        return null;
      }

      const targets = collectDemoResetTargets(session, includeAnchor ? anchorIdx : anchorIdx + 1);
      const unlandedBranchIds = targets.unlandedBranches.map((u) => u.branchId);
      if (targets.detachedEntryIds.length === 0 && targets.detachedBranchIds.length === 0 && unlandedBranchIds.length === 0) {
        return {
          sessionId: session.sessionId, anchorEntryId, previousEpoch: prevEpoch, mainlineEpoch: prevEpoch,
          detachedEntryIds: [], detachedBranchIds: [], unlandedBranchIds: [], invalidatedHandleKeys: [], noOp: true,
        };
      }

      const nextEpoch = prevEpoch + 1;
      const nextEntries = session.entries.map((e) =>
        targets.detachedEntrySet.has(e.id) || (e.branchId && targets.detachedBranchSet.has(e.branchId))
          ? { ...e, detached: true, detachedAtEpoch: nextEpoch }
          : e,
      );
      const nextBranches = (session.sideBranches ?? []).map((b) => {
        if (targets.detachedBranchSet.has(b.branchId)) {
          return { ...b, status: "detached" as const, detachedAtEpoch: nextEpoch };
        }
        if (targets.unlandedBranchSet.has(b.branchId)) {
          return {
            ...b, status: "active" as const, summaryEntryId: null, mergeGroupId: null,
            landedBy: undefined, hasUnlandedUpdates: false,
          };
        }
        return b;
      });

      demoResetUndoRef.current.set(sessionKey, {
        previousEpoch: prevEpoch, nextEpoch,
        detachedEntryIds: targets.detachedEntryIds, detachedBranchIds: targets.detachedBranchIds,
        unlandedBranches: targets.unlandedBranches,
      });
      updateActiveSessionDemo(() => withDemoSessionBranchState(session, nextEntries, nextBranches, nextEpoch));

      return {
        sessionId: session.sessionId, anchorEntryId, previousEpoch: prevEpoch, mainlineEpoch: nextEpoch,
        detachedEntryIds: targets.detachedEntryIds, detachedBranchIds: targets.detachedBranchIds,
        unlandedBranchIds, invalidatedHandleKeys: [], noOp: false,
      };
    },
    [onErrorRef, remoteSessionsRef, updateActiveSessionDemo],
  );

  const undoMainlineResetDemo = useCallback(
    (ref: RemoteSessionRef) => {
      const sessionKey = remoteSessionKey(ref.nodeId, ref.sessionId);
      const snapshot = demoResetUndoRef.current.get(sessionKey);
      updateActiveSessionDemo((session) => {
        const curEpoch = getMainlineEpoch(session);
        if (curEpoch <= 0) return session;
        const unlandedById = new Map((snapshot?.unlandedBranches ?? []).map((u) => [u.branchId, u]));
        const restoredEntries = session.entries.map((e) =>
          e.detached && e.detachedAtEpoch === curEpoch ? { ...e, detached: false, detachedAtEpoch: null } : e,
        );
        const nextBranches = (session.sideBranches ?? []).map((b) => {
          if (b.status === "detached" && b.detachedAtEpoch === curEpoch) {
            return { ...b, status: b.summaryEntryId ? ("landed" as const) : ("active" as const), detachedAtEpoch: null };
          }
          const unlanded = unlandedById.get(b.branchId);
          return unlanded
            ? {
                ...b, status: "landed" as const, summaryEntryId: unlanded.summaryEntryId,
                mergeGroupId: unlanded.mergeGroupId, landedBy: unlanded.landedBy,
              }
            : b;
        });
        const nextEpoch = snapshot ? snapshot.previousEpoch : Math.max(0, curEpoch - 1);
        demoResetUndoRef.current.delete(sessionKey);
        return withDemoSessionBranchState(session, restoredEntries, nextBranches, nextEpoch);
      });
    },
    [updateActiveSessionDemo],
  );

  return {
    clearDemoResetUndo,
    updateActiveSessionDemo,
    broadcastBranchesDemo,
    createDemoSessionForBroadcast,
    sendBranchPromptDemo,
    landSingleBranchDemo,
    landBranchesBatchDemo,
    cancelBranchDemo,
    pruneBranchDemo,
    restoreBranchDemo,
    updateBranchDemo,
    peekBranchDemo,
    resetMainlineDemo,
    undoMainlineResetDemo,
  };
}

export type C2CDemoBranchEngine = ReturnType<typeof useC2CDemoBranchEngine>;
