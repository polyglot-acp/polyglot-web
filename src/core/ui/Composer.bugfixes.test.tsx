import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  NodeFileTransferResultFile,
  ShellCompletionResult,
} from "../api/types";
import { MESSAGES } from "../i18n/messages";
import {
  Composer,
  type ComposerProps,
  type ComposerSubmitPayload,
} from "./Composer";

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

function makeStagedImage(
  overrides: Partial<NodeFileTransferResultFile> = {},
): NodeFileTransferResultFile {
  return {
    transferId: "xfer-img-1",
    resolvedPath: "/staging/demo/diagram.png",
    displayName: "diagram.png",
    sanitizedFilename: "diagram.png",
    mimeType: "image/png",
    byteSize: 256,
    sha256: "deadbeef",
    isImage: true,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ============================================================================
// Defect A: Unmount cleanup & React same-batch ownership transfer
// ============================================================================
describe("Composer bugfix A: unmount cleanup and ownership handoff", () => {
  it("aborts in-flight uploads via latest onAbortFileTransfer and revokes unsent local image blob URLs on unmount", async () => {
    let urlCounter = 0;
    const createObjectURLMock = vi.fn(() => {
      urlCounter += 1;
      return `blob:https://example.com/unsent-${urlCounter}`;
    });
    const revokeObjectURLMock = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURLMock;
    URL.revokeObjectURL = revokeObjectURLMock;

    try {
      const staleOnAbort = vi.fn();
      const latestOnAbort = vi.fn();
      const inFlightUpload = createDeferred<NodeFileTransferResultFile>();
      const capturedSignals: AbortSignal[] = [];
      const capturedTransferIds: string[] = [];

      const onUploadFile = vi.fn(
        (
          file: File,
          opts: {
            transferId?: string;
            onProgress: (percent: number) => void;
            signal: AbortSignal;
          },
        ) => {
          capturedSignals.push(opts.signal);
          if (opts.transferId) capturedTransferIds.push(opts.transferId);
          if (file.name === "ready-unsent.png") {
            return Promise.resolve(
              makeStagedImage({
                transferId: opts.transferId ?? "xfer-ready",
                resolvedPath: "/staging/demo/ready-unsent.png",
                displayName: "ready-unsent.png",
              }),
            );
          }
          return inFlightUpload.promise;
        },
      );

      const { container, rerender, unmount } = render(
        <ControlledComposer
          {...buildBaseProps({
            remoteContext: {
              nodeName: "Demo Desktop",
              agentId: "codex",
              onUploadFile,
              onAbortFileTransfer: staleOnAbort,
            },
          })}
        />,
      );

      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const inFlightImage = new File([new Uint8Array([1, 2, 3])], "inflight.png", {
        type: "image/png",
      });
      const readyUnsentImage = new File([new Uint8Array([4, 5, 6])], "ready-unsent.png", {
        type: "image/png",
      });

      fireEvent.change(fileInput, { target: { files: [inFlightImage, readyUnsentImage] } });
      await flushMicrotasks();

      expect(capturedSignals).toHaveLength(2);
      expect(capturedSignals[0].aborted).toBe(false);
      expect(capturedTransferIds).toHaveLength(2);

      // Update onAbortFileTransfer before unmount to ensure cleanup reads the latest callback ref
      rerender(
        <ControlledComposer
          {...buildBaseProps({
            remoteContext: {
              nodeName: "Demo Desktop",
              agentId: "codex",
              onUploadFile,
              onAbortFileTransfer: latestOnAbort,
            },
          })}
        />,
      );

      unmount();

      // In-flight upload is aborted and reported to the latest onAbortFileTransfer
      expect(capturedSignals[0].aborted).toBe(true);
      expect(staleOnAbort).not.toHaveBeenCalled();
      expect(latestOnAbort).toHaveBeenCalledTimes(1);
      expect(latestOnAbort).toHaveBeenCalledWith(capturedTransferIds[0]);

      // Both unsent local image blob: previewUrls (in-flight + ready-but-unsent) are revoked
      expect(revokeObjectURLMock).toHaveBeenCalledTimes(2);
      expect(revokeObjectURLMock).toHaveBeenCalledWith("blob:https://example.com/unsent-1");
      expect(revokeObjectURLMock).toHaveBeenCalledWith("blob:https://example.com/unsent-2");
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it("does NOT revoke submitted image blob URL or abort handed-off attachment when parent unmounts Composer synchronously in the same React batch inside onSubmit", async () => {
    const createObjectURLMock = vi.fn(() => "blob:https://example.com/handed-off-1");
    const revokeObjectURLMock = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURLMock;
    URL.revokeObjectURL = revokeObjectURLMock;

    try {
      const onAbortFileTransfer = vi.fn();
      const submittedPayloads: Array<ComposerSubmitPayload | undefined> = [];
      const onUploadFile = vi.fn(
        (
          _file: File,
          opts: {
            transferId?: string;
            onProgress: (percent: number) => void;
            signal: AbortSignal;
          },
        ) =>
          Promise.resolve(
            makeStagedImage({
              transferId: opts.transferId ?? "xfer-handed-off",
              resolvedPath: "/staging/demo/handed-off.png",
              displayName: "handed-off.png",
            }),
          ),
      );

      function SameBatchUnmountHarness() {
        const [mounted, setMounted] = useState(true);
        const [value, setValue] = useState("Ship this screenshot");
        if (!mounted) {
          return <div data-testid="composer-unmounted">unmounted</div>;
        }
        return (
          <Composer
            {...buildBaseProps({
              onSubmit: (payload) => {
                submittedPayloads.push(payload);
                // Synchronous parent state update unmounts Composer in the same React batch
                setMounted(false);
              },
              remoteContext: {
                nodeName: "Demo Desktop",
                agentId: "codex",
                onUploadFile,
                onAbortFileTransfer,
              },
            })}
            value={value}
            onChange={setValue}
          />
        );
      }

      const { container } = render(<SameBatchUnmountHarness />);
      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const imgFile = new File([new Uint8Array([137, 80, 78, 71])], "handed-off.png", {
        type: "image/png",
      });

      fireEvent.change(fileInput, { target: { files: [imgFile] } });
      await flushMicrotasks();

      const previewImg = screen.getByAltText("handed-off.png") as HTMLImageElement;
      expect(previewImg.src).toBe("blob:https://example.com/handed-off-1");

      // Clicking Send triggers setAttachments([]) + onSubmit() -> parent unmounts Composer in same batch
      fireEvent.click(screen.getByRole("button", { name: MESSAGES.en.send }));

      expect(screen.getByTestId("composer-unmounted")).toBeInTheDocument();
      expect(submittedPayloads).toHaveLength(1);
      expect(submittedPayloads[0]?.attachments).toEqual([
        expect.objectContaining({
          displayName: "handed-off.png",
          previewUrl: "blob:https://example.com/handed-off-1",
          uploadStatus: "ready",
        }),
      ]);

      // Submitted blob URL belongs to parent/c2cMediaCache now and must NOT be revoked on unmount
      expect(revokeObjectURLMock).not.toHaveBeenCalled();
      expect(onAbortFileTransfer).not.toHaveBeenCalled();
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });
});

// ============================================================================
// Defect B: Shell Tab completion slow-response overwrite race
// ============================================================================
describe("Composer bugfix B: shell Tab completion stale-response invalidation", () => {
  it("drops stale Tab completion when the user keeps typing before the RPC resolves", async () => {
    const pendingComp = createDeferred<ShellCompletionResult>();
    const onCompleteShell = vi.fn(() => pendingComp.promise);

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

    fireEvent.change(textarea, { target: { value: "!git st", selectionStart: 7 } });
    expect(screen.getByText("! Shell")).toBeInTheDocument();
    expect(textarea.value).toBe("git st");

    // Press Tab -> completion RPC is now in flight
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(onCompleteShell).toHaveBeenCalledTimes(1);

    // User keeps typing before the RPC resolves
    fireEvent.change(textarea, { target: { value: "git stash pop", selectionStart: 13 } });
    expect(textarea.value).toBe("git stash pop");

    // Stale completion resolves late with a multi-match longer commonPrefix (would both overwrite text and open popover)
    await act(async () => {
      pendingComp.resolve({
        replaceStart: 4,
        replaceEnd: 6,
        prefix: "st",
        commonPrefix: "stat",
        items: [
          { value: "status", label: "status", kind: "command" },
          { value: "stat-check", label: "stat-check", kind: "command" },
        ],
      });
      await Promise.resolve();
    });
    await flushMicrotasks();

    expect(textarea.value).toBe("git stash pop");
    expect(screen.queryByRole("listbox", { name: "Shell completions" })).toBeNull();
  });

  it("drops stale Tab completion when the user only moves the cursor/selection before the RPC resolves", async () => {
    const pendingSingle = createDeferred<ShellCompletionResult>();
    const pendingMulti = createDeferred<ShellCompletionResult>();
    const onCompleteShell = vi
      .fn()
      .mockReturnValueOnce(pendingSingle.promise)
      .mockReturnValueOnce(pendingMulti.promise);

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

    fireEvent.change(textarea, { target: { value: "!git st", selectionStart: 7 } });
    textarea.setSelectionRange(6, 6);

    // 1. Press Tab at cursor offset 6, then move caret to offset 2 without changing text
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(onCompleteShell).toHaveBeenCalledTimes(1);

    textarea.setSelectionRange(2, 2);
    fireEvent.select(textarea);

    await act(async () => {
      pendingSingle.resolve({
        replaceStart: 4,
        replaceEnd: 6,
        prefix: "st",
        commonPrefix: "status",
        items: [{ value: "status", label: "status", kind: "command" }],
      });
      await Promise.resolve();
    });
    await flushMicrotasks();

    expect(textarea.value).toBe("git st");
    expect(screen.queryByRole("listbox", { name: "Shell completions" })).toBeNull();

    // 2. Press Tab at (2, 2), then expand selection end to (2, 5) without changing text
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(onCompleteShell).toHaveBeenCalledTimes(2);

    textarea.setSelectionRange(2, 5);
    fireEvent.select(textarea);

    await act(async () => {
      pendingMulti.resolve({
        replaceStart: 0,
        replaceEnd: 3,
        prefix: "git",
        commonPrefix: "git",
        items: [
          { value: "git", label: "git", kind: "command" },
          { value: "gitk", label: "gitk", kind: "command" },
        ],
      });
      await Promise.resolve();
    });
    await flushMicrotasks();

    expect(textarea.value).toBe("git st");
    expect(screen.queryByRole("listbox", { name: "Shell completions" })).toBeNull();
  });

  it("drops stale Tab completion when the user submits via Enter before the RPC resolves", async () => {
    const pendingComp = createDeferred<ShellCompletionResult>();
    const onCompleteShell = vi.fn(() => pendingComp.promise);
    const onRunShellCommand = vi.fn().mockResolvedValue(true);

    const { container } = render(
      <ControlledComposer
        {...buildBaseProps({
          remoteContext: {
            nodeName: "Demo Desktop",
            agentId: "codex",
            onRunShellCommand,
            onCompleteShell,
          },
        })}
      />,
    );
    const textarea = container.querySelector("textarea")!;

    fireEvent.change(textarea, { target: { value: "!git st", selectionStart: 7 } });
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(onCompleteShell).toHaveBeenCalledTimes(1);

    // Submit immediately with Enter while Tab completion is still in flight
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onRunShellCommand).toHaveBeenCalledWith("git st", true);
    expect(textarea.value).toBe("");
    expect(screen.queryByText("! Shell")).toBeNull();

    // Late completion resolves -> must not inject old command into regular chat input or open popover
    await act(async () => {
      pendingComp.resolve({
        replaceStart: 4,
        replaceEnd: 6,
        prefix: "st",
        commonPrefix: "status",
        items: [{ value: "status", label: "status", kind: "command" }],
      });
      await Promise.resolve();
    });
    await flushMicrotasks();

    expect(textarea.value).toBe("");
    expect(screen.queryByText("! Shell")).toBeNull();
    expect(screen.queryByRole("listbox", { name: "Shell completions" })).toBeNull();
  });

  it("drops stale Tab completion when the user exits shell mode via Escape before the RPC resolves", async () => {
    const pendingComp = createDeferred<ShellCompletionResult>();
    const onCompleteShell = vi.fn(() => pendingComp.promise);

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

    fireEvent.change(textarea, { target: { value: "!git st", selectionStart: 7 } });
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(onCompleteShell).toHaveBeenCalledTimes(1);

    // Exit shell mode via Escape while Tab completion is still in flight
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByText("! Shell")).toBeNull();
    expect(textarea.value).toBe("git st");

    // Late completion resolves -> must not overwrite input or open completion popover
    await act(async () => {
      pendingComp.resolve({
        replaceStart: 4,
        replaceEnd: 6,
        prefix: "st",
        commonPrefix: "stat",
        items: [
          { value: "status", label: "status", kind: "command" },
          { value: "stat-check", label: "stat-check", kind: "command" },
        ],
      });
      await Promise.resolve();
    });
    await flushMicrotasks();

    expect(textarea.value).toBe("git st");
    expect(screen.queryByText("! Shell")).toBeNull();
    expect(screen.queryByRole("listbox", { name: "Shell completions" })).toBeNull();
  });
});
