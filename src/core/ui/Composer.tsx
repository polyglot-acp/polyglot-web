import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Globe,
  Shield,
  SlidersHorizontal,
  Square,
  Zap,
} from "lucide-react";

import type {
  HubNodeAgent,
  ModePreference,
  RemoteConfigOption,
} from "../api/types";
import { resolveRemoteConfigSlots } from "../c2c/remoteSessionState";
import type { Messages } from "../i18n/messages";
import { PROVIDER_CATALOG } from "../theme/presets";
import { AerospaceSelect, type AerospaceSelectOption } from "./AerospaceSelect";
import { LunarPhaseGlyph, lunarPhaseForChoice } from "./LunarPhaseGlyph";
import { ProviderGlyph } from "./ProviderGlyph";

export interface ComposerRemoteContext {
  nodeName: string;
  agentId?: string;
  offline?: boolean;
  agents?: HubNodeAgent[];
  configOptions?: RemoteConfigOption[];
  updatingConfigId?: string | null;
  switchingProvider?: boolean;
  onSetConfig?: (configId: string, value: string) => void;
  onSwitchProvider?: (targetAgentId: string) => void;
}

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  busy: boolean;
  heroMode?: boolean;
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
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  messages: Messages;
}

function isFastSpeedEnabled(opt: RemoteConfigOption | null): boolean {
  if (!opt) return false;
  const v = opt.currentValue.toLowerCase().trim();
  return v !== "" && v !== "off" && v !== "false" && v !== "standard" && v !== "default" && v !== "normal";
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
  textareaRef,
  messages,
}: ComposerProps) {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const activeRef = textareaRef ?? internalRef;

  const providerMeta =
    PROVIDER_CATALOG.find((p) => p.id === providerId) ?? PROVIDER_CATALOG[0];

  const placeholder = remoteContext
    ? messages.remoteComposerPlaceholder(remoteContext.nodeName)
    : messages.composerPlaceholder;

  const isDisabledSend = Boolean(remoteContext?.offline) || value.trim().length === 0;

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
      icon: <ProviderGlyph agentId={a.id} size={13} branded={a.installed !== false} />,
      badge: a.installed === false ? messages.notInstalled : a.version ?? null,
      disabled: a.installed === false && a.id !== remoteContext?.agentId,
    }));
  }, [remoteContext?.agents, remoteContext?.agentId, messages.notInstalled]);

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
    el.style.height = `${Math.min(el.scrollHeight, maxH)}px`;
  }, [value, activeRef, heroMode]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Strict CJK IME composition guard matching polyglot-client.
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!busy && !isDisabledSend) {
        onSubmit();
      }
    }
  }

  const actionButton = busy ? (
    <button
      type="button"
      className="composer-action-btn stop"
      onClick={onStop}
      title={messages.stop}
      aria-label={messages.stop}
    >
      <Square size={12} fill="currentColor" />
    </button>
  ) : (
    <button
      type="button"
      className="composer-action-btn send"
      disabled={isDisabledSend}
      onClick={onSubmit}
      title={messages.send}
      aria-label={messages.send}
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
              ariaLabel={messages.switchAgentLabel}
              value={remoteContext.agentId ?? remoteAgentOptions[0].value}
              options={remoteAgentOptions}
              variant="ghost"
              placement="top"
              menuHeader={messages.switchAgentLabel}
              disabled={busy || Boolean(remoteContext.offline)}
              busy={Boolean(remoteContext.switchingProvider)}
              title={
                remoteContext.switchingProvider
                  ? messages.switchingAgent
                  : messages.switchAgentLabel
              }
              onChange={(nextAgent) => remoteContext.onSwitchProvider?.(nextAgent)}
            />
          ) : (
            remoteContext.agentId && (
              <span className="composer-static-agent">
                <ProviderGlyph agentId={remoteContext.agentId} size={13} branded />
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
                disabled={
                  Boolean(remoteContext.offline) ||
                  Boolean(remoteContext.switchingProvider)
                }
                busy={remoteContext.updatingConfigId === slots.model.id}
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
                disabled={
                  Boolean(remoteContext.offline) ||
                  Boolean(remoteContext.switchingProvider)
                }
                busy={remoteContext.updatingConfigId === slots.thought.id}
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
                options={slots.mode.options.map((c) => ({
                  value: c.value,
                  label: c.name,
                  description: c.description,
                  group: c.group,
                }))}
                variant="ghost"
                placement="top"
                align="right"
                icon={<Shield size={11.5} />}
                menuHeader={slots.mode.name || messages.executionModeLabel}
                menuFooter={collabFooter}
                disabled={
                  Boolean(remoteContext.offline) ||
                  Boolean(remoteContext.switchingProvider)
                }
                busy={remoteContext.updatingConfigId === slots.mode.id}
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

  if (heroMode) {
    return (
      <div className="composer-card hero">
        <textarea
          ref={activeRef}
          className="composer-textarea hero"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={3}
          disabled={Boolean(remoteContext?.offline)}
          aria-label={placeholder}
        />
        <div className="composer-toolbar hero">
          {controlsStrip}
          {actionButton}
        </div>
      </div>
    );
  }

  return (
    <div className="composer-card docked">
      <div className="composer-docked-row">
        <textarea
          ref={activeRef}
          className="composer-textarea docked"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
          disabled={Boolean(remoteContext?.offline)}
          aria-label={placeholder}
        />
        {actionButton}
      </div>
      <div className="composer-toolbar docked">{controlsStrip}</div>
    </div>
  );
}
