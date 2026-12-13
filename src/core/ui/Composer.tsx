import { useEffect, useMemo, useRef } from "react";
import {
  ArrowLeftRight,
  ArrowUp,
  Cpu,
  Globe,
  Monitor,
  SlidersHorizontal,
  Sparkles,
  Square,
} from "lucide-react";

import type {
  HubNodeAgent,
  ModePreference,
  RemoteConfigOption,
} from "../api/types";
import { classifyConfigOptionSlot } from "../c2c/remoteSessionState";
import type { Messages } from "../i18n/messages";
import { PROVIDER_CATALOG } from "../theme/presets";
import { AerospaceSelect, type AerospaceSelectOption } from "./AerospaceSelect";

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

const SLOT_ORDER: Record<"model" | "thought" | "mode" | "other", number> = {
  model: 0,
  thought: 1,
  mode: 2,
  other: 3,
};

function agentBrandColor(agentId: string): string {
  const lower = agentId.toLowerCase();
  if (lower.includes("claude") || lower.includes("anthropic")) return "#d97757";
  if (lower.includes("codex") || lower.includes("openai")) return "#10a37f";
  if (lower.includes("gemini") || lower.includes("agy") || lower.includes("antigravity")) {
    return "#4b8bf5";
  }
  if (lower.includes("grok")) return "#a3abb9";
  if (lower.includes("opencode")) return "#d9a45b";
  return "#86837a";
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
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
        dotColor: p.brandColor,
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
      dotColor: a.installed === false ? "var(--text-muted)" : agentBrandColor(a.id),
      badge: a.installed === false ? messages.notInstalled : a.version ?? null,
      disabled: a.installed === false && a.id !== remoteContext?.agentId,
    }));
  }, [remoteContext?.agents, remoteContext?.agentId, messages.notInstalled]);

  const sortedRemoteConfigOptions = useMemo(() => {
    const opts = remoteContext?.configOptions ?? [];
    return opts
      .filter((o) => o.options.length > 0)
      .slice()
      .sort(
        (a, b) =>
          SLOT_ORDER[classifyConfigOptionSlot(a)] -
          SLOT_ORDER[classifyConfigOptionSlot(b)],
      );
  }, [remoteContext?.configOptions]);

  useEffect(() => {
    const el = activeRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value, activeRef]);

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

  return (
    <div className="composer-card">
      <textarea
        ref={activeRef}
        className="composer-textarea"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        rows={2}
        disabled={Boolean(remoteContext?.offline)}
        aria-label={placeholder}
      />

      <div className="composer-controls">
        <div className="composer-controls-left">
          {remoteContext ? (
            <>
              <span className="pill accent mono">
                <Monitor size={11} />
                C2C · {remoteContext.nodeName}
              </span>

              {remoteAgentOptions.length > 0 && remoteContext.onSwitchProvider ? (
                <AerospaceSelect
                  ariaLabel={messages.switchAgentLabel}
                  value={remoteContext.agentId ?? remoteAgentOptions[0].value}
                  options={remoteAgentOptions}
                  placement="top"
                  icon={<ArrowLeftRight size={11} />}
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
                  <span className="pill mono">{remoteContext.agentId}</span>
                )
              )}

              {sortedRemoteConfigOptions.map((opt) => {
                const slot = classifyConfigOptionSlot(opt);
                const icon =
                  slot === "model" ? (
                    <Cpu size={11} />
                  ) : slot === "thought" ? (
                    <Sparkles size={11} />
                  ) : (
                    <SlidersHorizontal size={11} />
                  );
                const aria =
                  slot === "model"
                    ? messages.modelLabel
                    : slot === "thought"
                      ? messages.reasoningEffortLabel
                      : slot === "mode"
                        ? messages.executionModeLabel
                        : opt.name;

                return (
                  <AerospaceSelect
                    key={opt.id}
                    ariaLabel={aria}
                    value={opt.currentValue}
                    options={opt.options.map((c) => ({
                      value: c.value,
                      label: c.name,
                      description: c.description,
                      group: c.group,
                    }))}
                    placement="top"
                    icon={icon}
                    disabled={
                      Boolean(remoteContext.offline) ||
                      Boolean(remoteContext.switchingProvider)
                    }
                    busy={remoteContext.updatingConfigId === opt.id}
                    title={opt.description || opt.name}
                    onChange={(val) => remoteContext.onSetConfig?.(opt.id, val)}
                  />
                );
              })}
            </>
          ) : (
            <>
              <AerospaceSelect
                ariaLabel="Provider"
                value={providerId}
                options={providerOptions}
                placement="top"
                disabled={lockSessionConfig || busy}
                onChange={onSelectProvider}
              />

              <AerospaceSelect
                ariaLabel="Model"
                value={model}
                options={modelOptions}
                placement="top"
                icon={<Cpu size={11} />}
                disabled={busy}
                onChange={onSelectModel}
              />

              {!lockSessionConfig && (
                <AerospaceSelect
                  ariaLabel="Execution Track"
                  value={modePreference}
                  options={trackOptions}
                  placement="top"
                  disabled={busy}
                  onChange={(val) => onSelectMode(val as ModePreference)}
                />
              )}

              {providerId === "gemini" && (
                <button
                  type="button"
                  className={`quiet-toggle ${enableGoogleSearch ? "active" : ""}`}
                  onClick={onToggleGoogleSearch}
                  disabled={busy}
                  title={messages.googleSearch}
                >
                  <Globe size={13} />
                  <span>{messages.googleSearch}</span>
                </button>
              )}
            </>
          )}
        </div>

        {busy ? (
          <button type="button" className="btn-danger" onClick={onStop}>
            <Square size={12} fill="currentColor" />
            <span>{messages.stop}</span>
          </button>
        ) : (
          <button
            type="button"
            className="btn-primary"
            disabled={isDisabledSend}
            onClick={onSubmit}
          >
            <ArrowUp size={14} />
            <span>{messages.send}</span>
          </button>
        )}
      </div>
    </div>
  );
}
