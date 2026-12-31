/**
 * Bounded LRU Blob URL cache for remote images fetched over HTTP
 * (`GET /v1/nodes/{nodeId}/files/raw` with `Authorization` header).
 *
 * Never places bearer tokens into URLs and never transports image base64 over
 * WebSocket. Guarantees `URL.revokeObjectURL` is called on LRU eviction,
 * explicit entry invalidation, and `revokeAll()` (session detach / unmount).
 */

export interface BlobImageFetchResult {
  readonly blob: Blob;
  readonly contentType: string;
  readonly etag?: string | null;
}

export interface BlobImageCacheEntry {
  readonly key: string;
  readonly objectUrl: string;
  readonly contentType: string;
  readonly byteSize: number;
  readonly etag: string | null;
}

export interface RemoteBlobImageCacheOptions {
  /** Max cached object URLs retained simultaneously. */
  readonly maxEntries?: number;
  /** Max cumulative blob bytes retained simultaneously. */
  readonly maxTotalBytes?: number;
  /** Injectable object URL factory (defaults to global `URL.createObjectURL`). */
  readonly createObjectUrl?: (blob: Blob) => string;
  /** Injectable object URL revoker (defaults to global `URL.revokeObjectURL`). */
  readonly revokeObjectUrl?: (url: string) => void;
}

const DEFAULT_MAX_ENTRIES = 64;
const DEFAULT_MAX_TOTAL_BYTES = 48 * 1024 * 1024; // 48 MiB

export class RemoteBlobImageCache {
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly createUrl: (blob: Blob) => string;
  private readonly revokeUrl: (url: string) => void;

  private readonly entries = new Map<string, BlobImageCacheEntry>();
  private readonly inflight = new Map<string, Promise<BlobImageCacheEntry>>();
  private totalBytes = 0;
  private disposed = false;
  private generation = 0;

  constructor(options?: RemoteBlobImageCacheOptions) {
    this.maxEntries = Math.max(1, options?.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.maxTotalBytes = Math.max(
      1,
      options?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES,
    );
    this.createUrl =
      options?.createObjectUrl ?? ((blob: Blob) => URL.createObjectURL(blob));
    this.revokeUrl =
      options?.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));
  }

  get size(): number {
    return this.entries.size;
  }

  get cachedBytes(): number {
    return this.totalBytes;
  }

  peek(key: string): BlobImageCacheEntry | null {
    const existing = this.entries.get(key);
    if (!existing) return null;
    // Refresh LRU order on read.
    this.entries.delete(key);
    this.entries.set(key, existing);
    return existing;
  }

  /**
   * Return a cached Blob URL or deduplicate an in-flight HTTP fetch for `key`.
   * If `revokeAll()` runs while a fetch is in flight, the late blob is
   * immediately discarded without creating a leaked object URL.
   */
  getOrFetch(
    key: string,
    fetcher: () => Promise<BlobImageFetchResult>,
  ): Promise<BlobImageCacheEntry> {
    const cached = this.peek(key);
    if (cached) {
      return Promise.resolve(cached);
    }
    const existingFlight = this.inflight.get(key);
    if (existingFlight) {
      return existingFlight;
    }

    const generationAtStart = this.generation;
    const promise = fetcher()
      .then((res) => {
        if (this.generation !== generationAtStart || this.disposed) {
          throw new Error("RemoteBlobImageCache disposed while fetching image");
        }
        const objectUrl = this.createUrl(res.blob);
        const entry: BlobImageCacheEntry = {
          key,
          objectUrl,
          contentType: res.contentType || res.blob.type || "image/png",
          byteSize: res.blob.size,
          etag: res.etag ?? null,
        };
        this.put(entry);
        return entry;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });

    this.inflight.set(key, promise);
    return promise;
  }

  private put(entry: BlobImageCacheEntry): void {
    const previous = this.entries.get(entry.key);
    if (previous) {
      this.totalBytes = Math.max(0, this.totalBytes - previous.byteSize);
      this.entries.delete(entry.key);
      this.safeRevoke(previous.objectUrl);
    }
    this.entries.set(entry.key, entry);
    this.totalBytes += entry.byteSize;
    this.evictIfNeeded(entry.key);
  }

  private evictIfNeeded(protectKey: string): void {
    for (const [k, v] of this.entries) {
      if (
        this.entries.size <= this.maxEntries &&
        this.totalBytes <= this.maxTotalBytes
      ) {
        break;
      }
      if (k === protectKey && this.entries.size === 1) {
        break;
      }
      this.entries.delete(k);
      this.totalBytes = Math.max(0, this.totalBytes - v.byteSize);
      this.safeRevoke(v.objectUrl);
    }
  }

  delete(key: string): boolean {
    const existing = this.entries.get(key);
    if (!existing) return false;
    this.entries.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - existing.byteSize);
    this.safeRevoke(existing.objectUrl);
    return true;
  }

  /**
   * Revoke all cached object URLs and clear cache state.
   * Increments `generation` so any in-flight HTTP fetches started before
   * detach/unmount are discarded without creating leaked object URLs.
   * When `permanent` is true (e.g. component unmount), future requests are
   * permanently rejected as disposed.
   */
  revokeAll(permanent = false): number {
    this.generation += 1;
    let count = 0;
    for (const [, v] of this.entries) {
      this.safeRevoke(v.objectUrl);
      count += 1;
    }
    this.entries.clear();
    this.inflight.clear();
    this.totalBytes = 0;
    if (permanent) {
      this.disposed = true;
    }
    return count;
  }

  private safeRevoke(url: string): void {
    try {
      this.revokeUrl(url);
    } catch {
      // Best-effort revocation; never throw during cleanup or eviction.
    }
  }
}

/**
 * Build a credential/origin isolation scope key for cached remote image URLs.
 * Uses normalized Hub URL + monotonic credential epoch; never embeds raw
 * bearer tokens into cache keys.
 */
export function buildImageCacheScopeKey(
  hubUrl: string | null | undefined,
  credentialEpoch: number,
  demoMode = false,
): string {
  if (demoMode) {
    return `demo#${credentialEpoch}`;
  }
  const normalizedHub = (hubUrl ?? "").trim().toLowerCase().replace(/\/+$/, "");
  return `${normalizedHub || "unknown"}#${credentialEpoch}`;
}

export function buildPathImageCacheKey(
  scopeKey: string,
  nodeId: string,
  path: string,
  workspacePath?: string,
  maxWidth?: number,
): string {
  return `path::${scopeKey}::${nodeId}::${workspacePath ?? ""}::${path}::${maxWidth ?? ""}`;
}

export function buildEntryAssetCacheKey(
  scopeKey: string,
  nodeId: string,
  sessionId: string,
  entryId: string,
  assetId: string,
  traceEntryId?: string | null,
  maxWidth?: number,
): string {
  return `asset::${scopeKey}::${nodeId}::${sessionId}::${entryId}::${traceEntryId ?? ""}::${assetId}::${maxWidth ?? ""}`;
}
