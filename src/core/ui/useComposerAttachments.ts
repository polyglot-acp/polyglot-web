import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type MutableRefObject,
} from "react";

import type { ComposerAttachment, ComposerShellMode } from "../api/types";
import { generateTransferId } from "../c2c/fileTransfer";
import type { ComposerRemoteContext } from "./composerTypes";

function revokeBlobUrl(url: string | undefined): void {
  if (
    url?.startsWith("blob:") &&
    typeof URL !== "undefined" &&
    typeof URL.revokeObjectURL === "function"
  ) {
    URL.revokeObjectURL(url);
  }
}

export interface UseComposerAttachmentsParams {
  shellMode: ComposerShellMode | null;
  remoteContext: ComposerRemoteContext | null;
  attCounterRef: MutableRefObject<number>;
  incomingAttachments?: ComposerAttachment[];
  onConsumeIncomingAttachments?: () => void;
  uploadFailedShort: string;
}

export function useComposerAttachments({
  shellMode,
  remoteContext,
  attCounterRef,
  incomingAttachments,
  onConsumeIncomingAttachments,
  uploadFailedShort,
}: UseComposerAttachmentsParams) {
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [latestAddedQuoteId, setLatestAddedQuoteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadJobsRef = useRef<
    Map<string, { file: File; transferId: string; controller: AbortController }>
  >(new Map());
  const ownedBlobUrlsRef = useRef<Map<string, string>>(new Map());
  const dragDepthRef = useRef(0);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  const onUploadFile = remoteContext?.onUploadFile;
  const onAbortFileTransfer = remoteContext?.onAbortFileTransfer;
  const onAbortFileTransferRef = useRef(onAbortFileTransfer);
  onAbortFileTransferRef.current = onAbortFileTransfer;

  const canUploadFiles = Boolean(onUploadFile && !remoteContext?.offline && shellMode === null);
  const hasPendingUploads = attachments.some(
    (a) => a.uploadStatus === "uploading" || a.uploadStatus === "error",
  );

  const addAttachment = useCallback((next: ComposerAttachment) => {
    setAttachments((prev) => {
      const dup = prev.some((a) => {
        if (a.kind !== next.kind) return false;
        if (next.kind === "quote") {
          return (
            a.sourceEntryId === next.sourceEntryId &&
            a.quotedText === next.quotedText &&
            (a.comment ?? "") === (next.comment ?? "")
          );
        }
        return (
          (Boolean(a.sourceSessionId) && a.sourceSessionId === next.sourceSessionId) ||
          (Boolean(a.path) && a.path === next.path)
        );
      });
      return dup ? prev : [...prev, next];
    });
  }, []);

  useEffect(() => {
    if (!incomingAttachments || incomingAttachments.length === 0) return;
    let nextFocusQuoteId: string | null = null;
    for (const att of incomingAttachments) {
      addAttachment(att);
      if (att.kind === "quote" && !att.comment?.trim()) {
        nextFocusQuoteId = att.id;
      }
    }
    if (nextFocusQuoteId) {
      setLatestAddedQuoteId(nextFocusQuoteId);
    }
    onConsumeIncomingAttachments?.();
  }, [incomingAttachments, addAttachment, onConsumeIncomingAttachments]);

  // Abort in-flight uploads and revoke unsent local blob: preview URLs on unmount.
  useEffect(() => {
    const uploadJobs = uploadJobsRef.current;
    const ownedBlobUrls = ownedBlobUrlsRef.current;
    return () => {
      for (const job of uploadJobs.values()) {
        job.controller.abort();
        onAbortFileTransferRef.current?.(job.transferId);
      }
      uploadJobs.clear();
      for (const url of ownedBlobUrls.values()) {
        revokeBlobUrl(url);
      }
      ownedBlobUrls.clear();
    };
  }, []);

  const handleUpdateQuoteComment = useCallback((quoteId: string, nextComment: string) => {
    setAttachments((prev) =>
      prev.map((a) => (a.id === quoteId ? { ...a, comment: nextComment } : a)),
    );
  }, []);

  const startUploadForAttachment = useCallback(
    (attId: string, file: File, transferId: string) => {
      if (!onUploadFile) return;
      const controller = new AbortController();
      uploadJobsRef.current.set(attId, { file, transferId, controller });
      void onUploadFile(file, {
        transferId,
        signal: controller.signal,
        onProgress: (percent) => {
          if (controller.signal.aborted) return;
          setAttachments((prev) =>
            prev.map((a) =>
              a.id === attId ? { ...a, uploadStatus: "uploading", uploadProgress: percent } : a,
            ),
          );
        },
      })
        .then((staged) => {
          if (controller.signal.aborted) return;
          uploadJobsRef.current.delete(attId);
          setAttachments((prev) =>
            prev.map((a) =>
              a.id === attId
                ? {
                    ...a,
                    kind: staged.isImage ? "image" : "file",
                    displayName: staged.displayName || file.name,
                    path: staged.resolvedPath,
                    mimeType: staged.mimeType || file.type || a.mimeType,
                    byteSize: staged.byteSize,
                    uploadStatus: "ready",
                    uploadProgress: 100,
                    uploadError: undefined,
                  }
                : a,
            ),
          );
        })
        .catch((err) => {
          if (
            controller.signal.aborted ||
            (err instanceof DOMException && err.name === "AbortError")
          ) {
            return;
          }
          const msg = err instanceof Error ? err.message : uploadFailedShort;
          setAttachments((prev) =>
            prev.map((a) =>
              a.id === attId
                ? {
                    ...a,
                    uploadStatus: "error",
                    uploadError: msg,
                  }
                : a,
            ),
          );
        });
    },
    [onUploadFile, uploadFailedShort],
  );

  const enqueueLocalFiles = useCallback(
    (files: FileList | File[]) => {
      if (!onUploadFile) return;
      const list = Array.from(files);
      for (const file of list) {
        attCounterRef.current += 1;
        const id = `att_upload_${attCounterRef.current}`;
        const transferId = generateTransferId();
        const isImage = file.type.startsWith("image/");
        const previewUrl =
          isImage && typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(file)
            : undefined;
        if (previewUrl?.startsWith("blob:")) {
          ownedBlobUrlsRef.current.set(id, previewUrl);
        }
        setAttachments((prev) => [
          ...prev,
          {
            id,
            kind: isImage ? "image" : "file",
            displayName: file.name || `upload-${attCounterRef.current}`,
            mimeType: file.type || undefined,
            byteSize: file.size,
            previewUrl,
            transferId,
            uploadStatus: "uploading",
            uploadProgress: 0,
          },
        ]);
        startUploadForAttachment(id, file, transferId);
      }
    },
    [attCounterRef, onUploadFile, startUploadForAttachment],
  );

  const handleRemoveAttachment = useCallback(
    (id: string) => {
      const job = uploadJobsRef.current.get(id);
      if (job) {
        job.controller.abort();
        uploadJobsRef.current.delete(id);
        onAbortFileTransfer?.(job.transferId);
      }
      const ownedUrl = ownedBlobUrlsRef.current.get(id);
      if (ownedUrl) {
        ownedBlobUrlsRef.current.delete(id);
        revokeBlobUrl(ownedUrl);
      }
      setAttachments((prev) => {
        const target = prev.find((a) => a.id === id);
        if (!ownedUrl) {
          revokeBlobUrl(target?.previewUrl);
        }
        return prev.filter((a) => a.id !== id);
      });
      setLatestAddedQuoteId((prev) => (prev === id ? null : prev));
    },
    [onAbortFileTransfer],
  );

  const handleRetryAttachment = useCallback(
    (id: string) => {
      const job = uploadJobsRef.current.get(id);
      if (!job) return;
      setAttachments((prev) =>
        prev.map((a) =>
          a.id === id
            ? { ...a, uploadStatus: "uploading", uploadError: undefined }
            : a,
        ),
      );
      startUploadForAttachment(id, job.file, job.transferId);
    },
    [startUploadForAttachment],
  );

  const openFilePicker = useCallback(() => {
    if (!canUploadFiles) return;
    fileInputRef.current?.click();
  }, [canUploadFiles]);

  const handleDragEnter = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      if (!canUploadFiles) return;
      if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    },
    [canUploadFiles],
  );

  const handleDragOver = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      if (!canUploadFiles) return;
      if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    [canUploadFiles],
  );

  const handleDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      if (!canUploadFiles) return;
      const dropped = e.dataTransfer?.files;
      if (!dropped || dropped.length === 0) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      enqueueLocalFiles(dropped);
    },
    [canUploadFiles, enqueueLocalFiles],
  );

  const handlePaste = useCallback(
    (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) pastedFiles.push(file);
        }
      }
      if (pastedFiles.length === 0) return;
      if (onUploadFile && !remoteContext?.offline && shellMode === null) {
        e.preventDefault();
        enqueueLocalFiles(pastedFiles);
      }
    },
    [enqueueLocalFiles, onUploadFile, remoteContext?.offline, shellMode],
  );

  const normalizeAttachmentsForSubmit = useCallback((): ComposerAttachment[] => {
    return attachments.map((a) => {
      if (a.kind !== "quote") return a;
      const trimmedComment = a.comment?.trim();
      if (trimmedComment) {
        return trimmedComment === a.comment ? a : { ...a, comment: trimmedComment };
      }
      const { comment: _unused, ...rest } = a;
      return rest;
    });
  }, [attachments]);

  const relinquishSubmittedBlobUrls = useCallback((submitted: ComposerAttachment[]) => {
    for (const att of submitted) {
      ownedBlobUrlsRef.current.delete(att.id);
    }
  }, []);

  const clearAttachmentsAfterSubmit = useCallback(() => {
    setAttachments([]);
    setLatestAddedQuoteId(null);
  }, []);

  const nonQuoteAttachments = useMemo(
    () => attachments.filter((a) => a.kind !== "quote"),
    [attachments],
  );
  const quoteAttachments = useMemo(
    () => attachments.filter((a) => a.kind === "quote"),
    [attachments],
  );

  return {
    attachments,
    nonQuoteAttachments,
    quoteAttachments,
    latestAddedQuoteId,
    fileInputRef,
    isDraggingFiles,
    canUploadFiles,
    hasPendingUploads,
    addAttachment,
    handleUpdateQuoteComment,
    enqueueLocalFiles,
    handleRemoveAttachment,
    handleRetryAttachment,
    openFilePicker,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handlePaste,
    normalizeAttachmentsForSubmit,
    relinquishSubmittedBlobUrls,
    clearAttachmentsAfterSubmit,
  };
}
