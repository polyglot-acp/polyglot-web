import { ApiError, type PolyglotClient } from "../api/client";
import type { HubSocket } from "../api/hubSocket";
import type {
  ComposerAttachment,
  NodeFileTransferResultFile,
} from "../api/types";

export const MAX_UPLOAD_FILE_BYTES = 50 * 1024 * 1024; // 50 MiB
export const DEFAULT_UPLOAD_CHUNK_BYTES = 512 * 1024; // 512 KiB
const MAX_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MiB Hub ceiling
const MAX_CHUNK_RETRIES = 2;

export function generateTransferId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `xfer_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  }
  return `xfer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function computeFileSha256Hex(file: Blob): Promise<string | undefined> {
  if (
    typeof crypto === "undefined" ||
    !crypto.subtle ||
    typeof crypto.subtle.digest !== "function"
  ) {
    return undefined;
  }
  try {
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    const bytes = new Uint8Array(digest);
    let hex = "";
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  } catch {
    return undefined;
  }
}

function isRetryableChunkError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") {
    return false;
  }
  if (err instanceof ApiError) {
    if (err.retryable) return true;
    return err.status === 408 || err.status === 429 || err.status === 502 || err.status === 503 || err.status === 504;
  }
  return err instanceof TypeError;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Upload aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Upload aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface UploadFileToRemoteNodeInput {
  client: PolyglotClient;
  socket: HubSocket;
  nodeId: string;
  file: File;
  sessionId?: string;
  workspacePath?: string;
  transferId?: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

/**
 * Executes the Step 1 `node.file.transfer.*` chunked relay upload:
 *   1. `node.file.transfer.init` over Hub WS (with optional resumeOffset)
 *   2. Sequential raw binary `PUT /v1/nodes/{nodeId}/transfers/{transferId}/chunks`
 *   3. `node.file.transfer.commit` over Hub WS with SHA-256 integrity verification
 */
export async function uploadFileToRemoteNode(
  input: UploadFileToRemoteNodeInput,
): Promise<NodeFileTransferResultFile> {
  const { client, socket, nodeId, file, sessionId, workspacePath, onProgress, signal } = input;

  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    const mb = (MAX_UPLOAD_FILE_BYTES / (1024 * 1024)).toFixed(0);
    throw new Error(`File "${file.name}" exceeds the ${mb} MB upload limit.`);
  }
  if (signal?.aborted) {
    throw new DOMException("Upload aborted", "AbortError");
  }

  const transferId = input.transferId || generateTransferId();
  onProgress?.(0);

  const sha256 = await computeFileSha256Hex(file);
  if (signal?.aborted) {
    throw new DOMException("Upload aborted", "AbortError");
  }

  const init = await socket.initFileTransfer({
    nodeId,
    transferId,
    filename: file.name || "attachment.bin",
    byteSize: file.size,
    mimeType: file.type || undefined,
    sha256,
    sessionId,
    workspacePath,
    targetScope: "staging",
    preferredTransport: "relay_chunked",
  });

  if (init.alreadyCommitted && init.file) {
    onProgress?.(100);
    return init.file;
  }

  if (file.size > init.maxBytes) {
    const mb = (init.maxBytes / (1024 * 1024)).toFixed(0);
    throw new Error(`File "${file.name}" exceeds remote node limit (${mb} MB).`);
  }

  const chunkSize = Math.max(
    16 * 1024,
    Math.min(init.chunkSize || DEFAULT_UPLOAD_CHUNK_BYTES, MAX_CHUNK_BYTES),
  );
  let offset = Math.min(init.resumeOffset, file.size);
  if (file.size > 0 && offset > 0) {
    onProgress?.(Math.min(99, Math.round((offset / file.size) * 100)));
  }

  while (offset < file.size) {
    if (signal?.aborted) {
      throw new DOMException("Upload aborted", "AbortError");
    }
    const end = Math.min(offset + chunkSize, file.size);
    const slice = file.slice(offset, end);
    const isLast = end >= file.size;

    let attempt = 0;
    let chunkAck;
    while (true) {
      try {
        chunkAck = await client.uploadFileTransferChunk({
          nodeId,
          transferId,
          offset,
          chunk: slice,
          isLast,
          signal,
        });
        break;
      } catch (err) {
        if (attempt >= MAX_CHUNK_RETRIES || !isRetryableChunkError(err)) {
          throw err;
        }
        attempt += 1;
        await sleep(300 * attempt * attempt, signal);
      }
    }

    offset = Math.max(end, chunkAck.receivedOffset);
    onProgress?.(Math.min(99, Math.round((offset / file.size) * 100)));
  }

  if (signal?.aborted) {
    throw new DOMException("Upload aborted", "AbortError");
  }

  const committed = await socket.commitFileTransfer({
    nodeId,
    transferId,
    sha256,
  });
  onProgress?.(100);
  return committed.file;
}

/**
 * Strips client-only upload progress and local preview fields before placing
 * attachments onto the `prompt.send` Hub Protocol v1 wire frame.
 */
export function stripClientAttachmentFields(att: ComposerAttachment): ComposerAttachment {
  const {
    previewUrl: _previewUrl,
    transferId: _transferId,
    uploadStatus: _uploadStatus,
    uploadProgress: _uploadProgress,
    uploadError: _uploadError,
    ...wire
  } = att;
  return wire;
}
