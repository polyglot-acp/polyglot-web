import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";
import {
  Download,
  ExternalLink,
  Maximize2,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import { buildPreviewImageSrc, isPreviewableImageFile } from "../remoteSessionState";
import type { PreviewPlugin, PreviewPluginContext } from "./types";

function ZoomPanImageStage({
  src,
  alt,
  resolvedPath,
  downloadName,
  onOpenLightbox,
  onNaturalDimensions,
}: {
  src: string;
  alt: string;
  resolvedPath?: string;
  downloadName: string;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onNaturalDimensions?: (dims: { w: number; h: number } | null) => void;
}) {
  const [rotation, setRotation] = useState(0);
  const [scalePct, setScalePct] = useState(100);

  return (
    <div className="file-preview-image-stage relative flex-1 min-h-0 flex flex-col">
      <TransformWrapper
        initialScale={1}
        minScale={0.2}
        maxScale={8}
        centerOnInit
        wheel={{ step: 0.14 }}
        doubleClick={{ mode: "toggle", step: 1.5 }}
        onTransform={(_ref, state) => {
          setScalePct(Math.round(state.scale * 100));
        }}
      >
        {({ zoomIn, zoomOut, resetTransform }) => (
          <>
            <div className="image-stage-toolbar">
              <button
                type="button"
                className="icon-btn"
                title="Zoom out"
                aria-label="Zoom out"
                onClick={() => zoomOut(0.35)}
              >
                <ZoomOut size={13.5} />
              </button>
              <span className="image-stage-scale mono">{scalePct}%</span>
              <button
                type="button"
                className="icon-btn"
                title="Zoom in"
                aria-label="Zoom in"
                onClick={() => zoomIn(0.35)}
              >
                <ZoomIn size={13.5} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Rotate 90°"
                aria-label="Rotate 90 degrees"
                onClick={() => setRotation((r) => (r + 90) % 360)}
              >
                <RotateCw size={13.5} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Reset view"
                aria-label="Reset view"
                onClick={() => {
                  setRotation(0);
                  resetTransform();
                }}
              >
                <RotateCcw size={13.5} />
              </button>
              {onOpenLightbox && (
                <button
                  type="button"
                  className="icon-btn"
                  title="Fullscreen lightbox"
                  aria-label="Fullscreen lightbox"
                  onClick={() => onOpenLightbox(src, alt, resolvedPath)}
                >
                  <Maximize2 size={13.5} />
                </button>
              )}
              <a
                href={src}
                download={downloadName}
                className="icon-btn"
                title="Download"
                aria-label="Download image"
              >
                <Download size={13.5} />
              </a>
            </div>

            <TransformComponent
              wrapperClass="image-pan-wrapper"
              contentClass="image-pan-content"
            >
              <img
                src={src}
                alt={alt}
                className="file-preview-image"
                style={{
                  transform: rotation ? `rotate(${rotation}deg)` : undefined,
                  transition: "transform 160ms var(--ease-out)",
                }}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    onNaturalDimensions?.({
                      w: img.naturalWidth,
                      h: img.naturalHeight,
                    });
                  }
                }}
              />
            </TransformComponent>
          </>
        )}
      </TransformWrapper>
    </div>
  );
}

export interface ImageLightboxDialogProps {
  open: boolean;
  src: string | null;
  alt: string;
  resolvedPath?: string;
  onClose: () => void;
  onOpenInDrawer?: (path: string) => void;
}

export function ImageLightboxDialog({
  open,
  src,
  alt,
  resolvedPath,
  onClose,
  onOpenInDrawer,
}: ImageLightboxDialogProps) {
  const [rotation, setRotation] = useState(0);
  const [scalePct, setScalePct] = useState(100);

  if (!src) return null;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setRotation(0);
          setScalePct(100);
          onClose();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="lightbox-overlay" />
        <Dialog.Content className="lightbox-content" aria-describedby={undefined}>
          <div className="lightbox-topbar">
            <div className="lightbox-title-wrap">
              <Dialog.Title className="lightbox-title">{alt || "Image Preview"}</Dialog.Title>
              {resolvedPath && (
                <span className="lightbox-path mono" title={resolvedPath}>
                  {resolvedPath}
                </span>
              )}
            </div>
            <div className="lightbox-actions">
              {resolvedPath && onOpenInDrawer && (
                <button
                  type="button"
                  className="icon-btn"
                  title="Inspect in File Drawer"
                  aria-label="Inspect in File Drawer"
                  onClick={() => {
                    onClose();
                    onOpenInDrawer(resolvedPath);
                  }}
                >
                  <ExternalLink size={14} />
                </button>
              )}
              <a
                href={src}
                download={alt || "image"}
                className="icon-btn"
                title="Download"
                aria-label="Download image"
              >
                <Download size={14} />
              </a>
              <Dialog.Close asChild>
                <button type="button" className="icon-btn" aria-label="Close lightbox">
                  <X size={16} />
                </button>
              </Dialog.Close>
            </div>
          </div>

          <div className="lightbox-stage">
            <TransformWrapper
              initialScale={1}
              minScale={0.2}
              maxScale={8}
              centerOnInit
              wheel={{ step: 0.14 }}
              doubleClick={{ mode: "toggle", step: 1.5 }}
              onTransform={(_ref, state) => {
                setScalePct(Math.round(state.scale * 100));
              }}
            >
              {({ zoomIn, zoomOut, resetTransform }) => (
                <>
                  <TransformComponent
                    wrapperClass="lightbox-pan-wrapper"
                    contentClass="lightbox-pan-content"
                  >
                    <img
                      src={src}
                      alt={alt}
                      className="lightbox-image"
                      style={{
                        transform: rotation ? `rotate(${rotation}deg)` : undefined,
                        transition: "transform 160ms var(--ease-out)",
                      }}
                    />
                  </TransformComponent>

                  <div className="lightbox-bottom-bar">
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => zoomOut(0.35)}
                      aria-label="Zoom out"
                    >
                      <ZoomOut size={14} />
                    </button>
                    <span className="image-stage-scale mono">{scalePct}%</span>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => zoomIn(0.35)}
                      aria-label="Zoom in"
                    >
                      <ZoomIn size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setRotation((r) => (r + 90) % 360)}
                      aria-label="Rotate 90 degrees"
                    >
                      <RotateCw size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => {
                        setRotation(0);
                        resetTransform();
                      }}
                      aria-label="Reset zoom"
                    >
                      <RotateCcw size={14} />
                    </button>
                  </div>
                </>
              )}
            </TransformWrapper>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export const zoomPanImagePreviewPlugin: PreviewPlugin = {
  id: "zoom-pan-image",
  priority: 100,
  canHandle(ctx: PreviewPluginContext) {
    return isPreviewableImageFile(ctx.file) && Boolean(buildPreviewImageSrc(ctx.file));
  },
  render(ctx: PreviewPluginContext) {
    const src = buildPreviewImageSrc(ctx.file);
    if (!src) return null;
    const parts = (ctx.file.resolvedPath || ctx.file.path)
      .replaceAll("\\", "/")
      .split("/")
      .filter(Boolean);
    const name = parts[parts.length - 1] ?? "image";
    return (
      <ZoomPanImageStage
        src={src}
        alt={name}
        resolvedPath={ctx.file.resolvedPath || ctx.file.path}
        downloadName={name}
        onOpenLightbox={ctx.onOpenLightbox}
        onNaturalDimensions={ctx.onNaturalDimensions}
      />
    );
  },
};
