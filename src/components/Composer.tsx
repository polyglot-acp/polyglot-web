import { useEffect, useRef } from "react";
import { ArrowUp, Globe, Square } from "lucide-react";

import type { ModePreference } from "../api/types";
import type { Messages } from "../i18n/messages";
import { PROVIDER_CATALOG } from "../theme/presets";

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
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  messages: Messages;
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
  textareaRef,
  messages,
}: ComposerProps) {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const activeRef = textareaRef ?? internalRef;

  const providerMeta =
    PROVIDER_CATALOG.find((p) => p.id === providerId) ?? PROVIDER_CATALOG[0];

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
      if (!busy && value.trim().length > 0) {
        onSubmit();
      }
    }
  }

  return (
    <div className="composer-card">
      <textarea
        ref={activeRef}
        className="composer-textarea"
        placeholder={messages.composerPlaceholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        rows={2}
        aria-label={messages.composerPlaceholder}
      />

      <div className="composer-controls">
        <div className="composer-controls-left">
          <select
            className="quiet-select"
            aria-label="Provider"
            value={providerId}
            disabled={lockSessionConfig || busy}
            onChange={(e) => onSelectProvider(e.target.value)}
          >
            {PROVIDER_CATALOG.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <select
            className="quiet-select"
            aria-label="Model"
            value={model}
            disabled={busy}
            onChange={(e) => onSelectModel(e.target.value)}
          >
            {providerMeta.suggestedModels.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          {!lockSessionConfig && (
            <select
              className="quiet-select"
              aria-label="Execution Track"
              value={modePreference}
              disabled={busy}
              onChange={(e) => onSelectMode(e.target.value as ModePreference)}
            >
              <option value="auto">{messages.trackAuto}</option>
              <option value="direct">{messages.trackDirect}</option>
              <option value="worker">{messages.trackWorker}</option>
              <option value="c2c">{messages.trackC2C}</option>
            </select>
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
            disabled={value.trim().length === 0}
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
