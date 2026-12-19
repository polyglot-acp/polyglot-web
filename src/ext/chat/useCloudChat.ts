import { useCallback, useMemo, useRef, useState } from "react";

import type { PolyglotClient } from "../../core/api/client";
import type {
  CloudSessionRecord,
  CloudSessionsPageResult,
  ConnectionConfig,
  ExecutionTrack,
  HubNodeInfo,
  ModePreference,
  ProfileRecord,
  SessionTelemetry,
  TranscriptEntry,
} from "../../core/api/types";
import type { Locale } from "../../core/i18n/messages";

export interface UseCloudChatOptions {
  client: PolyglotClient | null;
  connection: ConnectionConfig | null;
  profiles: ProfileRecord[];
  nodes: HubNodeInfo[];
  locale: Locale;
  providerId: string;
  model: string;
  modePreference: ModePreference;
  enableGoogleSearch: boolean;
  onError: (message: string | null) => void;
  onSessionAttachedToNode?: (
    session: CloudSessionRecord,
    initialPrompt?: string,
  ) => void | Promise<void>;
}

export function useCloudChat({
  client,
  connection,
  profiles,
  nodes,
  locale,
  providerId,
  model,
  modePreference,
  enableGoogleSearch,
  onError,
  onSessionAttachedToNode,
}: UseCloudChatOptions) {
  const [sessions, setSessions] = useState<CloudSessionRecord[]>([]);
  const [totalSessions, setTotalSessions] = useState(0);
  const [hasMoreSessions, setHasMoreSessions] = useState(false);
  const [nextSessionsOffset, setNextSessionsOffset] = useState(0);
  const [loadingMoreSessions, setLoadingMoreSessions] = useState(false);
  const [loadingOlderEntries, setLoadingOlderEntries] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [telemetryBySession, setTelemetryBySession] = useState<
    Record<string, SessionTelemetry>
  >({});
  const [streamingSessionId, setStreamingSessionId] = useState<string | null>(null);
  const [streamingDraft, setStreamingDraft] = useState("");
  const [switchingTrack, setSwitchingTrack] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const sessionsRef = useRef<CloudSessionRecord[]>([]);
  sessionsRef.current = sessions;

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  const activeTelemetry = useMemo(
    () => (activeSession ? telemetryBySession[activeSession.id] ?? null : null),
    [activeSession, telemetryBySession],
  );

  const stopDirectTurn = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingSessionId(null);
    setStreamingDraft("");
  }, []);

  const resetCloudChat = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSessions([]);
    setTotalSessions(0);
    setHasMoreSessions(false);
    setNextSessionsOffset(0);
    setLoadingMoreSessions(false);
    setLoadingOlderEntries(false);
    setActiveSessionId(null);
    setTelemetryBySession({});
    setStreamingSessionId(null);
    setStreamingDraft("");
    setSwitchingTrack(false);
  }, []);

  const hydrateCloudSessionsPage = useCallback((page: CloudSessionsPageResult) => {
    setSessions((prev) => {
      const prevById = new Map(prev.map((s) => [s.id, s]));
      return page.sessions.map((incoming) => {
        const cached = prevById.get(incoming.id);
        if (cached && cached.entriesLoaded && incoming.entries.length === 0) {
          return {
            ...incoming,
            entries: cached.entries,
            transcript: cached.transcript,
            entriesLoaded: true,
            hasMoreBefore: cached.hasMoreBefore,
            oldestSeq: cached.oldestSeq,
          };
        }
        return {
          ...incoming,
          entriesLoaded:
            incoming.entries.length > 0 || (incoming.entryCount ?? 0) === 0,
        };
      });
    });
    setTotalSessions(page.totalCount);
    setHasMoreSessions(page.hasMore);
    setNextSessionsOffset(page.nextOffset);
  }, []);

  const loadMoreCloudSessions = useCallback(async () => {
    if (!client || !connection || connection.demoMode || loadingMoreSessions || !hasMoreSessions) {
      return;
    }
    setLoadingMoreSessions(true);
    try {
      const page = await client.listCloudSessions({
        limit: 40,
        offset: nextSessionsOffset,
      });
      setSessions((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        const fresh = page.sessions
          .filter((s) => !seen.has(s.id))
          .map((s) => ({
            ...s,
            entriesLoaded: s.entries.length > 0 || (s.entryCount ?? 0) === 0,
          }));
        return [...prev, ...fresh];
      });
      setTotalSessions(page.totalCount);
      setHasMoreSessions(page.hasMore);
      setNextSessionsOffset(page.nextOffset);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load more cloud sessions");
    } finally {
      setLoadingMoreSessions(false);
    }
  }, [client, connection, hasMoreSessions, loadingMoreSessions, nextSessionsOffset, onError]);

  const selectCloudSession = useCallback(
    async (sessionId: string) => {
      setActiveSessionId(sessionId);
      if (!client || !connection || connection.demoMode) return;
      const existing = sessionsRef.current.find((s) => s.id === sessionId);
      if (existing?.entriesLoaded) return;
      try {
        const detail = await client.getCloudSession(sessionId, { limit: 60 });
        setSessions((prev) =>
          prev.map((s) => (s.id === sessionId ? { ...s, ...detail.session } : s)),
        );
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to load cloud session");
      }
    },
    [client, connection, onError],
  );

  const loadOlderCloudEntries = useCallback(
    async (sessionId: string) => {
      if (!client || !connection || connection.demoMode || loadingOlderEntries) return;
      const target = sessionsRef.current.find((s) => s.id === sessionId);
      if (!target || !target.hasMoreBefore || target.oldestSeq === null || target.oldestSeq === undefined) {
        return;
      }
      setLoadingOlderEntries(true);
      try {
        const detail = await client.getCloudSession(sessionId, {
          limit: 60,
          beforeSeq: target.oldestSeq,
        });
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== sessionId) return s;
            const seen = new Set(s.entries.map((e) => e.id));
            const older = detail.session.entries.filter((e) => !seen.has(e.id));
            const mergedEntries = [...older, ...s.entries];
            return {
              ...s,
              entries: mergedEntries,
              transcript: [...detail.session.transcript, ...s.transcript],
              entryCount: Math.max(detail.totalEntryCount, mergedEntries.length),
              hasMoreBefore: detail.hasMoreBefore,
              oldestSeq: detail.oldestSeq,
              entriesLoaded: true,
            };
          }),
        );
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to load earlier messages");
      } finally {
        setLoadingOlderEntries(false);
      }
    },
    [client, connection, loadingOlderEntries, onError],
  );

  const runDemoTurn = useCallback(
    async (prompt: string) => {
      const now = new Date().toISOString();
      const userEntry: TranscriptEntry = {
        type: "user_prompt",
        id: `demo_cu_${Date.now().toString(36)}`,
        timestamp: now,
        text: prompt,
      };
      let sid = activeSessionId;
      if (!sid) {
        sid = `csess_demo_${Date.now()}`;
        const newSess: CloudSessionRecord = {
          id: sid,
          userId: "usr_admin",
          profileId: "prof_demo",
          title: prompt.length > 42 ? `${prompt.slice(0, 42)}…` : prompt,
          track: "direct",
          modePreference,
          routingReason: "auto_sandbox_free_api_key",
          providerId,
          model,
          enableGoogleSearch,
          entries: [userEntry],
          transcript: [{ role: "user", text: prompt }],
          createdAt: now,
          updatedAt: now,
        };
        setSessions((prev) => [newSess, ...prev]);
        setActiveSessionId(sid);
      } else {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sid
              ? {
                  ...s,
                  entries: [...s.entries, userEntry],
                  transcript: [...s.transcript, { role: "user", text: prompt }],
                }
              : s,
          ),
        );
      }

      setStreamingSessionId(sid);
      setStreamingDraft("");

      const isTypographySample = /排版|字体|typography/i.test(prompt);
      const reply = isTypographySample
        ? `### 中英排版预览 · *Typography Sample*\n\n*炫彩猫耳唰地竖起来，听见这声点名本来还有点小雀跃，往上一翻记录，尾巴尖立刻不服气地甩了两下*\n\n哼哼，刚才在 \`/workspace/polyglot/scratch_workspace\` 里执行了 \`echo "hello 哈基米"\`，终端输出了 \`"hello 哈基米"\`，命令成功退出（退出码 \`0\`）哦～\n\n至于我是第几个嘛——我是 **第 3 个** 啦！\n\n1. 第 1 个是在 \`/workspace/polyglot\` 执行的 \`echo hello\`（Codex 接的话）\n2. 第 2 个是在 \`scratch_workspace\` 执行的 \`echo "hello grok"\`（Grok 接的话）\n3. 第 3 个才轮到 \`echo "hello 哈基米"\`，由本哈基米压轴登场\n\n*凑近半步扬起下巴，对 Gemini 4 Neon 露出一抹带着仪式感的小得意*\n\n\`\`\`typescript\n// True JetBrains Mono Italic comments + curated highlight.js palette\nexport const typographyTokens = {\n  ui: "IBM Plex Sans + Noto Sans SC",\n  display: "Newsreader + Noto Serif SC",\n  cjkEmphasis: "LXGW WenKai Screen (upright, zero faux slant)",\n  code: "JetBrains Mono",\n};\n\`\`\``
        : locale === "zh"
          ? `### 云端直连流式预览（\`${model}\`）\n\n已通过 **Cloud Direct Track** 收到你的请求：\n\n> ${prompt}\n\n- **零冷启延迟**：服务端直接走官方 HTTPS SSE，无需拉起容器。\n- **无缝升级**：打开右侧 **Context Panel (\`⌘J\`)** 即可一键将本对话历史 \`session.hydrate\` 升级至隔离 Worker 或远程桌面节点。\n\n\`\`\`ts\n// Example: streaming direct turn via PolyglotClient\nawait client.streamDirectTurn(sessionId, { prompt, enableGoogleSearch: true });\n\`\`\``
          : `### Cloud Direct Streaming Preview (\`${model}\`)\n\nReceived on the **Cloud Direct Track**:\n\n> ${prompt}\n\n- **Sub-second TTFT**: streamed directly over official HTTPS SSE without waiting for a container.\n- **Seamless Upgrade**: open the **Context Panel (\`⌘J\`)** to upgrade this transcript via \`session.hydrate\` to an isolated Worker or remote desktop node.\n\n\`\`\`ts\nawait client.streamDirectTurn(sessionId, { prompt, enableGoogleSearch: true });\n\`\`\``;

      const ac = new AbortController();
      abortRef.current = ac;
      let built = "";
      const step = 18;
      for (let i = 0; i < reply.length; i += step) {
        if (ac.signal.aborted) break;
        built += reply.slice(i, i + step);
        setStreamingDraft(built);
        await new Promise((r) => window.setTimeout(r, 12));
      }

      if (!ac.signal.aborted) {
        const targetId = sid;
        const doneAt = new Date().toISOString();
        const assistantEntry: TranscriptEntry = {
          type: "assistant_message",
          id: `demo_ca_${Date.now().toString(36)}`,
          timestamp: doneAt,
          text: reply,
          isStreaming: false,
          agentId: providerId,
          modelId: model,
          turnDurationMs: 320,
          turnUsage: { inputTokens: 148, outputTokens: 92, totalTokens: 240 },
        };
        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetId
              ? {
                  ...s,
                  entries: [...s.entries, assistantEntry],
                  transcript: [...s.transcript, { role: "assistant", text: reply }],
                  updatedAt: doneAt,
                }
              : s,
          ),
        );
        setTelemetryBySession((prev) => {
          const cur = prev[targetId] ?? {
            totalInputTokens: 0,
            totalOutputTokens: 0,
            groundingSources: [],
            trackEvents: [],
          };
          return {
            ...prev,
            [targetId]: {
              ...cur,
              totalInputTokens: cur.totalInputTokens + 148,
              totalOutputTokens: cur.totalOutputTokens + 92,
              groundingSources: enableGoogleSearch
                ? ["https://ai.google.dev/gemini-api/docs"]
                : cur.groundingSources,
            },
          };
        });
      }

      abortRef.current = null;
      setStreamingSessionId(null);
      setStreamingDraft("");
    },
    [activeSessionId, enableGoogleSearch, locale, modePreference, model, providerId],
  );

  const submitDirectTurn = useCallback(
    async (prompt: string) => {
      if (!prompt || !connection || streamingSessionId) return;
      onError(null);

      if (connection.demoMode || !client) {
        await runDemoTurn(prompt);
        return;
      }

      let targetSession = activeSession;
      try {
        if (!targetSession) {
          const title = prompt.length > 42 ? `${prompt.slice(0, 42)}…` : prompt;
          targetSession = await client.createCloudSession({
            profileId: profiles.find((p) => p.isDefault)?.id ?? profiles[0]?.id,
            title,
            mode: modePreference,
            providerId,
            model,
            enableGoogleSearch,
            targetNodeId: modePreference === "c2c" ? nodes[0]?.nodeId : undefined,
          });
          setSessions((prev) => [targetSession!, ...prev]);
          setActiveSessionId(targetSession.id);
        }

        if (targetSession.track !== "direct") {
          if (targetSession.nodeId && onSessionAttachedToNode) {
            await onSessionAttachedToNode(targetSession, prompt);
            return;
          }
          onError(
            `Session is on ${targetSession.track} track. Switch back to direct track or continue on the attached node.`,
          );
          return;
        }

        // Optimistically render the user prompt immediately in both entries and transcript
        const sid = targetSession.id;
        const optimisticEntry: TranscriptEntry = {
          type: "user_prompt",
          id: `opt_u_${Date.now().toString(36)}`,
          timestamp: new Date().toISOString(),
          text: prompt,
        };
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sid
              ? {
                  ...s,
                  entries: [...s.entries, optimisticEntry],
                  transcript: [...s.transcript, { role: "user", text: prompt }],
                }
              : s,
          ),
        );
        setStreamingSessionId(sid);
        setStreamingDraft("");

        const ac = new AbortController();
        abortRef.current = ac;

        const { result, session } = await client.streamDirectTurn(
          sid,
          {
            prompt,
            model,
            enableGoogleSearch,
          },
          {
            onDelta(chunk) {
              setStreamingDraft((prev) => prev + chunk);
            },
          },
          ac.signal,
        );

        setSessions((prev) => prev.map((s) => (s.id === sid ? session : s)));
        setTelemetryBySession((prev) => {
          const cur = prev[sid] ?? {
            totalInputTokens: 0,
            totalOutputTokens: 0,
            groundingSources: [],
            trackEvents: [],
          };
          const mergedSources = Array.from(
            new Set([...cur.groundingSources, ...(result.groundingSources ?? [])]),
          );
          return {
            ...prev,
            [sid]: {
              ...cur,
              lastUsage: result.usage,
              totalInputTokens: cur.totalInputTokens + (result.usage?.inputTokens ?? 0),
              totalOutputTokens: cur.totalOutputTokens + (result.usage?.outputTokens ?? 0),
              groundingSources: mergedSources,
            },
          };
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          // User clicked Stop
        } else {
          onError(err instanceof Error ? err.message : "Failed to complete turn");
        }
      } finally {
        abortRef.current = null;
        setStreamingSessionId(null);
        setStreamingDraft("");
      }
    },
    [
      activeSession,
      client,
      connection,
      enableGoogleSearch,
      modePreference,
      model,
      nodes,
      onError,
      onSessionAttachedToNode,
      profiles,
      providerId,
      runDemoTurn,
      streamingSessionId,
    ],
  );

  const renameSession = useCallback(
    async (sessionId: string, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed || !connection) return;
      onError(null);
      try {
        if (connection.demoMode || !client) {
          const now = new Date().toISOString();
          setSessions((prev) =>
            prev.map((s) => (s.id === sessionId ? { ...s, title: trimmed, updatedAt: now } : s)),
          );
          return;
        }
        const updated = await client.renameCloudSession(sessionId, trimmed);
        setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to rename cloud session");
      }
    },
    [client, connection, onError],
  );

  const deleteSession = useCallback(
    async (sessionId: string) => {
      if (!connection) return;
      onError(null);
      try {
        if (!connection.demoMode && client) {
          await client.deleteCloudSession(sessionId);
        }
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        setActiveSessionId((cur) => (cur === sessionId ? null : cur));
        setTelemetryBySession((prev) => {
          if (!(sessionId in prev)) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to delete cloud session");
      }
    },
    [client, connection, onError],
  );

  const switchTrack = useCallback(
    async (
      targetTrack: ExecutionTrack,
      nodeId?: string,
      sessionIdOverride?: string,
    ): Promise<CloudSessionRecord | null> => {
      const targetSession = sessionIdOverride
        ? sessionsRef.current.find((s) => s.id === sessionIdOverride) ?? null
        : activeSession;
      if (!targetSession || !connection) return null;
      onError(null);
      setSwitchingTrack(true);
      const prevTrack = targetSession.track;

      try {
        let updated: CloudSessionRecord;
        if (connection.demoMode || !client) {
          updated = {
            ...targetSession,
            track: targetTrack,
            upgradedFrom: prevTrack,
            workerId: targetTrack === "worker" ? "wrk_demo_isolated" : undefined,
            nodeId:
              targetTrack === "c2c"
                ? nodeId ?? nodes[0]?.nodeId
                : targetTrack === "worker"
                  ? "worker-demo-1"
                  : undefined,
            hydrated: targetTrack !== "direct",
            updatedAt: new Date().toISOString(),
          };
          setSessions((prev) =>
            prev.map((s) => (s.id === targetSession.id ? updated : s)),
          );
        } else {
          updated = await client.switchCloudSessionTrack(targetSession.id, {
            targetTrack,
            targetNodeId: nodeId,
            requirements: targetTrack === "worker" ? { needShell: true } : undefined,
          });
          setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        }

        setTelemetryBySession((prev) => {
          const cur = prev[targetSession.id] ?? {
            totalInputTokens: 0,
            totalOutputTokens: 0,
            groundingSources: [],
            trackEvents: [],
          };
          return {
            ...prev,
            [targetSession.id]: {
              ...cur,
              trackEvents: [
                ...cur.trackEvents,
                { from: prevTrack, to: targetTrack, at: new Date().toISOString() },
              ],
            },
          };
        });

        if (
          !connection.demoMode &&
          (updated.track === "worker" || updated.track === "c2c") &&
          updated.nodeId &&
          onSessionAttachedToNode
        ) {
          await onSessionAttachedToNode(updated);
        }
        return updated;
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to switch execution track");
        return null;
      } finally {
        setSwitchingTrack(false);
      }
    },
    [activeSession, client, connection, nodes, onError, onSessionAttachedToNode],
  );

  return {
    sessions,
    setSessions,
    totalSessions,
    hasMoreSessions,
    loadingMoreSessions,
    loadingOlderEntries,
    hydrateCloudSessionsPage,
    loadMoreCloudSessions,
    selectCloudSession,
    loadOlderCloudEntries,
    activeSessionId,
    setActiveSessionId,
    activeSession,
    activeTelemetry,
    streamingSessionId,
    streamingDraft,
    switchingTrack,
    submitDirectTurn,
    stopDirectTurn,
    renameSession,
    deleteSession,
    switchTrack,
    resetCloudChat,
  };
}
