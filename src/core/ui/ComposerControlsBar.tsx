import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  CornerDownLeft,
  Globe,
  Play,
  Shield,
  SlidersHorizontal,
  Square,
  Zap,
} from "lucide-react";

import type {
  ComposerShellMode,
  ModePreference,
  PromptDispatchMode,
  RemoteConfigOption,
} from "../api/types";
import {
  BYPASS_PERMISSIONS_MODE_ID,
  type ResolvedRemoteConfigSlots,
} from "../c2c/remoteSessionState";
import type { Locale, Messages } from "../i18n/messages";
import { PROVIDER_CATALOG } from "../theme/presets";
import { AerospaceSelect, type AerospaceSelectOption } from "./AerospaceSelect";
import {
  isFastSpeedEnabled,
  type ComposerForkContext,
  type ComposerRemoteContext,
} from "./composerTypes";
import { LunarPhaseGlyph, lunarPhaseForChoice } from "./LunarPhaseGlyph";
import { ProviderGlyph } from "./ProviderGlyph";

export interface ExtraOptionsMenuProps {
  options: RemoteConfigOption[];
  disabled: boolean;
  updatingConfigId?: string | null;
  onSetConfig?: (configId: string, value: string) => void;
}

export function ExtraOptionsMenu({
  options,
  disabled,
  updatingConfigId,
  onSetConfig,
}: ExtraOptionsMenuProps) {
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

function buildModeSelectOptions(
  modeOpt: RemoteConfigOption,
  locale: Locale,
): AerospaceSelectOption[] {
  const base: AerospaceSelectOption[] = modeOpt.options.map((c) => ({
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
}

function ConfigToggleFooter({
  opt,
  fallbackTitle,
  icon,
  updatingConfigId,
  onSetConfig,
}: {
  opt: RemoteConfigOption;
  fallbackTitle: string;
  icon?: React.ReactNode;
  updatingConfigId?: string | null;
  onSetConfig?: (configId: string, value: string) => void;
}) {
  return (
    <div className="composer-menu-toggle-row">
      <span className="composer-menu-toggle-label">
        {icon}
        <span>{opt.name || fallbackTitle}</span>
      </span>
      <div className="composer-extra-choices">
        {opt.options.map((c) => (
          <button
            key={c.value}
            type="button"
            className={`composer-extra-chip ${c.value === opt.currentValue ? "active" : ""}`}
            disabled={updatingConfigId === opt.id}
            onClick={() => onSetConfig?.(opt.id, c.value)}
          >
            {c.name}
          </button>
        ))}
      </div>
    </div>
  );
}

function RemoteAgentControl({
  remoteContext,
  remoteAgentOptions,
  agentSelectLabel,
  busy,
  isOffline,
  isSwitching,
  switchingAgentLabel,
}: {
  remoteContext: ComposerRemoteContext;
  remoteAgentOptions: AerospaceSelectOption[];
  agentSelectLabel: string;
  busy: boolean;
  isOffline: boolean;
  isSwitching: boolean;
  switchingAgentLabel: string;
}) {
  if (remoteAgentOptions.length > 0 && remoteContext.onSwitchProvider) {
    return (
      <AerospaceSelect
        ariaLabel={agentSelectLabel}
        value={remoteContext.agentId ?? remoteAgentOptions[0].value}
        options={remoteAgentOptions}
        variant="ghost"
        placement="top"
        menuHeader={agentSelectLabel}
        disabled={busy || isOffline}
        busy={isSwitching}
        title={isSwitching ? switchingAgentLabel : agentSelectLabel}
        onChange={(nextAgent) => remoteContext.onSwitchProvider?.(nextAgent)}
      />
    );
  }
  if (!remoteContext.agentId) return null;
  return (
    <span className="composer-static-agent">
      <ProviderGlyph
        agentId={remoteContext.agentId}
        providerKind={
          remoteContext.agents?.find((a) => a.id === remoteContext.agentId)?.providerKind
        }
        size={13}
        branded
      />
      <span>{remoteContext.agentId}</span>
    </span>
  );
}

function RemoteThoughtControl({
  thought,
  thoughtPhase,
  fastActive,
  speedFooter,
  isOffline,
  isSwitching,
  updatingConfigId,
  onSetConfig,
  reasoningEffortLabel,
}: {
  thought: RemoteConfigOption;
  thoughtPhase: number;
  fastActive: boolean;
  speedFooter?: React.ReactNode;
  isOffline: boolean;
  isSwitching: boolean;
  updatingConfigId?: string | null;
  onSetConfig?: (configId: string, value: string) => void;
  reasoningEffortLabel: string;
}) {
  return (
    <>
      <span className="composer-micro-dot" aria-hidden="true" />
      <AerospaceSelect
        ariaLabel={reasoningEffortLabel}
        value={thought.currentValue}
        options={thought.options.map((c) => ({
          value: c.value,
          label: c.name,
          description: c.description,
          group: c.group,
          icon: <LunarPhaseGlyph phase={lunarPhaseForChoice(thought.options, c.value)} size={13} />,
        }))}
        variant="ghost"
        placement="top"
        icon={<LunarPhaseGlyph phase={thoughtPhase} size={13} />}
        trailingBadge={fastActive ? <Zap size={10.5} className="fast-bolt-active" /> : undefined}
        menuHeader={thought.name || reasoningEffortLabel}
        menuFooter={speedFooter}
        disabled={isOffline}
        busy={isSwitching || updatingConfigId === thought.id}
        title={thought.description || thought.name}
        onChange={(val) => onSetConfig?.(thought.id, val)}
      />
    </>
  );
}

function RemoteModeControl({
  mode,
  collabFooter,
  locale,
  isOffline,
  isSwitching,
  updatingConfigId,
  onSetConfig,
  executionModeLabel,
}: {
  mode: RemoteConfigOption;
  collabFooter?: React.ReactNode;
  locale: Locale;
  isOffline: boolean;
  isSwitching: boolean;
  updatingConfigId?: string | null;
  onSetConfig?: (configId: string, value: string) => void;
  executionModeLabel: string;
}) {
  return (
    <>
      <span className="composer-micro-dot" aria-hidden="true" />
      <AerospaceSelect
        ariaLabel={executionModeLabel}
        value={mode.currentValue}
        options={buildModeSelectOptions(mode, locale)}
        variant="ghost"
        placement="top"
        align="right"
        className={
          mode.currentValue === BYPASS_PERMISSIONS_MODE_ID ? "composer-mode-bypass" : undefined
        }
        icon={<Shield size={11.5} />}
        menuHeader={mode.name || executionModeLabel}
        menuFooter={collabFooter}
        disabled={isOffline}
        busy={isSwitching || updatingConfigId === mode.id}
        title={mode.description || mode.name}
        onChange={(val) => onSetConfig?.(mode.id, val)}
      />
    </>
  );
}

export interface RemoteControlsStripProps {
  remoteContext: ComposerRemoteContext;
  slots: ResolvedRemoteConfigSlots;
  busy: boolean;
  heroMode: boolean;
  locale: Locale;
  messages: Messages;
}

export function RemoteControlsStrip({
  remoteContext,
  slots,
  busy,
  heroMode,
  locale,
  messages,
}: RemoteControlsStripProps) {
  const remoteAgentOptions = useMemo<AerospaceSelectOption[]>(() => {
    const agents = remoteContext.agents ?? [];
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
      disabled: a.installed === false && a.id !== remoteContext.agentId,
    }));
  }, [remoteContext.agents, remoteContext.agentId, messages.notInstalled]);

  const agentSelectLabel =
    remoteContext.agentMenuLabel ?? (heroMode ? messages.agentLabel : messages.switchAgentLabel);

  const thoughtPhase = useMemo(
    () =>
      slots.thought
        ? lunarPhaseForChoice(slots.thought.options, slots.thought.currentValue)
        : 0.5,
    [slots.thought],
  );

  const fastActive = isFastSpeedEnabled(slots.speed);
  const isOffline = Boolean(remoteContext.offline);
  const isSwitching = Boolean(remoteContext.switchingProvider);

  const speedFooter =
    slots.speed && slots.speed.options.length >= 2 ? (
      <ConfigToggleFooter
        opt={slots.speed}
        fallbackTitle="Fast mode"
        icon={<Zap size={12} className={fastActive ? "fast-bolt-active" : ""} />}
        updatingConfigId={remoteContext.updatingConfigId}
        onSetConfig={remoteContext.onSetConfig}
      />
    ) : undefined;

  const collabFooter =
    slots.collaboration && slots.collaboration.options.length >= 2 ? (
      <ConfigToggleFooter
        opt={slots.collaboration}
        fallbackTitle="Collaboration"
        updatingConfigId={remoteContext.updatingConfigId}
        onSetConfig={remoteContext.onSetConfig}
      />
    ) : undefined;

  return (
    <>
      <RemoteAgentControl
        remoteContext={remoteContext}
        remoteAgentOptions={remoteAgentOptions}
        agentSelectLabel={agentSelectLabel}
        busy={busy}
        isOffline={isOffline}
        isSwitching={isSwitching}
        switchingAgentLabel={messages.switchingAgent}
      />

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
            disabled={isOffline}
            busy={isSwitching || remoteContext.updatingConfigId === slots.model.id}
            title={slots.model.description || slots.model.name}
            onChange={(val) => remoteContext.onSetConfig?.(slots.model!.id, val)}
          />
        </>
      )}

      {slots.thought && (
        <RemoteThoughtControl
          thought={slots.thought}
          thoughtPhase={thoughtPhase}
          fastActive={fastActive}
          speedFooter={speedFooter}
          isOffline={isOffline}
          isSwitching={isSwitching}
          updatingConfigId={remoteContext.updatingConfigId}
          onSetConfig={remoteContext.onSetConfig}
          reasoningEffortLabel={messages.reasoningEffortLabel}
        />
      )}

      {slots.mode && (
        <RemoteModeControl
          mode={slots.mode}
          collabFooter={collabFooter}
          locale={locale}
          isOffline={isOffline}
          isSwitching={isSwitching}
          updatingConfigId={remoteContext.updatingConfigId}
          onSetConfig={remoteContext.onSetConfig}
          executionModeLabel={messages.executionModeLabel}
        />
      )}

      {slots.extras.length > 0 && (
        <ExtraOptionsMenu
          options={slots.extras}
          disabled={isOffline || isSwitching}
          updatingConfigId={remoteContext.updatingConfigId}
          onSetConfig={remoteContext.onSetConfig}
        />
      )}
    </>
  );
}

export interface CloudControlsStripProps {
  providerId: string;
  model: string;
  modePreference: ModePreference;
  enableGoogleSearch: boolean;
  lockSessionConfig: boolean;
  busy: boolean;
  onSelectProvider: (providerId: string) => void;
  onSelectModel: (model: string) => void;
  onSelectMode: (mode: ModePreference) => void;
  onToggleGoogleSearch: () => void;
  messages: Messages;
}

export function CloudControlsStrip({
  providerId,
  model,
  modePreference,
  enableGoogleSearch,
  lockSessionConfig,
  busy,
  onSelectProvider,
  onSelectModel,
  onSelectMode,
  onToggleGoogleSearch,
  messages,
}: CloudControlsStripProps) {
  const providerMeta =
    PROVIDER_CATALOG.find((p) => p.id === providerId) ?? PROVIDER_CATALOG[0];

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

  return (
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
  );
}

export interface ComposerActionButtonProps {
  shellMode: ComposerShellMode | null;
  busy: boolean;
  canDispatchWhileBusy: boolean;
  isDisabledSend: boolean;
  forkContext: ComposerForkContext | null;
  broadcastEnabled: boolean;
  canBroadcast: boolean;
  broadcastSlotsCount: number;
  onDispatchSubmit: (overrideDispatchMode?: PromptDispatchMode) => void;
  onStop: () => void;
  messages: Messages;
}

function resolveIdleSendLabel({
  forkContext,
  broadcastEnabled,
  canBroadcast,
  broadcastSlotsCount,
  messages,
}: Pick<
  ComposerActionButtonProps,
  "forkContext" | "broadcastEnabled" | "canBroadcast" | "broadcastSlotsCount" | "messages"
>): string {
  if (forkContext && canBroadcast && broadcastSlotsCount > 0) {
    return messages.composerForkSendAction(broadcastSlotsCount);
  }
  if (broadcastEnabled && canBroadcast && broadcastSlotsCount > 0) {
    return messages.composerBroadcastSendAction(broadcastSlotsCount);
  }
  return messages.send;
}

export function ComposerActionButton({
  shellMode,
  busy,
  canDispatchWhileBusy,
  isDisabledSend,
  forkContext,
  broadcastEnabled,
  canBroadcast,
  broadcastSlotsCount,
  onDispatchSubmit,
  onStop,
  messages,
}: ComposerActionButtonProps) {
  if (shellMode !== null) {
    const isLocalOnlyShell = shellMode === "localOnly";
    return (
      <button
        type="button"
        className={`composer-action-btn shell-run ${isLocalOnlyShell ? "private" : "shared"}`}
        disabled={isDisabledSend}
        onClick={() => onDispatchSubmit()}
        title={messages.shellRunAction}
        aria-label={messages.shellRunAction}
      >
        <Play size={13} fill="currentColor" />
      </button>
    );
  }

  if (busy) {
    if (canDispatchWhileBusy && !isDisabledSend) {
      return (
        <div className="composer-busy-actions">
          <button
            type="button"
            className="composer-action-btn steer"
            onClick={() => onDispatchSubmit("steer")}
            title={messages.composerSteer}
            aria-label={messages.composerSteer}
          >
            <CornerDownLeft size={13.5} />
          </button>
          <button
            type="button"
            className="composer-action-btn send"
            onClick={() => onDispatchSubmit("enqueue")}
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
      );
    }
    return (
      <button
        type="button"
        className="composer-action-btn stop"
        onClick={onStop}
        title={messages.stop}
        aria-label={messages.stop}
      >
        <Square size={12} fill="currentColor" />
      </button>
    );
  }

  const sendLabel = resolveIdleSendLabel({
    forkContext,
    broadcastEnabled,
    canBroadcast,
    broadcastSlotsCount,
    messages,
  });

  return (
    <button
      type="button"
      className="composer-action-btn send"
      disabled={isDisabledSend}
      onClick={() => onDispatchSubmit()}
      title={sendLabel}
      aria-label={sendLabel}
    >
      <ArrowUp size={15} strokeWidth={2.25} />
    </button>
  );
}
