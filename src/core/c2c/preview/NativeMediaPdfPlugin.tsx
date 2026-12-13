import { useEffect, useMemo } from "react";

import type { PreviewPlugin, PreviewPluginContext } from "./types";

function detectNativeMediaKind(
  mimeType?: string | null,
  path?: string,
): "pdf" | "video" | "audio" | null {
  const mime = (mimeType ?? "").toLowerCase();
  const lower = (path ?? "").toLowerCase();
  if (mime === "application/pdf" || lower.endsWith(".pdf")) return "pdf";
  if (
    mime.startsWith("video/") ||
    /\.(mp4|webm|mov|m4v|ogv)$/i.test(lower)
  ) {
    return "video";
  }
  if (
    mime.startsWith("audio/") ||
    /\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(lower)
  ) {
    return "audio";
  }
  return null;
}

function base64ToBlobUrl(base64: string, mimeType: string): string | null {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function NativeMediaPdfStage({ ctx }: { ctx: PreviewPluginContext }) {
  const kind = detectNativeMediaKind(
    ctx.file.mimeType,
    ctx.file.resolvedPath || ctx.file.path,
  );
  const mime =
    ctx.file.mimeType ||
    (kind === "pdf"
      ? "application/pdf"
      : kind === "video"
        ? "video/mp4"
        : "audio/mpeg");

  const blobUrl = useMemo(() => {
    if (!ctx.file.base64Bytes) return null;
    return base64ToBlobUrl(ctx.file.base64Bytes, mime);
  }, [ctx.file.base64Bytes, mime]);

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  if (!blobUrl) {
    return (
      <div className="file-preview-empty">
        <span>Unable to decode binary media preview.</span>
      </div>
    );
  }

  if (kind === "pdf") {
    return (
      <iframe
        src={blobUrl}
        title={ctx.file.path}
        className="w-full h-full flex-1 border-0 bg-white"
      />
    );
  }

  if (kind === "video") {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-6 bg-subtle">
        <video
          src={blobUrl}
          controls
          className="max-w-full max-h-full rounded-lg border border-border-subtle shadow-lg"
        />
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex items-center justify-center p-8 bg-subtle">
      <audio src={blobUrl} controls className="w-full max-w-md" />
    </div>
  );
}

export const nativeMediaPdfPreviewPlugin: PreviewPlugin = {
  id: "native-media-pdf",
  priority: 90,
  canHandle(ctx: PreviewPluginContext) {
    if (!ctx.file.base64Bytes) return false;
    return (
      detectNativeMediaKind(
        ctx.file.mimeType,
        ctx.file.resolvedPath || ctx.file.path,
      ) !== null
    );
  },
  render(ctx: PreviewPluginContext) {
    return <NativeMediaPdfStage ctx={ctx} />;
  },
};
