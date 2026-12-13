import { useState } from "react";
import { KeyRound, Radio, Sparkles } from "lucide-react";

import { ApiError, PolyglotClient } from "../api/client";
import type { ConnectionConfig } from "../api/types";
import type { Locale, Messages } from "../i18n/messages";
import { SupernovaCompassMark } from "./SupernovaCompassMark";

export interface ConnectGateProps {
  initialHubUrl: string;
  messages: Messages;
  locale: Locale;
  onToggleLocale: () => void;
  onConnected: (config: ConnectionConfig) => void;
}

export function ConnectGate({
  initialHubUrl,
  messages,
  locale,
  onToggleLocale,
  onConnected,
}: ConnectGateProps) {
  const [authTab, setAuthTab] = useState<"pair" | "token">("pair");
  const [hubUrl, setHubUrl] = useState(initialHubUrl);
  const [pairingCode, setPairingCode] = useState("");
  const [deviceName, setDeviceName] = useState("Polyglot Web");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanUrl = hubUrl.trim().replace(/\/+$/, "");
    if (!cleanUrl.startsWith("https://") && !cleanUrl.startsWith("http://")) {
      setError("Hub URL must start with https:// or http://");
      return;
    }

    setBusy(true);
    try {
      if (authTab === "pair") {
        const cleanCode = pairingCode.trim();
        if (!cleanCode) {
          setError("Please enter a 12-character pairing code.");
          return;
        }
        const anon = new PolyglotClient(cleanUrl, "");
        const paired = await anon.pair(cleanCode, deviceName.trim() || "Polyglot Web", "client");
        onConnected({ hubUrl: cleanUrl, token: paired.token, demoMode: false });
      } else {
        const cleanTok = token.trim();
        if (!cleanTok) {
          setError("Please enter a valid Bearer token.");
          return;
        }
        const client = new PolyglotClient(cleanUrl, cleanTok);
        await client.me();
        onConnected({ hubUrl: cleanUrl, token: cleanTok, demoMode: false });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.message} (HTTP ${err.status})`);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Connection failed");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gate-backdrop">
      <div className="gate-card">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div className="pill accent mono">
            <SupernovaCompassMark size={14} />
            POLYGLOT
          </div>
          <button type="button" className="icon-btn" onClick={onToggleLocale}>
            <span className="kbd-chip">{locale === "zh" ? "EN" : "中文"}</span>
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <h1>{messages.connectTitle}</h1>
          <p>{messages.connectSubtitle}</p>
        </div>

        <div className="tab-strip" style={{ padding: 0 }}>
          <button
            type="button"
            className={`tab-btn ${authTab === "pair" ? "active" : ""}`}
            onClick={() => {
              setAuthTab("pair");
              setError(null);
            }}
          >
            <Radio size={12} style={{ marginRight: 5, verticalAlign: -2 }} />
            {messages.pairCodeTab}
          </button>
          <button
            type="button"
            className={`tab-btn ${authTab === "token" ? "active" : ""}`}
            onClick={() => {
              setAuthTab("token");
              setError(null);
            }}
          >
            <KeyRound size={12} style={{ marginRight: 5, verticalAlign: -2 }} />
            {messages.tokenTab}
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="field">
            <label htmlFor="hub-url-input">{messages.hubUrlLabel}</label>
            <input
              id="hub-url-input"
              className="text-input"
              type="url"
              placeholder="https://hub.example.com"
              value={hubUrl}
              onChange={(e) => setHubUrl(e.target.value)}
              required
            />
          </div>

          {authTab === "pair" ? (
            <>
              <div className="field">
                <label htmlFor="pair-code-input">{messages.pairCodeLabel}</label>
                <input
                  id="pair-code-input"
                  className="text-input"
                  style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.08em" }}
                  placeholder="XXXX-XXXX-XXXX"
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="field">
                <label htmlFor="device-name-input">{messages.deviceNameLabel}</label>
                <input
                  id="device-name-input"
                  className="text-input"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                />
              </div>
            </>
          ) : (
            <div className="field">
              <label htmlFor="bearer-token-input">{messages.tokenLabel}</label>
              <input
                id="bearer-token-input"
                className="text-input"
                type="password"
                style={{ fontFamily: "var(--font-mono)" }}
                placeholder="pgt_..."
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="off"
              />
            </div>
          )}

          {error && <div className="error-callout">{error}</div>}

          <button type="submit" className="btn-primary" disabled={busy} style={{ height: 36 }}>
            {busy ? "…" : messages.connectAction}
          </button>
        </form>

        <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 12 }}>
          <button
            type="button"
            className="btn-secondary"
            style={{ width: "100%", height: 34 }}
            onClick={() => onConnected({ hubUrl: "", token: "", demoMode: true })}
          >
            <Sparkles size={13} />
            {messages.enterDemoMode}
          </button>
        </div>
      </div>
    </div>
  );
}
