import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PolyglotClient } from "../api/client";
import type { ConnectionConfig, HubNodeInfo } from "../api/types";
import {
  buildEntryAssetCacheKey,
  buildImageCacheScopeKey,
  buildPathImageCacheKey,
  RemoteBlobImageCache,
} from "./remoteBlobImageCache";
import { useC2CRemote } from "./useC2CRemote";

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Behavior 7: HTTP /files/raw channel & RemoteBlobImageCache lifecycle", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetchNodeRawFile sends Authorization header without leaking token into URL for both entry_asset and path queries", async () => {
    const token = "pgt_synth_secret_bearer_token";
    const client = new PolyglotClient("https://hub.example.invalid/", token);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    const fetchMock = vi.fn(async () => {
      return new Response(pngBytes, {
        status: 200,
        headers: {
          "Content-Type": "image/png",
          ETag: '"etag_asset_1"',
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const assetRes = await client.fetchNodeRawFile({
      kind: "entry_asset",
      nodeId: "node_synth",
      sessionId: "sess_synth",
      entryId: "entry_tool_1",
      assetId: "asset_img_1",
      traceEntryId: "trace_1",
      maxWidth: 1024,
      ifNoneMatch: '"etag_prev"',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [assetUrl, assetInit] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(assetUrl).toContain("/v1/nodes/node_synth/files/raw?");
    expect(assetUrl).toContain("sessionId=sess_synth");
    expect(assetUrl).toContain("entryId=entry_tool_1");
    expect(assetUrl).toContain("assetId=asset_img_1");
    expect(assetUrl).toContain("traceEntryId=trace_1");
    expect(assetUrl).toContain("maxWidth=1024");
    expect(assetUrl).not.toContain(token);
    expect(assetUrl).not.toContain("token=");
    expect(assetInit.method).toBe("GET");
    expect((assetInit.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${token}`,
    );
    expect((assetInit.headers as Record<string, string>)["If-None-Match"]).toBe(
      '"etag_prev"',
    );
    expect(assetRes.notModified).toBe(false);
    expect(assetRes.contentType).toBe("image/png");
    expect(assetRes.etag).toBe('"etag_asset_1"');
    expect(assetRes.byteSize).toBe(4);
    expect(assetRes.blob).toBeDefined();
    expect(Object.prototype.toString.call(assetRes.blob)).toBe("[object Blob]");
    expect(assetRes.blob?.size).toBe(4);
    expect(assetRes.blob?.type).toBe("image/png");

    // Path query mode + 304 Not Modified handling
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 304,
        headers: { ETag: '"etag_path_1"' },
      }),
    );

    const pathRes = await client.fetchNodeRawFile({
      kind: "path",
      nodeId: "node_synth",
      path: "assets/chart.png",
      workspacePath: "/workspace/demo",
      ifNoneMatch: '"etag_path_1"',
    });
    const [pathUrl, pathInit] = fetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ];
    expect(pathUrl).toContain("/v1/nodes/node_synth/files/raw?");
    expect(pathUrl).toContain("path=assets%2Fchart.png");
    expect(pathUrl).toContain("workspacePath=%2Fworkspace%2Fdemo");
    expect(pathUrl).not.toContain(token);
    expect((pathInit.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${token}`,
    );
    expect(pathRes.notModified).toBe(true);
    expect(pathRes.blob).toBeNull();
    expect(pathRes.etag).toBe('"etag_path_1"');
  });

  it("deduplicates concurrent fetches, revokes Blob URLs on LRU eviction and revokeAll, and discards late blobs after disposal", async () => {
    let urlCounter = 0;
    const created: string[] = [];
    const revoked: string[] = [];

    const cache = new RemoteBlobImageCache({
      maxEntries: 2,
      maxTotalBytes: 1024,
      createObjectUrl: () => {
        urlCounter += 1;
        const u = `blob:synth/${urlCounter}`;
        created.push(u);
        return u;
      },
      revokeObjectUrl: (u) => {
        revoked.push(u);
      },
    });

    const scope = buildImageCacheScopeKey("https://hub.example.invalid", 1);
    const keyA = buildEntryAssetCacheKey(scope, "node_s", "sess_s", "e1", "a1");
    const keyB = buildEntryAssetCacheKey(scope, "node_s", "sess_s", "e1", "a2");
    const keyC = buildPathImageCacheKey(scope, "node_s", "diagram.png", "/repo");

    // 1) Concurrent fetches for the same key deduplicate into 1 HTTP call & 1 Blob URL.
    const inflightA = createDeferred<{ blob: Blob; contentType: string }>();
    const fetcherA = vi.fn(() => inflightA.promise);

    const p1 = cache.getOrFetch(keyA, fetcherA);
    const p2 = cache.getOrFetch(keyA, fetcherA);
    expect(fetcherA).toHaveBeenCalledTimes(1);

    inflightA.resolve({
      blob: new Blob([new Uint8Array(100)], { type: "image/png" }),
      contentType: "image/png",
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.objectUrl).toBe("blob:synth/1");
    expect(r2.objectUrl).toBe("blob:synth/1");
    expect(created).toEqual(["blob:synth/1"]);

    // 2) Insert keyB, touch keyA so keyB becomes LRU, then insert keyC -> evicts & revokes keyB.
    await cache.getOrFetch(keyB, async () => ({
      blob: new Blob([new Uint8Array(100)], { type: "image/jpeg" }),
      contentType: "image/jpeg",
    }));
    expect(cache.peek(keyA)?.objectUrl).toBe("blob:synth/1");

    await cache.getOrFetch(keyC, async () => ({
      blob: new Blob([new Uint8Array(100)], { type: "image/webp" }),
      contentType: "image/webp",
    }));

    expect(cache.size).toBe(2);
    expect(revoked).toEqual(["blob:synth/2"]);
    expect(cache.peek(keyB)).toBeNull();
    expect(cache.peek(keyA)?.objectUrl).toBe("blob:synth/1");
    expect(cache.peek(keyC)?.objectUrl).toBe("blob:synth/3");

    // 3) Late fetch resolving after permanent revokeAll(true) must NOT create a leaked Blob URL.
    const keyLate = buildEntryAssetCacheKey(scope, "node_s", "sess_s", "e2", "a_late");
    const lateDeferred = createDeferred<{ blob: Blob; contentType: string }>();
    const latePromise = cache.getOrFetch(keyLate, () => lateDeferred.promise);

    const revokedCount = cache.revokeAll(true);
    expect(revokedCount).toBe(2);
    expect(revoked).toEqual(["blob:synth/2", "blob:synth/1", "blob:synth/3"]);
    expect(cache.size).toBe(0);

    lateDeferred.resolve({
      blob: new Blob([new Uint8Array(64)], { type: "image/png" }),
      contentType: "image/png",
    });
    await expect(latePromise).rejects.toThrow(/disposed/i);
    // No 4th object URL was ever created after permanent disposal!
    expect(created).toEqual(["blob:synth/1", "blob:synth/2", "blob:synth/3"]);
  });

  it("isolates Blob image caches and detail controllers across account token and Hub URL switches without leaking bearer tokens into keys", async () => {
    const scopeHubA1 = buildImageCacheScopeKey("https://hub-a.example.invalid/", 1);
    const scopeHubA2 = buildImageCacheScopeKey("https://hub-a.example.invalid", 2);
    const scopeHubB3 = buildImageCacheScopeKey("https://hub-b.example.invalid", 3);
    expect(scopeHubA1).not.toBe(scopeHubA2);
    expect(scopeHubA2).not.toBe(scopeHubB3);
    expect(
      buildPathImageCacheKey(scopeHubA1, "node_1", "img.png", "/ws"),
    ).not.toBe(buildPathImageCacheKey(scopeHubA2, "node_1", "img.png", "/ws"));
    expect(
      buildEntryAssetCacheKey(scopeHubA1, "node_1", "sess_1", "e1", "a1"),
    ).not.toBe(
      buildEntryAssetCacheKey(scopeHubB3, "node_1", "sess_1", "e1", "a1"),
    );

    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    let urlSeq = 0;
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => {
      urlSeq += 1;
      const u = `blob:scope-test/${urlSeq}`;
      createdUrls.push(u);
      return u;
    });
    URL.revokeObjectURL = vi.fn((u: string) => {
      revokedUrls.push(u);
    });

    const fetchRequests: Array<{ url: string; auth: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      fetchRequests.push({ url, auth: headers.Authorization ?? "" });
      if (url.includes("/v1/ws-ticket")) {
        return new Response(
          JSON.stringify({
            ok: true,
            ticket: "pgtkt_synth",
            expiresAt: new Date(Date.now() + 30_000).toISOString(),
            ttlSeconds: 30,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const nodes: HubNodeInfo[] = [
        {
          nodeId: "node_1",
          name: "Node 1",
          online: true,
          sessions: [{ id: "sess_1", nodeId: "node_1", title: "Session 1" }],
        },
      ];
      const setNodes = vi.fn();
      const onError = vi.fn();
      const onRemoteSelected = vi.fn();

      const connA: ConnectionConfig = {
        hubUrl: "https://hub-a.example.invalid",
        token: "tok_account_alpha",
        demoMode: false,
      };
      const clientA = new PolyglotClient(connA.hubUrl, connA.token);

      const { result, rerender, unmount } = renderHook(
        ({ client, connection }: { client: PolyglotClient; connection: ConnectionConfig }) =>
          useC2CRemote({
            client,
            connection,
            nodes,
            setNodes,
            deviceName: "Web Test",
            locale: "en",
            onError,
            onRemoteSelected,
          }),
        { initialProps: { client: clientA, connection: connA } },
      );

      act(() => {
        result.current.selectRemoteSession("node_1", "sess_1");
      });

      // Load path image, entry asset image, and expand a detail card under Account Alpha on Hub A.
      let pathImgASrc: string | null | undefined;
      let assetImgA: { ok: boolean; src?: string; error?: string } | undefined;
      await act(async () => {
        const pathImgA = await result.current.loadRemoteImage("assets/shot.png", "/ws");
        pathImgASrc = pathImgA?.src;
        assetImgA = await result.current.detailController?.loadEntryAssetImage?.({
          kind: "entry_asset",
          sessionId: "sess_1",
          entryId: "e_1",
          traceEntryId: null,
          assetId: "asset_1",
        });
        result.current.detailController?.expandEntryDetail("e_1", "tag_a", null);
      });

      expect(pathImgASrc).toBe("blob:scope-test/1");
      expect(assetImgA?.src).toBe("blob:scope-test/2");
      expect(result.current.detailController?.getEntryDetailState("e_1")).not.toBeNull();
      const rawReqsA = fetchRequests.filter((r) => r.url.includes("/files/raw"));
      expect(rawReqsA).toHaveLength(2);
      expect(rawReqsA.every((r) => r.auth === "Bearer tok_account_alpha")).toBe(true);
      expect(rawReqsA.every((r) => !r.url.includes("tok_account_alpha"))).toBe(true);

      // 1) Switch account token on the same Hub URL (Account Alpha -> Account Beta).
      const connB: ConnectionConfig = {
        hubUrl: "https://hub-a.example.invalid",
        token: "tok_account_beta",
        demoMode: false,
      };
      const clientB = new PolyglotClient(connB.hubUrl, connB.token);
      rerender({ client: clientB, connection: connB });

      // Old Blob URLs MUST be revoked immediately and old detail controller state cleared.
      expect(revokedUrls).toEqual(["blob:scope-test/1", "blob:scope-test/2"]);
      expect(result.current.getCachedRemoteImage("assets/shot.png", "/ws")).toBeUndefined();
      expect(result.current.detailController?.getEntryDetailState("e_1")).toBeNull();

      // Re-fetching the exact same nodeId/sessionId/path MUST NOT hit old cache and MUST use Account Beta's token.
      let pathImgBSrc: string | null | undefined;
      let assetImgB: { ok: boolean; src?: string; error?: string } | undefined;
      await act(async () => {
        const pathImgB = await result.current.loadRemoteImage("assets/shot.png", "/ws");
        pathImgBSrc = pathImgB?.src;
        assetImgB = await result.current.detailController?.loadEntryAssetImage?.({
          kind: "entry_asset",
          sessionId: "sess_1",
          entryId: "e_1",
          traceEntryId: null,
          assetId: "asset_1",
        });
      });
      expect(pathImgBSrc).toBe("blob:scope-test/3");
      expect(assetImgB?.src).toBe("blob:scope-test/4");
      const rawReqsB = fetchRequests.filter((r) => r.url.includes("/files/raw")).slice(2);
      expect(rawReqsB).toHaveLength(2);
      expect(rawReqsB.every((r) => r.auth === "Bearer tok_account_beta")).toBe(true);

      // 2) Switch Hub URL (Hub A -> Hub B).
      const connHubB: ConnectionConfig = {
        hubUrl: "https://hub-b.example.invalid",
        token: "tok_hub_b",
        demoMode: false,
      };
      const clientHubB = new PolyglotClient(connHubB.hubUrl, connHubB.token);
      rerender({ client: clientHubB, connection: connHubB });

      expect(revokedUrls).toEqual([
        "blob:scope-test/1",
        "blob:scope-test/2",
        "blob:scope-test/3",
        "blob:scope-test/4",
      ]);
      expect(result.current.getCachedRemoteImage("assets/shot.png", "/ws")).toBeUndefined();

      let pathImgHubBSrc: string | null | undefined;
      await act(async () => {
        const pathImgHubB = await result.current.loadRemoteImage("assets/shot.png", "/ws");
        pathImgHubBSrc = pathImgHubB?.src;
      });
      expect(pathImgHubBSrc).toBe("blob:scope-test/5");
      const lastRawReq = fetchRequests.filter((r) => r.url.includes("/files/raw")).at(-1);
      expect(lastRawReq?.url).toContain("https://hub-b.example.invalid/v1/nodes/node_1/files/raw");
      expect(lastRawReq?.auth).toBe("Bearer tok_hub_b");

      unmount();
      expect(revokedUrls).toContain("blob:scope-test/5");
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});
