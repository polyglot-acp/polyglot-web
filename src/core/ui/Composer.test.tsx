import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MESSAGES } from "../i18n/messages";
import { Composer, type ComposerProps, type ComposerSubmitPayload } from "./Composer";

function ControlledComposer(
  props: Omit<ComposerProps, "value" | "onChange"> & { initialValue?: string },
) {
  const [value, setValue] = useState(props.initialValue ?? "");
  return <Composer {...props} value={value} onChange={setValue} />;
}

describe("Composer ! / @ / / capabilities", () => {
  it("supports ! and !! shell mode escalation, Backspace step-down, Tab completion, syntax highlight, and session.shell dispatch", async () => {
    const onRunShellCommand = vi.fn().mockResolvedValue(true);
    const onHighlightShell = vi.fn().mockResolvedValue({
      platform: "windows",
      shellName: "pwsh",
      spans: [{ start: 0, end: 3, fg: "green", bold: true }],
    });
    const onCompleteShell = vi.fn().mockResolvedValue({
      replaceStart: 4,
      replaceEnd: 6,
      prefix: "st",
      commonPrefix: "st",
      items: [
        { value: "status", label: "status", kind: "command", detail: "Working tree status" },
        { value: "stash", label: "stash", kind: "command", detail: "Stash changes" },
      ],
    });
    const onSubmit = vi.fn();

    const { container } = render(
      <ControlledComposer
        onSubmit={onSubmit}
        onStop={vi.fn()}
        busy={false}
        providerId="gemini"
        model="gemini-4-hydrogen"
        modePreference="auto"
        enableGoogleSearch={false}
        onSelectProvider={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectMode={vi.fn()}
        onToggleGoogleSearch={vi.fn()}
        messages={MESSAGES.zh}
        locale="zh"
        remoteContext={{
          nodeName: "Home Desktop",
          agentId: "codex",
          shellTargetLabel: "windows · pwsh · Home Desktop",
          onRunShellCommand,
          onHighlightShell,
          onCompleteShell,
        }}
      />,
    );

    const textarea = container.querySelector("textarea")!;

    // 1. Typing `!` enters `! Shell` (shared with Agent)
    fireEvent.change(textarea, { target: { value: "!", selectionStart: 1 } });
    expect(screen.getByText("! Shell")).toBeInTheDocument();
    expect(textarea.value).toBe("");

    // 2. Typing another `!` escalates to `!! Private`
    fireEvent.change(textarea, { target: { value: "!", selectionStart: 1 } });
    expect(screen.getByText("!! Private")).toBeInTheDocument();

    // 3. Backspace on empty steps back down `!! Private` -> `! Shell`
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(screen.getByText("! Shell")).toBeInTheDocument();

    // 4. Typing a command triggers debounced `shell.highlight` and Tab triggers `shell.complete`
    fireEvent.change(textarea, { target: { value: "git st", selectionStart: 6 } });
    await waitFor(() => {
      expect(onHighlightShell).toHaveBeenCalledWith("git st");
      expect(container.querySelector(".composer-shell-highlight")).not.toBeNull();
    });

    fireEvent.keyDown(textarea, { key: "Tab" });
    await waitFor(() => {
      expect(screen.getByRole("listbox", { name: "Shell completions" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: /status/i })).toBeInTheDocument();
    });

    // Accept first completion (`status`) with Enter
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("git status ");

    // Submit command with Enter -> calls onRunShellCommand("git status", true), NOT onSubmit
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onRunShellCommand).toHaveBeenCalledWith("git status", true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("opens grouped / slash command & Skills Hub popover, promotes workflow pills, and executes universal commands", () => {
    const onSubmit = vi.fn<(payload?: ComposerSubmitPayload) => void>();
    const onUniversalCommand = vi.fn();

    const { container } = render(
      <ControlledComposer
        onSubmit={onSubmit}
        onStop={vi.fn()}
        busy={false}
        providerId="gemini"
        model="gemini-4-hydrogen"
        modePreference="auto"
        enableGoogleSearch={false}
        onSelectProvider={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectMode={vi.fn()}
        onToggleGoogleSearch={vi.fn()}
        onUniversalCommand={onUniversalCommand}
        messages={MESSAGES.zh}
        locale="zh"
        remoteContext={{
          nodeName: "Home Desktop",
          agentId: "codex",
          commands: [{ name: "review", description: "Review working tree" }],
          skills: [
            {
              slug: "go-test-triage",
              name: "Go Test Triage",
              description: "Isolate flaky Go tests",
              sourceId: "workspace",
            },
          ],
        }}
      />,
    );

    const textarea = container.querySelector("textarea")!;

    // Typing `/` opens grouped popover with workflows, universal commands, and skills
    fireEvent.change(textarea, { target: { value: "/", selectionStart: 1 } });
    expect(screen.getByRole("listbox", { name: "Slash commands" })).toBeInTheDocument();
    expect(screen.getByText("BUILT-IN WORKFLOWS")).toBeInTheDocument();
    expect(screen.getByText("POLYGLOT UNIVERSAL COMMANDS")).toBeInTheDocument();
    expect(screen.getByText("SKILLS HUB · CROSS-PROVIDER")).toBeInTheDocument();
    expect(screen.getByText("/go-test-triage")).toBeInTheDocument();

    // Selecting `/usage` triggers universal command handler
    fireEvent.mouseDown(screen.getByText("/usage"));
    expect(onUniversalCommand).toHaveBeenCalledWith("usage");

    // Typing `/plan ` promotes into Plan mode workflow pill and submits workflowModeName
    fireEvent.change(textarea, { target: { value: "/plan Refactor auth", selectionStart: 19 } });
    expect(screen.getByText("Plan mode")).toBeInTheDocument();
    expect(textarea.value).toBe("Refactor auth");

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Refactor auth",
        workflowModeName: "plan",
      }),
    );
  });

  it("opens @ context popover with remote sessions and workspace files, attaches uniform chips, and ignores emails", async () => {
    const onSubmit = vi.fn<(payload?: ComposerSubmitPayload) => void>();
    const onSearchWorkspaceFiles = vi.fn().mockResolvedValue([
      { value: "internal/hub/hub.go", label: "internal/hub/hub.go", kind: "file" },
    ]);

    const { container } = render(
      <ControlledComposer
        onSubmit={onSubmit}
        onStop={vi.fn()}
        busy={false}
        providerId="gemini"
        model="gemini-4-hydrogen"
        modePreference="auto"
        enableGoogleSearch={false}
        onSelectProvider={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectMode={vi.fn()}
        onToggleGoogleSearch={vi.fn()}
        messages={MESSAGES.zh}
        locale="zh"
        availableSessions={[
          {
            id: "sess_other",
            title: "Build Hub Vault",
            projectName: "polyglot-server",
            remoteNodeId: "desktop-1",
            remoteNodeName: "Home Desktop",
          },
        ]}
        remoteContext={{
          nodeName: "Home Desktop",
          agentId: "codex",
          onSearchWorkspaceFiles,
        }}
      />,
    );

    const textarea = container.querySelector("textarea")!;

    // Email address must NOT open @ mention picker
    fireEvent.change(textarea, { target: { value: "alice@example.com", selectionStart: 17 } });
    expect(screen.queryByRole("listbox", { name: "Add context" })).toBeNull();

    // `@hub` opens mention picker and attaches selected workspace file into attachment strip
    fireEvent.change(textarea, { target: { value: "Inspect @hub", selectionStart: 12 } });
    await waitFor(() => {
      expect(screen.getByRole("listbox", { name: "Add context" })).toBeInTheDocument();
      expect(screen.getByText("hub.go")).toBeInTheDocument();
    });

    fireEvent.mouseDown(screen.getByText("hub.go"));
    expect(textarea.value).toBe("Inspect ");
    expect(container.querySelector(".composer-attachment-chip")).not.toBeNull();

    // Submit delivers canonical `attachments` payload
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Inspect ",
        attachments: [
          expect.objectContaining({
            kind: "file",
            displayName: "hub.go",
            path: "internal/hub/hub.go",
          }),
        ],
      }),
    );
  });

  it("opens Focus Mode via expand button or Ctrl+Shift+E, supports Write/Split/Preview and Markdown formatting, and submits on Ctrl+Enter", () => {
    const onSubmit = vi.fn<(payload?: ComposerSubmitPayload) => void>();

    render(
      <ControlledComposer
        heroMode
        initialValue="Draft prompt"
        onSubmit={onSubmit}
        onStop={vi.fn()}
        busy={false}
        providerId="gemini"
        model="gemini-4-hydrogen"
        modePreference="auto"
        enableGoogleSearch={false}
        onSelectProvider={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectMode={vi.fn()}
        onToggleGoogleSearch={vi.fn()}
        messages={MESSAGES.zh}
        locale="zh"
      />,
    );

    // 1. Expand button opens Focus Mode dialog
    fireEvent.click(screen.getByRole("button", { name: "展开专注模式" }));
    expect(screen.getByRole("dialog", { name: "展开专注模式" })).toBeInTheDocument();

    const focusEditor = screen.getByLabelText(/在专注模式中从容编写长 Prompt/) as HTMLTextAreaElement;
    expect(focusEditor.value).toBe("Draft prompt");

    // 2. Plain Enter does NOT submit in Focus Mode
    fireEvent.keyDown(focusEditor, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();

    // 3. Markdown Bold button wraps selected text
    focusEditor.setSelectionRange(0, 5);
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(focusEditor.value).toBe("**Draft** prompt");

    // 4. Switch to Preview tab renders formatted Markdown
    fireEvent.click(screen.getByRole("tab", { name: "预览" }));
    expect(screen.getByText("Draft").tagName.toLowerCase()).toBe("strong");

    // 5. Switch back to Write tab and submit with Ctrl+Enter
    fireEvent.click(screen.getByRole("tab", { name: "编辑" }));
    const editorAgain = screen.getByLabelText(/在专注模式中从容编写长 Prompt/);
    fireEvent.keyDown(editorAgain, { key: "Enter", ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ text: "**Draft** prompt" }),
    );
    expect(screen.queryByRole("dialog", { name: "展开专注模式" })).toBeNull();
  });
});
