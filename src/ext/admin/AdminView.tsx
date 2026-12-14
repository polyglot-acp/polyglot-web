import { useCallback, useEffect, useState } from "react";
import { KeyRound, Plus, ShieldCheck, Trash2, UserPlus } from "lucide-react";

import type { PolyglotClient } from "../../core/api/client";
import type {
  CredentialBindingView,
  DeviceView,
  MeResponse,
  ProfileRecord,
  RoleRecord,
  UserRecord,
} from "../../core/api/types";
import type { Messages } from "../../core/i18n/messages";
import { AerospaceSelect } from "../../core/ui/AerospaceSelect";

export interface AdminViewProps {
  client: PolyglotClient | null;
  demoMode: boolean;
  me: MeResponse | null;
  messages: Messages;
  onRefreshMe: () => Promise<void>;
}

export function AdminView({
  client,
  demoMode,
  me,
  messages,
  onRefreshMe,
}: AdminViewProps) {
  const isAdmin = me?.role.baseTier === "SA" || me?.role.baseTier === "A";
  const [tab, setTab] = useState<"profiles" | "users" | "roles" | "devices">("profiles");
  const [profiles, setProfiles] = useState<ProfileRecord[]>(me?.profiles ?? []);
  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    me?.profiles?.[0]?.id ?? "",
  );
  const [credentials, setCredentials] = useState<CredentialBindingView[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [devices, setDevices] = useState<DeviceView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Forms
  const [newProfileName, setNewProfileName] = useState("");
  const [credProvider, setCredProvider] = useState("gemini");
  const [credMode, setCredMode] = useState<"api_key" | "oauth_home" | "remote_node">("api_key");
  const [credSecret, setCredSecret] = useState("");
  const [credNodeId, setCredNodeId] = useState("");

  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newRoleId, setNewRoleId] = useState("role_member");
  const [mintedCode, setMintedCode] = useState<{ user: string; code: string; expiresAt: string } | null>(null);

  const loadProfilesAndCreds = useCallback(async () => {
    if (demoMode || !client) {
      setProfiles((prev) => (prev.length > 0 ? prev : me?.profiles ?? []));
      setCredentials((prev) =>
        prev.length > 0
          ? prev
          : [
              {
                id: "cred_demo_gemini",
                profileId: me?.profiles?.[0]?.id ?? "prof_demo",
                providerId: "gemini",
                mode: "api_key",
                keyVersion: 1,
                hasSecret: true,
                meta: { masked: "AIza...9f2e" },
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
      );
      return;
    }
    try {
      const list = await client.listProfiles();
      setProfiles(list);
      const targetId =
        (selectedProfileId && list.some((p) => p.id === selectedProfileId)
          ? selectedProfileId
          : list.find((p) => p.isDefault)?.id ?? list[0]?.id) ?? "";
      if (targetId !== selectedProfileId) {
        setSelectedProfileId(targetId);
      }
      if (targetId) {
        setCredentials(await client.listCredentials(targetId));
      } else {
        setCredentials([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load profiles");
    }
  }, [client, demoMode, me?.profiles, selectedProfileId]);

  const loadAdminTables = useCallback(async () => {
    if (!isAdmin) return;
    if (demoMode || !client) {
      setRoles(me?.role ? [me.role] : []);
      setUsers(me?.user ? [me.user] : []);
      setDevices(me?.device ? [me.device] : []);
      return;
    }
    try {
      const [r, u, d] = await Promise.all([
        client.listRoles(),
        client.listUsers(),
        client.listDevices(),
      ]);
      setRoles(r);
      setUsers(u);
      setDevices(d);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin records");
    }
  }, [client, demoMode, isAdmin, me]);

  useEffect(() => {
    void loadProfilesAndCreds();
  }, [loadProfilesAndCreds]);

  useEffect(() => {
    if (tab !== "profiles") {
      void loadAdminTables();
    }
  }, [tab, loadAdminTables]);

  async function handleCreateProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const trimmed = newProfileName.trim();
    if (!trimmed) return;

    const policy = me?.role.capabilityPolicy ?? {
      allowShell: false,
      allowFileWrite: false,
      allowNetwork: true,
      allowComputerUse: false,
      monthlyBudgetCents: 0,
    };

    if (demoMode || !client) {
      const now = new Date().toISOString();
      const created: ProfileRecord = {
        id: `prof_demo_${Date.now()}`,
        userId: me?.user.id ?? "usr_admin",
        name: trimmed,
        isDefault: profiles.length === 0,
        capabilityPolicy: policy,
        createdAt: now,
        updatedAt: now,
      };
      setProfiles((prev) => [...prev, created]);
      setSelectedProfileId(created.id);
      setNewProfileName("");
      setNotice(`Created profile "${created.name}" (demo preview).`);
      return;
    }

    try {
      const created = await client.createProfile({
        name: trimmed,
        isDefault: profiles.length === 0,
        capabilityPolicy: policy,
      });
      setNewProfileName("");
      setSelectedProfileId(created.id);
      setNotice(`Created profile "${created.name}".`);
      await loadProfilesAndCreds();
      await onRefreshMe();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create profile");
    }
  }

  async function handleSaveCredential(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const policy = me?.role.capabilityPolicy ?? {
      allowShell: false,
      allowFileWrite: false,
      allowNetwork: true,
      allowComputerUse: false,
      monthlyBudgetCents: 0,
    };

    if (demoMode || !client) {
      let targetProfileId = selectedProfileId;
      if (!targetProfileId) {
        const now = new Date().toISOString();
        const created: ProfileRecord = {
          id: `prof_demo_${Date.now()}`,
          userId: me?.user.id ?? "usr_admin",
          name: "Default",
          isDefault: true,
          capabilityPolicy: policy,
          createdAt: now,
          updatedAt: now,
        };
        setProfiles((prev) => [...prev, created]);
        setSelectedProfileId(created.id);
        targetProfileId = created.id;
      }
      setCredentials((prev) => [
        ...prev.filter((c) => c.providerId !== credProvider),
        {
          id: `cred_demo_${credProvider}`,
          profileId: targetProfileId,
          providerId: credProvider,
          mode: credMode,
          keyVersion: 1,
          hasSecret: credMode !== "remote_node",
          meta: credMode === "api_key" ? { masked: "sealed" } : { nodeId: credNodeId },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ]);
      setCredSecret("");
      setNotice(`Saved ${credProvider} credential binding (demo preview).`);
      return;
    }

    try {
      let targetProfileId = selectedProfileId;
      if (!targetProfileId) {
        const created = await client.createProfile({
          name: "Default",
          isDefault: true,
          capabilityPolicy: policy,
        });
        targetProfileId = created.id;
        setSelectedProfileId(created.id);
      }
      await client.putCredential(targetProfileId, credProvider, {
        mode: credMode,
        secret: credMode === "remote_node" ? undefined : credSecret.trim(),
        nodeId: credMode === "remote_node" ? credNodeId.trim() : undefined,
      });
      setCredSecret("");
      setNotice(`Sealed ${credProvider} (${credMode}) with AES-256-GCM.`);
      await loadProfilesAndCreds();
      await onRefreshMe();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save credential");
    }
  }

  async function handleDeleteCredential(providerId: string) {
    setError(null);
    if (demoMode || !client) {
      setCredentials((prev) => prev.filter((c) => c.providerId !== providerId));
      return;
    }
    try {
      await client.deleteCredential(selectedProfileId, providerId);
      await loadProfilesAndCreds();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete credential");
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!newUsername.trim()) return;
    if (demoMode || !client) {
      setUsers((prev) => [
        ...prev,
        {
          id: `usr_${Date.now()}`,
          username: newUsername.trim(),
          displayName: newDisplayName.trim() || newUsername.trim(),
          roleId: newRoleId,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ]);
      setNewUsername("");
      setNewDisplayName("");
      return;
    }
    try {
      await client.createUser({
        username: newUsername.trim(),
        displayName: newDisplayName.trim() || newUsername.trim(),
        roleId: newRoleId,
      });
      setNewUsername("");
      setNewDisplayName("");
      setNotice("Created user and seeded default profile.");
      await loadAdminTables();
      await onRefreshMe();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    }
  }

  async function handleMintPairing(user: UserRecord) {
    setError(null);
    if (demoMode || !client) {
      setMintedCode({
        user: user.username,
        code: "DEMO-4242-POLY",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      });
      return;
    }
    try {
      const minted = await client.mintUserPairingCode(user.id, `invite:${user.username}`);
      setMintedCode({
        user: user.username,
        code: minted.pairingCode,
        expiresAt: minted.expiresAt,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to mint pairing code");
    }
  }

  async function handleRevokeDevice(deviceId: string) {
    setError(null);
    if (demoMode || !client) {
      setDevices((prev) =>
        prev.map((d) =>
          d.id === deviceId ? { ...d, revokedAt: new Date().toISOString() } : d,
        ),
      );
      return;
    }
    try {
      await client.revokeDevice(deviceId);
      await loadAdminTables();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke device");
    }
  }

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header">
          <h2>{messages.adminConsole}</h2>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {me && (
              <span className="pill accent mono">
                <ShieldCheck size={12} />
                {me.role.baseTier} · {me.role.name}
              </span>
            )}
            <span className={`pill mono ${me?.vaultConfigured ? "ok" : ""}`}>
              {me?.vaultConfigured ? messages.vaultActive : messages.vaultUnconfigured}
            </span>
          </div>
        </div>

        <div className="tab-strip" style={{ padding: 0 }}>
          <button
            type="button"
            className={`tab-btn ${tab === "profiles" ? "active" : ""}`}
            onClick={() => setTab("profiles")}
          >
            {messages.profilesAndVault}
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                className={`tab-btn ${tab === "users" ? "active" : ""}`}
                onClick={() => setTab("users")}
              >
                {messages.usersAndInvites}
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === "roles" ? "active" : ""}`}
                onClick={() => setTab("roles")}
              >
                {messages.rolesAndPolicy}
              </button>
              <button
                type="button"
                className={`tab-btn ${tab === "devices" ? "active" : ""}`}
                onClick={() => setTab("devices")}
              >
                {messages.devices}
              </button>
            </>
          )}
        </div>

        {error && <div className="error-callout">{error}</div>}
        {notice && (
          <div className="tonal-card" style={{ borderLeft: "2px solid var(--status-ok)" }}>
            <span style={{ fontSize: 12.5, color: "var(--status-ok)" }}>{notice}</span>
          </div>
        )}

        {tab === "profiles" && (
          <>
            <div className="tonal-card">
              <div className="tonal-card-title">{messages.profilesAndVault}</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {profiles.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`quiet-toggle ${selectedProfileId === p.id ? "active" : ""}`}
                    onClick={() => setSelectedProfileId(p.id)}
                  >
                    <span>{p.name}</span>
                    {p.isDefault && <span className="kbd-chip">default</span>}
                  </button>
                ))}
                {profiles.length === 0 && (
                  <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                    Create your first Profile below before binding an API key.
                  </span>
                )}
              </div>

              <form
                onSubmit={handleCreateProfile}
                style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}
              >
                <input
                  className="text-input"
                  style={{ flex: "1 1 220px" }}
                  placeholder="Default · Gemini 4 Hydrogen"
                  aria-label={messages.addProfile}
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  maxLength={64}
                  required
                />
                <button type="submit" className="btn-secondary">
                  <Plus size={13} />
                  {messages.addProfile}
                </button>
              </form>

              <div className="table-scroll-wrap">
                <table className="data-table">
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Mode</th>
                    <th>Vault State</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {credentials.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ color: "var(--text-muted)" }}>
                        No provider credentials bound yet. Add an official Gemini API key below to
                        enable direct cloud streaming.
                      </td>
                    </tr>
                  ) : (
                    credentials.map((c) => (
                      <tr key={c.id}>
                        <td style={{ fontFamily: "var(--font-mono)", fontWeight: 500 }}>
                          {c.providerId}
                        </td>
                        <td>
                          <span className="pill mono">{c.mode}</span>
                        </td>
                        <td>
                          <span className={`pill mono ${c.hasSecret ? "ok" : ""}`}>
                            {c.hasSecret
                              ? `AES-256-GCM v${c.keyVersion}${
                                  typeof c.meta?.masked === "string" && c.meta.masked
                                    ? ` · ${c.meta.masked}`
                                    : ""
                                }`
                              : "node-ref"}
                          </span>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Delete binding"
                            onClick={() => void handleDeleteCredential(c.providerId)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              </div>
            </div>

            <form className="tonal-card" onSubmit={handleSaveCredential}>
              <div className="tonal-card-title">
                <KeyRound size={11} style={{ marginRight: 5, verticalAlign: -1 }} />
                {messages.bindCredential}
              </div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="cred-provider">Provider</label>
                  <AerospaceSelect
                    id="cred-provider"
                    ariaLabel="Provider"
                    value={credProvider}
                    size="md"
                    fullWidth
                    options={[
                      {
                        value: "gemini",
                        label: "Gemini",
                        description: "Gemini 4 Hydrogen / Flash",
                        dotColor: "#4b8bf5",
                      },
                      {
                        value: "openai",
                        label: "OpenAI",
                        description: "GPT-5 / Codex",
                        dotColor: "#10a37f",
                      },
                      {
                        value: "anthropic",
                        label: "Anthropic",
                        description: "Claude Sonnet / Opus",
                        dotColor: "#d97757",
                      },
                    ]}
                    onChange={setCredProvider}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cred-mode">Mode</label>
                  <AerospaceSelect
                    id="cred-mode"
                    ariaLabel="Mode"
                    value={credMode}
                    size="md"
                    fullWidth
                    options={[
                      {
                        value: "api_key",
                        label: "api_key",
                        description: "Direct Cloud + Worker",
                      },
                      {
                        value: "remote_node",
                        label: "remote_node",
                        description: "Personal C2C Desktop",
                      },
                      {
                        value: "oauth_home",
                        label: "oauth_home",
                        description: "Isolated Worker Only",
                      },
                    ]}
                    onChange={(v) =>
                      setCredMode(v as "api_key" | "oauth_home" | "remote_node")
                    }
                  />
                </div>
                {credMode === "remote_node" ? (
                  <div className="field">
                    <label htmlFor="cred-node">Target Node ID</label>
                    <input
                      id="cred-node"
                      className="text-input"
                      placeholder="desktop-home"
                      value={credNodeId}
                      onChange={(e) => setCredNodeId(e.target.value)}
                      required
                    />
                  </div>
                ) : (
                  <div className="field">
                    <label htmlFor="cred-secret">Secret (Sealed at Rest)</label>
                    <input
                      id="cred-secret"
                      className="text-input"
                      type="password"
                      style={{ fontFamily: "var(--font-mono)" }}
                      placeholder="AIza... / sk-..."
                      value={credSecret}
                      onChange={(e) => setCredSecret(e.target.value)}
                      required
                    />
                  </div>
                )}
              </div>
              <div>
                <button type="submit" className="btn-primary">
                  <Plus size={13} />
                  {messages.save}
                </button>
              </div>
            </form>
          </>
        )}

        {tab === "users" && isAdmin && (
          <>
            {mintedCode && (
              <div
                className="tonal-card"
                style={{ borderTop: "2px solid var(--accent-primary)" }}
              >
                <div className="tonal-card-title">
                  Single-Use Pairing Code · {mintedCode.user}
                </div>
                <div
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 20,
                    letterSpacing: "0.1em",
                    color: "var(--accent-primary)",
                  }}
                >
                  {mintedCode.code}
                </div>
                <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                  Expires {new Date(mintedCode.expiresAt).toLocaleTimeString()}
                </span>
              </div>
            )}

            <div className="tonal-card">
              <div className="tonal-card-title">{messages.usersAndInvites}</div>
              <div className="table-scroll-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Username</th>
                    <th>Display</th>
                    <th>Role</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td style={{ fontFamily: "var(--font-mono)" }}>{u.username}</td>
                      <td>{u.displayName}</td>
                      <td>
                        <span className="pill mono">{u.roleId}</span>
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => void handleMintPairing(u)}
                        >
                          {messages.mintPairingCode}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>

            <form className="tonal-card" onSubmit={handleCreateUser}>
              <div className="tonal-card-title">
                <UserPlus size={11} style={{ marginRight: 5, verticalAlign: -1 }} />
                {messages.createUser}
              </div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="new-username">Username</label>
                  <input
                    id="new-username"
                    className="text-input"
                    placeholder="family_mom"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="new-display">Display Name</label>
                  <input
                    id="new-display"
                    className="text-input"
                    placeholder="Mom"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="new-role">Role</label>
                  <AerospaceSelect
                    id="new-role"
                    ariaLabel="Role"
                    value={newRoleId}
                    size="md"
                    fullWidth
                    options={
                      roles.length === 0
                        ? [{ value: "role_member", label: "role_member", badge: "M" }]
                        : roles.map((r) => ({
                            value: r.id,
                            label: r.name,
                            badge: r.baseTier,
                          }))
                    }
                    onChange={setNewRoleId}
                  />
                </div>
              </div>
              <div>
                <button type="submit" className="btn-primary">
                  <Plus size={13} />
                  {messages.createUser}
                </button>
              </div>
            </form>
          </>
        )}

        {tab === "roles" && isAdmin && (
          <div className="tonal-card">
            <div className="tonal-card-title">{messages.rolesAndPolicy}</div>
            <div className="table-scroll-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Tier</th>
                  <th>Shell / Write</th>
                  <th>Allowed Models</th>
                </tr>
              </thead>
              <tbody>
                {roles.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div style={{ fontWeight: 500 }}>{r.name}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--text-muted)" }}>
                        {r.id}
                      </div>
                    </td>
                    <td>
                      <span className="pill accent mono">{r.baseTier}</span>
                    </td>
                    <td style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}>
                      shell={String(r.capabilityPolicy.allowShell)} · write=
                      {String(r.capabilityPolicy.allowFileWrite)}
                    </td>
                    <td style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}>
                      {r.capabilityPolicy.allowedModels?.length
                        ? r.capabilityPolicy.allowedModels.join(", ")
                        : "*"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}

        {tab === "devices" && isAdmin && (
          <div className="tonal-card">
            <div className="tonal-card-title">{messages.devices}</div>
            <div className="table-scroll-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Device</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {devices.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <div style={{ fontWeight: 500 }}>{d.name}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--text-muted)" }}>
                        {d.id}
                      </div>
                    </td>
                    <td>
                      <span className="pill mono">{d.role}</span>
                    </td>
                    <td>
                      <span className={`pill mono ${d.revokedAt ? "danger" : "ok"}`}>
                        {d.revokedAt ? "revoked" : "active"}
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {!d.revokedAt && (
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => void handleRevokeDevice(d.id)}
                        >
                          {messages.revoke}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
