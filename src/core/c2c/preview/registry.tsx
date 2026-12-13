import { MarkdownView } from "../../ui/MarkdownView";
import type { PreviewPlugin, PreviewPluginContext } from "./types";
import { monacoCodeDiffPreviewPlugin } from "./MonacoCodeDiffPlugin";
import { nativeMediaPdfPreviewPlugin } from "./NativeMediaPdfPlugin";
import { zoomPanImagePreviewPlugin } from "./ZoomPanImagePlugin";

export function isMarkdownFilePath(path: string, mimeType?: string | null): boolean {
  const lower = path.toLowerCase();
  return (
    lower.endsWith(".md") ||
    lower.endsWith(".markdown") ||
    lower.endsWith(".mdx") ||
    mimeType === "text/markdown"
  );
}

export const markdownPreviewPlugin: PreviewPlugin = {
  id: "markdown-rendered",
  priority: 50,
  canHandle(ctx: PreviewPluginContext) {
    return (
      ctx.tab === "rendered" &&
      typeof ctx.file.text === "string" &&
      isMarkdownFilePath(ctx.file.resolvedPath || ctx.file.path, ctx.file.mimeType)
    );
  },
  render(ctx: PreviewPluginContext) {
    return (
      <div className="file-preview-markdown">
        <MarkdownView
          content={ctx.file.text ?? ""}
          onOpenFile={ctx.onOpenFile}
          imageResolver={ctx.markdownImageResolver}
          onOpenLightbox={ctx.onOpenLightbox}
        />
      </div>
    );
  },
};

export class PreviewPluginRegistry {
  private readonly plugins: PreviewPlugin[];

  constructor(initialPlugins: PreviewPlugin[]) {
    this.plugins = [...initialPlugins].sort((a, b) => b.priority - a.priority);
  }

  register(plugin: PreviewPlugin): void {
    const idx = this.plugins.findIndex((p) => p.id === plugin.id);
    if (idx >= 0) {
      this.plugins[idx] = plugin;
    } else {
      this.plugins.push(plugin);
    }
    this.plugins.sort((a, b) => b.priority - a.priority);
  }

  resolve(ctx: PreviewPluginContext): PreviewPlugin | null {
    for (const plugin of this.plugins) {
      if (plugin.canHandle(ctx)) return plugin;
    }
    return null;
  }

  list(): readonly PreviewPlugin[] {
    return this.plugins;
  }
}

/**
 * Default preview plugin registry mirroring Desktop `DefaultPreviewPlugins`:
 * ZoomPan Image -> Native PDF/Audio/Video -> Rendered Markdown -> Monaco Code & Diff.
 */
export const defaultPreviewPlugins = new PreviewPluginRegistry([
  zoomPanImagePreviewPlugin,
  nativeMediaPdfPreviewPlugin,
  markdownPreviewPlugin,
  monacoCodeDiffPreviewPlugin,
]);
