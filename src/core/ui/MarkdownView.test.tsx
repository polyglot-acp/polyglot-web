import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  MarkdownView,
  parseInlineCodeFilePath,
  parseLocalFileHref,
  type InlineImageResult,
  type RemoteImageResolver,
} from "./MarkdownView";

describe("MarkdownView local file link & inline path interception", () => {
  it("parses relative paths, file:// URIs, line anchors, and ignores external URLs", () => {
    expect(parseLocalFileHref("images/mascot-portrait.jpg")).toEqual({
      path: "images/mascot-portrait.jpg",
      line: undefined,
    });
    expect(parseLocalFileHref("file:///C:/Users/dev/persona.md#L12-L20")).toEqual({
      path: "C:/Users/dev/persona.md",
      line: 12,
    });
    expect(parseLocalFileHref("src/App.tsx:42")).toEqual({
      path: "src/App.tsx",
      line: 42,
    });
    expect(parseLocalFileHref("https://example.com/docs")).toBeNull();
    expect(parseLocalFileHref("#section-1")).toBeNull();

    expect(
      parseInlineCodeFilePath("C:\\Users\\dev\\.config\\personas\\guide.md"),
    ).toEqual({
      path: "C:\\Users\\dev\\.config\\personas\\guide.md",
      line: undefined,
    });
    expect(parseInlineCodeFilePath("session.delta")).toBeNull();
    expect(parseInlineCodeFilePath("/v1/ws")).toBeNull();

    // Literal percent-encoded directory segments (e.g. Grok CLI session folders)
    // must NOT be decoded into invalid nested Windows drive paths.
    const grokPath =
      "C:\\Users\\dev\\.grok\\sessions\\C%3A%5CUsers%5Cdev%5CCode\\01a26834\\images\\portrait.jpg";
    expect(parseInlineCodeFilePath(grokPath)).toEqual({
      path: grokPath,
      line: undefined,
    });
    expect(parseLocalFileHref(grokPath)).toEqual({
      path: grokPath,
      line: undefined,
    });
    expect(
      parseLocalFileHref(
        "file:///C:/Users/dev/.grok/sessions/C%3A%5CUsers%5Cdev%5CCode/01a26834/images/portrait.jpg",
      ),
    ).toEqual({
      path: "C:/Users/dev/.grok/sessions/C%3A%5CUsers%5Cdev%5CCode/01a26834/images/portrait.jpg",
      line: undefined,
    });
    expect(parseLocalFileHref("file:///C%3A/Users/dev/My%20Guide.md")).toEqual({
      path: "C:/Users/dev/My Guide.md",
      line: undefined,
    });
    expect(parseLocalFileHref("docs/My%20Guide.md")).toEqual({
      path: "docs/My Guide.md",
      line: undefined,
    });
  });

  it("opens relative Markdown links, inline code paths, and local images via onOpenFile without navigating away", () => {
    const onOpenFile = vi.fn();
    const md = [
      "Preview at [images/mascot-portrait.jpg](images/mascot-portrait.jpg).",
      "Config from `C:\\Users\\dev\\.config\\personas\\guide.md`, protocol `session.delta`.",
      "See [External Docs](https://example.com/guide) and ![Portrait](images/mascot-portrait.jpg).",
    ].join("\n\n");

    const { container } = render(<MarkdownView content={md} onOpenFile={onOpenFile} />);

    // 1. Relative Markdown link calls onOpenFile and prevents default browser navigation
    const fileLink = screen.getByRole("link", { name: "images/mascot-portrait.jpg" });
    expect(fileLink.getAttribute("href")).toBe("#file-preview");
    const linkEv = new MouseEvent("click", { bubbles: true, cancelable: true });
    fileLink.dispatchEvent(linkEv);
    expect(linkEv.defaultPrevented).toBe(true);
    expect(onOpenFile).toHaveBeenCalledWith("images/mascot-portrait.jpg", undefined);

    // 2. Inline code path triggers onOpenFile; non-file code span does not
    fireEvent.click(screen.getByText("C:\\Users\\dev\\.config\\personas\\guide.md"));
    expect(onOpenFile).toHaveBeenCalledWith(
      "C:\\Users\\dev\\.config\\personas\\guide.md",
      undefined,
    );

    onOpenFile.mockClear();
    fireEvent.click(screen.getByText("session.delta"));
    expect(onOpenFile).not.toHaveBeenCalled();

    // 3. Relative Markdown image without remote resolver renders compact chip instead of broken <img>
    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Portrait/ }));
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onOpenFile).toHaveBeenCalledWith("images/mascot-portrait.jpg");

    // 4. External link keeps https href and opens in new tab
    const extLink = screen.getByRole("link", { name: "External Docs" });
    expect(extLink.getAttribute("href")).toBe("https://example.com/guide");
    expect(extLink.getAttribute("target")).toBe("_blank");
    expect(extLink.getAttribute("rel")).toContain("noopener");
  });

  it("renders inline remote images via imageResolver, distinguishes missing files, and wraps tables", async () => {
    const onOpenFile = vi.fn();
    const cache = new Map<string, InlineImageResult>();
    const validPath =
      "C:\\Users\\dev\\.grok\\sessions\\C%3A%5CUsers%5Cdev%5CCode\\01a26834\\images\\portrait.jpg";
    const missingPath = "images/portrait.jpg";

    const load = vi.fn(async (path: string): Promise<InlineImageResult> => {
      if (path === validPath) {
        const res: InlineImageResult = {
          exists: true,
          src: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
          resolvedPath: validPath,
          byteSize: 527_965,
          mimeType: "image/jpeg",
        };
        cache.set(path, res);
        return res;
      }
      const miss: InlineImageResult = {
        exists: false,
        src: null,
        error: `File not found on remote node: ${path}`,
      };
      cache.set(path, miss);
      return miss;
    });

    const imageResolver: RemoteImageResolver = {
      getCached: (p) => cache.get(p),
      load,
    };

    const md = [
      `![Broken Rel](${missingPath})`,
      `![Mascot Portrait](${validPath})`,
      `| Col A | Col B |\n| --- | --- |\n| 1 | 2 |`,
    ].join("\n\n");

    const { container } = render(
      <MarkdownView
        content={md}
        onOpenFile={onOpenFile}
        imageResolver={imageResolver}
        imageLabels={{ inspect: "查看大图", notFound: "未找到", loading: "正在加载图片…" }}
      />,
    );

    await waitFor(() => {
      const img = container.querySelector("img.md-inline-image-img");
      expect(img).not.toBeNull();
      expect(img?.getAttribute("src")).toBe("data:image/jpeg;base64,/9j/4AAQSkZJRg==");
    });

    // Missing image renders distinct missing card with "未找到" badge + path
    expect(screen.getByText("未找到")).toBeInTheDocument();
    expect(screen.getByText("images/portrait.jpg")).toBeInTheDocument();

    // Valid image card displays size meta and opens drawer once on click (no double fire)
    expect(screen.getByText("515.6 KB")).toBeInTheDocument();
    const imgCard = container.querySelector("button.md-inline-image-card");
    expect(imgCard).not.toBeNull();
    fireEvent.click(imgCard!);
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onOpenFile).toHaveBeenCalledWith(validPath);

    // Markdown table is wrapped in horizontal scroll container
    expect(container.querySelector(".md-table-wrap table")).not.toBeNull();
  });

  it("renders KaTeX inline/block math, highlight.js code highlighting, and Mermaid/HTML sandbox slots", () => {
    const md = [
      "Einstein formula $E = mc^2$ inline.",
      "$$\\int_0^1 x^2 dx = \\frac{1}{3}$$",
      "```typescript\nexport const answer: number = 42;\n```",
      "```mermaid\ngraph LR\n  A[Client] --> B[Hub]\n```",
      "```html\n<div class='demo'>Hello Sandbox</div>\n```",
    ].join("\n\n");

    const { container } = render(<MarkdownView content={md} />);

    // KaTeX math spans rendered cleanly
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector(".md-math-block")).not.toBeNull();

    // highlight.js syntax highlighting applied on fenced TypeScript block
    expect(container.querySelector("code.hljs")).not.toBeNull();
    expect(container.querySelector(".hljs-keyword")).not.toBeNull();

    // Mermaid & HTML preview cards mounted safely (HTML starts in Source and toggles to sandboxed iframe)
    expect(container.querySelector('[data-md-mermaid="true"] .code-block-shell')).not.toBeNull();
    expect(container.querySelector('iframe[title="HTML preview"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const iframe = container.querySelector('iframe[title="HTML preview"]');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts");
  });
});
