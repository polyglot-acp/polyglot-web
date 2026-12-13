import { describe, expect, it } from "vitest";

import { MESSAGES } from "../../i18n/messages";
import { detectMonacoLanguage } from "./MonacoCodeDiffPlugin";
import { defaultPreviewPlugins } from "./registry";
import type { PreviewPluginContext } from "./types";

function makeCtx(
  overrides: Partial<PreviewPluginContext["file"]>,
  tab: PreviewPluginContext["tab"] = "rendered",
): PreviewPluginContext {
  const path = overrides.path ?? "sample.txt";
  return {
    file: {
      path,
      resolvedPath: overrides.resolvedPath ?? path,
      exists: true,
      isBinary: false,
      ...overrides,
    },
    tab,
    resolvedTheme: "dark",
    messages: MESSAGES.en,
  };
}

describe("PreviewPluginRegistry", () => {
  it("resolves image, PDF/media, rendered markdown, and Monaco code plugins in priority order", () => {
    const imgPlugin = defaultPreviewPlugins.resolve(
      makeCtx({
        path: "images/diagram.png",
        mimeType: "image/png",
        isBinary: true,
        base64Bytes: "iVBORw0KGgo=",
      }),
    );
    expect(imgPlugin?.id).toBe("zoom-pan-image");

    const pdfPlugin = defaultPreviewPlugins.resolve(
      makeCtx({
        path: "spec/architecture.pdf",
        mimeType: "application/pdf",
        isBinary: true,
        base64Bytes: "JVBERi0=",
      }),
    );
    expect(pdfPlugin?.id).toBe("native-media-pdf");

    const mdRenderedPlugin = defaultPreviewPlugins.resolve(
      makeCtx(
        {
          path: "README.md",
          mimeType: "text/markdown",
          text: "# Hello",
        },
        "rendered",
      ),
    );
    expect(mdRenderedPlugin?.id).toBe("markdown-rendered");

    const mdRawPlugin = defaultPreviewPlugins.resolve(
      makeCtx(
        {
          path: "README.md",
          mimeType: "text/markdown",
          text: "# Hello",
        },
        "raw",
      ),
    );
    expect(mdRawPlugin?.id).toBe("monaco-code-diff");

    const goCodePlugin = defaultPreviewPlugins.resolve(
      makeCtx(
        {
          path: "internal/hub/hub.go",
          mimeType: "text/x-go",
          text: "package hub",
        },
        "raw",
      ),
    );
    expect(goCodePlugin?.id).toBe("monaco-code-diff");
  });

  it("maps file extensions and filenames to Monaco languages", () => {
    expect(detectMonacoLanguage("src/App.tsx")).toBe("typescript");
    expect(detectMonacoLanguage("internal/hub/hub.go")).toBe("go");
    expect(detectMonacoLanguage("lib/main.dart")).toBe("dart");
    expect(detectMonacoLanguage("Dockerfile")).toBe("dockerfile");
    expect(detectMonacoLanguage("unknown.xyz", "application/json")).toBe("json");
  });
});
