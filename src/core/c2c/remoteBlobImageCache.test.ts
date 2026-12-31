import { afterEach, describe, expect, it, vi } from "vitest";

import { PolyglotClient } from "../api/client";
import {
  buildEntryAssetCacheKey,
  buildPathImageCacheKey,
  RemoteBlobImageCache,
} from "./remoteBlobImageCache";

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

    const keyA = buildEntryAssetCacheKey("node_s", "sess_s", "e1", "a1");
    const keyB = buildEntryAssetCacheKey("node_s", "sess_s", "e1", "a2");
    const keyC = buildPathImageCacheKey("node_s", "diagram.png", "/repo");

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
    const keyLate = buildEntryAssetCacheKey("node_s", "sess_s", "e2", "a_late");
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
});
