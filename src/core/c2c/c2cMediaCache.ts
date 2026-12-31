import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";

import type { PolyglotClient } from "../api/client";
import type { HubSocket, HubSocketStatus } from "../api/hubSocket";
import type {
  ComposerAttachment,
  ConnectionConfig,
  EntryAssetSource,
  NodeFileTransferResultFile,
  NodeSkillsListResult,
  RemoteFileReadResult,
  DeltaOp,
  RemoteSessionRef,
  RemoteSessionState,
} from "../api/types";
import { uploadFileToRemoteNode } from "./fileTransfer";
import {
  RemoteBlobImageCache,
  buildEntryAssetCacheKey,
} from "./remoteBlobImageCache";
import {
  isPreviewableImageFile,
  remoteSessionKey,
} from "./remoteSessionState";
import {
  MAX_REMOTE_ASSET_CACHE,
  remoteAssetCacheKey,
  toInlineImageResult,
  type CredentialScopeState,
  type InlineImageResult,
  type PendingSentImage,
  type RemoteFilePreviewRequest,
  type RemoteImageResolver,
} from "./c2cTypes";

export interface UploadFileToNodeOptions {
  sessionId?: string;
  workspacePath?: string;
  transferId?: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export interface UploadRemoteFileOptions {
  transferId?: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export interface C2CMediaDemoHandlers {
  uploadDemoFile: (
    file: File,
    opts?: UploadFileToNodeOptions,
  ) => Promise<NodeFileTransferResultFile>;
  readDemoFile: (path: string, workspacePath?: string) => RemoteFileReadResult;
  loadDemoImage: (path: string, workspacePath?: string) => InlineImageResult;
  loadDemoEntryAssetImage: (
    source: EntryAssetSource,
  ) => { ok: boolean; src?: string; error?: string };
  listDemoSkills: () => NodeSkillsListResult;
}

export interface UseC2CMediaCacheOptions {
  client: PolyglotClient | null;
  connection: ConnectionConfig | null;
  wsStatus: HubSocketStatus;
  activeRemoteRefCurrent: MutableRefObject<RemoteSessionRef | null>;
  activeRemoteNodeId: string | null;
  activeRemoteWorkspace: string | null;
  activeRemoteAgentId: string | null;
  remoteSessionsRef: MutableRefObject<Record<string, RemoteSessionState>>;
  hubSocketRef: MutableRefObject<HubSocket | null>;
  credentialScopeRef: MutableRefObject<CredentialScopeState>;
  demoHandlers: C2CMediaDemoHandlers;
}

export interface C2CMediaCache {
  previewRequest: RemoteFilePreviewRequest | null;
  previewLoading: boolean;
  previewFile: RemoteFileReadResult | null;
  previewError: string | null;
  remoteSkillsCatalog: NodeSkillsListResult;
  remoteImageResolver: RemoteImageResolver | undefined;
  getCachedRemoteImage: (
    path: string,
    workspacePathOverride?: string,
  ) => InlineImageResult | undefined;
  loadRemoteImage: (
    path: string,
    workspacePathOverride?: string,
  ) => Promise<InlineImageResult | null>;
  loadEntryAssetImage: (
    source: EntryAssetSource,
    maxWidth?: number,
  ) => Promise<{ ok: boolean; src?: string; error?: string }>;
  openRemoteFile: (path: string, line?: number) => Promise<void>;
  refreshRemoteFile: () => Promise<void>;
  closeRemoteFile: () => void;
  uploadFileToNode: (
    nodeId: string,
    file: File,
    opts?: UploadFileToNodeOptions,
  ) => Promise<NodeFileTransferResultFile>;
  abortNodeFileTransfer: (
    nodeId: string,
    transferId: string,
    reason?: string,
  ) => Promise<void>;
  uploadRemoteFile: (
    file: File,
    opts?: UploadRemoteFileOptions,
  ) => Promise<NodeFileTransferResultFile>;
  abortRemoteFileTransfer: (
    transferId: string,
    reason?: string,
  ) => Promise<void>;
  fetchNodeSkills: (
    nodeId: string,
    workspacePath?: string,
    agentId?: string,
  ) => Promise<NodeSkillsListResult>;
  recordPendingSentImages: (
    nodeId: string,
    sessionId: string,
    attachments?: ComposerAttachment[],
  ) => void;
  seedPendingImagesFromDelta: (
    nodeId: string,
    sessionId: string,
    workspacePath: string | undefined,
    ops: readonly DeltaOp[],
  ) => void;
  invalidateNodeSkillsCache: (nodeId: string) => void;
  clearConnectionScopedMediaCaches: () => void;
  resetPreviewAndCachesOnDetach: () => void;
  resetPreviewOnReset: () => void;
}

function buildPendingImageSrc(img: ComposerAttachment): string {
  if (typeof img.previewUrl === "string" && img.previewUrl.length > 0) {
    return img.previewUrl;
  }
  const b64 = img.bytesBase64 ?? "";
  return b64.startsWith("data:")
    ? b64
    : `data:${img.mimeType || "image/png"};base64,${b64}`;
}

function isPreviewableComposerImage(att: ComposerAttachment): boolean {
  return (
    att.kind === "image" &&
    ((typeof att.bytesBase64 === "string" && att.bytesBase64.length > 0) ||
      (typeof att.previewUrl === "string" && att.previewUrl.length > 0))
  );
}

function setBoundedAssetCacheEntry(
  cache: Map<string, InlineImageResult>,
  key: string,
  value: InlineImageResult,
): void {
  if (cache.size >= MAX_REMOTE_ASSET_CACHE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
}

export function useC2CMediaCache({
  client,
  connection,
  wsStatus,
  activeRemoteRefCurrent,
  activeRemoteNodeId,
  activeRemoteWorkspace,
  activeRemoteAgentId,
  remoteSessionsRef,
  hubSocketRef,
  credentialScopeRef,
  demoHandlers,
}: UseC2CMediaCacheOptions): C2CMediaCache {
  const [previewRequest, setPreviewRequest] =
    useState<RemoteFilePreviewRequest | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewFile, setPreviewFile] = useState<RemoteFileReadResult | null>(
    null,
  );
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [remoteSkillsCatalog, setRemoteSkillsCatalog] =
    useState<NodeSkillsListResult>({
      skills: [],
      commands: [],
    });

  const previewReqSeqRef = useRef(0);
  const blobImageCacheRef = useRef<RemoteBlobImageCache>(
    new RemoteBlobImageCache({ maxEntries: MAX_REMOTE_ASSET_CACHE }),
  );
  const assetCacheRef = useRef<Map<string, InlineImageResult>>(new Map());
  const assetInflightRef = useRef<
    Map<string, Promise<InlineImageResult | null>>
  >(new Map());
  const pendingSentImagesRef = useRef<Map<string, PendingSentImage[]>>(
    new Map(),
  );
  const skillsCacheRef = useRef<Map<string, NodeSkillsListResult>>(new Map());
  const demoHandlersRef = useRef<C2CMediaDemoHandlers>(demoHandlers);
  demoHandlersRef.current = demoHandlers;

  // Revoke every created Blob URL on hook unmount.
  useEffect(() => {
    const blobCache = blobImageCacheRef.current;
    return () => {
      blobCache.revokeAll(true);
    };
  }, []);

  // Clear negative/failed image cache entries and stale skills catalog whenever
  // the Hub WebSocket reconnects so updated host state recovers automatically.
  useEffect(() => {
    if (wsStatus !== "connected") return;
    skillsCacheRef.current.clear();
    for (const [k, v] of assetCacheRef.current.entries()) {
      if (!v.exists) {
        assetCacheRef.current.delete(k);
      }
    }
  }, [wsStatus]);

  // Automatically hydrate remote Skills Hub & provider slash commands via `node.skills.list`
  useEffect(() => {
    if (!activeRemoteNodeId || !connection) {
      setRemoteSkillsCatalog({ skills: [], commands: [] });
      return;
    }
    if (connection.demoMode) {
      setRemoteSkillsCatalog(demoHandlersRef.current.listDemoSkills());
      return;
    }
    if (wsStatus !== "connected") return;

    const cacheKey = `${activeRemoteNodeId}::${activeRemoteWorkspace ?? ""}::${activeRemoteAgentId ?? ""}`;
    const cached = skillsCacheRef.current.get(cacheKey);
    if (cached) {
      setRemoteSkillsCatalog(cached);
      return;
    }

    const socket = hubSocketRef.current;
    if (!socket) return;
    let cancelled = false;
    void socket
      .listNodeSkills({
        nodeId: activeRemoteNodeId,
        workspacePath: activeRemoteWorkspace ?? undefined,
        agentId: activeRemoteAgentId ?? undefined,
      })
      .then((res) => {
        if (cancelled) return;
        skillsCacheRef.current.set(cacheKey, res);
        setRemoteSkillsCatalog(res);
      })
      .catch(() => {
        if (!cancelled) {
          setRemoteSkillsCatalog({ skills: [], commands: [] });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeRemoteAgentId,
    activeRemoteNodeId,
    activeRemoteWorkspace,
    connection,
    hubSocketRef,
    wsStatus,
  ]);

  const clearConnectionScopedMediaCaches = useCallback(() => {
    blobImageCacheRef.current.revokeAll(false);
    assetCacheRef.current.clear();
    assetInflightRef.current.clear();
    pendingSentImagesRef.current.clear();
    skillsCacheRef.current.clear();
  }, []);

  const resetPreviewOnReset = useCallback(() => {
    previewReqSeqRef.current += 1;
    setPreviewRequest(null);
    setPreviewLoading(false);
    setPreviewFile(null);
    setPreviewError(null);
    setRemoteSkillsCatalog({ skills: [], commands: [] });
  }, []);

  const resetPreviewAndCachesOnDetach = useCallback(() => {
    previewReqSeqRef.current += 1;
    setPreviewRequest(null);
    setPreviewLoading(false);
    setPreviewFile(null);
    setPreviewError(null);
    setRemoteSkillsCatalog({ skills: [], commands: [] });
    blobImageCacheRef.current.revokeAll(false);
    assetCacheRef.current.clear();
    assetInflightRef.current.clear();
    skillsCacheRef.current.clear();
  }, []);

  const invalidateNodeSkillsCache = useCallback((nodeId: string) => {
    const prefix = `${nodeId}::`;
    for (const k of skillsCacheRef.current.keys()) {
      if (k.startsWith(prefix)) {
        skillsCacheRef.current.delete(k);
      }
    }
  }, []);

  const recordPendingSentImages = useCallback(
    (nodeId: string, sessionId: string, attachments?: ComposerAttachment[]) => {
      const previewImages = (attachments ?? []).filter(
        isPreviewableComposerImage,
      );
      if (previewImages.length === 0) return;
      const key = remoteSessionKey(nodeId, sessionId);
      const now = Date.now();
      const existing = (pendingSentImagesRef.current.get(key) ?? []).filter(
        (p) => now - p.createdAt < 60_000,
      );
      const scopeKey = credentialScopeRef.current.scopeKey;
      for (const img of previewImages) {
        const src = buildPendingImageSrc(img);
        existing.push({
          displayName: img.displayName,
          src,
          byteSize: img.byteSize,
          createdAt: now,
        });
        if (!img.path) continue;
        const entry: InlineImageResult = {
          exists: true,
          src,
          resolvedPath: img.path,
          byteSize: img.byteSize ?? null,
          mimeType: img.mimeType ?? null,
          error: null,
        };
        const cacheKey = remoteAssetCacheKey(
          scopeKey,
          nodeId,
          img.path,
          img.workspacePath,
        );
        assetCacheRef.current.set(cacheKey, entry);
        // Also seed without workspacePath so staged absolute paths hit cache regardless of workspacePath argument.
        const absCacheKey = remoteAssetCacheKey(
          scopeKey,
          nodeId,
          img.path,
          undefined,
        );
        if (absCacheKey !== cacheKey) {
          assetCacheRef.current.set(absCacheKey, entry);
        }
      }
      pendingSentImagesRef.current.set(key, existing.slice(-16));
    },
    [credentialScopeRef],
  );

  const seedPendingImagesFromDelta = useCallback(
    (
      nodeId: string,
      sessionId: string,
      workspacePath: string | undefined,
      ops: readonly DeltaOp[],
    ) => {
      // Seed assetCacheRef from recently uploaded Web images so the sender can
      // immediately see thumbnails & lightbox without re-downloading via `node.file.read`.
      const key = remoteSessionKey(nodeId, sessionId);
      const pendingImgs = pendingSentImagesRef.current.get(key);
      if (!pendingImgs || pendingImgs.length === 0) return;

      const now = Date.now();
      const remaining = pendingImgs.filter((p) => now - p.createdAt < 60_000);
      const scopeKey = credentialScopeRef.current.scopeKey;
      for (const op of ops) {
        if (
          op.op !== "entry_append" ||
          !op.entry ||
          op.entry.type !== "user_prompt"
        ) {
          continue;
        }
        for (const att of op.entry.attachments ?? []) {
          const attPath = att.path?.trim();
          if (att.kind !== "image" || !attPath) continue;
          const matchIdx = remaining.findIndex(
            (p) => p.displayName === att.displayName,
          );
          if (matchIdx < 0) continue;
          const [matched] = remaining.splice(matchIdx, 1);
          const cacheKey = remoteAssetCacheKey(
            scopeKey,
            nodeId,
            attPath,
            workspacePath,
          );
          setBoundedAssetCacheEntry(assetCacheRef.current, cacheKey, {
            exists: true,
            src: matched.src,
            resolvedPath: attPath,
            byteSize: matched.byteSize,
          });
        }
      }
      if (remaining.length > 0) {
        pendingSentImagesRef.current.set(key, remaining);
      } else {
        pendingSentImagesRef.current.delete(key);
      }
    },
    [credentialScopeRef],
  );

  const uploadFileToNode = useCallback(
    async (
      nodeId: string,
      file: File,
      opts?: UploadFileToNodeOptions,
    ): Promise<NodeFileTransferResultFile> => {
      if (!connection) {
        throw new Error("Hub connection is not configured.");
      }
      if (connection.demoMode) {
        return demoHandlersRef.current.uploadDemoFile(file, opts);
      }
      const socket = hubSocketRef.current;
      if (!client || !socket) {
        throw new Error("Hub connection is not ready for file transfer.");
      }
      return uploadFileToRemoteNode({
        client,
        socket,
        nodeId,
        file,
        sessionId: opts?.sessionId,
        workspacePath: opts?.workspacePath,
        transferId: opts?.transferId,
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      });
    },
    [client, connection, hubSocketRef],
  );

  const abortNodeFileTransfer = useCallback(
    async (
      nodeId: string,
      transferId: string,
      reason?: string,
    ): Promise<void> => {
      if (!connection || connection.demoMode) return;
      const socket = hubSocketRef.current;
      if (!socket) return;
      try {
        await socket.abortFileTransfer({ nodeId, transferId, reason });
      } catch {
        // best-effort cleanup on remote node
      }
    },
    [connection, hubSocketRef],
  );

  const uploadRemoteFile = useCallback(
    async (
      file: File,
      opts?: UploadRemoteFileOptions,
    ): Promise<NodeFileTransferResultFile> => {
      const target = activeRemoteRefCurrent.current;
      if (!target) {
        throw new Error("No active remote session selected.");
      }
      const sess =
        remoteSessionsRef.current[
          remoteSessionKey(target.nodeId, target.sessionId)
        ];
      return uploadFileToNode(target.nodeId, file, {
        sessionId: target.sessionId,
        workspacePath: sess?.header.workspacePath,
        transferId: opts?.transferId,
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      });
    },
    [activeRemoteRefCurrent, remoteSessionsRef, uploadFileToNode],
  );

  const abortRemoteFileTransfer = useCallback(
    async (transferId: string, reason?: string): Promise<void> => {
      const target = activeRemoteRefCurrent.current;
      if (!target) return;
      await abortNodeFileTransfer(target.nodeId, transferId, reason);
    },
    [abortNodeFileTransfer, activeRemoteRefCurrent],
  );

  const fetchNodeSkills = useCallback(
    async (
      nodeId: string,
      workspacePath?: string,
      agentId?: string,
    ): Promise<NodeSkillsListResult> => {
      if (!nodeId || !connection) return { skills: [], commands: [] };
      if (connection.demoMode) {
        return demoHandlersRef.current.listDemoSkills();
      }
      const cacheKey = `${nodeId}::${workspacePath ?? ""}::${agentId ?? ""}`;
      const cached = skillsCacheRef.current.get(cacheKey);
      if (cached) return cached;

      const socket = hubSocketRef.current;
      if (!socket || socket.getStatus() !== "connected") {
        return { skills: [], commands: [] };
      }
      try {
        const res = await socket.listNodeSkills({
          nodeId,
          workspacePath: workspacePath || undefined,
          agentId: agentId || undefined,
        });
        skillsCacheRef.current.set(cacheKey, res);
        return res;
      } catch {
        return { skills: [], commands: [] };
      }
    },
    [connection, hubSocketRef],
  );

  const loadRemoteFile = useCallback(
    async (req: RemoteFilePreviewRequest) => {
      if (!connection) return;
      const reqId = ++previewReqSeqRef.current;
      setPreviewRequest(req);
      setPreviewLoading(true);
      setPreviewError(null);

      if (connection.demoMode) {
        const demoFile = demoHandlersRef.current.readDemoFile(
          req.path,
          req.workspacePath,
        );
        if (previewReqSeqRef.current === reqId) {
          setPreviewFile(demoFile);
          setPreviewLoading(false);
        }
        return;
      }

      try {
        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        const file = await socket.readNodeFile({
          nodeId: req.nodeId,
          path: req.path,
          workspacePath: req.workspacePath,
        });
        if (previewReqSeqRef.current === reqId) {
          if (isPreviewableImageFile(file) || !file.exists) {
            const cacheKey = remoteAssetCacheKey(
              credentialScopeRef.current.scopeKey,
              req.nodeId,
              req.path,
              req.workspacePath,
            );
            assetCacheRef.current.set(cacheKey, toInlineImageResult(file));
          }
          setPreviewFile(file);
          setPreviewError(file.error ?? null);
        }
      } catch (err) {
        if (previewReqSeqRef.current === reqId) {
          setPreviewFile(null);
          setPreviewError(
            err instanceof Error ? err.message : "Failed to read remote file",
          );
        }
      } finally {
        if (previewReqSeqRef.current === reqId) {
          setPreviewLoading(false);
        }
      }
    },
    [connection, credentialScopeRef, hubSocketRef],
  );

  const getCachedRemoteImage = useCallback(
    (
      path: string,
      workspacePathOverride?: string,
    ): InlineImageResult | undefined => {
      const target = activeRemoteRefCurrent.current;
      const trimmed = path.trim();
      if (!target || !trimmed) return undefined;
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const ws =
        workspacePathOverride ??
        remoteSessionsRef.current[key]?.header.workspacePath;
      const cacheKey = remoteAssetCacheKey(
        credentialScopeRef.current.scopeKey,
        target.nodeId,
        trimmed,
        ws,
      );
      const blobHit = blobImageCacheRef.current.peek(cacheKey);
      if (blobHit) {
        return {
          exists: true,
          src: blobHit.objectUrl,
          resolvedPath: trimmed,
          byteSize: blobHit.byteSize,
          mimeType: blobHit.contentType,
          error: null,
        };
      }
      return assetCacheRef.current.get(cacheKey);
    },
    [activeRemoteRefCurrent, credentialScopeRef, remoteSessionsRef],
  );

  const loadRemoteImage = useCallback(
    async (
      path: string,
      workspacePathOverride?: string,
    ): Promise<InlineImageResult | null> => {
      const target = activeRemoteRefCurrent.current;
      const trimmed = path.trim();
      if (!target || !trimmed || !connection) return null;
      const sessKey = remoteSessionKey(target.nodeId, target.sessionId);
      const ws =
        workspacePathOverride ??
        remoteSessionsRef.current[sessKey]?.header.workspacePath;
      const cacheKey = remoteAssetCacheKey(
        credentialScopeRef.current.scopeKey,
        target.nodeId,
        trimmed,
        ws,
      );

      const blobCached = blobImageCacheRef.current.peek(cacheKey);
      if (blobCached) {
        return {
          exists: true,
          src: blobCached.objectUrl,
          resolvedPath: trimmed,
          byteSize: blobCached.byteSize,
          mimeType: blobCached.contentType,
          error: null,
        };
      }

      const cached = assetCacheRef.current.get(cacheKey);
      if (cached !== undefined) {
        return cached;
      }

      const inflight = assetInflightRef.current.get(cacheKey);
      if (inflight) {
        return inflight;
      }

      let promise: Promise<InlineImageResult | null> | null = null;
      promise = (async (): Promise<InlineImageResult | null> => {
        try {
          if (connection.demoMode) {
            const result = demoHandlersRef.current.loadDemoImage(trimmed, ws);
            assetCacheRef.current.set(cacheKey, result);
            return result;
          }
          if (!client) {
            return {
              exists: false,
              src: null,
              error: "Hub HTTP client is not configured.",
            };
          }
          const entry = await blobImageCacheRef.current.getOrFetch(
            cacheKey,
            async () => {
              const res = await client.fetchNodeRawFile({
                kind: "path",
                nodeId: target.nodeId,
                path: trimmed,
                workspacePath: ws,
              });
              if (!res.blob) {
                throw new Error("Remote image response contained no body.");
              }
              return {
                blob: res.blob,
                contentType: res.contentType,
                etag: res.etag,
              };
            },
          );
          return {
            exists: true,
            src: entry.objectUrl,
            resolvedPath: trimmed,
            byteSize: entry.byteSize,
            mimeType: entry.contentType,
            error: null,
          };
        } catch (err) {
          return {
            exists: false,
            src: null,
            error:
              err instanceof Error
                ? err.message
                : "Failed to load remote image",
          };
        } finally {
          if (assetInflightRef.current.get(cacheKey) === promise) {
            assetInflightRef.current.delete(cacheKey);
          }
        }
      })();

      assetInflightRef.current.set(cacheKey, promise);
      return promise;
    },
    [activeRemoteRefCurrent, client, connection, credentialScopeRef, remoteSessionsRef],
  );

  const loadEntryAssetImage = useCallback(
    async (
      source: EntryAssetSource,
      maxWidth?: number,
    ): Promise<{ ok: boolean; src?: string; error?: string }> => {
      const target = activeRemoteRefCurrent.current;
      if (!target || !connection) {
        return { ok: false, error: "No active remote session." };
      }
      if (connection.demoMode) {
        return demoHandlersRef.current.loadDemoEntryAssetImage(source);
      }
      if (!client) {
        return { ok: false, error: "Hub HTTP client is not configured." };
      }
      const cacheKey = buildEntryAssetCacheKey(
        credentialScopeRef.current.scopeKey,
        target.nodeId,
        source.sessionId,
        source.entryId,
        source.assetId,
        source.traceEntryId,
        maxWidth,
      );
      try {
        const entry = await blobImageCacheRef.current.getOrFetch(
          cacheKey,
          async () => {
            const res = await client.fetchNodeRawFile({
              kind: "entry_asset",
              nodeId: target.nodeId,
              sessionId: source.sessionId,
              entryId: source.entryId,
              assetId: source.assetId,
              traceEntryId: source.traceEntryId,
              maxWidth,
            });
            if (!res.blob) {
              throw new Error("Remote image response contained no body.");
            }
            return {
              blob: res.blob,
              contentType: res.contentType,
              etag: res.etag,
            };
          },
        );
        return { ok: true, src: entry.objectUrl };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error ? err.message : "Failed to load entry image",
        };
      }
    },
    [activeRemoteRefCurrent, client, connection, credentialScopeRef],
  );

  const wsConnectedFlag =
    Boolean(connection?.demoMode) || wsStatus === "connected";

  const remoteImageResolver = useMemo<RemoteImageResolver | undefined>(() => {
    if (!activeRemoteNodeId || !connection) return undefined;
    return {
      getCached: (path: string) =>
        getCachedRemoteImage(path, activeRemoteWorkspace ?? undefined),
      load: (path: string) =>
        loadRemoteImage(path, activeRemoteWorkspace ?? undefined),
    };
  }, [
    activeRemoteNodeId,
    activeRemoteWorkspace,
    connection,
    wsConnectedFlag,
    getCachedRemoteImage,
    loadRemoteImage,
  ]);

  const openRemoteFile = useCallback(
    async (path: string, line?: number) => {
      const target = activeRemoteRefCurrent.current;
      const trimmed = path.trim();
      if (!target || !trimmed) return;
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const workspacePath =
        remoteSessionsRef.current[key]?.header.workspacePath;
      await loadRemoteFile({
        nodeId: target.nodeId,
        path: trimmed,
        line,
        workspacePath,
      });
    },
    [activeRemoteRefCurrent, loadRemoteFile, remoteSessionsRef],
  );

  const refreshRemoteFile = useCallback(async () => {
    if (!previewRequest) return;
    const key = remoteAssetCacheKey(
      credentialScopeRef.current.scopeKey,
      previewRequest.nodeId,
      previewRequest.path,
      previewRequest.workspacePath,
    );
    blobImageCacheRef.current.delete(key);
    assetCacheRef.current.delete(key);
    await loadRemoteFile(previewRequest);
  }, [credentialScopeRef, loadRemoteFile, previewRequest]);

  const closeRemoteFile = useCallback(() => {
    previewReqSeqRef.current += 1;
    setPreviewRequest(null);
    setPreviewFile(null);
    setPreviewError(null);
    setPreviewLoading(false);
  }, []);

  return {
    previewRequest,
    previewLoading,
    previewFile,
    previewError,
    remoteSkillsCatalog,
    remoteImageResolver,
    getCachedRemoteImage,
    loadRemoteImage,
    loadEntryAssetImage,
    openRemoteFile,
    refreshRemoteFile,
    closeRemoteFile,
    uploadFileToNode,
    abortNodeFileTransfer,
    uploadRemoteFile,
    abortRemoteFileTransfer,
    fetchNodeSkills,
    recordPendingSentImages,
    seedPendingImagesFromDelta,
    invalidateNodeSkillsCache,
    clearConnectionScopedMediaCaches,
    resetPreviewAndCachesOnDetach,
    resetPreviewOnReset,
  };
}
