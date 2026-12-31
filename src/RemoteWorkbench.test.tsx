import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import type { HubEnvelope } from "./core/api/types";

class MockBrowserWebSocket {
  static instances: MockBrowserWebSocket[] = [];
  readonly url: string;
  readyState = 0;
  sent: string[] = [];
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockBrowserWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.({} as CloseEvent);
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  emitFrame(env: Partial<HubEnvelope>): void {
    const full = {
      version: 1,
      id: env.id ?? `srv_${Date.now()}`,
      type: env.type ?? "ack",
      timestamp: env.timestamp ?? new Date().toISOString(),
      ...(env.nodeId ? { nodeId: env.nodeId } : {}),
      ...(env.correlationId ? { correlationId: env.correlationId } : {}),
      payload: env.payload ?? {},
    };
    this.onmessage?.({ data: JSON.stringify(full) } as MessageEvent);
  }

  parsedSent(): HubEnvelope[] {
    return this.sent.map((raw) => JSON.parse(raw) as HubEnvelope);
  }
}

describe("C2C Desktop WebSocket Remote Workbench", () => {
  beforeEach(() => {
    localStorage.clear();
    MockBrowserWebSocket.instances = [];
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-accent");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("degrades gracefully on a pure-C2C Hub (404 on cloud-sessions & profiles) and syncs nodes via WS without HTTP polling", async () => {
    let nodeFetchCount = 0;
    let ticketFetchCount = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const pathname = new URL(url, "http://localhost").pathname;
      const method = (init?.method ?? "GET").toUpperCase();

      if (pathname === "/v1/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "polyglot-server",
            version: "0.4.0-c2c",
            protocolVersion: 1,
            onlineNodes: 0,
            storageDriver: "file",
            vaultConfigured: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/me")) {
        return new Response(JSON.stringify({ ok: false, error: "Not Found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === "/v1/profiles" || pathname === "/v1/cloud-sessions") {
        return new Response(JSON.stringify({ ok: false, error: "Not Found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/nodes")) {
        nodeFetchCount += 1;
        return new Response(JSON.stringify({ ok: true, nodes: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/ws-ticket") && method === "POST") {
        ticketFetchCount += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            ticket: "pgtkt_pure_c2c",
            expiresAt: new Date(Date.now() + 30_000).toISOString(),
            ttlSeconds: 30,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: false, error: "Not Found" }), { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("WebSocket", MockBrowserWebSocket);

    const setIntervalSpy = vi.spyOn(window, "setInterval");

    localStorage.setItem(
      "polyglot_web_connection_v1",
      JSON.stringify({ hubUrl: "https://hub.example.com", token: "pgt_c2c", demoMode: false }),
    );

    const { container } = render(<App />);

    await waitFor(() => {
      expect(ticketFetchCount).toBe(1);
      expect(MockBrowserWebSocket.instances).toHaveLength(1);
    });

    expect(MockBrowserWebSocket.instances[0].url).toBe(
      "wss://hub.example.com/v1/ws?ticket=pgtkt_pure_c2c",
    );

    // Zero error banner despite 404 on /v1/cloud-sessions & /v1/profiles
    expect(container.querySelector(".error-callout")).toBeNull();
    expect(screen.getByText("Hub 已连接")).toBeInTheDocument();

    // Zero periodic HTTP polling interval registered by the app
    const appPollingIntervals = setIntervalSpy.mock.calls.filter(
      ([, ms]) => typeof ms === "number" && ms >= 1000,
    );
    expect(appPollingIntervals).toHaveLength(0);
    expect(nodeFetchCount).toBe(1);

    // Realtime WS open + node.presence + node.inventory push
    act(() => {
      MockBrowserWebSocket.instances[0].emitOpen();
      MockBrowserWebSocket.instances[0].emitFrame({
        type: "node.presence",
        payload: {
          nodes: [
            {
              nodeId: "studio-pc",
              name: "Studio Desktop",
              kind: "desktop",
              platform: "windows",
              online: true,
            },
          ],
        },
      });
      MockBrowserWebSocket.instances[0].emitFrame({
        type: "node.inventory",
        nodeId: "studio-pc",
        payload: {
          nodeId: "studio-pc",
          agents: [{ id: "codex", name: "Codex CLI", installed: true }],
          projects: [
            {
              id: "proj_1",
              displayName: "acme-app",
              rootPath: "/workspace/acme-app",
            },
          ],
          sessions: [
            {
              id: "sess_live_1",
              nodeId: "studio-pc",
              title: "Refactor auth middleware",
              agentId: "codex",
              status: "idle",
            },
          ],
        },
      });
    });

    expect((await screen.findAllByText("Studio Desktop")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("WS 实时")).toBeInTheDocument();
    expect(nodeFetchCount).toBe(1);
  });

  it("subscribes to a remote Desktop session, renders snapshot & deltas, sends prompt.send, cancels, and resolves approval.requested via approval.decide", async () => {
    const now = new Date().toISOString();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const pathname = new URL(url, "http://localhost").pathname;
      const method = (init?.method ?? "GET").toUpperCase();

      if (pathname === "/v1/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "polyglot-server",
            version: "0.4.0",
            protocolVersion: 1,
            onlineNodes: 1,
            storageDriver: "sqlite",
            vaultConfigured: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/me")) {
        return new Response(
          JSON.stringify({
            ok: true,
            vaultConfigured: true,
            device: { id: "dev_web", userId: "usr_1", name: "Browser Deck", role: "client", createdAt: now },
            user: {
              id: "usr_1",
              username: "operator",
              displayName: "Operator",
              roleId: "role_sa",
              createdAt: now,
              updatedAt: now,
            },
            role: {
              id: "role_sa",
              name: "Super Account",
              baseTier: "SA",
              isPreset: true,
              permissions: ["system:manage"],
              capabilityPolicy: {
                allowShell: true,
                allowFileWrite: true,
                allowNetwork: true,
                allowComputerUse: true,
                monthlyBudgetCents: 0,
              },
              createdAt: now,
              updatedAt: now,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/profiles")) {
        return new Response(JSON.stringify({ ok: true, profiles: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === "/v1/cloud-sessions") {
        return new Response(JSON.stringify({ ok: true, sessions: [], providers: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/nodes")) {
        return new Response(
          JSON.stringify({
            ok: true,
            nodes: [
              {
                nodeId: "node-desktop-1",
                name: "Workstation Alpha",
                kind: "desktop",
                platform: "linux",
                online: true,
                agents: [{ id: "codex", name: "Codex CLI", installed: true }],
                projects: [
                  {
                    id: "proj_alpha",
                    displayName: "polyglot-web",
                    rootPath: "/workspace/polyglot-web",
                  },
                ],
                sessions: [
                  {
                    id: "sess_desk_42",
                    nodeId: "node-desktop-1",
                    title: "Fix WebSocket reconnect",
                    agentId: "codex",
                    status: "idle",
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/ws-ticket") && method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            ticket: "pgtkt_workbench",
            expiresAt: new Date(Date.now() + 30_000).toISOString(),
            ttlSeconds: 30,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: false, error: "Not Found" }), { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("WebSocket", MockBrowserWebSocket);

    localStorage.setItem(
      "polyglot_web_connection_v1",
      JSON.stringify({ hubUrl: "http://localhost:8787", token: "pgt_live", demoMode: false }),
    );

    render(<App />);

    await waitFor(() => {
      expect(MockBrowserWebSocket.instances).toHaveLength(1);
    });
    const ws = MockBrowserWebSocket.instances[0];
    act(() => {
      ws.emitOpen();
    });

    // Click online Desktop node to expand remote sessions
    const nodeButton = await screen.findByRole("button", {
      name: /^Workstation Alpha/,
    });
    fireEvent.click(nodeButton);

    const sessionButton = await screen.findByRole("button", { name: /Fix WebSocket reconnect/ });
    fireEvent.click(sessionButton);

    // Verify session.subscribe was sent over WS
    const subFrame = ws.parsedSent().find((f) => f.type === "session.subscribe");
    expect(subFrame).toBeDefined();
    expect(subFrame?.nodeId).toBe("node-desktop-1");
    expect(subFrame?.payload).toMatchObject({
      sessionId: "sess_desk_42",
    });

    // Hub delivers session.snapshot with thought, tool_call, local_shell, and assistant_message
    act(() => {
      ws.emitFrame({
        type: "session.snapshot",
        nodeId: "node-desktop-1",
        correlationId: subFrame!.id,
        payload: {
          header: {
            id: "sess_desk_42",
            nodeId: "node-desktop-1",
            title: "Fix WebSocket reconnect",
            workspacePath: "/workspace/polyglot-web",
            agentId: "codex",
            status: "idle",
          },
          seq: 2,
          totalEntryCount: 5,
          hasMoreBefore: false,
          nextBeforeCursor: null,
          pendingApprovalIds: [],
          entries: [
            {
              type: "user_prompt",
              id: "e_u1",
              seq: 1,
              timestamp: now,
              text: "Inspect hubSocket.ts reconnect timer",
              textSlice: { offsetBytes: 0, lengthBytes: 36, totalBytes: 36, isComplete: true },
            },
            {
              type: "thought",
              id: "e_th1",
              seq: 2,
              timestamp: now,
              startedAt: now,
              completedAt: now,
              durationMs: 1200,
              details: [{ kind: "thought", byteSize: 40, count: 1 }],
              detailTag: "done:e_th1",
            },
            {
              type: "tool_call",
              id: "e_tc1",
              seq: 3,
              timestamp: now,
              toolCallId: "tc_1",
              title: "Read src/api/hubSocket.ts",
              kind: "read",
              status: "completed",
              durationMs: 25,
              changedFiles: [],
              details: [{ kind: "tool_output", byteSize: 128, count: 1 }],
              detailTag: "done:e_tc1",
            },
            {
              type: "local_shell",
              id: "e_sh1",
              seq: 4,
              timestamp: now,
              command: "npm test",
              workingDirectory: "/workspace/polyglot-web",
              exitCode: 0,
              isRunning: false,
              durationMs: 900,
              sharedWithAgent: true,
              contextDelivered: true,
              details: [{ kind: "shell_stdout", byteSize: 15, count: 1 }],
              detailTag: "done:e_sh1",
            },
            {
              type: "assistant_message",
              id: "e_a1",
              seq: 5,
              timestamp: now,
              text: "Backoff is configured cleanly.",
              textSlice: { offsetBytes: 0, lengthBytes: 30, totalBytes: 30, isComplete: true },
              isStreaming: false,
            },
          ],
        },
      });
    });

    expect(await screen.findByText("Inspect hubSocket.ts reconnect timer")).toBeInTheDocument();
    expect(screen.getByText("Read src/api/hubSocket.ts")).toBeInTheDocument();
    expect(screen.getByText("$ npm test")).toBeInTheDocument();
    expect(screen.getByText("Backoff is configured cleanly.")).toBeInTheDocument();

    // Send a prompt via Composer -> verifies prompt.send frame
    const composer = screen.getByPlaceholderText(/Workstation Alpha/);
    fireEvent.change(composer, { target: { value: "Run git status now" } });
    fireEvent.keyDown(composer, { key: "Enter", code: "Enter" });

    const promptFrame = ws.parsedSent().find((f) => f.type === "prompt.send");
    expect(promptFrame).toBeDefined();
    expect(promptFrame?.payload).toMatchObject({
      nodeId: "node-desktop-1",
      sessionId: "sess_desk_42",
      prompt: "Run git status now",
      senderDeviceName: "Browser Deck",
    });
    expect(typeof promptFrame?.payload.clientMessageId).toBe("string");

    // Hub pushes session.delta streaming a new assistant reply + status running
    act(() => {
      ws.emitFrame({
        type: "session.delta",
        nodeId: "node-desktop-1",
        payload: {
          nodeId: "node-desktop-1",
          sessionId: "sess_desk_42",
          seq: 3,
          ops: [
            { op: "status_update", status: "running", activityState: "talking" },
            {
              op: "entry_append",
              entry: {
                type: "assistant_message",
                id: "e_a2",
                seq: 6,
                timestamp: now,
                text: "Checking ",
                textSlice: { offsetBytes: 0, lengthBytes: 9, totalBytes: 9, isComplete: true },
                isStreaming: true,
              },
            },
          ],
        },
      });
      ws.emitFrame({
        type: "session.delta",
        nodeId: "node-desktop-1",
        payload: {
          nodeId: "node-desktop-1",
          sessionId: "sess_desk_42",
          seq: 4,
          ops: [
            {
              op: "text_append",
              entryId: "e_a2",
              field: "text",
              delta: "repository status...",
            },
          ],
        },
      });
    });

    expect(await screen.findByText("Checking repository status...")).toBeInTheDocument();

    // Stop button sends prompt.cancel while running
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    const cancelFrame = ws.parsedSent().find((f) => f.type === "prompt.cancel");
    expect(cancelFrame).toBeDefined();
    expect(cancelFrame?.payload).toEqual({
      nodeId: "node-desktop-1",
      sessionId: "sess_desk_42",
    });

    // Hub pushes approval.requested -> renders interactive card -> click Allow Once -> sends approval.decide
    act(() => {
      ws.emitFrame({
        type: "approval.requested",
        nodeId: "node-desktop-1",
        payload: {
          approvalId: "appr_77",
          nodeId: "node-desktop-1",
          sessionId: "sess_desk_42",
          kind: "permission",
          receivedAt: now,
          permission: {
            toolCallId: "tc_shell_77",
            toolName: "run_shell",
            title: "Execute git status",
            commandPreview: "git status -sb",
            changedFiles: [],
            details: [],
            inlineDetail: [],
            hasMoreDetail: false,
            nextDetailCursor: null,
            totalDetailBytes: 0,
            options: [
              { optionId: "allow_once", name: "Allow Once", kind: "allow_once" },
              { optionId: "reject_once", name: "Reject", kind: "reject_once" },
            ],
          },
        },
      });
    });

    expect(await screen.findByText("Execute git status")).toBeInTheDocument();
    expect(screen.getByText("git status -sb")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Allow Once" }));

    const decideFrame = ws.parsedSent().find((f) => f.type === "approval.decide");
    expect(decideFrame).toBeDefined();
    expect(decideFrame?.payload).toEqual({
      approvalId: "appr_77",
      nodeId: "node-desktop-1",
      sessionId: "sess_desk_42",
      outcome: {
        kind: "permission_selected",
        optionId: "allow_once",
      },
    });

    // Hub broadcasts approval.resolved -> card disappears
    act(() => {
      ws.emitFrame({
        type: "approval.resolved",
        nodeId: "node-desktop-1",
        payload: {
          approvalId: "appr_77",
          nodeId: "node-desktop-1",
          sessionId: "sess_desk_42",
          outcome: { kind: "permission_selected", optionId: "allow_once" },
        },
      });
    });

    await waitFor(() => {
      expect(screen.queryByText("Execute git status")).not.toBeInTheDocument();
    });

    // If Hub responds with approval_already_resolved, button unlocks and triggers fresh snapshot resync (no fromSeq)
    act(() => {
      ws.emitFrame({
        type: "approval.requested",
        nodeId: "node-desktop-1",
        payload: {
          approvalId: "appr_stale_88",
          nodeId: "node-desktop-1",
          sessionId: "sess_desk_42",
          kind: "permission",
          receivedAt: now,
          permission: {
            toolCallId: "tc_shell_88",
            toolName: "run_shell",
            title: "Execute git push",
            commandPreview: "git push origin main",
            changedFiles: [],
            details: [],
            inlineDetail: [],
            hasMoreDetail: false,
            nextDetailCursor: null,
            totalDetailBytes: 0,
            options: [
              { optionId: "allow_once", name: "Allow Push", kind: "allow_once" },
            ],
          },
        },
      });
    });

    const allowPushBtn = await screen.findByRole("button", { name: "Allow Push" });
    fireEvent.click(allowPushBtn);
    expect(allowPushBtn).toBeDisabled();

    const subCountBeforeErr = ws
      .parsedSent()
      .filter((f) => f.type === "session.subscribe").length;

    act(() => {
      ws.emitFrame({
        type: "error",
        payload: {
          code: "approval_already_resolved",
          message: 'approval "appr_stale_88" is already resolved or unknown',
        },
      });
    });

    await waitFor(() => {
      expect(allowPushBtn).not.toBeDisabled();
    });

    const subFramesAfterErr = ws
      .parsedSent()
      .filter((f) => f.type === "session.subscribe");
    expect(subFramesAfterErr.length).toBeGreaterThan(subCountBeforeErr);
    const resyncFrame = subFramesAfterErr[subFramesAfterErr.length - 1];
    expect(resyncFrame?.nodeId).toBe("node-desktop-1");
    expect(resyncFrame?.payload).toMatchObject({
      sessionId: "sess_desk_42",
    });
    expect(resyncFrame?.payload).not.toHaveProperty("fromSeq");

    // Authoritative empty pendingApprovalIds snapshot clears the stale card
    act(() => {
      ws.emitFrame({
        type: "session.snapshot",
        nodeId: "node-desktop-1",
        correlationId: resyncFrame!.id,
        payload: {
          header: {
            id: "sess_desk_42",
            nodeId: "node-desktop-1",
            title: "Refactor auth middleware",
            status: "idle",
          },
          seq: 13,
          entries: [],
          totalEntryCount: 0,
          hasMoreBefore: false,
          nextBeforeCursor: null,
          pendingApprovalIds: [],
        },
      });
    });

    await waitFor(() => {
      expect(screen.queryByText("Execute git push")).not.toBeInTheDocument();
    });

    // Click '+' on the node -> enters Hero remote draft directly (no empty-session modal)
    const addBtn = screen.getByRole("button", {
      name: /在此节点新建远程会话 \(Workstation Alpha\)/,
    });
    fireEvent.click(addBtn);

    expect(document.querySelector(".empty-state.remote-uplink-mode")).not.toBeNull();
    expect(screen.queryByPlaceholderText(/会话标题/)).toBeNull();

    // Sending the first prompt on Hero creates the remote session and immediately dispatches prompt.send
    const heroComposer = screen.getByPlaceholderText(/向桌面节点 Workstation Alpha 发送指令/);
    fireEvent.change(heroComposer, { target: { value: "Audit WS auth" } });
    fireEvent.keyDown(heroComposer, { key: "Enter", code: "Enter" });

    const createFrame = ws.parsedSent().find((f) => f.type === "session.create");
    expect(createFrame).toBeDefined();
    expect(createFrame?.payload).toMatchObject({
      nodeId: "node-desktop-1",
      projectId: "proj_alpha",
      workspacePath: "/workspace/polyglot-web",
      agentId: "codex",
      select: false,
    });
    // Hero prompt launch omits `title` on session.create so host/agent auto-title is not locked as customTitle.
    expect(createFrame?.payload?.title).toBeUndefined();

    // Node replies with correlated ack returning the newly created session
    act(() => {
      ws.emitFrame({
        type: "ack",
        nodeId: "node-desktop-1",
        correlationId: createFrame!.id,
        payload: {
          ok: true,
          session: {
            id: "sess_desk_new",
            nodeId: "node-desktop-1",
            title: "Audit WS auth",
            workspacePath: "/workspace/polyglot-web",
            agentId: "codex",
            status: "idle",
          },
        },
      });
    });

    await waitFor(() => {
      const subNew = ws
        .parsedSent()
        .find(
          (f) =>
            f.type === "session.subscribe" && f.payload.sessionId === "sess_desk_new",
        );
      expect(subNew).toBeDefined();
      const firstPrompt = ws
        .parsedSent()
        .find(
          (f) =>
            f.type === "prompt.send" &&
            f.payload.sessionId === "sess_desk_new" &&
            f.payload.prompt === "Audit WS auth",
        );
      expect(firstPrompt).toBeDefined();
    });
  });

  it("lets Demo Mode users expand Home Desktop (C2C), preview a remote session, resolve approval, and send a remote prompt", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /本地预览模式/ }));

    // Expand demo Home Desktop (C2C) node and select project-grouped session
    fireEvent.click(screen.getByRole("button", { name: /^Home Desktop \(C2C\)/ }));
    fireEvent.click(screen.getByRole("button", { name: /Verify Hub WS ticket auth/ }));

    // Simulated snapshot & approval card render immediately
    expect(
      await screen.findByText(/Run Hub WebSocket ticket unit tests/),
    ).toBeInTheDocument();
    expect(screen.getByText("Run git status & diff summary")).toBeInTheDocument();

    // Verify Fast mode is folded inside Reasoning Effort popover (never a bare "Off" pill on toolbar)
    expect(screen.queryByRole("combobox", { name: /Fast mode/i })).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "推理强度" }));
    expect(screen.getByText("Fast mode")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Verify Collaboration is folded inside Mode popover (never a bare "Default" pill on toolbar)
    expect(screen.queryByRole("combobox", { name: /Collaboration/i })).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "权限模式" }));
    expect(screen.getByText("Collaboration")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Verify Sidebar drag-to-resize separator is mounted
    expect(screen.getByRole("separator", { name: "Resize sidebar" })).toBeInTheDocument();

    // Resolve demo approval card
    fireEvent.click(screen.getByRole("button", { name: "Allow Once" }));
    await waitFor(() => {
      expect(screen.queryByText("Run git status & diff summary")).not.toBeInTheDocument();
    });

    // Send a prompt to the demo C2C remote session
    const composer = screen.getByPlaceholderText(/Home Desktop \(C2C\)/);
    fireEvent.change(composer, { target: { value: "Verify C2C delta stream" } });
    fireEvent.keyDown(composer, { key: "Enter", code: "Enter" });

    expect(await screen.findByText("Verify C2C delta stream")).toBeInTheDocument();
    await waitFor(
      () => {
        expect(screen.getByText(/session\.delta/)).toBeInTheDocument();
      },
      { timeout: 3000 },
    );
  });

  it("syncs coalesced title_update + config_options_replace, switches reasoning effort & agent handoff, and previews remote files via node.file.read", async () => {
    const now = new Date().toISOString();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const pathname = new URL(url, "http://localhost").pathname;
      const method = (init?.method ?? "GET").toUpperCase();
      if (pathname === "/v1/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "polyglot-server",
            version: "0.5.0",
            protocolVersion: 1,
            onlineNodes: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (pathname === "/v1/me" || pathname === "/v1/profiles" || pathname === "/v1/cloud-sessions") {
        return new Response(JSON.stringify({ ok: false, error: "Not Found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/nodes")) {
        return new Response(
          JSON.stringify({
            ok: true,
            nodes: [
              {
                nodeId: "node-parity",
                name: "Parity Desktop",
                kind: "desktop",
                platform: "windows",
                online: true,
                agents: [
                  { id: "codex", name: "Codex CLI", installed: true },
                  { id: "agy", name: "Antigravity", installed: true },
                ],
                sessions: [
                  {
                    id: "sess_new_1",
                    nodeId: "node-parity",
                    title: "New Session",
                    workspacePath: "/workspace/polyglot",
                    agentId: "codex",
                    status: "idle",
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/ws-ticket") && method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            ticket: "pgtkt_parity",
            expiresAt: new Date(Date.now() + 30_000).toISOString(),
            ttlSeconds: 30,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("WebSocket", MockBrowserWebSocket);
    localStorage.setItem(
      "polyglot_web_connection_v1",
      JSON.stringify({ hubUrl: "http://localhost:8787", token: "pgt_parity", demoMode: false }),
    );

    render(<App />);
    await waitFor(() => expect(MockBrowserWebSocket.instances).toHaveLength(1));
    const ws = MockBrowserWebSocket.instances[0];
    act(() => ws.emitOpen());

    fireEvent.click(await screen.findByRole("button", { name: /^Parity Desktop/ }));
    fireEvent.click(await screen.findByRole("button", { name: /New Session/ }));

    // Snapshot delivers initial tool_call with clickable location + configOptions
    act(() => {
      ws.emitFrame({
        type: "session.snapshot",
        nodeId: "node-parity",
        payload: {
          header: {
            id: "sess_new_1",
            nodeId: "node-parity",
            title: "New Session",
            workspacePath: "/workspace/polyglot",
            agentId: "codex",
            status: "idle",
          },
          seq: 1,
          totalEntryCount: 1,
          hasMoreBefore: false,
          nextBeforeCursor: null,
          pendingApprovalIds: [],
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
              id: "reasoning_effort",
              name: "Reasoning Effort",
              category: "thought_level",
              currentValue: "medium",
              options: [
                { value: "low", name: "Low" },
                { value: "medium", name: "Medium" },
                { value: "high", name: "High" },
              ],
            },
            {
              // Duplicate thought alias must be deduplicated cleanly (never renders two Effort triggers)
              id: "thought_level",
              name: "Thought Level",
              category: "thought_level",
              currentValue: "medium",
              options: [
                { value: "low", name: "Low" },
                { value: "high", name: "High" },
              ],
            },
            {
              id: "speed",
              name: "Fast mode",
              category: "speed",
              currentValue: "off",
              options: [
                { value: "off", name: "Off" },
                { value: "fast", name: "Fast" },
              ],
            },
          ],
          entries: [
            {
              type: "tool_call",
              id: "tc_preview_1",
              seq: 1,
              timestamp: now,
              toolCallId: "call_1",
              title: "Inspect hub.go",
              kind: "read",
              status: "completed",
              durationMs: 15,
              changedFiles: [
                { path: "internal/hub/hub.go", addedLines: 2, removedLines: 0, isDeleted: false },
              ],
              details: [{ kind: "tool_output", byteSize: 64, count: 1 }],
              detailTag: "done:tc_preview_1",
            },
          ],
        },
      });
    });

    // 1. Coalesced delta with status_update FIRST and title_update SECOND updates
    //    BOTH the topbar and the sidebar session label (no dropped title_update!).
    act(() => {
      ws.emitFrame({
        type: "session.delta",
        nodeId: "node-parity",
        payload: {
          nodeId: "node-parity",
          sessionId: "sess_new_1",
          seq: 2,
          ops: [
            { op: "status_update", status: "idle", activityState: "idle" },
            { op: "title_update", title: "Live Synced Aerospace Title" },
          ],
        },
      });
    });

    const titleMatches = await screen.findAllByText("Live Synced Aerospace Title");
    expect(titleMatches.length).toBeGreaterThanOrEqual(2);

    // 2. Switch Reasoning Effort via AerospaceSelect -> sends session.config.set
    const effortCombo = screen.getByRole("combobox", { name: "推理强度" });
    fireEvent.click(effortCombo);
    fireEvent.click(screen.getByRole("option", { name: "High" }));

    const cfgFrame = ws.parsedSent().find((f) => f.type === "session.config.set");
    expect(cfgFrame?.payload).toMatchObject({
      nodeId: "node-parity",
      sessionId: "sess_new_1",
      configId: "reasoning_effort",
      value: "high",
    });
    act(() => {
      ws.emitFrame({
        type: "ack",
        nodeId: "node-parity",
        correlationId: cfgFrame!.id,
        payload: { ok: true },
      });
    });

    // 3. Switch Agent mid-thread -> sends session.switch_provider
    const agentCombo = screen.getByRole("combobox", { name: "接力 Agent" });
    fireEvent.click(agentCombo);
    fireEvent.click(screen.getByRole("option", { name: /Antigravity/ }));

    const switchFrame = ws.parsedSent().find((f) => f.type === "session.switch_provider");
    expect(switchFrame?.payload).toMatchObject({
      nodeId: "node-parity",
      sessionId: "sess_new_1",
      targetAgentId: "agy",
    });
    act(() => {
      ws.emitFrame({
        type: "ack",
        nodeId: "node-parity",
        correlationId: switchFrame!.id,
        payload: {
          ok: true,
          session: {
            id: "sess_new_1",
            nodeId: "node-parity",
            title: "Live Synced Aerospace Title",
            agentId: "agy",
            status: "idle",
          },
        },
      });
      ws.emitFrame({
        type: "session.delta",
        nodeId: "node-parity",
        payload: {
          nodeId: "node-parity",
          sessionId: "sess_new_1",
          seq: 3,
          ops: [
            {
              op: "entry_append",
              entry: {
                type: "provider_handoff",
                id: "ho_1",
                seq: 2,
                timestamp: now,
                fromAgentId: "codex",
                toAgentId: "agy",
                toAgentName: "Antigravity",
              },
            },
          ],
        },
      });
    });

    expect(await screen.findByText(/codex → Antigravity/)).toBeInTheDocument();

    // 4. Click file location chip -> sends node.file.read and renders FilePreviewDrawer
    fireEvent.click(screen.getByRole("button", { name: /internal\/hub\/hub\.go/ }));
    const fileFrame = ws.parsedSent().find((f) => f.type === "node.file.read");
    expect(fileFrame?.payload).toMatchObject({
      nodeId: "node-parity",
      path: "internal/hub/hub.go",
      workspacePath: "/workspace/polyglot",
    });
    act(() => {
      ws.emitFrame({
        type: "ack",
        nodeId: "node-parity",
        correlationId: fileFrame!.id,
        payload: {
          ok: true,
          file: {
            path: "internal/hub/hub.go",
            resolvedPath: "/workspace/polyglot/internal/hub/hub.go",
            exists: true,
            isBinary: false,
            mimeType: "text/x-go",
            byteSize: 64,
            text: "package hub\nfunc SwitchProvider() {}",
          },
        },
      });
    });

    expect(await screen.findByText("func SwitchProvider() {}")).toBeInTheDocument();
  });

  it("allows collapsing sidebar project folders and nodes even when a child session is active, and supports first-class Deep Space remote launch on Hero", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /本地预览模式/ }));

    // 1. Hero screen first-class remote C2C strip switches target to Deep Space Cyan
    const heroRemoteTab = screen.getByRole("tab", { name: /Home Desktop \(C2C\)/i });
    fireEvent.click(heroRemoteTab);
    expect(heroRemoteTab).toHaveAttribute("aria-selected", "true");
    expect(document.querySelector(".empty-state.remote-uplink-mode")).not.toBeNull();

    // Return to Cloud target on Hero
    const heroCloudTab = screen.getByRole("tab", { name: /云端直连|Cloud Direct/i });
    fireEvent.click(heroCloudTab);
    expect(heroCloudTab).toHaveAttribute("aria-selected", "true");
    expect(document.querySelector(".empty-state.remote-uplink-mode")).toBeNull();

    // 2. Expand Demo Desktop node and select active remote session inside project folder
    const nodeBtn = screen.getByRole("button", { name: /^Home Desktop \(C2C\)/ });
    fireEvent.click(nodeBtn);
    const sessionBtn = screen.getByRole("button", { name: /Verify Hub WS ticket auth/ });
    fireEvent.click(sessionBtn);

    expect(
      await screen.findByText(/Run Hub WebSocket ticket unit tests/),
    ).toBeInTheDocument();

    // 3. Click the project folder header while its child session is active -> MUST collapse!
    const projectBtn = screen.getByRole("button", { name: /^polyglot-server/ });
    expect(projectBtn).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(projectBtn);
    expect(projectBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /Verify Hub WS ticket auth/ })).toBeNull();

    // Re-expand project folder
    fireEvent.click(projectBtn);
    expect(projectBtn).toHaveAttribute("aria-expanded", "true");

    // 4. Click the node header while its child session is active -> MUST collapse!
    expect(nodeBtn).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(nodeBtn);
    expect(nodeBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^polyglot-server/ })).toBeNull();
  });

  it("advertises real remote model, per-model reasoning effort, and mode controls in Hero and forwards them on session.create", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const pathname = new URL(url, "http://localhost").pathname;
      const method = (init?.method ?? "GET").toUpperCase();
      if (pathname === "/v1/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "polyglot-server",
            version: "0.4.0",
            protocolVersion: 1,
            onlineNodes: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/nodes")) {
        return new Response(JSON.stringify({ ok: true, nodes: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/ws-ticket") && method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            ticket: "pgtkt_hero_caps",
            expiresAt: new Date(Date.now() + 30_000).toISOString(),
            ttlSeconds: 30,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: false, error: "Not Found" }), { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("WebSocket", MockBrowserWebSocket);

    localStorage.setItem(
      "polyglot_web_connection_v1",
      JSON.stringify({ hubUrl: "https://hub.example.com", token: "pgt_caps", demoMode: false }),
    );

    render(<App />);
    await waitFor(() => {
      expect(MockBrowserWebSocket.instances).toHaveLength(1);
    });
    const ws = MockBrowserWebSocket.instances[0];

    act(() => {
      ws.emitOpen();
      ws.emitFrame({
        type: "node.presence",
        payload: {
          nodes: [{ nodeId: "mac-mini", name: "Mac mini", kind: "desktop", online: true }],
        },
      });
      ws.emitFrame({
        type: "node.inventory",
        nodeId: "mac-mini",
        payload: {
          nodeId: "mac-mini",
          projects: [
            { id: "proj_pg", displayName: "polyglot", rootPath: "/Users/dev/polyglot" },
          ],
          agents: [
            {
              id: "agy",
              name: "Antigravity",
              installed: true,
              tierLabel: "Google AI Ultra",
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
                  id: "mode",
                  name: "Mode",
                  category: "mode",
                  currentValue: "default",
                  options: [
                    { value: "default", name: "Ask before edits" },
                    { value: "auto_edit", name: "Accept edits" },
                  ],
                },
              ],
              modelConfigOptions: {
                "gemini-4-hydrogen": [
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
                ],
                "gemini-4-neon": [],
              },
            },
          ],
          sessions: [],
        },
      });
    });

    // Select Mac mini on Hero target strip
    const macTab = await screen.findByRole("tab", { name: /Mac mini/i });
    fireEvent.click(macTab);

    // Hero agent selector uses "Agent 引擎" (NOT "接力 Agent") and renders real model/effort/mode slots
    expect(screen.getByRole("combobox", { name: "Agent 引擎" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "接力 Agent" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "模型" })).toHaveTextContent("Gemini 4 Hydrogen");
    expect(screen.getByRole("combobox", { name: "推理强度" })).toHaveTextContent("Medium");
    expect(screen.getByRole("combobox", { name: "权限模式" })).toHaveTextContent("Ask before edits");

    // Switching to gemini-4-neon (empty modelConfigOptions) cleanly hides the reasoning effort pill
    fireEvent.click(screen.getByRole("combobox", { name: "模型" }));
    fireEvent.click(screen.getByRole("option", { name: /Gemini 4 Neon/ }));
    expect(screen.queryByRole("combobox", { name: "推理强度" })).toBeNull();

    // Switching back to gemini-4-hydrogen restores reasoning effort; pick High + Bypass Permissions
    fireEvent.click(screen.getByRole("combobox", { name: "模型" }));
    fireEvent.click(screen.getByRole("option", { name: /Gemini 4 Hydrogen/ }));
    fireEvent.click(screen.getByRole("combobox", { name: "推理强度" }));
    fireEvent.click(screen.getByRole("option", { name: /High/ }));
    fireEvent.click(screen.getByRole("combobox", { name: "权限模式" }));
    fireEvent.click(screen.getByRole("option", { name: /跳过权限审批/ }));

    // Submit first prompt -> session.create must carry modelId, thoughtLevel, modeId
    const heroTextarea = screen.getByPlaceholderText(/向桌面节点 Mac mini 发送指令/);
    fireEvent.change(heroTextarea, { target: { value: "Verify remote capabilities" } });
    fireEvent.keyDown(heroTextarea, { key: "Enter", code: "Enter" });

    const createFrame = ws.parsedSent().find((f) => f.type === "session.create");
    expect(createFrame).toBeDefined();
    expect(createFrame?.payload).toMatchObject({
      nodeId: "mac-mini",
      agentId: "agy",
      modelId: "gemini-4-hydrogen",
      thoughtLevel: "high",
      modeId: "bypass-permissions",
    });
  });

  it("wires ADR 0007 v2 converged merge group, auto-hidden strip, read-only landed archive, Turn Graph breaks, Fork Context Strip, Broadcast slot persistence, and 2-mode Settings in Demo Mode", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /本地预览模式/ }));

    fireEvent.click(screen.getByRole("button", { name: /^Home Desktop \(C2C\)/ }));
    fireEvent.click(screen.getByRole("button", { name: /Verify Hub WS ticket auth/ }));

    // 1. #1 & #4: Turn 1 landed siblings render ONE converged MainlineMergeGroupCard and auto-hide strip at demo_u1!
    expect(await screen.findByTestId("merge-group-demo-mg-1")).toBeInTheDocument();
    expect(screen.queryByTestId("anchor-branches-strip-demo_u1")).toBeNull();
    expect(screen.getByTestId("branch-provenance-demo-br-codex")).toBeInTheDocument();

    // Turn 2 active branch strip renders with real TraceCluster + polyglot_branch_peek jump
    expect(screen.getByTestId("anchor-branches-strip-demo_u2")).toBeInTheDocument();
    expect(screen.getByTestId("branch-card-demo-br-agy")).toBeInTheDocument();
    expect(screen.getByTestId("branch-mcp-jump-demo_br_agy_peek")).toBeInTheDocument();

    // 2. #2: Clicking provenance link opens BranchInspectorDrawer in read-only archive mode
    fireEvent.click(screen.getByTestId("branch-provenance-demo-br-codex"));
    expect(await screen.findByTestId("tg-branch-checkout")).toBeInTheDocument();
    expect(screen.getByTestId("branch-readonly-archive-bar")).toBeInTheDocument();
    expect(screen.queryByLabelText("侧分支追问输入框")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("tg-branch-checkout")).not.toBeInTheDocument();
    });

    // 3. #1 & #8 & #11: Clicking Topbar active branches pill opens Turn Graph with converged merge node & filtered break pill
    fireEvent.click(screen.getByTestId("topbar-active-branches-pill"));
    expect(await screen.findByTestId("turn-graph-d3")).toBeInTheDocument();
    expect(screen.getByTestId("tg-row-merge:demo-mg-1")).toBeInTheDocument();
    expect(screen.getByTestId("tg-row-branch:demo-br-agy")).toBeInTheDocument();

    // 4. #10: Clicking Fork on a mainline turn opens the unified Fork Context Strip in the main Composer
    const forkButtons = screen.getAllByTitle("从此轮分叉出侧分支");
    fireEvent.click(forkButtons[0]);
    expect(screen.getByTestId("composer-fork-strip")).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("退出分叉 (Esc)"));
    expect(screen.queryByTestId("composer-fork-strip")).toBeNull();

    // 5. #3, #5a, #5b, #9: Composer Multi-Model Broadcast filters out uninstalled Grok, persists slots, and is always one-shot (no sticky toggle)
    fireEvent.click(screen.getByTestId("composer-broadcast-toggle"));
    expect(screen.getByTestId("composer-broadcast-strip")).toBeInTheDocument();
    expect(screen.queryByTestId("composer-broadcast-oneround")).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "选择 Agent #1" }));
    expect(screen.queryByRole("option", { name: /Grok CLI/i })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });

    fireEvent.click(screen.getByTestId("broadcast-add-slot"));

    const textarea = screen.getByPlaceholderText(/并行派发指令/);
    fireEvent.change(textarea, { target: { value: "Compare retry backoff policies" } });
    fireEvent.keyDown(textarea, { key: "Enter", code: "Enter" });

    // Auto-exits broadcast mode after 1 round, and both Transcript & Turn Graph render the broadcast turn!
    await waitFor(() => {
      expect(screen.queryByTestId("composer-broadcast-strip")).not.toBeInTheDocument();
    });
    expect(
      (await screen.findAllByText("Compare retry backoff policies")).length,
    ).toBeGreaterThanOrEqual(2);

    // 6. #9: Settings -> Branching & Dispatch renders 2 clean modes and persists returnPolicy + savedBroadcastTargets
    fireEvent.click(screen.getByRole("button", { name: /偏好设置/ }));
    expect(await screen.findByTestId("settings-branching-card")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Agent 自主合入" })).toBeNull();
    expect(screen.queryByText("允许 Agent 自主分叉与合入")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "开独立分支" }));

    const saved = JSON.parse(localStorage.getItem("polyglot_web_prefs_v1") || "{}") as Record<
      string,
      unknown
    >;
    expect(saved.defaultBranchReturnPolicy).toBe("manual");
    expect("agentAutonomousBranchingEnabled" in saved).toBe(false);
    expect("defaultSingleRoundDispatch" in saved).toBe(false);
    expect(Array.isArray(saved.savedBroadcastTargets)).toBe(true);
    expect((saved.savedBroadcastTargets as unknown[]).length).toBeGreaterThanOrEqual(3);
  });

  it("renders persisted child_completion capsules, strictly dedupes transient orchestration.child_completed pushes, and navigates to the child session on click", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const pathname = new URL(url, "http://localhost").pathname;
      const method = (init?.method ?? "GET").toUpperCase();
      if (pathname === "/v1/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "polyglot-server",
            version: "0.4.0",
            protocolVersion: 1,
            onlineNodes: 2,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (pathname === "/v1/me") {
        return new Response(
          JSON.stringify({
            ok: true,
            device: { id: "dev_web", name: "Web", role: "member", createdAt: "" },
            user: { id: "u_1", username: "dev", displayName: "Dev", roleId: "r_1", createdAt: "", updatedAt: "" },
            role: { id: "r_1", name: "Member", baseTier: "M", isPreset: true, permissions: [], capabilityPolicy: { allowShell: true, allowFileWrite: true, allowNetwork: true, allowComputerUse: false, monthlyBudgetCents: 0 }, createdAt: "", updatedAt: "" },
            vaultConfigured: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (pathname === "/v1/profiles") {
        return new Response(JSON.stringify({ ok: true, profiles: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === "/v1/cloud-sessions") {
        return new Response(
          JSON.stringify({ ok: true, sessions: [], providers: [], totalCount: 0, hasMore: false, nextOffset: 0 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (pathname === "/v1/nodes") {
        return new Response(
          JSON.stringify({
            ok: true,
            nodes: [
              {
                nodeId: "node-parent",
                name: "Primary Desktop",
                online: true,
                agents: [{ id: "agy", name: "Antigravity", installed: true }],
                sessions: [
                  {
                    id: "sess-parent",
                    nodeId: "node-parent",
                    title: "Coordinator Session",
                    agentId: "agy",
                    status: "idle",
                  },
                ],
              },
              {
                nodeId: "node-worker-2",
                name: "Worker Rig 2",
                online: true,
                agents: [{ id: "agy", name: "Antigravity", installed: true }],
                sessions: [
                  {
                    id: "sess-child-99",
                    nodeId: "node-worker-2",
                    title: "Integration Audit Worker",
                    agentId: "agy",
                    status: "idle",
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (pathname === "/v1/ws-ticket" && method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            ticket: "pgtkt_child_nav",
            expiresAt: new Date(Date.now() + 30_000).toISOString(),
            ttlSeconds: 30,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("WebSocket", MockBrowserWebSocket);
    localStorage.setItem(
      "polyglot_web_connection_v1",
      JSON.stringify({ hubUrl: "http://localhost:8787", token: "pgt_test", demoMode: false }),
    );

    render(<App />);
    await waitFor(() => expect(MockBrowserWebSocket.instances).toHaveLength(1));
    const ws = MockBrowserWebSocket.instances[0];
    act(() => ws.emitOpen());

    const parentNodeBtn = await screen.findByRole("button", { name: /^Primary Desktop/ });
    fireEvent.click(parentNodeBtn);
    const parentSessBtn = await screen.findByRole("button", { name: /Coordinator Session/ });
    fireEvent.click(parentSessBtn);

    act(() => {
      ws.emitFrame({
        type: "session.snapshot",
        nodeId: "node-parent",
        payload: {
          header: {
            id: "sess-parent",
            nodeId: "node-parent",
            title: "Coordinator Session",
            agentId: "agy",
            status: "running",
          },
          seq: 10,
          totalEntryCount: 1,
          hasMoreBefore: false,
          nextBeforeCursor: null,
          pendingApprovalIds: [],
          entries: [
            {
              type: "user_prompt",
              id: "u-1",
              seq: 1,
              timestamp: "2026-12-28T09:29:00Z",
              text: "Kick off audit worker",
              textSlice: { offsetBytes: 0, lengthBytes: 21, totalBytes: 21, isComplete: true },
            },
          ],
        },
      });
    });

    expect(await screen.findByText("Kick off audit worker")).toBeInTheDocument();

    // 1. Cross-node transient orchestration.child_completed with omitted parentNodeId arrives first ->
    //    MUST route to active parent on node-parent (NOT misrouted to child worker env.nodeId) and render 1 transient capsule
    act(() => {
      ws.emitFrame({
        type: "orchestration.child_completed",
        nodeId: "node-worker-2",
        timestamp: "2026-12-28T09:30:00Z",
        payload: {
          parentSessionId: "sess-parent",
          childSessionId: "sess-child-99",
          childTitle: "Integration Audit Worker",
          sourceNodeId: "node-worker-2",
          sourceSessionId: "sess-child-99",
          status: "completed",
          summary: "All 14 integration checks passed.",
          completedAt: "2026-12-28T09:30:00Z",
          notifyParentOnComplete: true,
        },
      });
    });

    const transientWrap = await screen.findByTestId("transient-child-completions");
    expect(transientWrap).toHaveTextContent("Worker Rig 2");
    expect(document.querySelectorAll('[data-child-session-id="sess-child-99"]')).toHaveLength(1);

    // 2. Persisted type: "child_completion" arrives via session.delta -> dedupes transient, still ONLY 1 capsule!
    act(() => {
      ws.emitFrame({
        type: "session.delta",
        nodeId: "node-parent",
        payload: {
          nodeId: "node-parent",
          sessionId: "sess-parent",
          seq: 11,
          ops: [
            {
              op: "entry_append",
              entry: {
                type: "child_completion",
                id: "child_completion_1",
                seq: 2,
                timestamp: "2026-12-28T09:30:00Z",
                childSessionId: "sess-child-99",
                childTitle: "Integration Audit Worker",
                sourceNodeId: "node-worker-2",
                status: "completed",
                summary: "All 14 integration checks passed.",
              },
            },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(screen.queryByTestId("transient-child-completions")).toBeNull();
    });
    const persisted = screen.getByTestId("child-completion-child_completion_1");
    expect(persisted).toHaveAttribute("data-child-completion-source", "persisted");
    expect(document.querySelectorAll('[data-child-session-id="sess-child-99"]')).toHaveLength(1);

    // 3. Clicking the open button subscribes to the child session on node-worker-2
    fireEvent.click(
      screen.getByRole("button", { name: /打开子会话: Integration Audit Worker/ }),
    );
    await waitFor(() => {
      const subs = ws.parsedSent().filter((f) => f.type === "session.subscribe");
      expect(
        subs.some(
          (f) =>
            f.nodeId === "node-worker-2" &&
            f.payload?.sessionId === "sess-child-99",
        ),
      ).toBe(true);
    });
  });
});
