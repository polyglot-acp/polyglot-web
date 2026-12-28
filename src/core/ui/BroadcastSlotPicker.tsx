import { useMemo } from "react";
import { AlertTriangle, Plus, X } from "lucide-react";

import {
  MAX_BROADCAST_TARGETS,
  type BranchTargetSpec,
  type BroadcastTargetSlot,
  type HubNodeAgent,
} from "../api/types";
import {
  projectAgentConfigOptions,
  resolveRemoteConfigSlots,
} from "../c2c/remoteSessionState";
import type { Messages } from "../i18n/messages";
import { AerospaceSelect, type AerospaceSelectOption } from "./AerospaceSelect";
import { isAgentAvailable } from "./branchHelpers";
import { LunarPhaseGlyph, lunarPhaseForChoice } from "./LunarPhaseGlyph";
import { ProviderGlyph } from "./ProviderGlyph";

export const BROADCAST_SOFT_CONCURRENCY_WARN_THRESHOLD = 4;

export function buildSlotForAgent(
  agent: HubNodeAgent,
  preferred?: { modelId?: string; thoughtLevel?: string },
): BroadcastTargetSlot {
  const projected = projectAgentConfigOptions(agent, {
    modelId: preferred?.modelId ?? null,
    thoughtLevel: preferred?.thoughtLevel ?? null,
  });
  const slots = resolveRemoteConfigSlots(projected);
  const modelId = slots.model?.currentValue || undefined;
  const modelName = modelId
    ? slots.model?.options.find((c) => c.value === modelId)?.name ?? modelId
    : undefined;
  const thoughtLevel = slots.thought?.currentValue || undefined;
  return {
    agentId: agent.id,
    ...(modelId ? { modelId } : {}),
    ...(modelName ? { modelName } : {}),
    ...(thoughtLevel ? { thoughtLevel } : {}),
  };
}

export function sanitizeBroadcastSlots(
  saved: readonly BroadcastTargetSlot[] | undefined,
  agents: readonly HubNodeAgent[],
  activeAgentId?: string,
): BroadcastTargetSlot[] {
  const available = agents.filter(isAgentAvailable);
  if (available.length === 0) return [];
  const byId = new Map(available.map((a) => [a.id, a]));

  const restored: BroadcastTargetSlot[] = [];
  for (const raw of saved ?? []) {
    if (restored.length >= MAX_BROADCAST_TARGETS) break;
    const agent = byId.get(raw.agentId);
    if (!agent) continue;
    restored.push(
      buildSlotForAgent(agent, {
        modelId: raw.modelId,
        thoughtLevel: raw.thoughtLevel,
      }),
    );
  }
  if (restored.length > 0) return restored;

  const defaults: BroadcastTargetSlot[] = [];
  const primary = (activeAgentId ? byId.get(activeAgentId) : undefined) ?? available[0];
  if (primary) {
    defaults.push(buildSlotForAgent(primary));
  }
  for (const ag of available) {
    if (defaults.length >= 2) break;
    if (ag.id === primary?.id) continue;
    defaults.push(buildSlotForAgent(ag));
  }
  if (defaults.length === 1 && primary) {
    const primarySlots = resolveRemoteConfigSlots(projectAgentConfigOptions(primary));
    const altModel = primarySlots.model?.options.find(
      (c) => c.value !== defaults[0].modelId,
    );
    if (altModel) {
      defaults.push(buildSlotForAgent(primary, { modelId: altModel.value }));
    }
  }
  return defaults;
}

export function pickNextAdditionalSlot(
  current: readonly BroadcastTargetSlot[],
  agents: readonly HubNodeAgent[],
): BroadcastTargetSlot | null {
  const available = agents.filter(isAgentAvailable);
  if (available.length === 0 || current.length >= MAX_BROADCAST_TARGETS) return null;

  const usedAgentIds = new Set(current.map((s) => s.agentId));
  const unusedAgent = available.find((a) => !usedAgentIds.has(a.id));
  if (unusedAgent) {
    return buildSlotForAgent(unusedAgent);
  }

  const usedModelKeys = new Set(
    current.map((s) => `${s.agentId}::${s.modelId ?? ""}`),
  );
  for (const agent of available) {
    const slots = resolveRemoteConfigSlots(projectAgentConfigOptions(agent));
    for (const opt of slots.model?.options ?? []) {
      const key = `${agent.id}::${opt.value}`;
      if (!usedModelKeys.has(key)) {
        return buildSlotForAgent(agent, { modelId: opt.value });
      }
    }
  }

  const usedTriples = new Set(
    current.map((s) => `${s.agentId}::${s.modelId ?? ""}::${s.thoughtLevel ?? ""}`),
  );
  for (const agent of available) {
    const baseSlots = resolveRemoteConfigSlots(projectAgentConfigOptions(agent));
    const modelIds = baseSlots.model?.options.map((o) => o.value) ?? [undefined];
    for (const mId of modelIds) {
      const projected = resolveRemoteConfigSlots(
        projectAgentConfigOptions(agent, { modelId: mId ?? null }),
      );
      for (const eff of projected.thought?.options ?? []) {
        const key = `${agent.id}::${mId ?? ""}::${eff.value}`;
        if (!usedTriples.has(key)) {
          return buildSlotForAgent(agent, { modelId: mId, thoughtLevel: eff.value });
        }
      }
    }
  }

  return buildSlotForAgent(available[0]);
}

export function slotToBranchTargetSpec(
  slot: BroadcastTargetSlot,
  agents: readonly HubNodeAgent[],
): BranchTargetSpec {
  const agent = agents.find((a) => a.id === slot.agentId);
  const projected = agent
    ? resolveRemoteConfigSlots(
        projectAgentConfigOptions(agent, {
          modelId: slot.modelId ?? null,
          thoughtLevel: slot.thoughtLevel ?? null,
        }),
      )
    : null;

  const configOverrides: Record<string, string> = {};
  if (slot.modelId) {
    configOverrides.model = slot.modelId;
  }
  if (slot.thoughtLevel) {
    configOverrides.thought_level = slot.thoughtLevel;
  }

  const modelLabel =
    slot.modelName ||
    (slot.modelId
      ? projected?.model?.options.find((c) => c.value === slot.modelId)?.name ?? slot.modelId
      : undefined);
  const effortLabel = slot.thoughtLevel
    ? projected?.thought?.options.find((c) => c.value === slot.thoughtLevel)?.name ??
      slot.thoughtLevel
    : undefined;
  const title = modelLabel
    ? effortLabel
      ? `${modelLabel} · ${effortLabel}`
      : modelLabel
    : undefined;

  return {
    agentProfileId: slot.agentId,
    ...(title ? { title } : {}),
    ...(Object.keys(configOverrides).length > 0 ? { configOverrides } : {}),
  };
}

export interface BroadcastSlotPickerProps {
  agents: readonly HubNodeAgent[];
  slots: readonly BroadcastTargetSlot[];
  onChangeSlots: (next: BroadcastTargetSlot[]) => void;
  disabled?: boolean;
  messages: Messages;
}

export function BroadcastSlotPicker({
  agents,
  slots,
  onChangeSlots,
  disabled = false,
  messages,
}: BroadcastSlotPickerProps) {
  const availableAgents = useMemo(() => agents.filter(isAgentAvailable), [agents]);

  const providerOptions = useMemo<AerospaceSelectOption[]>(
    () =>
      availableAgents.map((a) => ({
        value: a.id,
        label: a.name || a.id,
        badge: a.tierLabel ?? a.version ?? null,
        icon: (
          <ProviderGlyph
            agentId={a.id}
            providerKind={a.providerKind}
            size={12.5}
            branded
          />
        ),
      })),
    [availableAgents],
  );

  const canAdd =
    !disabled &&
    availableAgents.length > 0 &&
    slots.length < MAX_BROADCAST_TARGETS;

  const handleAddSlot = () => {
    const nextSlot = pickNextAdditionalSlot(slots, availableAgents);
    if (!nextSlot) return;
    onChangeSlots([...slots, nextSlot]);
  };

  const handleRemoveSlot = (index: number) => {
    if (slots.length <= 1) return;
    onChangeSlots(slots.filter((_, i) => i !== index));
  };

  const handleChangeAgent = (index: number, nextAgentId: string) => {
    const agent = availableAgents.find((a) => a.id === nextAgentId);
    if (!agent) return;
    const updated = buildSlotForAgent(agent);
    onChangeSlots(slots.map((s, i) => (i === index ? updated : s)));
  };

  const handleChangeModel = (index: number, nextModelId: string) => {
    const cur = slots[index];
    const agent = availableAgents.find((a) => a.id === cur.agentId);
    if (!agent) return;
    const updated = buildSlotForAgent(agent, {
      modelId: nextModelId,
      thoughtLevel: cur.thoughtLevel,
    });
    onChangeSlots(slots.map((s, i) => (i === index ? updated : s)));
  };

  const handleChangeThought = (index: number, nextThought: string) => {
    const cur = slots[index];
    const agent = availableAgents.find((a) => a.id === cur.agentId);
    if (!agent) return;
    const updated = buildSlotForAgent(agent, {
      modelId: cur.modelId,
      thoughtLevel: nextThought,
    });
    onChangeSlots(slots.map((s, i) => (i === index ? updated : s)));
  };

  return (
    <div className="broadcast-slot-picker" data-testid="broadcast-slot-picker">
      <div className="broadcast-slot-list" data-testid="broadcast-slot-list">
        {slots.map((slot, index) => {
          const agent = availableAgents.find((a) => a.id === slot.agentId) ?? null;
          const projected = agent
            ? resolveRemoteConfigSlots(
                projectAgentConfigOptions(agent, {
                  modelId: slot.modelId ?? null,
                  thoughtLevel: slot.thoughtLevel ?? null,
                }),
              )
            : null;
          const modelOpt = projected?.model ?? null;
          const thoughtOpt = projected?.thought ?? null;
          const thoughtPhase = thoughtOpt
            ? lunarPhaseForChoice(thoughtOpt.options, thoughtOpt.currentValue)
            : 0.5;

          return (
            <div
              key={`${index}-${slot.agentId}`}
              className="broadcast-slot-pill"
              data-testid={`broadcast-slot-${index}`}
            >
              <AerospaceSelect
                ariaLabel={`${messages.composerBroadcastSlotProviderAria} #${index + 1}`}
                value={slot.agentId}
                options={providerOptions}
                variant="ghost"
                placement="top"
                size="sm"
                disabled={disabled || providerOptions.length <= 1}
                menuHeader={messages.agentLabel}
                onChange={(nextAgentId) => handleChangeAgent(index, nextAgentId)}
              />

              {modelOpt && modelOpt.options.length > 0 && (
                <>
                  <span className="broadcast-slot-sep" aria-hidden="true">
                    ·
                  </span>
                  <AerospaceSelect
                    ariaLabel={`${messages.composerBroadcastSlotModelAria} #${index + 1}`}
                    value={slot.modelId ?? modelOpt.currentValue}
                    options={modelOpt.options.map((c) => ({
                      value: c.value,
                      label: c.name,
                      description: c.description,
                      group: c.group,
                    }))}
                    variant="ghost"
                    placement="top"
                    size="sm"
                    disabled={disabled}
                    menuHeader={modelOpt.name || messages.modelLabel}
                    onChange={(nextModelId) => handleChangeModel(index, nextModelId)}
                  />
                </>
              )}

              {thoughtOpt && thoughtOpt.options.length > 0 && (
                <>
                  <span className="broadcast-slot-sep" aria-hidden="true">
                    ·
                  </span>
                  <AerospaceSelect
                    ariaLabel={`${messages.composerBroadcastSlotEffortAria} #${index + 1}`}
                    value={slot.thoughtLevel ?? thoughtOpt.currentValue}
                    options={thoughtOpt.options.map((c) => ({
                      value: c.value,
                      label: c.name,
                      description: c.description,
                      group: c.group,
                      icon: (
                        <LunarPhaseGlyph
                          phase={lunarPhaseForChoice(thoughtOpt.options, c.value)}
                          size={12}
                        />
                      ),
                    }))}
                    variant="ghost"
                    placement="top"
                    size="sm"
                    icon={<LunarPhaseGlyph phase={thoughtPhase} size={12} />}
                    disabled={disabled}
                    menuHeader={thoughtOpt.name || messages.reasoningEffortLabel}
                    onChange={(nextThought) => handleChangeThought(index, nextThought)}
                  />
                </>
              )}

              <button
                type="button"
                className="broadcast-slot-remove"
                disabled={disabled || slots.length <= 1}
                aria-label={`${messages.composerBroadcastRemoveTarget} #${index + 1}`}
                title={messages.composerBroadcastRemoveTarget}
                onClick={() => handleRemoveSlot(index)}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          data-testid="broadcast-add-slot"
          className="broadcast-slot-add-btn"
          disabled={!canAdd}
          onClick={handleAddSlot}
        >
          <Plus size={11.5} />
          <span>{messages.composerBroadcastAddTarget}</span>
        </button>
      </div>

      {slots.length > BROADCAST_SOFT_CONCURRENCY_WARN_THRESHOLD && (
        <div
          className="broadcast-concurrency-hint"
          data-testid="broadcast-concurrency-hint"
          role="status"
        >
          <AlertTriangle size={12} />
          <span>{messages.composerBroadcastHighConcurrencyHint(slots.length)}</span>
        </div>
      )}
    </div>
  );
}
