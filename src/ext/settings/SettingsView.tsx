import { GitBranch, LogOut, Monitor, Moon, Sun } from "lucide-react";

import type {
  ConnectionConfig,
  HealthResponse,
  MeResponse,
  UiBranchReturnPolicy,
} from "../../core/api/types";
import type { Locale, Messages } from "../../core/i18n/messages";
import {
  ACCENT_PRESETS,
  type AccentId,
  type ResolvedTheme,
  type ThemeMode,
} from "../../core/theme/presets";
import { atmosphereRegistry } from "../../core/ui/atmosphere/registry";

export interface SettingsViewProps {
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  accent: AccentId;
  atmosphereId: string;
  atmosphereOptions: Readonly<Record<string, string>>;
  locale: Locale;
  showChainOfThought: boolean;
  defaultBranchReturnPolicy: UiBranchReturnPolicy;
  agentAutonomousBranchingEnabled: boolean;
  connection: ConnectionConfig;
  health: HealthResponse | null;
  me: MeResponse | null;
  messages: Messages;
  onChangeTheme: (mode: ThemeMode) => void;
  onChangeAccent: (accent: AccentId) => void;
  onChangeAtmosphere: (pluginId: string) => void;
  onChangeAtmosphereOption: (key: string, value: string) => void;
  onChangeLocale: (locale: Locale) => void;
  onChangeShowChainOfThought: (show: boolean) => void;
  onChangeDefaultBranchReturnPolicy: (policy: UiBranchReturnPolicy) => void;
  onChangeAgentAutonomousBranchingEnabled: (enabled: boolean) => void;
  onDisconnect: () => void;
}

export function SettingsView({
  themeMode,
  resolvedTheme,
  accent,
  atmosphereId,
  atmosphereOptions,
  locale,
  showChainOfThought,
  defaultBranchReturnPolicy,
  agentAutonomousBranchingEnabled,
  connection,
  health,
  me,
  messages,
  onChangeTheme,
  onChangeAccent,
  onChangeAtmosphere,
  onChangeAtmosphereOption,
  onChangeLocale,
  onChangeShowChainOfThought,
  onChangeDefaultBranchReturnPolicy,
  onChangeAgentAutonomousBranchingEnabled,
  onDisconnect,
}: SettingsViewProps) {
  const atmospherePlugins = atmosphereRegistry.list();
  const activeAtmospherePlugin = atmosphereRegistry.resolve(atmosphereId);
  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <h2>{messages.settings}</h2>
          <span className="pill mono">Polyglot Web</span>
        </div>

        <div className="tonal-card">
          <div className="tonal-card-title">{messages.appearance}</div>

          <div className="field">
            <label>{messages.themeMode}</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={`quiet-toggle ${themeMode === "system" ? "active" : ""}`}
                onClick={() => onChangeTheme("system")}
              >
                <Monitor size={13} />
                <span>{messages.themeSystem}</span>
              </button>
              <button
                type="button"
                className={`quiet-toggle ${themeMode === "dark" ? "active" : ""}`}
                onClick={() => onChangeTheme("dark")}
              >
                <Moon size={13} />
                <span>{messages.themeDark}</span>
              </button>
              <button
                type="button"
                className={`quiet-toggle ${themeMode === "light" ? "active" : ""}`}
                onClick={() => onChangeTheme("light")}
              >
                <Sun size={13} />
                <span>{messages.themeLight}</span>
              </button>
            </div>
          </div>

          <div className="field">
            <label>{messages.accentPreset}</label>
            <div className="accent-grid">
              {ACCENT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`accent-tile ${accent === preset.id ? "active" : ""}`}
                  onClick={() => onChangeAccent(preset.id)}
                >
                  <span
                    className="accent-swatch"
                    style={{
                      background:
                        resolvedTheme === "light" ? preset.lightColor : preset.darkColor,
                    }}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>{preset.name}</div>
                    <div
                      style={{
                        fontSize: 10.5,
                        color: "var(--text-muted)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {preset.reference}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>{messages.atmosphereBackdrop}</label>
            <div className="accent-grid">
              {atmospherePlugins.map((plugin) => (
                <button
                  key={plugin.id}
                  type="button"
                  className={`accent-tile ${atmosphereId === plugin.id ? "active" : ""}`}
                  onClick={() => onChangeAtmosphere(plugin.id)}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                      {plugin.label[locale]}
                    </div>
                    <div
                      style={{
                        fontSize: 10.5,
                        color: "var(--text-muted)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {plugin.description[locale]}
                    </div>
                  </div>
                </button>
              ))}
            </div>
            {activeAtmospherePlugin.options && activeAtmospherePlugin.options.length > 0 && (
              <div
                style={{
                  marginTop: 12,
                  paddingTop: 12,
                  borderTop: "1px solid var(--border-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                {activeAtmospherePlugin.options.map((opt) => {
                  const currentVal = atmosphereOptions[opt.key] ?? opt.defaultValue;
                  return (
                    <div
                      key={opt.key}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        {opt.label[locale]}
                      </span>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {opt.choices.map((choice) => (
                          <button
                            key={choice.value}
                            type="button"
                            className={`quiet-toggle ${currentVal === choice.value ? "active" : ""}`}
                            onClick={() => onChangeAtmosphereOption(opt.key, choice.value)}
                          >
                            {choice.label[locale]}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="field">
            <label>{messages.language}</label>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className={`quiet-toggle ${locale === "zh" ? "active" : ""}`}
                onClick={() => onChangeLocale("zh")}
              >
                简体中文
              </button>
              <button
                type="button"
                className={`quiet-toggle ${locale === "en" ? "active" : ""}`}
                onClick={() => onChangeLocale("en")}
              >
                English
              </button>
            </div>
          </div>

          <div className="field">
            <label>{messages.settingsShowChainOfThoughtLabel}</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                data-testid="settings-show-cot-on"
                className={`quiet-toggle ${showChainOfThought ? "active" : ""}`}
                aria-pressed={showChainOfThought}
                onClick={() => onChangeShowChainOfThought(true)}
              >
                {messages.settingsShowChainOfThoughtShow}
              </button>
              <button
                type="button"
                data-testid="settings-show-cot-off"
                className={`quiet-toggle ${!showChainOfThought ? "active" : ""}`}
                aria-pressed={!showChainOfThought}
                onClick={() => onChangeShowChainOfThought(false)}
              >
                {messages.settingsShowChainOfThoughtHide}
              </button>
            </div>
            <span style={{ fontSize: 11.5, color: "var(--text-muted)", lineHeight: 1.45 }}>
              {messages.settingsShowChainOfThoughtHint}
            </span>
          </div>
        </div>

        <div className="tonal-card" data-testid="settings-branching-card">
          <div className="tonal-card-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <GitBranch size={12} />
            <span>{messages.settingsBranchingTitle}</span>
          </div>

          <div className="field">
            <label>{messages.settingsDefaultReturnPolicyLabel}</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {(
                [
                  { id: "direct", label: messages.composerBroadcastPolicyDirect },
                  { id: "manual", label: messages.composerBroadcastPolicyManual },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`quiet-toggle ${defaultBranchReturnPolicy === item.id ? "active" : ""}`}
                  onClick={() => onChangeDefaultBranchReturnPolicy(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 11.5, color: "var(--text-muted)", lineHeight: 1.45 }}>
              {messages.settingsDefaultReturnPolicyHint}
            </span>
          </div>

          <div className="field">
            <label>{messages.settingsAutonomousBranchingLabel}</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={`quiet-toggle ${agentAutonomousBranchingEnabled ? "active" : ""}`}
                onClick={() => onChangeAgentAutonomousBranchingEnabled(true)}
              >
                {messages.settingsEnabled}
              </button>
              <button
                type="button"
                className={`quiet-toggle ${!agentAutonomousBranchingEnabled ? "active" : ""}`}
                onClick={() => onChangeAgentAutonomousBranchingEnabled(false)}
              >
                {messages.settingsDisabled}
              </button>
            </div>
            <span style={{ fontSize: 11.5, color: "var(--text-muted)", lineHeight: 1.45 }}>
              {messages.settingsAutonomousBranchingHint}
            </span>
          </div>
        </div>

        <div className="tonal-card">
          <div className="tonal-card-title">{messages.hubConnection}</div>
          <div className="kv-row">
            <span className="kv-key">Mode</span>
            <span className={`pill mono ${connection.demoMode ? "accent" : "ok"}`}>
              {connection.demoMode ? messages.demoModeBadge : messages.hubConnected}
            </span>
          </div>
          {!connection.demoMode && (
            <div className="kv-row">
              <span className="kv-key">Hub Origin</span>
              <span className="kv-val">{connection.hubUrl}</span>
            </div>
          )}
          {health && (
            <>
              <div className="kv-row">
                <span className="kv-key">Server Version</span>
                <span className="kv-val">{health.version}</span>
              </div>
              <div className="kv-row">
                <span className="kv-key">Storage / Vault</span>
                <span className="kv-val">
                  {health.storageDriver ?? "file"} · vault={String(Boolean(health.vaultConfigured))}
                </span>
              </div>
            </>
          )}
          {me && (
            <div className="kv-row">
              <span className="kv-key">Identity</span>
              <span className="kv-val">
                {me.user.displayName} ({me.role.baseTier}) · {me.device.id}
              </span>
            </div>
          )}
          <div style={{ paddingTop: 6 }}>
            <button type="button" className="btn-secondary" onClick={onDisconnect}>
              <LogOut size={13} />
              <span>{messages.disconnect}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
