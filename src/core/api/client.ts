import type {
  CapabilityPolicy,
  ChatMessage,
  CloudSessionDetailPageResult,
  CloudSessionRecord,
  CloudSessionsPageResult,
  CredentialBindingView,
  DeviceView,
  ExecutionTrack,
  HealthResponse,
  HubNodeInfo,
  MeResponse,
  ModePreference,
  NodeFileTransferChunkResult,
  ProfileRecord,
  RoleRecord,
  TranscriptEntry,
  TurnResult,
  UserRecord,
  WSTicketResponse,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryable?: boolean;

  constructor(status: number, message: string, opts?: { code?: string; retryable?: boolean }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = opts?.code;
    this.retryable = opts?.retryable;
  }
}

export interface StreamTurnCallbacks {
  onDelta?: (chunk: string) => void;
  onDone?: (result: TurnResult, session: CloudSessionRecord) => void;
}

function deriveTranscriptFromEntries(entries: TranscriptEntry[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const entry of entries) {
    if (entry.type === "user_prompt") {
      out.push({ role: "user", text: entry.text });
    } else if (entry.type === "assistant_message") {
      out.push({ role: "assistant", text: entry.text });
    }
  }
  return out;
}

function synthesizeEntriesFromTranscript(s: CloudSessionRecord, transcript: ChatMessage[]): TranscriptEntry[] {
  const fallbackTs = s.updatedAt || s.createdAt || new Date().toISOString();
  return transcript.map((msg, idx): TranscriptEntry =>
    msg.role === "user"
      ? {
          type: "user_prompt",
          id: `${s.id}_u_${idx}`,
          timestamp: fallbackTs,
          text: msg.text,
        }
      : {
          type: "assistant_message",
          id: `${s.id}_a_${idx}`,
          timestamp: fallbackTs,
          text: msg.text,
          isStreaming: false,
          agentId: s.providerId,
          modelId: s.model ?? null,
        },
  );
}

export function normalizeCloudSession(s: CloudSessionRecord): CloudSessionRecord {
  const rawEntries = Array.isArray(s.entries) ? s.entries : null;
  const rawTranscript = Array.isArray(s.transcript) ? s.transcript : [];
  const entries =
    rawEntries && (rawEntries.length > 0 || rawTranscript.length === 0)
      ? rawEntries
      : synthesizeEntriesFromTranscript(s, rawTranscript);
  const transcript =
    rawTranscript.length > 0 ? rawTranscript : deriveTranscriptFromEntries(entries);
  return {
    ...s,
    entries,
    transcript,
  };
}

export class PolyglotClient {
  readonly baseUrl: string;
  readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, "");
    this.token = token.trim();
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const headers = new Headers(init?.headers);
    if (this.token) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    if (init?.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const resp = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    const text = await resp.text();
    let parsed: Record<string, unknown> = {};
    if (text.trim().length > 0) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { error: text.slice(0, 240) };
      }
    }

    if (!resp.ok) {
      const msg =
        typeof parsed.error === "string" && parsed.error.length > 0
          ? parsed.error
          : `HTTP ${resp.status}`;
      throw new ApiError(resp.status, msg);
    }

    return parsed as unknown as T;
  }

  health(): Promise<HealthResponse> {
    return this.request<HealthResponse>("/v1/health");
  }

  async pair(
    pairingCode: string,
    deviceName: string,
    role: "client" | "dual" = "client",
  ): Promise<{ deviceId: string; deviceName: string; role: string; token: string }> {
    return this.request("/v1/pair", {
      method: "POST",
      body: JSON.stringify({ pairingCode, deviceName, role }),
    });
  }

  me(): Promise<MeResponse> {
    return this.request<MeResponse>("/v1/me");
  }

  async listNodes(): Promise<HubNodeInfo[]> {
    const res = await this.request<{ ok: boolean; nodes: HubNodeInfo[] | null }>("/v1/nodes");
    return res.nodes ?? [];
  }

  async issueWSTicket(): Promise<WSTicketResponse> {
    return this.request<WSTicketResponse>("/v1/ws-ticket", {
      method: "POST",
    });
  }

  async uploadFileTransferChunk(input: {
    nodeId: string;
    transferId: string;
    offset: number;
    chunk: Blob | ArrayBuffer | Uint8Array;
    isLast?: boolean;
    signal?: AbortSignal;
  }): Promise<NodeFileTransferChunkResult> {
    const params = new URLSearchParams({ offset: String(input.offset) });
    if (input.isLast) {
      params.set("isLast", "true");
    }
    const path = `/v1/nodes/${encodeURIComponent(input.nodeId)}/transfers/${encodeURIComponent(
      input.transferId,
    )}/chunks?${params.toString()}`;
    const headers = new Headers({
      "Content-Type": "application/octet-stream",
    });
    if (this.token) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    const body: BodyInit =
      input.chunk instanceof Uint8Array
        ? new Uint8Array(input.chunk.buffer as ArrayBuffer, input.chunk.byteOffset, input.chunk.byteLength)
        : input.chunk;
    const resp = await fetch(`${this.baseUrl}${path}`, {
      method: "PUT",
      headers,
      body,
      signal: input.signal,
    });
    const text = await resp.text();
    let parsed: Record<string, unknown> = {};
    if (text.trim().length > 0) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { error: text.slice(0, 240) };
      }
    }
    if (!resp.ok) {
      const msg =
        typeof parsed.error === "string" && parsed.error.length > 0
          ? parsed.error
          : `HTTP ${resp.status}`;
      throw new ApiError(resp.status, msg, {
        code: typeof parsed.code === "string" ? parsed.code : undefined,
        retryable: typeof parsed.retryable === "boolean" ? parsed.retryable : undefined,
      });
    }
    return {
      ok: parsed.ok !== false,
      transferId:
        typeof parsed.transferId === "string" ? parsed.transferId : input.transferId,
      receivedOffset:
        typeof parsed.receivedOffset === "number" ? parsed.receivedOffset : input.offset,
      byteSize: typeof parsed.byteSize === "number" ? parsed.byteSize : 0,
    };
  }

  async listCloudSessions(opts?: {
    limit?: number;
    offset?: number;
  }): Promise<CloudSessionsPageResult> {
    const params = new URLSearchParams();
    if (opts?.limit && opts.limit > 0) params.set("limit", String(opts.limit));
    if (opts?.offset && opts.offset > 0) params.set("offset", String(opts.offset));
    const qs = params.toString();
    const res = await this.request<{
      ok: boolean;
      sessions: CloudSessionRecord[] | null;
      providers: string[] | null;
      totalCount?: number;
      hasMore?: boolean;
      nextOffset?: number;
    }>(`/v1/cloud-sessions${qs ? `?${qs}` : ""}`);
    const sessions = (res.sessions ?? []).map(normalizeCloudSession);
    const totalCount =
      typeof res.totalCount === "number" ? res.totalCount : sessions.length;
    const nextOffset =
      typeof res.nextOffset === "number"
        ? res.nextOffset
        : (opts?.offset ?? 0) + sessions.length;
    return {
      sessions,
      providers: res.providers ?? [],
      totalCount,
      hasMore: Boolean(res.hasMore),
      nextOffset,
    };
  }

  async getCloudSession(
    sessionId: string,
    opts?: { limit?: number; beforeSeq?: number },
  ): Promise<CloudSessionDetailPageResult> {
    const params = new URLSearchParams();
    if (opts?.limit && opts.limit > 0) params.set("limit", String(opts.limit));
    if (opts?.beforeSeq !== undefined && opts.beforeSeq >= 0) {
      params.set("beforeSeq", String(opts.beforeSeq));
    }
    const qs = params.toString();
    const res = await this.request<{
      ok: boolean;
      session: CloudSessionRecord;
      pagination?: {
        totalEntryCount?: number;
        hasMoreBefore?: boolean;
        oldestSeq?: number | null;
      };
    }>(`/v1/cloud-sessions/${encodeURIComponent(sessionId)}${qs ? `?${qs}` : ""}`);
    const normalized = normalizeCloudSession(res.session);
    const totalEntryCount =
      typeof res.pagination?.totalEntryCount === "number"
        ? res.pagination.totalEntryCount
        : normalized.entryCount ?? normalized.entries.length;
    const hasMoreBefore = Boolean(res.pagination?.hasMoreBefore);
    const oldestSeq =
      typeof res.pagination?.oldestSeq === "number" ? res.pagination.oldestSeq : null;
    return {
      session: {
        ...normalized,
        entryCount: totalEntryCount,
        entriesLoaded: true,
        hasMoreBefore,
        oldestSeq,
      },
      totalEntryCount,
      hasMoreBefore,
      oldestSeq,
    };
  }

  async createCloudSession(input: {
    profileId?: string;
    title?: string;
    mode?: ModePreference;
    providerId?: string;
    model?: string;
    systemPrompt?: string;
    enableGoogleSearch?: boolean;
    targetNodeId?: string;
    requirements?: {
      needShell?: boolean;
      needFileWrite?: boolean;
      needComputerUse?: boolean;
    };
  }): Promise<CloudSessionRecord> {
    const res = await this.request<{ ok: boolean; session: CloudSessionRecord }>(
      "/v1/cloud-sessions",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    return normalizeCloudSession(res.session);
  }

  async renameCloudSession(sessionId: string, title: string): Promise<CloudSessionRecord> {
    const res = await this.request<{ ok: boolean; session: CloudSessionRecord }>(
      `/v1/cloud-sessions/${encodeURIComponent(sessionId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ title }),
      },
    );
    return normalizeCloudSession(res.session);
  }

  async deleteCloudSession(sessionId: string): Promise<void> {
    await this.request(`/v1/cloud-sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
  }

  async switchCloudSessionTrack(
    sessionId: string,
    input: {
      targetTrack: ExecutionTrack;
      targetNodeId?: string;
      targetProvider?: string;
      targetModel?: string;
      workspacePath?: string;
      requirements?: {
        needShell?: boolean;
        needFileWrite?: boolean;
        needComputerUse?: boolean;
      };
    },
  ): Promise<CloudSessionRecord> {
    const res = await this.request<{ ok: boolean; session: CloudSessionRecord }>(
      `/v1/cloud-sessions/${encodeURIComponent(sessionId)}/switch`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    return normalizeCloudSession(res.session);
  }

  /**
   * Executes a sandbox-free direct turn with true incremental SSE streaming over fetch().
   */
  async streamDirectTurn(
    sessionId: string,
    input: {
      prompt: string;
      model?: string;
      enableGoogleSearch?: boolean;
      maxOutputTokens?: number;
    },
    callbacks: StreamTurnCallbacks,
    signal?: AbortSignal,
  ): Promise<{ result: TurnResult; session: CloudSessionRecord }> {
    const resp = await fetch(
      `${this.baseUrl}/v1/cloud-sessions/${encodeURIComponent(sessionId)}/turns`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(input),
        signal,
      },
    );

    if (!resp.ok) {
      const errText = await resp.text();
      let msg = `HTTP ${resp.status}`;
      try {
        const parsed = JSON.parse(errText) as { error?: string };
        if (parsed.error) msg = parsed.error;
      } catch {
        if (errText.trim()) msg = errText.trim().slice(0, 240);
      }
      throw new ApiError(resp.status, msg);
    }

    const contentType = resp.headers.get("Content-Type") ?? "";
    if (!contentType.includes("text/event-stream") || !resp.body) {
      const data = (await resp.json()) as {
        result: TurnResult;
        session: CloudSessionRecord;
      };
      const normalized = normalizeCloudSession(data.session);
      callbacks.onDone?.(data.result, normalized);
      return { result: data.result, session: normalized };
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalResult: TurnResult | null = null;
    let finalSession: CloudSessionRecord | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const lines = frame.split(/\r?\n/);
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;
          const ev = JSON.parse(payloadStr) as {
            type?: string;
            text?: string;
            error?: string;
            result?: TurnResult;
            session?: CloudSessionRecord;
          };
          if (ev.type === "delta" && typeof ev.text === "string") {
            callbacks.onDelta?.(ev.text);
          } else if (ev.type === "error") {
            throw new ApiError(500, ev.error ?? "Direct stream error");
          } else if (ev.type === "done" && ev.result && ev.session) {
            finalResult = ev.result;
            finalSession = normalizeCloudSession(ev.session);
            callbacks.onDone?.(ev.result, finalSession);
          }
        }
      }
    }

    if (!finalResult || !finalSession) {
      throw new ApiError(500, "Stream ended before completion event");
    }
    return { result: finalResult, session: finalSession };
  }

  // ---- Profiles & Vault Credentials ----

  async listProfiles(userId?: string): Promise<ProfileRecord[]> {
    const query = userId ? `?userId=${encodeURIComponent(userId)}` : "";
    const res = await this.request<{ ok: boolean; profiles: ProfileRecord[] }>(
      `/v1/profiles${query}`,
    );
    return res.profiles ?? [];
  }

  async createProfile(input: {
    name: string;
    isDefault?: boolean;
    capabilityPolicy: CapabilityPolicy;
  }): Promise<ProfileRecord> {
    const res = await this.request<{ ok: boolean; profile: ProfileRecord }>("/v1/profiles", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.profile;
  }

  async listCredentials(profileId: string): Promise<CredentialBindingView[]> {
    const res = await this.request<{ ok: boolean; credentials: CredentialBindingView[] }>(
      `/v1/profiles/${encodeURIComponent(profileId)}/credentials`,
    );
    return res.credentials ?? [];
  }

  async putCredential(
    profileId: string,
    providerId: string,
    input: {
      mode: "api_key" | "oauth_home" | "remote_node";
      secret?: string;
      nodeId?: string;
      meta?: Record<string, unknown>;
    },
  ): Promise<CredentialBindingView> {
    const res = await this.request<{ ok: boolean; credential: CredentialBindingView }>(
      `/v1/profiles/${encodeURIComponent(profileId)}/credentials/${encodeURIComponent(providerId)}`,
      {
        method: "PUT",
        body: JSON.stringify(input),
      },
    );
    return res.credential;
  }

  async deleteCredential(profileId: string, providerId: string): Promise<void> {
    await this.request(
      `/v1/profiles/${encodeURIComponent(profileId)}/credentials/${encodeURIComponent(providerId)}`,
      { method: "DELETE" },
    );
  }

  // ---- Admin APIs (SA / A) ----

  async listRoles(): Promise<RoleRecord[]> {
    const res = await this.request<{ ok: boolean; roles: RoleRecord[] }>("/v1/admin/roles");
    return res.roles ?? [];
  }

  async listUsers(): Promise<UserRecord[]> {
    const res = await this.request<{ ok: boolean; users: UserRecord[] }>("/v1/admin/users");
    return res.users ?? [];
  }

  async createUser(input: {
    username: string;
    displayName: string;
    roleId: string;
  }): Promise<UserRecord> {
    const res = await this.request<{ ok: boolean; user: UserRecord }>("/v1/admin/users", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.user;
  }

  async mintUserPairingCode(
    userId: string,
    label?: string,
  ): Promise<{ pairingCode: string; expiresAt: string }> {
    return this.request(`/v1/admin/users/${encodeURIComponent(userId)}/pairing-codes`, {
      method: "POST",
      body: JSON.stringify({ label }),
    });
  }

  async listDevices(): Promise<DeviceView[]> {
    const res = await this.request<{ ok: boolean; devices: DeviceView[] }>("/v1/admin/devices");
    return res.devices ?? [];
  }

  async revokeDevice(deviceId: string): Promise<void> {
    await this.request(`/v1/admin/devices/${encodeURIComponent(deviceId)}/revoke`, {
      method: "POST",
    });
  }

  // ---- Node HTTP Binary Byte Channel (ADR 0007 §4.6) ----

  /**
   * Streams raw binary bytes from a remote node via
   * `GET /v1/nodes/{nodeId}/files/raw` using the `Authorization: Bearer ...`
   * header (never embedding bearer tokens into the URL).
   *
   * Supports mutually-exclusive workspace `path` queries and catalog
   * `entry_asset` queries (`sessionId`, `entryId`, `assetId`, optional
   * `traceEntryId`).
   */
  async fetchNodeRawFile(
    input:
      | {
          kind: "path";
          nodeId: string;
          path: string;
          workspacePath?: string | null;
          maxWidth?: number;
          ifNoneMatch?: string | null;
          signal?: AbortSignal;
        }
      | {
          kind: "entry_asset";
          nodeId: string;
          sessionId: string;
          entryId: string;
          assetId: string;
          traceEntryId?: string | null;
          maxWidth?: number;
          ifNoneMatch?: string | null;
          signal?: AbortSignal;
        },
  ): Promise<{
    notModified: boolean;
    blob: Blob | null;
    contentType: string;
    etag: string | null;
    byteSize: number;
  }> {
    const params = new URLSearchParams();
    if (input.kind === "path") {
      params.set("path", input.path);
      if (input.workspacePath?.trim()) {
        params.set("workspacePath", input.workspacePath.trim());
      }
    } else {
      params.set("sessionId", input.sessionId);
      params.set("entryId", input.entryId);
      params.set("assetId", input.assetId);
      if (input.traceEntryId?.trim()) {
        params.set("traceEntryId", input.traceEntryId.trim());
      }
    }
    if (typeof input.maxWidth === "number" && input.maxWidth > 0) {
      params.set("maxWidth", String(Math.floor(input.maxWidth)));
    }

    const headers: Record<string, string> = {};
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (input.ifNoneMatch?.trim()) {
      headers["If-None-Match"] = input.ifNoneMatch.trim();
    }

    const url = `${this.baseUrl}/v1/nodes/${encodeURIComponent(input.nodeId)}/files/raw?${params.toString()}`;
    const resp = await fetch(url, {
      method: "GET",
      headers,
      signal: input.signal,
    });

    if (resp.status === 304) {
      return {
        notModified: true,
        blob: null,
        contentType: resp.headers.get("Content-Type") ?? "",
        etag: resp.headers.get("ETag") ?? input.ifNoneMatch ?? null,
        byteSize: 0,
      };
    }

    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const text = await resp.text();
        if (text.trim()) {
          const parsed = JSON.parse(text) as { error?: string; message?: string };
          detail = parsed.error || parsed.message || text.trim().slice(0, 240);
        }
      } catch {
        // Use HTTP status fallback.
      }
      throw new ApiError(resp.status, detail);
    }

    const blob = await resp.blob();
    return {
      notModified: false,
      blob,
      contentType:
        resp.headers.get("Content-Type") || blob.type || "application/octet-stream",
      etag: resp.headers.get("ETag"),
      byteSize: blob.size,
    };
  }
}
