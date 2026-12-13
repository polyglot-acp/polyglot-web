import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  MarkdownView,
  parseInlineCodeFilePath,
  parseLocalFileHref,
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

    // 3. Relative Markdown image renders clickable chip instead of broken <img>
    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Portrait" }));
    expect(onOpenFile).toHaveBeenCalledWith("images/mascot-portrait.jpg", undefined);

    // 4. External link keeps https href and opens in new tab
    const extLink = screen.getByRole("link", { name: "External Docs" });
    expect(extLink.getAttribute("href")).toBe("https://example.com/guide");
    expect(extLink.getAttribute("target")).toBe("_blank");
    expect(extLink.getAttribute("rel")).toContain("noopener");
  });
});
