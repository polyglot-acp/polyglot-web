import { describe, expect, it, vi } from "vitest";

import { ApiError, type PolyglotClient } from "../api/client";
import type { HubSocket } from "../api/hubSocket";
import {
  MAX_UPLOAD_FILE_BYTES,
  stripClientAttachmentFields,
  uploadFileToRemoteNode,
} from "./fileTransfer";

describe("uploadFileToRemoteNode", () => {
  it("runs init -> sequential chunks -> commit and reports progress", async () => {
    const data = new Uint8Array(40 * 1024);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = i & 0xff;
    }
    const file = new File([data], "report.pdf", { type: "application/pdf" });

    const uploadedOffsets: number[] = [];
    const client = {
      uploadFileTransferChunk: vi.fn(async ({ offset, chunk, transferId }) => {
        uploadedOffsets.push(offset);
        const size = chunk instanceof Blob ? chunk.size : chunk.byteLength;
        return {
          ok: true,
          transferId,
          receivedOffset: offset + size,
          byteSize: data.length,
        };
      }),
    } as unknown as PolyglotClient;

    const socket = {
      initFileTransfer: vi.fn(async ({ transferId }) => ({
        transferId,
        transport: "relay_chunked",
        chunkSize: 16 * 1024,
        maxBytes: MAX_UPLOAD_FILE_BYTES,
        resumeOffset: 0,
        alreadyCommitted: false,
      })),
      commitFileTransfer: vi.fn(async ({ transferId }) => ({
        transferId,
        file: {
          transferId,
          resolvedPath: `/tmp/staging/${transferId}/report.pdf`,
          displayName: "report.pdf",
          sanitizedFilename: "report.pdf",
          mimeType: "application/pdf",
          byteSize: data.length,
          sha256: "abc",
          isImage: false,
        },
      })),
    } as unknown as HubSocket;

    const progress: number[] = [];
    const res = await uploadFileToRemoteNode({
      client,
      socket,
      nodeId: "node-1",
      sessionId: "sess-1",
      file,
      transferId: "xfer_test_1",
      onProgress: (p) => progress.push(p),
    });

    expect(res.resolvedPath).toBe("/tmp/staging/xfer_test_1/report.pdf");
    expect(uploadedOffsets).toEqual([0, 16384, 32768]);
    expect(progress[0]).toBe(0);
    expect(progress[progress.length - 1]).toBe(100);
    expect(socket.initFileTransfer).toHaveBeenCalledTimes(1);
    expect(socket.commitFileTransfer).toHaveBeenCalledTimes(1);
  });

  it("resumes from node-reported resumeOffset and retries transient 503 chunks", async () => {
    const data = new Uint8Array(32 * 1024);
    const file = new File([data], "logs.txt", { type: "text/plain" });

    let chunkAttempts = 0;
    const uploadedOffsets: number[] = [];
    const client = {
      uploadFileTransferChunk: vi.fn(async ({ offset, chunk, transferId }) => {
        chunkAttempts += 1;
        if (chunkAttempts === 1) {
          throw new ApiError(503, "queue saturated", {
            code: "transfer_backpressure",
            retryable: true,
          });
        }
        uploadedOffsets.push(offset);
        const size = chunk instanceof Blob ? chunk.size : chunk.byteLength;
        return {
          ok: true,
          transferId,
          receivedOffset: offset + size,
          byteSize: data.length,
        };
      }),
    } as unknown as PolyglotClient;

    const socket = {
      initFileTransfer: vi.fn(async ({ transferId }) => ({
        transferId,
        transport: "relay_chunked",
        chunkSize: 16 * 1024,
        maxBytes: MAX_UPLOAD_FILE_BYTES,
        resumeOffset: 16 * 1024,
        alreadyCommitted: false,
      })),
      commitFileTransfer: vi.fn(async ({ transferId }) => ({
        transferId,
        file: {
          transferId,
          resolvedPath: `/tmp/staging/${transferId}/logs.txt`,
          displayName: "logs.txt",
          sanitizedFilename: "logs.txt",
          mimeType: "text/plain",
          byteSize: data.length,
          sha256: "def",
          isImage: false,
        },
      })),
    } as unknown as HubSocket;

    const res = await uploadFileToRemoteNode({
      client,
      socket,
      nodeId: "node-1",
      file,
      transferId: "xfer_resume",
    });

    expect(res.resolvedPath).toBe("/tmp/staging/xfer_resume/logs.txt");
    expect(uploadedOffsets).toEqual([16384]);
    expect(chunkAttempts).toBe(2);
  });

  it("rejects files larger than MAX_UPLOAD_FILE_BYTES before calling init", async () => {
    const fakeLargeFile = {
      name: "huge.bin",
      size: MAX_UPLOAD_FILE_BYTES + 1,
      type: "application/octet-stream",
    } as unknown as File;
    const initFileTransfer = vi.fn();

    await expect(
      uploadFileToRemoteNode({
        client: {} as PolyglotClient,
        socket: { initFileTransfer } as unknown as HubSocket,
        nodeId: "node-1",
        file: fakeLargeFile,
      }),
    ).rejects.toThrow(/50 MB/);
    expect(initFileTransfer).not.toHaveBeenCalled();
  });

  it("strips client-only fields from ComposerAttachment before wire send", () => {
    const wire = stripClientAttachmentFields({
      id: "att_1",
      kind: "file",
      displayName: "spec.pdf",
      path: "/tmp/staging/xfer_1/spec.pdf",
      mimeType: "application/pdf",
      byteSize: 1234,
      previewUrl: "blob:http://localhost/abc",
      transferId: "xfer_1",
      uploadStatus: "ready",
      uploadProgress: 100,
      uploadError: undefined,
    });

    expect(wire).toEqual({
      id: "att_1",
      kind: "file",
      displayName: "spec.pdf",
      path: "/tmp/staging/xfer_1/spec.pdf",
      mimeType: "application/pdf",
      byteSize: 1234,
    });
    expect("previewUrl" in wire).toBe(false);
    expect("transferId" in wire).toBe(false);
    expect("uploadStatus" in wire).toBe(false);
  });
});
