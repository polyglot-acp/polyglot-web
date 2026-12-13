import type { ReactNode } from "react";

import type { RemoteFileReadResult } from "../../api/types";
import type { Messages } from "../../i18n/messages";
import type { RemoteImageResolver } from "../../ui/MarkdownView";

export type PreviewTabMode = "rendered" | "raw" | "diff";

export interface PreviewPluginContext {
  file: RemoteFileReadResult;
  tab: PreviewTabMode;
  resolvedTheme: "dark" | "light";
  targetLine?: number;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
  markdownImageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onNaturalDimensions?: (dims: { w: number; h: number } | null) => void;
}

export interface PreviewPlugin {
  readonly id: string;
  readonly priority: number;
  canHandle(ctx: PreviewPluginContext): boolean;
  render(ctx: PreviewPluginContext): ReactNode;
}
