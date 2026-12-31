import { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MAX_BROADCAST_TARGETS,
  type ComposerAttachment,
  type HubNodeAgent,
  type NodeFileTransferResultFile,
  type RemoteConfigOption,
  type ShellCompletionItem,
  type ShellCompletionResult,
  type ShellHighlightResult,
} from "../api/types";
import { BYPASS_PERMISSIONS_MODE_ID } from "../c2c/remoteSessionState";
import { MESSAGES } from "../i18n/messages";
import {
  Composer,
  type ComposerProps,
  type ComposerRemoteContext,
  type ComposerSubmitPayload,
} from "./Composer";
import type { SessionReferenceOption } from "./ComposerOverlays";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(rounds = 4): Promise<void> {
  await act(async () => {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve();
    }
  });
}

async function advanceTimersAndFlush(ms = 250): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function ControlledComposer(
  props: Omit<ComposerProps, "value" | "onChange"> & { initialValue?: string },
) {
  const [value, setValue] = useState(props.initialValue ?? "");
  return <Composer {...props} value={value} onChange={setValue} />;
}

function buildBaseProps(
  overrides: Partial<Omit<ComposerProps, "value" | "onChange">> = {},
): Omit<ComposerProps, "value" | "onChange"> {
  return {
    onSubmit: vi.fn<(payload?: ComposerSubmitPayload) => void>(),
    onStop: vi.fn(),
    busy: false,
    providerId: "gemini",
    model: "gemini-4-hydrogen",
    modePreference: "auto",
    enableGoogleSearch: false,
    onSelectProvider: vi.fn(),
    onSelectModel: vi.fn(),
    onSelectMode: vi.fn(),
    onToggleGoogleSearch: vi.fn(),
    locale: "en",
    messages: MESSAGES.en,
    ...overrides,
  };
}

function makeStagedFile(
  overrides: Partial<NodeFileTransferResultFile> = {},
): NodeFileTransferResultFile {
  return {
    transferId: "xfer-1",
    resolvedPath: "/staging/demo/file.txt",
    displayName: "file.txt",
    sanitizedFilename: "file.txt",
    mimeType: "text/plain",
    byteSize: 128,
    sha256: "abc123",
    isImage: false,
    ...overrides,
  };
}

function makeBroadcastAgents(): HubNodeAgent[] {
  return [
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
          name: "Reasoning",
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
      id: "claude",
      name: "Claude Code",
      installed: true,
      configOptions: [
        {
          id: "model",
          name: "Model",
          category: "model",
          currentValue: "claude-sonnet-4-6",
          options: [{ value: "claude-sonnet-4-6", name: "Claude Sonnet" }],
        },
      ],
    },
  ];
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ============================================================================
// 1. CJK IME composition guard
// ============================================================================
describe("Composer characterization: 1. CJK IME composition guard", () => {
  it("suppresses Enter submission when isComposing is true or keyCode is 229", () => {
    const onSubmit = vi.fn();
    const { container } = render(
      <ControlledComposer {...buildBaseProps({ onSubmit })} initialValue="hello world" />,
    );
    const textarea = container.querySelector("textarea")!;

    fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });
    fireEvent.keyDown(textarea, { key: "Enter", keyCode: 229 });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("suppresses ArrowDown, Tab, Enter, and Escape inside slash popover during IME composition", () => {
    const onUniversalCommand = vi.fn();
    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          onUniversalCommand,
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            commands: [{ name: "review", description: "Review diff" }],
          },
        })}
      />,
    );
    const textarea = container.querySelector("textarea")!;

    fireEvent.change(textarea, { target: { value: "/", selectionStart: 1 } });
    const listbox = screen.getByRole("listbox", { name: "Slash commands" });
    const options = within(listbox).getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    for (const guardInit of [{ isComposing: true }, { keyCode: 229 }]) {
      fireEvent.keyDown(textarea, { key: "ArrowDown", ...guardInit });
      expect(within(listbox).getAllByRole("option")[0]).toHaveAttribute(
        "aria-selected",
        "true",
      );

      fireEvent.keyDown(textarea, { key: "Tab", ...guardInit });
      expect(textarea.value).toBe("/");

      fireEvent.keyDown(textarea, { key: "Enter", ...guardInit });
      expect(textarea.value).toBe("/");

      fireEvent.keyDown(textarea, { key: "Escape", ...guardInit });
      expect(screen.getByRole("listbox", { name: "Slash commands" })).toBeInTheDocument();
    }

    expect(onUniversalCommand).not.toHaveBeenCalled();
  });

  it("suppresses shell Tab completion and Escape exit during IME composition", () => {
    const onCompleteShell = vi.fn();
    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onRunShellCommand: vi.fn(),
            onCompleteShell,
          },
        })}
      />,
    );
    const textarea = container.querySelector("textarea")!;

    fireEvent.change(textarea, { target: { value: "!git", selectionStart: 4 } });
    expect(screen.getByText("! Shell")).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: "Tab", isComposing: true });
    fireEvent.keyDown(textarea, { key: "Tab", keyCode: 229 });
    fireEvent.keyDown(textarea, { key: "Escape", isComposing: true });
    fireEvent.keyDown(textarea, { key: "Escape", keyCode: 229 });

    expect(onCompleteShell).not.toHaveBeenCalled();
    expect(screen.getByText("! Shell")).toBeInTheDocument();
  });
});

// ============================================================================
// 2. Shell `!` / `!!` keyboard state machine & async races
// ============================================================================
describe("Composer characterization: 2. Shell state machine & async races", () => {
  it("enters localOnly on !!ls, toggles pill with focus restoration, exits on Escape, steps down on Backspace, and auto-exits when shell capability disappears", () => {
    const onRunShellCommand = vi.fn();
    const baseRemote: ComposerRemoteContext = {
      nodeName: "Demo Desktop",
      agentId: "codex",
      onRunShellCommand,
    };

    const { container, rerender } = render(
      <ControlledComposer {...buildBaseProps({ remoteContext: baseRemote })} />,
    );
    const textarea = container.querySelector("textarea")!;

    // Typing `!!ls` enters localOnly while preserving `ls`
    fireEvent.change(textarea, { target: { value: "!!ls", selectionStart: 4 } });
    expect(screen.getByText("!! Private")).toBeInTheDocument();
    expect(textarea.value).toBe("ls");

    // Clicking shell pill toggles mode and restores focus to textarea
    const pillButton = container.querySelector(".composer-shell-pill") as HTMLButtonElement;
    pillButton.focus();
    expect(document.activeElement).toBe(pillButton);
    fireEvent.click(pillButton);
    expect(screen.getByText("! Shell")).toBeInTheDocument();
    expect(document.activeElement).toBe(textarea);

    fireEvent.click(pillButton);
    expect(screen.getByText("!! Private")).toBeInTheDocument();
    expect(document.activeElement).toBe(textarea);

    // Escape exits shell mode cleanly
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByText("!! Private")).toBeNull();
    expect(screen.queryByText("! Shell")).toBeNull();

    // Empty-draft Backspace steps down: localOnly -> agentAware -> null
    fireEvent.change(textarea, { target: { value: "!!", selectionStart: 2 } });
    expect(screen.getByText("!! Private")).toBeInTheDocument();
    expect(textarea.value).toBe("");
    textarea.setSelectionRange(0, 0);

    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(screen.getByText("! Shell")).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(screen.queryByText("! Shell")).toBeNull();

    // Auto-exits shell mode when `canUseShell` becomes false
    fireEvent.change(textarea, { target: { value: "!pwd", selectionStart: 4 } });
    expect(screen.getByText("! Shell")).toBeInTheDocument();

    rerender(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
          },
        })}
      />,
    );
    expect(screen.queryByText("! Shell")).toBeNull();
  });

  it("maintains a 40-entry deduplicated history stack, restores draft on ArrowUp/ArrowDown, and does not hijack multi-line input", () => {
    const onRunShellCommand = vi.fn().mockResolvedValue(true);
    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onRunShellCommand,
          },
        })}
      />,
    );
    const textarea = container.querySelector("textarea")!;

    const runCommand = (prefix: "!" | "!!", cmd: string) => {
      const full = `${prefix}${cmd}`;
      fireEvent.change(textarea, { target: { value: full, selectionStart: full.length } });
      fireEvent.keyDown(textarea, { key: "Enter" });
    };

    // Push 41 distinct commands: cmd-01 is evicted past the 40-entry cap
    for (let i = 1; i <= 41; i += 1) {
      const label = `cmd-${String(i).padStart(2, "0")}`;
      runCommand(i % 2 === 0 ? "!!" : "!", label);
    }
    // Re-run cmd-05 to verify deduplication promotes it to the top without duplicating
    runCommand("!!", "cmd-05");

    // Re-enter shell mode with an unsent draft
    fireEvent.change(textarea, { target: { value: "!wip-draft", selectionStart: 10 } });
    expect(textarea.value).toBe("wip-draft");

    // Walk backward through the entire 40-entry stack
    const seen: string[] = [];
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    seen.push(textarea.value);
    expect(seen[0]).toBe("cmd-05");
    expect(screen.getByText("!! Private")).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    seen.push(textarea.value);
    expect(seen[1]).toBe("cmd-41");
    expect(screen.getByText("! Shell")).toBeInTheDocument();

    for (let i = 2; i < 42; i += 1) {
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      seen.push(textarea.value);
    }

    expect(seen[39]).toBe("cmd-02");
    expect(screen.getByText("!! Private")).toBeInTheDocument();
    // Clamped at the 40th entry; evicted cmd-01 never appears
    expect(seen[40]).toBe("cmd-02");
    expect(seen[41]).toBe("cmd-02");
    expect(seen.includes("cmd-01")).toBe(false);
    // Deduplicated: cmd-05 appears only once at the top of the 40 distinct entries
    expect(seen.slice(0, 40).filter((cmd) => cmd === "cmd-05")).toHaveLength(1);

    // Walk all the way forward to restore the original draft
    for (let i = 0; i < 40; i += 1) {
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
    }
    expect(textarea.value).toBe("wip-draft");

    // Multi-line shell draft must not hijack ArrowUp or ArrowDown
    fireEvent.change(textarea, {
      target: { value: "echo first\necho second", selectionStart: 22 },
    });
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("echo first\necho second");
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect(textarea.value).toBe("echo first\necho second");
  });

  it("coalesces debounced onHighlightShell calls and drops stale out-of-order highlight responses", async () => {
    vi.useFakeTimers();

    const deferreds: Array<Deferred<ShellHighlightResult>> = [];
    const onHighlightShell = vi.fn((_cmd: string) => {
      const d = createDeferred<ShellHighlightResult>();
      deferreds.push(d);
      return d.promise;
    });

    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onRunShellCommand: vi.fn(),
            onHighlightShell,
          },
        })}
      />,
    );
    const textarea = container.querySelector("textarea")!;

    fireEvent.change(textarea, { target: { value: "!g", selectionStart: 2 } });
    fireEvent.change(textarea, { target: { value: "gi", selectionStart: 2 } });
    fireEvent.change(textarea, { target: { value: "git", selectionStart: 3 } });
    fireEvent.change(textarea, { target: { value: "git status", selectionStart: 10 } });

    expect(onHighlightShell).not.toHaveBeenCalled();

    // Advance well past debounce window without pinning exact millisecond thresholds
    await advanceTimersAndFlush(250);
    expect(onHighlightShell).toHaveBeenCalledTimes(1);
    expect(onHighlightShell).toHaveBeenLastCalledWith("git status");

    // Trigger a newer request while the first highlight RPC is still in flight
    fireEvent.change(textarea, { target: { value: "ls -la", selectionStart: 6 } });
    await advanceTimersAndFlush(250);
    expect(onHighlightShell).toHaveBeenCalledTimes(2);
    expect(onHighlightShell).toHaveBeenLastCalledWith("ls -la");

    // Newer response resolves first
    await act(async () => {
      deferreds[1].resolve({
        platform: "linux",
        shellName: "bash",
        spans: [{ start: 0, end: 2, fg: "green", bold: true }],
      });
      await Promise.resolve();
    });

    const highlightLayer = container.querySelector(".composer-shell-highlight");
    expect(highlightLayer).not.toBeNull();
    const firstStyledSpan = highlightLayer!.querySelector("span") as HTMLSpanElement;
    expect(firstStyledSpan.textContent).toBe("ls");
    expect(firstStyledSpan.style.color).toBe("var(--status-ok)");

    // Older response resolves afterwards and must be dropped
    await act(async () => {
      deferreds[0].resolve({
        platform: "linux",
        shellName: "bash",
        spans: [{ start: 0, end: 6, fg: "red", underline: true }],
      });
      await Promise.resolve();
    });

    const updatedSpan = container.querySelector(
      ".composer-shell-highlight span",
    ) as HTMLSpanElement;
    expect(updatedSpan.textContent).toBe("ls");
    expect(updatedSpan.style.color).toBe("var(--status-ok)");
    expect(updatedSpan.style.textDecoration).toBe("");
  });

  it("drops stale out-of-order Tab completion responses across consecutive Tab calls", async () => {
    const first = createDeferred<ShellCompletionResult>();
    const second = createDeferred<ShellCompletionResult>();
    const onCompleteShell = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onRunShellCommand: vi.fn(),
            onCompleteShell,
          },
        })}
      />,
    );
    const textarea = container.querySelector("textarea")!;

    fireEvent.change(textarea, { target: { value: "!git s", selectionStart: 6 } });

    fireEvent.keyDown(textarea, { key: "Tab" });
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(onCompleteShell).toHaveBeenCalledTimes(2);

    // Second Tab call settles first
    await act(async () => {
      second.resolve({
        replaceStart: 4,
        replaceEnd: 5,
        prefix: "s",
        commonPrefix: "s",
        items: [
          { value: "status", label: "status", kind: "command" },
          { value: "stash", label: "stash", kind: "command" },
        ],
      });
      await Promise.resolve();
    });

    const readCompletionLabels = () => {
      const listbox = screen.getByRole("listbox", { name: "Shell completions" });
      return Array.from(listbox.querySelectorAll(".shell-comp-label")).map(
        (el) => el.textContent,
      );
    };

    expect(readCompletionLabels()).toEqual(["status", "stash"]);

    // First Tab call settles late and must be ignored
    await act(async () => {
      first.resolve({
        replaceStart: 4,
        replaceEnd: 5,
        prefix: "s",
        commonPrefix: "s",
        items: [{ value: "stale-cmd", label: "stale-cmd", kind: "command" }],
      });
      await Promise.resolve();
    });

    await flushMicrotasks();
    expect(readCompletionLabels()).toEqual(["status", "stash"]);
    expect(readCompletionLabels()).not.toContain("stale-cmd");
  });

  it("handles single-match appendSpaceOnComplete: false, multi-match commonPrefix advance, popover ArrowUp/ArrowDown wrap, and Escape without exiting shell", async () => {
    const onCompleteShell = vi
      .fn()
      // 1st Tab: single match with appendSpaceOnComplete: false omits trailing space
      .mockResolvedValueOnce({
        replaceStart: 3,
        replaceEnd: 5,
        prefix: "sr",
        commonPrefix: "src/",
        items: [
          {
            value: "src/",
            label: "src/",
            kind: "directory",
            appendSpaceOnComplete: false,
          },
        ],
      })
      // 2nd Tab: multi-match with longer commonPrefix advances text and opens popover
      .mockResolvedValueOnce({
        replaceStart: 4,
        replaceEnd: 6,
        prefix: "ch",
        commonPrefix: "check",
        items: [
          { value: "checkout", label: "checkout", kind: "command" },
          { value: "check-ref", label: "check-ref", kind: "command" },
        ],
      });

    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onRunShellCommand: vi.fn(),
            onCompleteShell,
          },
        })}
      />,
    );
    const textarea = container.querySelector("textarea")!;

    fireEvent.change(textarea, { target: { value: "!cd sr", selectionStart: 6 } });
    fireEvent.keyDown(textarea, { key: "Tab" });
    await flushMicrotasks();
    expect(textarea.value).toBe("cd src/");
    expect(screen.queryByRole("listbox", { name: "Shell completions" })).toBeNull();

    // Multi-match commonPrefix advancement
    fireEvent.change(textarea, { target: { value: "git ch", selectionStart: 6 } });
    fireEvent.keyDown(textarea, { key: "Tab" });
    await flushMicrotasks();
    expect(textarea.value).toBe("git check");

    const listbox = screen.getByRole("listbox", { name: "Shell completions" });
    const getOptions = () => within(listbox).getAllByRole("option");
    expect(getOptions()[0]).toHaveAttribute("aria-selected", "true");

    // ArrowUp wraps from index 0 to last option
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(getOptions()[1]).toHaveAttribute("aria-selected", "true");

    // ArrowDown wraps from last option back to index 0
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect(getOptions()[0]).toHaveAttribute("aria-selected", "true");

    // Escape closes completion popover without exiting shell mode
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Shell completions" })).toBeNull();
    expect(screen.getByText("! Shell")).toBeInTheDocument();
  });
});

// ============================================================================
// 3. Slash popover & Workflow pill
// ============================================================================
describe("Composer characterization: 3. Slash popover & Workflow pill", () => {
  it("supports ArrowUp/ArrowDown wrap, Tab/Enter command fill, Escape dismissal until input changes, universal commands, workflow pill exit, and suppression in shell/workflow modes", () => {
    const onUniversalCommand = vi.fn();
    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          onUniversalCommand,
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onRunShellCommand: vi.fn(),
            commands: [{ name: "review", description: "Review diff" }],
          },
        })}
      />,
    );
    const textarea = container.querySelector("textarea")!;

    // Open slash popover and check ArrowUp/ArrowDown wrapping
    fireEvent.change(textarea, { target: { value: "/", selectionStart: 1 } });
    const listbox = screen.getByRole("listbox", { name: "Slash commands" });
    const options = within(listbox).getAllByRole("option");
    const lastIdx = options.length - 1;
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(within(listbox).getAllByRole("option")[lastIdx]).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect(within(listbox).getAllByRole("option")[0]).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Escape records dismissed token until input changes
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Slash commands" })).toBeNull();

    // Changing input clears dismissal and reopens popover
    fireEvent.change(textarea, { target: { value: "/rev", selectionStart: 4 } });
    expect(screen.getByRole("listbox", { name: "Slash commands" })).toBeInTheDocument();

    // Tab fills `/<name> ` for a standard command
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(textarea.value).toBe("/review ");
    expect(screen.queryByRole("listbox", { name: "Slash commands" })).toBeNull();

    // Enter also fills `/<name> ` for a standard command
    fireEvent.change(textarea, { target: { value: "/rev", selectionStart: 4 } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("/review ");

    // Universal command invokes onUniversalCommand and clears input
    fireEvent.change(textarea, { target: { value: "/theme", selectionStart: 6 } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onUniversalCommand).toHaveBeenCalledWith("theme");
    expect(textarea.value).toBe("");

    // Workflow command promotes to WorkflowModePill; empty-draft Backspace exits it
    fireEvent.change(textarea, { target: { value: "/goal", selectionStart: 5 } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(screen.getByText("Goal mode")).toBeInTheDocument();
    expect(textarea.value).toBe("");

    // Slash popover is suppressed while an active workflow mode pill is present
    fireEvent.change(textarea, { target: { value: "/", selectionStart: 1 } });
    expect(screen.queryByRole("listbox", { name: "Slash commands" })).toBeNull();

    // Non-empty draft Backspace does not exit WorkflowModePill; empty draft Backspace does
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(screen.getByText("Goal mode")).toBeInTheDocument();
    fireEvent.change(textarea, { target: { value: "", selectionStart: 0 } });
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(screen.queryByText("Goal mode")).toBeNull();

    // WorkflowModePill also exits on Escape when draft is empty
    fireEvent.change(textarea, { target: { value: "/plan ", selectionStart: 6 } });
    expect(screen.getByText("Plan mode")).toBeInTheDocument();
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByText("Plan mode")).toBeNull();

    // Slash popover is suppressed in shell mode
    fireEvent.change(textarea, { target: { value: "!/plan", selectionStart: 6 } });
    expect(screen.getByText("! Shell")).toBeInTheDocument();
    expect(screen.queryByRole("listbox", { name: "Slash commands" })).toBeNull();
  });
});

// ============================================================================
// 4. `@` Mention debounce, race guard & directory drill-down
// ============================================================================
describe("Composer characterization: 4. @ Mention debounce, race guard & directory drill-down", () => {
  it("coalesces rapid @ typing, drops stale out-of-order responses, and recovers cleanly from RPC rejection", async () => {
    vi.useFakeTimers();

    const first = createDeferred<ShellCompletionItem[]>();
    const second = createDeferred<ShellCompletionItem[]>();
    const onSearchWorkspaceFiles = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockRejectedValueOnce(new Error("RPC offline"))
      .mockResolvedValueOnce([
        { value: "src/recovered.ts", label: "src/recovered.ts", kind: "file" },
      ]);

    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onSearchWorkspaceFiles,
          },
        })}
      />,
    );
    const textarea = container.querySelector("textarea")!;

    // Rapid typing coalesces into one search call with the latest query
    fireEvent.change(textarea, { target: { value: "@a", selectionStart: 2 } });
    fireEvent.change(textarea, { target: { value: "@ap", selectionStart: 3 } });
    fireEvent.change(textarea, { target: { value: "@app", selectionStart: 4 } });
    expect(onSearchWorkspaceFiles).not.toHaveBeenCalled();

    await advanceTimersAndFlush(250);
    expect(onSearchWorkspaceFiles).toHaveBeenCalledTimes(1);
    expect(onSearchWorkspaceFiles).toHaveBeenLastCalledWith("app");

    // Second search begins while first is still pending
    fireEvent.change(textarea, { target: { value: "@composer", selectionStart: 9 } });
    await advanceTimersAndFlush(250);
    expect(onSearchWorkspaceFiles).toHaveBeenCalledTimes(2);
    expect(onSearchWorkspaceFiles).toHaveBeenLastCalledWith("composer");

    // Newer response resolves first
    await act(async () => {
      second.resolve([
        { value: "src/core/ui/Composer.tsx", label: "src/core/ui/Composer.tsx", kind: "file" },
      ]);
      await Promise.resolve();
    });
    expect(screen.getByText("Composer.tsx")).toBeInTheDocument();

    // Older response resolves afterwards and must be dropped
    await act(async () => {
      first.resolve([
        { value: "src/stale-app.ts", label: "src/stale-app.ts", kind: "file" },
      ]);
      await Promise.resolve();
    });
    await flushMicrotasks();
    expect(screen.queryByText("stale-app.ts")).toBeNull();
    expect(screen.getByText("Composer.tsx")).toBeInTheDocument();

    // Rejection recovers gracefully to empty state and clears scanning indicator
    fireEvent.change(textarea, { target: { value: "@broken", selectionStart: 7 } });
    await advanceTimersAndFlush(250);
    await flushMicrotasks();
    expect(screen.getByText(MESSAGES.en.mentionEmpty)).toBeInTheDocument();
    expect(screen.queryByText(MESSAGES.en.mentionScanning)).toBeNull();

    // Subsequent search still succeeds after rejection
    fireEvent.change(textarea, { target: { value: "@rec", selectionStart: 4 } });
    await advanceTimersAndFlush(250);
    await flushMicrotasks();
    expect(screen.getByText("recovered.ts")).toBeInTheDocument();
  });

  it("caps local availableSessions matches at 8, drills directories on Tab vs attaches folder on Enter, dismisses on Escape, and deduplicates session/file/quote attachments", async () => {
    vi.useFakeTimers();

    const onSubmit = vi.fn<(payload?: ComposerSubmitPayload) => void>();
    const onConsumeIncomingAttachments = vi.fn();
    const sessions: SessionReferenceOption[] = Array.from({ length: 12 }, (_, idx) => ({
      id: `sess-${idx + 1}`,
      title: `Session Thread ${idx + 1}`,
      projectName: "acme/demo-app",
    }));

    const onSearchWorkspaceFiles = vi.fn(async (query: string): Promise<ShellCompletionItem[]> => {
      if (query === "core") {
        return [{ value: "src/core", label: "src/core", kind: "directory" }];
      }
      if (query === "src/core/") {
        return [{ value: "src/core/README.md", label: "src/core/README.md", kind: "file" }];
      }
      return [];
    });

    const quoteA: ComposerAttachment = {
      id: "q-dup-1",
      kind: "quote",
      displayName: "Turn 1: Sample quote",
      sourceEntryId: "entry-1",
      quotedText: "Sample quote",
      comment: "Same note",
    };

    const { container, rerender } = render(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          availableSessions: sessions,
          incomingAttachments: [
            quoteA,
            { ...quoteA, id: "q-dup-2" },
          ],
          onConsumeIncomingAttachments,
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onSearchWorkspaceFiles,
          },
        })}
      />,
    );
    await flushMicrotasks();
    expect(onConsumeIncomingAttachments).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);

    const textarea = container.querySelector("textarea")!;

    // Local session list is capped at 8 visible matches
    fireEvent.change(textarea, { target: { value: "@Session", selectionStart: 8 } });
    const listbox = screen.getByRole("listbox", { name: "Add context" });
    expect(within(listbox).getAllByRole("option")).toHaveLength(8);

    // Escape dismisses mention popover
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Add context" })).toBeNull();

    // Attach Session Thread 1 twice -> deduplicated into 1 chip
    fireEvent.change(textarea, { target: { value: "@Thread", selectionStart: 7 } });
    fireEvent.mouseDown(
      within(screen.getByRole("listbox", { name: "Add context" })).getByText(
        "Session Thread 1",
      ),
    );
    fireEvent.change(textarea, { target: { value: "@Thread", selectionStart: 7 } });
    fireEvent.mouseDown(
      within(screen.getByRole("listbox", { name: "Add context" })).getByText(
        "Session Thread 1",
      ),
    );
    expect(container.querySelectorAll(".composer-attachment-chip")).toHaveLength(1);

    // Directory entry: Tab drills into `@src/core/` while keeping popover open
    fireEvent.change(textarea, { target: { value: "@core", selectionStart: 5 } });
    await advanceTimersAndFlush(250);
    await flushMicrotasks();
    expect(screen.getByText("core/")).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(textarea.value).toBe("@src/core/");
    expect(screen.getByRole("listbox", { name: "Add context" })).toBeInTheDocument();

    // Wait for drilled directory search to settle and verify file attachment deduplication
    await advanceTimersAndFlush(250);
    await flushMicrotasks();
    expect(screen.getByText("README.md")).toBeInTheDocument();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("");

    fireEvent.change(textarea, { target: { value: "@src/core/", selectionStart: 10 } });
    await advanceTimersAndFlush(250);
    await flushMicrotasks();
    fireEvent.keyDown(textarea, { key: "Enter" });
    // Still 2 non-quote chips total (1 session + 1 file)
    expect(container.querySelectorAll(".composer-attachment-chip")).toHaveLength(2);

    // Directory entry: Enter attaches a `folder` chip instead of drilling
    fireEvent.change(textarea, { target: { value: "@core", selectionStart: 5 } });
    await advanceTimersAndFlush(250);
    await flushMicrotasks();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("");
    expect(container.querySelectorAll(".composer-attachment-chip")).toHaveLength(3);

    // Also verify another identical incoming quote is deduplicated across rerenders
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          availableSessions: sessions,
          incomingAttachments: [{ ...quoteA, id: "q-dup-3" }],
          onConsumeIncomingAttachments,
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onSearchWorkspaceFiles,
          },
        })}
      />,
    );
    await flushMicrotasks();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);

    // Submit and verify folder attachment kind and deduplicated payload
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const submitted = onSubmit.mock.calls[0][0]!;
    expect(submitted.attachments.map((a) => `${a.kind}:${a.displayName}`)).toEqual([
      "quote:Turn 1: Sample quote",
      "session:Session Thread 1",
      "file:README.md",
      "folder:core/",
    ]);
  });
});

// ============================================================================
// 5. Drag-and-drop depth counter & clipboard paste
// ============================================================================
describe("Composer characterization: 5. Drag-and-drop depth counter & clipboard paste", () => {
  it("tracks nested dragEnter/dragLeave depth, resets depth on drop, ignores non-Files drags, and suppresses drag/paste when offline or in shell mode", async () => {
    const onUploadFile = vi.fn().mockResolvedValue(makeStagedFile({ displayName: "notes.txt" }));
    const { container, rerender } = render(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onRunShellCommand: vi.fn(),
            onUploadFile,
          },
        })}
      />,
    );

    const card = container.querySelector(".composer-card") as HTMLDivElement;
    const textarea = container.querySelector("textarea")!;

    // Non-Files drag is ignored
    fireEvent.dragEnter(card, { dataTransfer: { types: ["text/plain"] } });
    expect(screen.queryByText(MESSAGES.en.dropFilesOverlayTitle)).toBeNull();

    // Nested dragEnter increments depth; single dragLeave keeps overlay visible until depth reaches 0
    fireEvent.dragEnter(card, { dataTransfer: { types: ["Files"] } });
    fireEvent.dragEnter(card, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByText(MESSAGES.en.dropFilesOverlayTitle)).toBeInTheDocument();

    fireEvent.dragLeave(card, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByText(MESSAGES.en.dropFilesOverlayTitle)).toBeInTheDocument();

    fireEvent.dragLeave(card, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByText(MESSAGES.en.dropFilesOverlayTitle)).toBeNull();

    // Drop resets nested depth immediately and invokes onUploadFile
    const droppedFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.dragEnter(card, { dataTransfer: { types: ["Files"] } });
    fireEvent.dragEnter(card, { dataTransfer: { types: ["Files"] } });
    fireEvent.drop(card, {
      dataTransfer: { types: ["Files"], files: [droppedFile] },
    });
    await flushMicrotasks();

    expect(screen.queryByText(MESSAGES.en.dropFilesOverlayTitle)).toBeNull();
    expect(onUploadFile).toHaveBeenCalledTimes(1);
    expect(onUploadFile).toHaveBeenLastCalledWith(
      droppedFile,
      expect.objectContaining({
        onProgress: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );

    // Depth was reset to 0 on drop, so one dragEnter + one dragLeave clears cleanly
    fireEvent.dragEnter(card, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByText(MESSAGES.en.dropFilesOverlayTitle)).toBeInTheDocument();
    fireEvent.dragLeave(card, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByText(MESSAGES.en.dropFilesOverlayTitle)).toBeNull();

    // Clipboard paste with onUploadFile invokes upload
    const pastedFile = new File(["spec"], "spec.md", { type: "text/markdown" });
    fireEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: "file", type: "text/markdown", getAsFile: () => pastedFile }],
      },
    });
    await flushMicrotasks();
    expect(onUploadFile).toHaveBeenCalledTimes(2);
    expect(onUploadFile).toHaveBeenLastCalledWith(
      pastedFile,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Shell mode suppresses both drag and paste uploads
    fireEvent.change(textarea, { target: { value: "!", selectionStart: 1 } });
    expect(screen.getByText("! Shell")).toBeInTheDocument();
    fireEvent.dragEnter(card, { dataTransfer: { types: ["Files"] } });
    fireEvent.drop(card, { dataTransfer: { types: ["Files"], files: [droppedFile] } });
    fireEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: "file", type: "text/markdown", getAsFile: () => pastedFile }],
      },
    });
    await flushMicrotasks();
    expect(screen.queryByText(MESSAGES.en.dropFilesOverlayTitle)).toBeNull();
    expect(onUploadFile).toHaveBeenCalledTimes(2);

    // Exit shell mode and go offline -> drag and paste uploads suppressed
    fireEvent.keyDown(textarea, { key: "Escape" });
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            offline: true,
            onRunShellCommand: vi.fn(),
            onUploadFile,
          },
        })}
      />,
    );
    fireEvent.dragEnter(card, { dataTransfer: { types: ["Files"] } });
    fireEvent.drop(card, { dataTransfer: { types: ["Files"], files: [droppedFile] } });
    fireEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: "file", type: "text/markdown", getAsFile: () => pastedFile }],
      },
    });
    await flushMicrotasks();
    expect(screen.queryByText(MESSAGES.en.dropFilesOverlayTitle)).toBeNull();
    expect(onUploadFile).toHaveBeenCalledTimes(2);
  });
});

// ============================================================================
// 6. Attachment preview, error send-gate & quote normalization
// ============================================================================
describe("Composer characterization: 6. Attachment preview, error send-gate & quote normalization", () => {
  it("disables send on upload error, previews ready file/image chips, creates/revokes blob previewUrl on removal, and normalizes quote comments", async () => {
    const createObjectURLMock = vi.fn().mockReturnValue("blob:https://example.com/img-1");
    const revokeObjectURLMock = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURLMock;
    URL.revokeObjectURL = revokeObjectURLMock;

    try {
      const onSubmit = vi.fn<(payload?: ComposerSubmitPayload) => void>();
      const onPreviewFile = vi.fn();
      const onUploadFile = vi
        .fn()
        // 1st file fails -> error send-gate
        .mockRejectedValueOnce(new Error("upload dropped"))
        // 2nd file succeeds as file
        .mockResolvedValueOnce(
          makeStagedFile({
            resolvedPath: "/staging/demo/report.txt",
            displayName: "report.txt",
            isImage: false,
          }),
        )
        // 3rd file succeeds as image
        .mockResolvedValueOnce(
          makeStagedFile({
            resolvedPath: "/staging/demo/diagram.png",
            displayName: "diagram.png",
            mimeType: "image/png",
            isImage: true,
          }),
        );

      const { container } = render(
        <ControlledComposer
          {...buildBaseProps({
            onSubmit,
            incomingAttachments: [
              {
                id: "q-trim",
                kind: "quote",
                displayName: "Turn 1: Trimmed quote",
                sourceEntryId: "e-1",
                quotedText: "Trimmed quote",
                comment: "   keep this note   ",
              },
              {
                id: "q-blank",
                kind: "quote",
                displayName: "Turn 2: Blank note quote",
                sourceEntryId: "e-2",
                quotedText: "Blank note quote",
                comment: "   \t  ",
              },
            ],
            remoteContext: {
              nodeName: "Demo Desktop",
              agentId: "codex",
              onUploadFile,
              onPreviewFile,
            },
          })}
          initialValue="Review attachments"
        />,
      );

      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const textarea = container.querySelector("textarea")!;

      // Upload error disables Send and blocks Enter submission
      const brokenFile = new File(["bad"], "broken.bin", { type: "application/octet-stream" });
      fireEvent.change(fileInput, { target: { files: [brokenFile] } });
      await flushMicrotasks();

      expect(screen.getByText(MESSAGES.en.uploadFailedShort)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: MESSAGES.en.send })).toBeDisabled();
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(onSubmit).not.toHaveBeenCalled();

      // Remove failed attachment to unlock send
      fireEvent.click(screen.getByRole("button", { name: "Remove broken.bin" }));
      expect(screen.getByRole("button", { name: MESSAGES.en.send })).not.toBeDisabled();

      // Upload ready file + ready image
      const docFile = new File(["ok"], "report.txt", { type: "text/plain" });
      const imgFile = new File([new Uint8Array([137, 80, 78, 71])], "diagram.png", {
        type: "image/png",
      });
      fireEvent.change(fileInput, { target: { files: [docFile, imgFile] } });
      await flushMicrotasks();

      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(createObjectURLMock).toHaveBeenCalledWith(imgFile);
      const previewImg = screen.getByAltText("diagram.png") as HTMLImageElement;
      expect(previewImg.src).toBe("blob:https://example.com/img-1");

      // Clicking ready file and image chips calls remoteContext.onPreviewFile(path)
      fireEvent.click(screen.getByText("report.txt"));
      expect(onPreviewFile).toHaveBeenNthCalledWith(1, "/staging/demo/report.txt");

      fireEvent.click(screen.getByText("diagram.png"));
      expect(onPreviewFile).toHaveBeenNthCalledWith(2, "/staging/demo/diagram.png");

      // Removing image chip revokes its blob: URL
      fireEvent.click(screen.getByRole("button", { name: "Remove diagram.png" }));
      expect(revokeObjectURLMock).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLMock).toHaveBeenCalledWith("blob:https://example.com/img-1");

      // Submit and verify quote comment trimming + blank-only comment stripping
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(onSubmit).toHaveBeenCalledTimes(1);
      const submitted = onSubmit.mock.calls[0][0]!;
      const quoteTrim = submitted.attachments.find((a) => a.id === "q-trim")!;
      const quoteBlank = submitted.attachments.find((a) => a.id === "q-blank")!;
      expect(quoteTrim.comment).toBe("keep this note");
      expect("comment" in quoteBlank).toBe(false);
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });
});

// ============================================================================
// 7. Broadcast & Fork Strip edges
// ============================================================================
describe("Composer characterization: 7. Broadcast & Fork Strip edges", () => {
  it("handles broadcastToggleSeq, !canBroadcast collapse causes, inventory pruning, forkContext manual default & Escape dismissal, direct vs manual payloads, and MAX_BROADCAST_TARGETS cap", () => {
    const onSubmit = vi.fn<(payload?: ComposerSubmitPayload) => void>();
    const onDismissForkContext = vi.fn();
    const agents = makeBroadcastAgents();

    const makeRemote = (
      overrides: Partial<ComposerRemoteContext> = {},
    ): ComposerRemoteContext => ({
      nodeName: "Demo Desktop",
      agentId: "codex",
      agents,
      broadcastSupported: true,
      broadcastToggleSeq: 0,
      defaultBranchReturnPolicy: "direct",
      savedBroadcastTargets: [{ agentId: "codex" }, { agentId: "claude" }],
      onRunShellCommand: vi.fn(),
      onDismissForkContext,
      ...overrides,
    });

    const { container, rerender } = render(
      <ControlledComposer {...buildBaseProps({ onSubmit, remoteContext: makeRemote() })} />,
    );
    const textarea = container.querySelector("textarea")!;

    // 1. broadcastToggleSeq increment opens and closes Broadcast Strip
    expect(screen.queryByTestId("composer-broadcast-strip")).toBeNull();
    rerender(
      <ControlledComposer
        {...buildBaseProps({ onSubmit, remoteContext: makeRemote({ broadcastToggleSeq: 1 }) })}
      />,
    );
    expect(screen.getByTestId("composer-broadcast-strip")).toBeInTheDocument();

    rerender(
      <ControlledComposer
        {...buildBaseProps({ onSubmit, remoteContext: makeRemote({ broadcastToggleSeq: 2 }) })}
      />,
    );
    expect(screen.queryByTestId("composer-broadcast-strip")).toBeNull();

    rerender(
      <ControlledComposer
        {...buildBaseProps({ onSubmit, remoteContext: makeRemote({ broadcastToggleSeq: 3 }) })}
      />,
    );
    expect(screen.getByTestId("composer-broadcast-strip")).toBeInTheDocument();

    // 2. Inventory update prunes removed agents (`claude` removed -> only `codex` remains)
    expect(screen.getByTestId("broadcast-slot-0")).toBeInTheDocument();
    expect(screen.getByTestId("broadcast-slot-1")).toBeInTheDocument();
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          remoteContext: makeRemote({
            broadcastToggleSeq: 3,
            agents: [agents[0]],
          }),
        })}
      />,
    );
    expect(screen.getByTestId("broadcast-slot-0")).toBeInTheDocument();
    expect(screen.queryByTestId("broadcast-slot-1")).toBeNull();

    // 3. Slots are capped at MAX_BROADCAST_TARGETS (10)
    const addBtn = screen.getByTestId("broadcast-add-slot") as HTMLButtonElement;
    for (let i = 0; i < MAX_BROADCAST_TARGETS + 3; i += 1) {
      if (!addBtn.disabled) {
        fireEvent.click(addBtn);
      }
    }
    expect(container.querySelectorAll(".broadcast-slot-pill")).toHaveLength(
      MAX_BROADCAST_TARGETS,
    );
    expect(addBtn).toBeDisabled();

    // 4. Direct policy submits autoLand: true and maxRounds: 1
    fireEvent.change(textarea, { target: { value: "Direct fanout" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        broadcast: expect.objectContaining({
          returnPolicy: "direct",
          autoLand: true,
          maxRounds: 1,
        }),
      }),
    );
    expect(onSubmit.mock.calls.at(-1)![0]!.broadcast!.targets).toHaveLength(
      MAX_BROADCAST_TARGETS,
    );

    // 5. Re-open, switch to manual policy -> autoLand: false and no maxRounds
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          remoteContext: makeRemote({ broadcastToggleSeq: 4 }),
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: MESSAGES.en.composerBroadcastPolicyManual }));
    fireEvent.change(textarea, { target: { value: "Manual fanout" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    const manualSpec = onSubmit.mock.calls.at(-1)![0]!.broadcast!;
    expect(manualSpec.returnPolicy).toBe("manual");
    expect(manualSpec.autoLand).toBe(false);
    expect(manualSpec.maxRounds).toBeUndefined();

    // 6. !canBroadcast collapses panel across all three causes:
    // (a) broadcastSupported: false
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          remoteContext: makeRemote({ broadcastToggleSeq: 5 }),
        })}
      />,
    );
    expect(screen.getByTestId("composer-broadcast-strip")).toBeInTheDocument();
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          remoteContext: makeRemote({
            broadcastToggleSeq: 5,
            broadcastSupported: false,
          }),
        })}
      />,
    );
    expect(screen.queryByTestId("composer-broadcast-strip")).toBeNull();

    // (b) no available agents
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          remoteContext: makeRemote({ broadcastToggleSeq: 6 }),
        })}
      />,
    );
    expect(screen.getByTestId("composer-broadcast-strip")).toBeInTheDocument();
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          remoteContext: makeRemote({
            broadcastToggleSeq: 6,
            agents: [{ id: "codex", name: "Codex CLI", installed: false }],
          }),
        })}
      />,
    );
    expect(screen.queryByTestId("composer-broadcast-strip")).toBeNull();

    // (c) entering shell mode collapses open broadcast strip
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          remoteContext: makeRemote({ broadcastToggleSeq: 7 }),
        })}
      />,
    );
    expect(screen.getByTestId("composer-broadcast-strip")).toBeInTheDocument();
    fireEvent.change(textarea, { target: { value: "!", selectionStart: 1 } });
    expect(screen.queryByTestId("composer-broadcast-strip")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Escape" });

    // 7. forkContext opens in `manual` strategy; Escape on empty draft dismisses it;
    //    broadcastToggleSeq increment invokes onDismissForkContext while forkContext is active
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          remoteContext: makeRemote({
            broadcastToggleSeq: 7,
            defaultBranchReturnPolicy: "direct",
            forkContext: {
              anchorEntryId: "entry-anchor-7",
              turnIndex: 7,
              snippet: "Compare alternate architecture",
            },
          }),
        })}
      />,
    );
    expect(screen.getByTestId("composer-fork-strip")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: MESSAGES.en.composerBroadcastPolicyManual }),
    ).toHaveAttribute("aria-pressed", "true");

    // Non-empty draft Escape does not dismiss forkContext
    fireEvent.change(textarea, { target: { value: "draft", selectionStart: 5 } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onDismissForkContext).not.toHaveBeenCalled();

    // Empty draft Escape dismisses forkContext
    fireEvent.change(textarea, { target: { value: "", selectionStart: 0 } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onDismissForkContext).toHaveBeenCalledTimes(1);

    // broadcastToggleSeq increment while forkContext is active invokes onDismissForkContext
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          onSubmit,
          remoteContext: makeRemote({
            broadcastToggleSeq: 8,
            forkContext: {
              anchorEntryId: "entry-anchor-7",
              turnIndex: 7,
              snippet: "Compare alternate architecture",
            },
          }),
        })}
      />,
    );
    expect(onDismissForkContext).toHaveBeenCalledTimes(2);
  });
});

// ============================================================================
// 8. Remote config controls & ExtraOptionsMenu
// ============================================================================
describe("Composer characterization: 8. Remote config controls & ExtraOptionsMenu", () => {
  it("renders Agent (uninstalled disabled except active), Model, Thought + speedFooter, Mode + injected bypass + collabFooter, and ExtraOptionsMenu lifecycle", () => {
    const onSwitchProvider = vi.fn();
    const onSetConfig = vi.fn();

    const configOptions: RemoteConfigOption[] = [
      {
        id: "model",
        name: "Model",
        category: "model",
        currentValue: "gpt-5-codex",
        options: [
          { value: "gpt-5-codex", name: "GPT-5 Codex" },
          { value: "gpt-5-mini", name: "GPT-5 Mini" },
        ],
      },
      {
        id: "thought_level",
        name: "Reasoning",
        category: "thought_level",
        currentValue: "medium",
        options: [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
        ],
      },
      {
        id: "speed",
        name: "Fast mode",
        category: "speed",
        currentValue: "off",
        options: [
          { value: "off", name: "Standard" },
          { value: "fast", name: "Fast" },
        ],
      },
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        currentValue: "default",
        options: [
          { value: "default", name: "Default" },
          { value: "plan", name: "Plan" },
        ],
      },
      {
        id: "collaboration_mode",
        name: "Collaboration",
        category: "collaboration_mode",
        currentValue: "solo",
        options: [
          { value: "solo", name: "Solo" },
          { value: "pair", name: "Pair" },
        ],
      },
      {
        id: "sandbox_policy",
        name: "Sandbox",
        category: "other",
        currentValue: "workspace",
        options: [
          { value: "workspace", name: "Workspace" },
          { value: "read_only", name: "Read Only" },
        ],
      },
    ];

    render(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "claude",
            agents: [
              { id: "codex", name: "Codex CLI", installed: true },
              { id: "claude", name: "Claude Code", installed: false },
              { id: "grok", name: "Grok CLI", installed: false },
            ],
            configOptions,
            onSwitchProvider,
            onSetConfig,
          },
        })}
      />,
    );

    // 1. Agent selector: active uninstalled agent stays visible & selectable, inactive uninstalled agent is disabled
    fireEvent.click(screen.getByRole("combobox", { name: MESSAGES.en.switchAgentLabel }));
    expect(screen.getByRole("option", { name: /Claude Code/i })).not.toBeDisabled();
    expect(screen.getByRole("option", { name: /Grok CLI/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("option", { name: /Codex CLI/i }));
    expect(onSwitchProvider).toHaveBeenCalledWith("codex");

    // 2. Model selector
    fireEvent.click(screen.getByRole("combobox", { name: MESSAGES.en.modelLabel }));
    fireEvent.click(screen.getByRole("option", { name: "GPT-5 Mini" }));
    expect(onSetConfig).toHaveBeenCalledWith("model", "gpt-5-mini");

    // 3. Thought selector + folded speedFooter toggle
    fireEvent.click(screen.getByRole("combobox", { name: MESSAGES.en.reasoningEffortLabel }));
    fireEvent.click(screen.getByRole("button", { name: "Fast" }));
    expect(onSetConfig).toHaveBeenCalledWith("speed", "fast");
    fireEvent.click(screen.getByRole("option", { name: "High" }));
    expect(onSetConfig).toHaveBeenCalledWith("thought_level", "high");

    // 4. Mode selector injects missing BYPASS_PERMISSIONS_MODE_ID and renders collabFooter
    fireEvent.click(screen.getByRole("combobox", { name: MESSAGES.en.executionModeLabel }));
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));
    expect(onSetConfig).toHaveBeenCalledWith("collaboration_mode", "pair");
    fireEvent.click(screen.getByRole("option", { name: /Bypass Permissions/i }));
    expect(onSetConfig).toHaveBeenCalledWith("mode", BYPASS_PERMISSIONS_MODE_ID);

    // 5. ExtraOptionsMenu open, select, outside-click close, and Escape close
    const extrasTrigger = screen.getByRole("button", { name: "Additional options" });
    expect(extrasTrigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(extrasTrigger);
    expect(extrasTrigger).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Read Only" }));
    expect(onSetConfig).toHaveBeenCalledWith("sandbox_policy", "read_only");

    // Outside click closes ExtraOptionsMenu
    fireEvent.mouseDown(document.body);
    expect(extrasTrigger).toHaveAttribute("aria-expanded", "false");

    // Re-open and close via Escape
    fireEvent.click(extrasTrigger);
    expect(extrasTrigger).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(extrasTrigger).toHaveAttribute("aria-expanded", "false");
  });
});

// ============================================================================
// 9. Cloud controls & heroMode vs docked layout
// ============================================================================
describe("Composer characterization: 9. Cloud controls & heroMode vs docked layout", () => {
  it("wires Provider, Model, Execution Track, lockSessionConfig, and Gemini-only Google Search toggle", () => {
    const onSelectProvider = vi.fn();
    const onSelectModel = vi.fn();
    const onSelectMode = vi.fn();
    const onToggleGoogleSearch = vi.fn();

    const { rerender } = render(
      <ControlledComposer
        {...buildBaseProps({
          providerId: "gemini",
          model: "gemini-4-hydrogen",
          modePreference: "auto",
          onSelectProvider,
          onSelectModel,
          onSelectMode,
          onToggleGoogleSearch,
        })}
      />,
    );

    // Provider callback
    fireEvent.click(screen.getByRole("combobox", { name: "Provider" }));
    fireEvent.click(screen.getByRole("option", { name: "OpenAI" }));
    expect(onSelectProvider).toHaveBeenCalledWith("openai");

    // Model callback
    fireEvent.click(screen.getByRole("combobox", { name: "Model" }));
    fireEvent.click(screen.getByRole("option", { name: "gemini-4-neon" }));
    expect(onSelectModel).toHaveBeenCalledWith("gemini-4-neon");

    // Execution Track callback
    fireEvent.click(screen.getByRole("combobox", { name: "Execution Track" }));
    fireEvent.click(screen.getByRole("option", { name: MESSAGES.en.trackWorker }));
    expect(onSelectMode).toHaveBeenCalledWith("worker");

    // Google Search toggle visible for Gemini
    const searchBtn = screen.getByRole("button", { name: MESSAGES.en.googleSearch });
    fireEvent.click(searchBtn);
    expect(onToggleGoogleSearch).toHaveBeenCalledTimes(1);

    // lockSessionConfig disables Provider and hides Execution Track; non-Gemini hides Google Search
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          providerId: "openai",
          model: "gpt-5-mini",
          modePreference: "direct",
          lockSessionConfig: true,
          onSelectProvider,
          onSelectModel,
          onSelectMode,
          onToggleGoogleSearch,
        })}
      />,
    );

    expect(screen.getByRole("combobox", { name: "Provider" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Model" })).not.toBeDisabled();
    expect(screen.queryByRole("combobox", { name: "Execution Track" })).toBeNull();
    expect(screen.queryByRole("button", { name: MESSAGES.en.googleSearch })).toBeNull();
  });

  it("hides queue, steer, and background-task strips and uses rows=3 in heroMode vs rows=1 in docked mode", () => {
    const remoteContext: ComposerRemoteContext = {
      nodeName: "Demo Desktop",
      agentId: "codex",
      queuedPrompts: [{ id: "q-1", text: "Queued follow-up" }],
      steerPhase: "awaiting_tool_boundary",
      steerBuffer: [{ id: "st-1", text: "Steer note" }],
      backgroundTasks: [{ id: "bg-1", kind: "timer", title: "Nightly check", status: "running" }],
    };

    const { container, rerender } = render(
      <ControlledComposer
        {...buildBaseProps({
          heroMode: true,
          remoteContext,
        })}
      />,
    );

    const heroTextarea = container.querySelector("textarea")!;
    expect(heroTextarea).toHaveAttribute("rows", "3");
    expect(container.querySelector(".composer-card.hero")).not.toBeNull();
    expect(screen.queryByTestId("background-tasks-strip")).toBeNull();
    expect(screen.queryByTestId("steer-buffer-strip")).toBeNull();
    expect(container.querySelector(".composer-queue-strip")).toBeNull();

    rerender(
      <ControlledComposer
        {...buildBaseProps({
          heroMode: false,
          remoteContext,
        })}
      />,
    );

    const dockedTextarea = container.querySelector("textarea")!;
    expect(dockedTextarea).toHaveAttribute("rows", "1");
    expect(container.querySelector(".composer-card.docked")).not.toBeNull();
    expect(screen.getByTestId("background-tasks-strip")).toBeInTheDocument();
    expect(screen.getByTestId("steer-buffer-strip")).toBeInTheDocument();
    expect(container.querySelector(".composer-queue-strip")).not.toBeNull();
  });
});

// ============================================================================
// 10. Busy / Steer / Queue edges
// ============================================================================
describe("Composer characterization: 10. Busy / Steer / Queue edges", () => {
  it("hides force-send in cancelling steerPhase, supports paused queue resume & collapse aria-expanded, and filters backgroundTasks to running only", () => {
    const onControlQueue = vi.fn();
    const onForceInterruptSteer = vi.fn();

    const { container, rerender } = render(
      <ControlledComposer
        {...buildBaseProps({
          busy: true,
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            allowBusyDispatch: true,
            steerPhase: "cancelling",
            steerBuffer: [{ id: "st-1", text: "Abort current plan" }],
            onForceInterruptSteer,
            isQueuePaused: true,
            queuedPrompts: [{ id: "q-1", text: "Next queued task" }],
            onControlQueue,
            backgroundTasks: [
              { id: "bg-run", kind: "timer", title: "Active watcher", status: "running" },
              { id: "bg-done", kind: "timer", title: "Finished job", status: "completed" },
              { id: "bg-fail", kind: "timer", title: "Failed job", status: "failed" },
              { id: "bg-cancel", kind: "timer", title: "Cancelled job", status: "cancelled" },
            ],
          },
        })}
      />,
    );

    // steerPhase: "cancelling" renders cancelling status and hides force-send button
    const steerStrip = screen.getByTestId("steer-buffer-strip");
    expect(steerStrip).toHaveClass("is-cancelling");
    expect(screen.getByText(MESSAGES.en.steerCancelling)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: MESSAGES.en.steerForceInterruptNow }),
    ).toBeNull();

    // Paused queue renders Resume action and invokes onControlQueue("resume")
    expect(screen.getByText(MESSAGES.en.queuePausedLabel)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: MESSAGES.en.queueResumeAction }));
    expect(onControlQueue).toHaveBeenCalledWith("resume");

    // Queue collapse toggle updates aria-expanded and hides/restores queued items
    const collapseBtn = container.querySelector(".composer-queue-toggle") as HTMLButtonElement;
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Next queued task")).toBeInTheDocument();

    fireEvent.click(collapseBtn);
    expect(collapseBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Next queued task")).toBeNull();

    fireEvent.click(collapseBtn);
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Next queued task")).toBeInTheDocument();

    // backgroundTasks renders only status === "running"
    const bgStrip = screen.getByTestId("background-tasks-strip");
    expect(within(bgStrip).getByText("Active watcher")).toBeInTheDocument();
    expect(within(bgStrip).queryByText("Finished job")).toBeNull();
    expect(within(bgStrip).queryByText("Failed job")).toBeNull();
    expect(within(bgStrip).queryByText("Cancelled job")).toBeNull();

    // When no background tasks are running, the strip is omitted
    rerender(
      <ControlledComposer
        {...buildBaseProps({
          busy: true,
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            backgroundTasks: [
              { id: "bg-done", kind: "timer", title: "Finished job", status: "completed" },
            ],
          },
        })}
      />,
    );
    expect(screen.queryByTestId("background-tasks-strip")).toBeNull();
  });

  it("suppresses Enter dispatch and renders Stop button only when busy without allowBusyDispatch", () => {
    const onSubmit = vi.fn();
    const onStop = vi.fn();

    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          busy: true,
          onSubmit,
          onStop,
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            allowBusyDispatch: false,
          },
        })}
        initialValue="Should not dispatch while busy"
      />,
    );

    const textarea = container.querySelector("textarea")!;
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(onSubmit).not.toHaveBeenCalled();

    // Only Stop action button renders (no Send / Enqueue / Steer buttons)
    const stopBtn = screen.getByRole("button", { name: MESSAGES.en.stop });
    expect(stopBtn).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: MESSAGES.en.send })).toBeNull();
    expect(screen.queryByRole("button", { name: MESSAGES.en.composerEnqueue })).toBeNull();
    expect(screen.queryByRole("button", { name: MESSAGES.en.composerSteer })).toBeNull();

    fireEvent.click(stopBtn);
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
