import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { OnMount } from "@monaco-editor/react";

import type { PreviewPlugin, PreviewPluginContext } from "./types";

const LazyMonacoEditor = lazy(() =>
  import("@monaco-editor/react").then((m) => ({ default: m.Editor })),
);

const LazyMonacoDiffEditor = lazy(() =>
  import("@monaco-editor/react").then((m) => ({ default: m.DiffEditor })),
);

const EXT_LANGUAGE_MAP: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "json",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  dart: "dart",
  go: "go",
  rs: "rust",
  py: "python",
  rb: "ruby",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "xml",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  ini: "ini",
  sql: "sql",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ps1: "powershell",
  dockerfile: "dockerfile",
  graphql: "graphql",
};

export function detectMonacoLanguage(path: string, mimeType?: string | null): string {
  const lower = path.replaceAll("\\", "/").toLowerCase();
  const base = lower.split("/").pop() ?? lower;
  if (base === "dockerfile") return "dockerfile";
  if (base === "makefile") return "shell";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx >= 0) {
    const ext = base.slice(dotIdx + 1);
    if (EXT_LANGUAGE_MAP[ext]) return EXT_LANGUAGE_MAP[ext];
  }
  if (mimeType?.includes("json")) return "json";
  if (mimeType?.includes("html")) return "html";
  if (mimeType?.includes("xml")) return "xml";
  if (mimeType?.includes("javascript")) return "javascript";
  return "plaintext";
}

function definePolyglotMonacoThemes(monaco: unknown): void {
  const m = monaco as {
    editor?: {
      defineTheme?: (name: string, data: Record<string, unknown>) => void;
    };
  };
  if (!m?.editor?.defineTheme) return;

  m.editor.defineTheme("polyglot-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "687085", fontStyle: "italic" },
      { token: "keyword", foreground: "f06428" },
      { token: "string", foreground: "38bdf8" },
      { token: "number", foreground: "d9a45b" },
      { token: "type", foreground: "93c5fd" },
    ],
    colors: {
      "editor.background": "#0b0d14",
      "editor.foreground": "#f3efe6",
      "editorLineNumber.foreground": "#525b70",
      "editorLineNumber.activeForeground": "#f06428",
      "editor.lineHighlightBackground": "#141926",
      "editor.selectionBackground": "#2c1914cc",
      "editorGutter.background": "#0b0d14",
      "scrollbarSlider.background": "#94a3b855",
      "scrollbarSlider.hoverBackground": "#94a3b894",
      "scrollbarSlider.activeBackground": "#94a3b8bd",
    },
  });

  m.editor.defineTheme("polyglot-light", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "86837a", fontStyle: "italic" },
      { token: "keyword", foreground: "d94e18" },
      { token: "string", foreground: "0284c7" },
      { token: "number", foreground: "b58030" },
    ],
    colors: {
      "editor.background": "#f8f5ee",
      "editor.foreground": "#181b22",
      "editorLineNumber.foreground": "#989388",
      "editorLineNumber.activeForeground": "#d94e18",
      "editor.lineHighlightBackground": "#efece3",
      "editor.selectionBackground": "#fceae3cc",
      "editorGutter.background": "#f8f5ee",
      "scrollbarSlider.background": "#64748b55",
      "scrollbarSlider.hoverBackground": "#4755698f",
    },
  });
}

function MonacoFallbackCode({
  text,
  targetLine,
}: {
  text: string;
  targetLine?: number;
}) {
  const lines = text.split("\n");
  return (
    <div className="file-preview-code" role="region" aria-label="Source code fallback">
      {lines.map((lineText, idx) => {
        const lineNo = idx + 1;
        return (
          <div
            key={lineNo}
            className={`code-line-row ${targetLine === lineNo ? "highlighted" : ""}`}
          >
            <span className="code-line-num">{lineNo}</span>
            <span className="code-line-text">{lineText || " "}</span>
          </div>
        );
      })}
    </div>
  );
}

function MonacoCodeView({ ctx }: { ctx: PreviewPluginContext }) {
  const { file, tab, resolvedTheme, targetLine } = ctx;
  const text = file.text ?? "";
  const language = detectMonacoLanguage(file.resolvedPath || file.path, file.mimeType);
  const themeName = resolvedTheme === "light" ? "polyglot-light" : "polyglot-dark";
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const decorationsRef = useRef<string[]>([]);
  const [monacoMounted, setMonacoMounted] = useState(false);
  const [monacoTimedOut, setMonacoTimedOut] = useState(false);

  // Guard against offline/firewalled environments where Monaco's CDN loader cannot be reached.
  useEffect(() => {
    if (monacoMounted) return;
    setMonacoTimedOut(false);
    const timer = window.setTimeout(() => {
      setMonacoTimedOut(true);
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [monacoMounted, file.resolvedPath, file.path, tab]);

  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || !targetLine || targetLine < 1) return;
    ed.revealLineInCenter?.(targetLine);
    ed.setPosition?.({ lineNumber: targetLine, column: 1 });
    if (ed.deltaDecorations) {
      decorationsRef.current = ed.deltaDecorations(decorationsRef.current, [
        {
          range: {
            startLineNumber: targetLine,
            startColumn: 1,
            endLineNumber: targetLine,
            endColumn: 1,
          },
          options: {
            isWholeLine: true,
            className: "monaco-target-line-highlight",
          },
        },
      ]);
    }
  }, [targetLine, text]);

  // In jsdom tests (or if Monaco CDN times out offline), keep clean fallback rendering.
  const isTestEnv =
    typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
  if (isTestEnv || monacoTimedOut) {
    if (tab === "diff" && typeof file.diffBaselineText === "string") {
      return (
        <MonacoFallbackCode
          text={`--- original\n+++ modified\n${text}`}
          targetLine={targetLine}
        />
      );
    }
    return <MonacoFallbackCode text={text} targetLine={targetLine} />;
  }

  const loadingFallback = (
    <div className="file-preview-empty">
      <span className="status-dot accent pulse" />
      <span>Loading Monaco Editor…</span>
    </div>
  );

  const isCompactViewport =
    typeof window !== "undefined" && window.innerWidth <= 640;

  if (tab === "diff" && typeof file.diffBaselineText === "string") {
    return (
      <div className="flex-1 min-h-0 w-full h-full">
        <Suspense fallback={loadingFallback}>
          <LazyMonacoDiffEditor
            height="100%"
            language={language}
            theme={themeName}
            original={file.diffBaselineText}
            modified={text}
            beforeMount={definePolyglotMonacoThemes}
            onMount={() => setMonacoMounted(true)}
            loading={loadingFallback}
            options={{
              readOnly: true,
              renderSideBySide: false,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              fontFamily: "var(--font-mono)",
              fontSize: isCompactViewport ? 12 : 12.5,
              lineHeight: 20,
              wordWrap: isCompactViewport ? "on" : "off",
              lineNumbersMinChars: isCompactViewport ? 3 : 5,
              glyphMargin: !isCompactViewport,
              folding: !isCompactViewport,
              automaticLayout: true,
              scrollbar: {
                verticalScrollbarSize: isCompactViewport ? 6 : 10,
                horizontalScrollbarSize: isCompactViewport ? 6 : 10,
                alwaysConsumeMouseWheel: false,
              },
            }}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 w-full h-full">
      <Suspense fallback={loadingFallback}>
        <LazyMonacoEditor
          height="100%"
          language={language}
          theme={themeName}
          value={text}
          beforeMount={definePolyglotMonacoThemes}
          onMount={(editor) => {
            setMonacoMounted(true);
            editorRef.current = editor;
            if (targetLine && targetLine > 0) {
              editor.revealLineInCenter(targetLine);
              editor.setPosition({ lineNumber: targetLine, column: 1 });
              decorationsRef.current = editor.deltaDecorations(
                decorationsRef.current,
                [
                  {
                    range: {
                      startLineNumber: targetLine,
                      startColumn: 1,
                      endLineNumber: targetLine,
                      endColumn: 1,
                    },
                    options: {
                      isWholeLine: true,
                      className: "monaco-target-line-highlight",
                    },
                  },
                ],
              );
            }
          }}
          loading={loadingFallback}
          options={{
            readOnly: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            fontFamily: "var(--font-mono)",
            fontSize: isCompactViewport ? 12 : 12.5,
            lineHeight: 20,
            wordWrap: isCompactViewport ? "on" : "off",
            lineNumbersMinChars: isCompactViewport ? 3 : 5,
            glyphMargin: !isCompactViewport,
            folding: !isCompactViewport,
            renderLineHighlight: "line",
            automaticLayout: true,
            padding: { top: 10, bottom: 24 },
            scrollbar: {
              verticalScrollbarSize: isCompactViewport ? 6 : 10,
              horizontalScrollbarSize: isCompactViewport ? 6 : 10,
              alwaysConsumeMouseWheel: false,
            },
          }}
        />
      </Suspense>
    </div>
  );
}

export const monacoCodeDiffPreviewPlugin: PreviewPlugin = {
  id: "monaco-code-diff",
  priority: 10,
  canHandle(ctx) {
    return typeof ctx.file.text === "string";
  },
  render(ctx) {
    return <MonacoCodeView ctx={ctx} />;
  },
};
