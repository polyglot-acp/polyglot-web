import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import DOMPurify from "dompurify";
import { Marked } from "marked";

const md = new Marked({
  gfm: true,
  breaks: true,
});

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

md.use({
  renderer: {
    code({ text, lang }) {
      const label = (lang || "text").trim();
      const safeLang = escapeHtml(label);
      const safeCode = escapeHtml(text);
      return `<div class="code-block-shell"><div class="code-block-header"><span>${safeLang}</span><button type="button" class="code-copy-btn" data-copy-code="true">Copy</button></div><pre><code>${safeCode}</code></pre></div>`;
    },
  },
});

export interface MarkdownViewProps {
  content: string;
  streaming?: boolean;
  copyLabel?: string;
  copiedLabel?: string;
}

export const MarkdownView = memo(function MarkdownView({
  content,
  streaming = false,
  copyLabel = "Copy",
  copiedLabel = "Copied",
}: MarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  const sanitizedHtml = useMemo(() => {
    const stripped = content.replace(/<!--[\s\S]*?-->/g, "");
    const rawHtml = md.parse(stripped, { async: false });
    return DOMPurify.sanitize(rawHtml, {
      ADD_ATTR: ["data-copy-code"],
    });
  }, [content]);

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest<HTMLButtonElement>('button[data-copy-code="true"]');
      if (!btn) return;
      const codeEl = btn.closest(".code-block-shell")?.querySelector("pre code");
      if (!codeEl) return;
      const text = codeEl.textContent ?? "";
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text);
      }
      btn.textContent = copiedLabel;
      window.setTimeout(() => {
        btn.textContent = copyLabel;
      }, 1400);
    },
    [copiedLabel, copyLabel],
  );

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLButtonElement>('button[data-copy-code="true"]').forEach((btn) => {
      if (btn.textContent !== copiedLabel) {
        btn.textContent = copyLabel;
      }
    });
  }, [sanitizedHtml, copyLabel, copiedLabel]);

  return (
    <div ref={containerRef} className="markdown-body" onClick={handleClick}>
      <div dangerouslySetInnerHTML={{ __html: sanitizedHtml }} />
      {streaming && <span className="streaming-cursor" aria-label="streaming" />}
    </div>
  );
});
