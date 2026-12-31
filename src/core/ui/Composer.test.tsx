import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MESSAGES } from "../i18n/messages";
import {
  Composer,
  isFastSpeedEnabled,
  type ComposerProps,
  type ComposerSubmitPayload,
} from "./Composer";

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

  it("supports strict-FIFO enqueue, steer buffer force-interrupt, background tasks, stop, and queue controls while busy", () => {
    const onSubmit = vi.fn<(payload?: ComposerSubmitPayload) => void>();
    const onStop = vi.fn();
    const onControlQueue = vi.fn();
    const onForceInterruptSteer = vi.fn();
    const onCancelBackgroundTask = vi.fn();

    const { container } = render(
      <ControlledComposer
        onSubmit={onSubmit}
        onStop={onStop}
        busy={true}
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
          nodeName: "MacBook Pro",
          agentId: "agy",
          allowBusyDispatch: true,
          queuedPrompts: [
            {
              id: "q_1",
              text: "重新请求一次审批",
              configOverrides: { model: "gemini-4-carbon" },
              attachments: [{ kind: "file", displayName: "hub.rs" }],
            },
            {
              id: "q_child_hidden",
              text: "[Child session child-1 (node-worker-2) completed]\nDone",
              sourceSessionId: "child-1",
              sourceSessionTitle: "Benchmark Worker",
              isChildCompletionNotification: true,
            },
            { id: "q_2", text: "顺便看下日志" },
          ],
          isQueuePaused: false,
          steerPhase: "awaiting_tool_boundary",
          steerBuffer: [{ id: "st_1", text: "等工具完立刻改方案" }],
          backgroundTasks: [
            {
              id: "bg_1",
              kind: "timer",
              title: "schedule",
              status: "running",
            },
          ],
          onCancelBackgroundTask,
          onForceInterruptSteer,
          onControlQueue,
        }}
      />,
    );

    const textarea = container.querySelector("textarea")!;
    expect(textarea).not.toBeDisabled();

    // Background tasks strip and steer buffer strip render with per-task stop and force-interrupt escalation
    expect(screen.getByTestId("background-tasks-strip")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "停止后台任务: schedule" }));
    expect(onCancelBackgroundTask).toHaveBeenCalledTimes(1);
    expect(onCancelBackgroundTask).toHaveBeenCalledWith("bg_1");
    expect(onStop).not.toHaveBeenCalled();
    expect(screen.getByTestId("steer-buffer-strip")).toBeInTheDocument();
    expect(screen.getByText("当前步骤完成后发送")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "立即发送" }));
    expect(onForceInterruptSteer).toHaveBeenCalledTimes(1);

    // Empty draft + Ctrl+Enter while awaiting_tool_boundary escalates force interrupt
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(onForceInterruptSteer).toHaveBeenCalledTimes(2);

    // Queue strip is strict FIFO (no promote button), shows model override pill, and forwards pause/remove/clear
    expect(screen.getByText("队列中 (2)")).toBeInTheDocument();
    expect(screen.getByText("重新请求一次审批")).toBeInTheDocument();
    expect(screen.getByText("gemini-4-carbon")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "立即插队发送" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "暂停" }));
    expect(onControlQueue).toHaveBeenCalledWith("pause");

    fireEvent.click(screen.getAllByRole("button", { name: "移出队列" })[1]);
    expect(onControlQueue).toHaveBeenCalledWith("remove", { itemId: "q_2" });

    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    expect(onControlQueue).toHaveBeenCalledWith("clear");

    // Empty input while busy shows Stop button
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    expect(onStop).toHaveBeenCalledTimes(1);

    // Typing while busy enables Enqueue (Enter) + Steer (Ctrl+Enter / button) alongside Stop
    fireEvent.change(textarea, { target: { value: "排在后面跑" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: "排在后面跑",
        dispatchMode: "enqueue",
      }),
    );

    fireEvent.change(textarea, { target: { value: "先停一下改方向" } });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: "先停一下改方向",
        dispatchMode: "steer",
        forceInterrupt: true,
      }),
    );

    fireEvent.change(textarea, { target: { value: "点按钮插话" } });
    fireEvent.click(screen.getByRole("button", { name: /中途打断并立即发送/ }));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: "点按钮插话",
        dispatchMode: "steer",
        forceInterrupt: true,
      }),
    );
  });

  it("uploads picked local files to remote node, gates send while uploading, and submits staged path", async () => {
    const onSubmit = vi.fn();
    let resolveUpload!: (val: {
      transferId: string;
      resolvedPath: string;
      displayName: string;
      sanitizedFilename: string;
      mimeType: string;
      byteSize: number;
      sha256: string;
      isImage: boolean;
    }) => void;
    let progressCb!: (pct: number) => void;
    const onUploadFile = vi.fn(
      (_file: File, opts: { transferId?: string; onProgress: (pct: number) => void }) => {
        progressCb = opts.onProgress;
        return new Promise<{
          transferId: string;
          resolvedPath: string;
          displayName: string;
          sanitizedFilename: string;
          mimeType: string;
          byteSize: number;
          sha256: string;
          isImage: boolean;
        }>((resolve) => {
          resolveUpload = resolve;
        });
      },
    );

    const { container } = render(
      <ControlledComposer
        onSubmit={onSubmit}
        onStop={vi.fn()}
        busy={false}
        providerId="codex"
        model="gpt-5"
        modePreference="c2c"
        enableGoogleSearch={false}
        onSelectProvider={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectMode={vi.fn()}
        onToggleGoogleSearch={vi.fn()}
        messages={MESSAGES.zh}
        remoteContext={{
          nodeName: "MacBook Pro",
          agentId: "codex",
          onUploadFile,
        }}
      />,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();

    const pdf = new File(["%PDF-1.4"], "design.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [pdf] } });

    expect(onUploadFile).toHaveBeenCalledTimes(1);
    expect(screen.getByText("design.pdf")).toBeInTheDocument();

    // Progress updates and Send remains disabled while uploading
    progressCb(48);
    await waitFor(() => {
      expect(screen.getByText("48%")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();

    // Completing upload unlocks Send and delivers staged path without bytesBase64
    resolveUpload({
      transferId: "xfer_ui_1",
      resolvedPath: "/tmp/polyglot-acpd-transfers/node-1/s1/xfer_ui_1/design.pdf",
      displayName: "design.pdf",
      sanitizedFilename: "design.pdf",
      mimeType: "application/pdf",
      byteSize: 8,
      sha256: "deadbeef",
      isImage: false,
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "发送" })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          expect.objectContaining({
            kind: "file",
            displayName: "design.pdf",
            path: "/tmp/polyglot-acpd-transfers/node-1/s1/xfer_ui_1/design.pdf",
            mimeType: "application/pdf",
            byteSize: 8,
          }),
        ],
      }),
    );
  });

  it("aborts in-flight upload on chip removal and retries failed upload with same transferId", async () => {
    const onAbortFileTransfer = vi.fn();
    const seenTransferIds: Array<string | undefined> = [];
    let attempt = 0;
    const onUploadFile = vi.fn(
      (
        file: File,
        opts: { transferId?: string; onProgress: (pct: number) => void; signal: AbortSignal },
      ) => {
        seenTransferIds.push(opts.transferId);
        attempt += 1;
        if (attempt === 1) {
          return Promise.reject(new Error("network drop"));
        }
        return Promise.resolve({
          transferId: opts.transferId || "xfer_retry",
          resolvedPath: `/tmp/staging/${file.name}`,
          displayName: file.name,
          sanitizedFilename: file.name,
          mimeType: file.type || "application/octet-stream",
          byteSize: file.size,
          sha256: "abc",
          isImage: false,
        });
      },
    );

    const { container } = render(
      <ControlledComposer
        onSubmit={vi.fn()}
        onStop={vi.fn()}
        busy={false}
        providerId="codex"
        model="gpt-5"
        modePreference="c2c"
        enableGoogleSearch={false}
        onSelectProvider={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectMode={vi.fn()}
        onToggleGoogleSearch={vi.fn()}
        messages={MESSAGES.zh}
        remoteContext={{
          nodeName: "MacBook Pro",
          agentId: "codex",
          onUploadFile,
          onAbortFileTransfer,
        }}
      />,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const logFile = new File(["error line"], "trace.log", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [logFile] } });

    await waitFor(() => {
      expect(screen.getByText("上传失败")).toBeInTheDocument();
    });

    // Click Retry and verify the same transferId is reused for resume
    fireEvent.click(screen.getByRole("button", { name: /断点续传重试/ }));
    await waitFor(() => {
      expect(screen.queryByText("上传失败")).not.toBeInTheDocument();
    });
    expect(seenTransferIds).toHaveLength(2);
    expect(seenTransferIds[0]).toBeTruthy();
    expect(seenTransferIds[1]).toBe(seenTransferIds[0]);

    // Removing an in-flight upload notifies onAbortFileTransfer
    onUploadFile.mockImplementationOnce(
      (_file: File, opts: { transferId?: string; signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          opts.signal.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const slowFile = new File(["slow"], "slow.zip", { type: "application/zip" });
    fireEvent.change(input, { target: { files: [slowFile] } });
    fireEvent.click(screen.getByRole("button", { name: "Remove slow.zip" }));
    expect(onAbortFileTransfer).toHaveBeenCalledTimes(1);
  });

  it("renders 1:1 bound quote-comment cards with inline editing, jump-to-source, and Focus Modal parity", async () => {
    const onSubmit = vi.fn<(payload?: ComposerSubmitPayload) => void>();
    const onConsume = vi.fn();
    const onJumpToQuote = vi.fn();
    const quotes = [
      {
        id: "q-1",
        kind: "quote" as const,
        displayName: "Turn 1: First excerpt",
        sourceSessionId: "sess-1",
        sourceEntryId: "a-1",
        turnIndex: 1,
        quotedText: "First excerpt",
        comment: "Check A",
      },
      {
        id: "q-2",
        kind: "quote" as const,
        displayName: "Turn 2: Second excerpt",
        sourceSessionId: "sess-1",
        sourceEntryId: "a-2",
        turnIndex: 2,
        quotedText: "Second excerpt",
      },
    ];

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
        incomingAttachments={quotes}
        onConsumeIncomingAttachments={onConsume}
        onJumpToQuote={onJumpToQuote}
        messages={MESSAGES.en}
        locale="en"
      />,
    );

    await waitFor(() => {
      expect(onConsume).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Turn 1: First excerpt")).toBeInTheDocument();
      expect(screen.getByText("Turn 2: Second excerpt")).toBeInTheDocument();
    });

    // Clicking the quote excerpt jumps to its source entry.
    fireEvent.click(screen.getByRole("button", { name: "Turn 1: First excerpt" }));
    expect(onJumpToQuote).toHaveBeenCalledWith(expect.objectContaining({ id: "q-1", sourceEntryId: "a-1" }));

    // Edit bound comment inline on quote #2 right inside ComposerQuoteCommentList.
    const commentInput1 = screen.getByLabelText("Comment: Turn 1: First excerpt") as HTMLInputElement;
    const commentInput2 = screen.getByLabelText("Comment: Turn 2: Second excerpt") as HTMLInputElement;
    expect(commentInput1.value).toBe("Check A");
    expect(commentInput2.value).toBe("");
    fireEvent.change(commentInput2, { target: { value: "  Check B  " } });

    // Open Focus Modal and verify bound quote comments are editable there too.
    fireEvent.click(screen.getByRole("button", { name: MESSAGES.en.focusModeOpen }));
    const modalCommentInputs = await screen.findAllByLabelText("Comment: Turn 1: First excerpt");
    expect(modalCommentInputs.length).toBeGreaterThanOrEqual(2);
    fireEvent.change(modalCommentInputs[modalCommentInputs.length - 1], {
      target: { value: "Check A updated" },
    });
    fireEvent.click(screen.getByRole("button", { name: MESSAGES.en.focusModeClose }));

    const textarea = container.querySelector("textarea")!;
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const submitted = onSubmit.mock.calls[0][0]!;
    expect(submitted.attachments).toHaveLength(2);
    expect(submitted.attachments[0]).toMatchObject({
      kind: "quote",
      quotedText: "First excerpt",
      comment: "Check A updated",
    });
    expect(submitted.attachments[1]).toMatchObject({
      kind: "quote",
      quotedText: "Second excerpt",
      comment: "Check B",
    });
  });

  it("supports Model+Effort slot picker (#3, #5a, #5b), 2-mode simplification (#9), savedBroadcastTargets persistence, and unified Fork Context Strip (#10)", () => {
    const onSubmit = vi.fn<(payload?: ComposerSubmitPayload) => void>();
    const onChangeSavedBroadcastTargets = vi.fn();
    const onDismissForkContext = vi.fn();

    const agents = [
      {
        id: "codex",
        name: "Codex CLI",
        installed: true,
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            currentValue: "gpt-5-codex",
            options: [
              { value: "gpt-5-codex", name: "gpt-5-codex" },
              { value: "gpt-5-mini", name: "gpt-5-mini" },
            ],
          },
          {
            id: "thought_level",
            name: "Reasoning Effort",
            category: "thought_level",
            currentValue: "high",
            options: [
              { value: "low", name: "Low" },
              { value: "high", name: "High" },
            ],
          },
        ],
      },
      {
        id: "antigravity",
        name: "Antigravity ACP",
        installed: true,
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            currentValue: "gemini-4-hydrogen",
            options: [
              { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
              { value: "gemini-4-neon", name: "Gemini 4 Neon" },
            ],
          },
        ],
      },
      {
        id: "grok",
        name: "Grok CLI",
        installed: false,
      },
    ];

    const { container, rerender } = render(
      <ControlledComposer
        onSubmit={onSubmit}
        onStop={vi.fn()}
        busy={false}
        providerId="codex"
        model="gpt-5-codex"
        modePreference="c2c"
        enableGoogleSearch={false}
        onSelectProvider={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectMode={vi.fn()}
        onToggleGoogleSearch={vi.fn()}
        messages={MESSAGES.en}
        locale="en"
        remoteContext={{
          nodeName: "Home Desktop",
          agentId: "codex",
          agents,
          savedBroadcastTargets: [
            { agentId: "codex", modelId: "gpt-5-codex", thoughtLevel: "high" },
            { agentId: "codex", modelId: "gpt-5-mini", thoughtLevel: "low" },
          ],
          onChangeSavedBroadcastTargets,
        }}
      />,
    );

    // 1. Open Broadcast strip -> restores savedBroadcastTargets (multiple models on same provider!)
    fireEvent.click(screen.getByTestId("composer-broadcast-toggle"));
    expect(screen.getByTestId("broadcast-slot-0")).toBeInTheDocument();
    expect(screen.getByTestId("broadcast-slot-1")).toBeInTheDocument();

    // 2. #5b: Uninstalled `grok` is strictly excluded from provider picker options
    fireEvent.click(screen.getByRole("combobox", { name: "Select agent #1" }));
    expect(screen.queryByRole("option", { name: /Grok CLI/i })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });

    // 3. #9: Exactly 2 dispatch modes (Merge to mainline vs Open side branches), always one-shot (no sticky toggle)
    expect(screen.getByRole("button", { name: "Merge to mainline" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open side branches" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Agent-decided" })).toBeNull();
    expect(screen.queryByTestId("composer-broadcast-oneround")).toBeNull();

    // 4. #3: Add slots up to 5 -> triggers Kapton-gold high-concurrency hint & persists via callback
    fireEvent.click(screen.getByTestId("broadcast-add-slot"));
    fireEvent.click(screen.getByTestId("broadcast-add-slot"));
    fireEvent.click(screen.getByTestId("broadcast-add-slot"));
    expect(screen.getByTestId("broadcast-concurrency-hint")).toBeInTheDocument();
    expect(onChangeSavedBroadcastTargets).toHaveBeenCalled();

    // 5. #5a: Submit forwards per-slot configOverrides (`model` + `thought_level`)
    const textarea = container.querySelector("textarea")!;
    fireEvent.change(textarea, { target: { value: "Compare 5 model slots" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Compare 5 model slots",
        broadcast: expect.objectContaining({
          returnPolicy: "direct",
          autoLand: true,
          targets: expect.arrayContaining([
            expect.objectContaining({
              agentProfileId: "codex",
              configOverrides: { model: "gpt-5-codex", thought_level: "high" },
            }),
            expect.objectContaining({
              agentProfileId: "codex",
              configOverrides: { model: "gpt-5-mini", thought_level: "low" },
            }),
          ]),
        }),
      }),
    );

    // 6. #10: Unified Fork Context Strip opens with anchorEntryId & submits anchorEntryId
    rerender(
      <ControlledComposer
        onSubmit={onSubmit}
        onStop={vi.fn()}
        busy={false}
        providerId="codex"
        model="gpt-5-codex"
        modePreference="c2c"
        enableGoogleSearch={false}
        onSelectProvider={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectMode={vi.fn()}
        onToggleGoogleSearch={vi.fn()}
        messages={MESSAGES.en}
        locale="en"
        remoteContext={{
          nodeName: "Home Desktop",
          agentId: "codex",
          agents,
          forkContext: {
            anchorEntryId: "u-turn-2",
            turnIndex: 2,
            snippet: "Audit concurrent ticket replay",
          },
          onDismissForkContext,
        }}
      />,
    );

    expect(screen.getByTestId("composer-fork-strip")).toBeInTheDocument();
    expect(screen.getByText(/Fork from Turn 2/)).toBeInTheDocument();
    fireEvent.change(textarea, { target: { value: "Explore alternate rate limit" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: "Explore alternate rate limit",
        broadcast: expect.objectContaining({
          anchorEntryId: "u-turn-2",
          returnPolicy: "manual",
          autoLand: false,
        }),
      }),
    );
    expect(onDismissForkContext).toHaveBeenCalledTimes(1);
  });

  it("uses positive Fast Mode matching so eco/auto/unknown speed options never light up Fast Mode", () => {
    const mkSpeedOpt = (currentValue: string) => ({
      id: "speed",
      name: "Speed",
      category: "speed",
      type: "select",
      currentValue,
      options: [],
    });

    for (const onVal of ["on", "true", "fast", "enabled", "FAST", " On "]) {
      expect(isFastSpeedEnabled(mkSpeedOpt(onVal))).toBe(true);
    }
    for (const offVal of ["", "off", "false", "standard", "default", "normal", "eco", "auto", "slow"]) {
      expect(isFastSpeedEnabled(mkSpeedOpt(offVal))).toBe(false);
    }
    expect(isFastSpeedEnabled(null)).toBe(false);
  });

  it("ignores pasted images in cloud mode without creating base64 fallback attachments", () => {
    const readAsDataURLSpy = vi.spyOn(FileReader.prototype, "readAsDataURL");
    try {
      render(
        <ControlledComposer
          onSubmit={vi.fn()}
          onStop={vi.fn()}
          busy={false}
          providerId="google"
          model="gemini-4-hydrogen"
          modePreference="direct"
          enableGoogleSearch={false}
          onSelectProvider={vi.fn()}
          onSelectModel={vi.fn()}
          onSelectMode={vi.fn()}
          onToggleGoogleSearch={vi.fn()}
          messages={MESSAGES.zh}
        />,
      );

      const textarea = screen.getByRole("textbox");
      const pastedImage = new File([new Uint8Array([137, 80, 78, 71])], "clip.png", {
        type: "image/png",
      });
      fireEvent.paste(textarea, {
        clipboardData: {
          items: [
            {
              kind: "file",
              type: "image/png",
              getAsFile: () => pastedImage,
            },
          ],
        },
      });

      expect(readAsDataURLSpy).not.toHaveBeenCalled();
      expect(screen.queryByText("clip.png")).toBeNull();
      expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    } finally {
      readAsDataURLSpy.mockRestore();
    }
  });

  it("uploads pasted images via onUploadFile in remote mode", async () => {
    const onUploadFile = vi.fn().mockResolvedValue({
      transferId: "xfer_paste_1",
      resolvedPath: "/tmp/polyglot-acpd-transfers/node-1/s1/xfer_paste_1/clip.png",
      displayName: "clip.png",
      sanitizedFilename: "clip.png",
      mimeType: "image/png",
      byteSize: 4,
      sha256: "aabbcc",
      isImage: true,
    });

    render(
      <ControlledComposer
        onSubmit={vi.fn()}
        onStop={vi.fn()}
        busy={false}
        providerId="codex"
        model="gpt-5"
        modePreference="c2c"
        enableGoogleSearch={false}
        onSelectProvider={vi.fn()}
        onSelectModel={vi.fn()}
        onSelectMode={vi.fn()}
        onToggleGoogleSearch={vi.fn()}
        messages={MESSAGES.zh}
        remoteContext={{
          nodeName: "MacBook Pro",
          agentId: "codex",
          onUploadFile,
        }}
      />,
    );

    const textarea = screen.getByRole("textbox");
    const pastedImage = new File([new Uint8Array([137, 80, 78, 71])], "clip.png", {
      type: "image/png",
    });
    fireEvent.paste(textarea, {
      clipboardData: {
        items: [
          {
            kind: "file",
            type: "image/png",
            getAsFile: () => pastedImage,
          },
        ],
      },
    });

    expect(onUploadFile).toHaveBeenCalledTimes(1);
    expect(onUploadFile).toHaveBeenCalledWith(
      pastedImage,
      expect.objectContaining({
        onProgress: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(await screen.findByText("clip.png")).toBeInTheDocument();
  });
});
