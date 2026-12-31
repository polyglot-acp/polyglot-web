import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";

describe("Polyglot Web Aerospace Shell", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-accent");
  });

  it("renders ConnectGate first and enters Demo Mode with Deep Field defaults", () => {
    render(<App />);

    expect(screen.getByText("连接到 Polyglot Hub")).toBeInTheDocument();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.getAttribute("data-accent")).toBe("supernova");

    fireEvent.click(screen.getByRole("button", { name: /本地预览模式/ }));

    expect(
      screen.getByRole("heading", { level: 1, name: /今天想一起\s*探索\s*什么？/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Context Panel")).toHaveClass("closed");
  });

  it("streams a direct turn into the document transcript and switches execution tracks", async () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /本地预览模式/ }));

    const composer = screen.getByPlaceholderText(/输入问题或任务/);
    fireEvent.change(composer, { target: { value: "解释零信任 OIDC" } });

    // CJK IME composition guard: Enter while composing must NOT submit
    fireEvent.keyDown(composer, { key: "Enter", keyCode: 229 });
    expect(container.querySelector(".turn-user")).toBeNull();

    // Real Enter submits
    fireEvent.keyDown(composer, { key: "Enter", code: "Enter" });

    // User prompt renders immediately as a document card (plus topbar & sidebar)
    const userCard = container.querySelector(".turn-user");
    expect(userCard).not.toBeNull();
    expect(userCard).toHaveTextContent("解释零信任 OIDC");

    // Streaming assistant response completes with fenced code block & copy button
    await waitFor(
      () => {
        expect(screen.getByText(/Cloud Direct Track/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "复制" })).toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    // Open Context Panel via Ctrl+J and upgrade track direct -> worker
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    expect(screen.getByLabelText("Context Panel")).not.toHaveClass("closed");

    fireEvent.click(screen.getByRole("button", { name: /升级至隔离 Worker/ }));
    expect(screen.getByText(/direct → worker · hydrated/)).toBeInTheDocument();

    // Downgrade back to direct track
    fireEvent.click(screen.getByRole("button", { name: /切回直连省成本/ }));
    expect(screen.getByText(/worker → direct/)).toBeInTheDocument();
  });

  it("opens Command Palette with Ctrl+K, switches theme/accent, and navigates to Admin & Settings", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /本地预览模式/ }));

    // Open Command Palette via Ctrl+K and switch to light theme
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const paletteInput = screen.getByPlaceholderText(/命令面板/);
    fireEvent.change(paletteInput, { target: { value: "Light Theme" } });
    fireEvent.keyDown(paletteInput, { key: "Enter" });

    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    // Navigate to Settings via Command Palette and change Aerospace Accent to Orbit
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input2 = screen.getByPlaceholderText(/命令面板/);
    fireEvent.change(input2, { target: { value: "偏好设置" } });
    fireEvent.keyDown(input2, { key: "Enter" });

    expect(await screen.findByRole("heading", { name: "偏好设置" })).toBeInTheDocument();
    expect(screen.getByText("外观与语言")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Orbit/ }));
    expect(document.documentElement.getAttribute("data-accent")).toBe("orbit");

    // Navigate to Admin Console via sidebar
    fireEvent.click(screen.getByRole("button", { name: /管理与凭证/ }));
    expect(await screen.findByRole("heading", { name: "管理与凭证" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Profile 与密钥金库/ })).toBeInTheDocument();

    // Create a new Profile inside Admin Console
    const profileInput = screen.getByLabelText("新建 Profile");
    fireEvent.change(profileInput, { target: { value: "Family Gemini" } });
    fireEvent.click(screen.getByRole("button", { name: /新建 Profile/ }));
    expect(await screen.findByRole("button", { name: /Family Gemini/ })).toBeInTheDocument();
  });

  it("handles real Hub /v1/me payloads without embedded profiles and loads /v1/profiles separately", async () => {
    const now = new Date().toISOString();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const pathname = new URL(url, "http://localhost").pathname;
      if (pathname === "/v1/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "polyglot-server",
            version: "test-1",
            protocolVersion: 1,
            onlineNodes: 0,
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
            device: { id: "dev_1", userId: "usr_admin", name: "Web", role: "client", createdAt: now },
            user: {
              id: "usr_admin",
              username: "admin",
              displayName: "Super Admin",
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
      if (url.endsWith("/v1/nodes")) {
        return new Response(JSON.stringify({ ok: true, nodes: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === "/v1/cloud-sessions") {
        return new Response(JSON.stringify({ ok: true, sessions: [], providers: ["gemini"] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: false, error: "not found" }), { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      localStorage.setItem(
        "polyglot_web_connection_v1",
        JSON.stringify({ hubUrl: "http://localhost:5173", token: "pgt_test", demoMode: false }),
      );

      render(<App />);
      expect(await screen.findByText("Hub 已连接")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /管理与凭证/ }));
      expect(await screen.findByRole("heading", { name: "管理与凭证" })).toBeInTheDocument();
      expect(
        await screen.findByText(/Create your first Profile below/),
      ).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("normalizes null transcript arrays returned by /v1/cloud-sessions without crashing", async () => {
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
            version: "test-1",
            protocolVersion: 1,
            onlineNodes: 0,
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
            device: { id: "dev_1", userId: "usr_admin", name: "Web", role: "client", createdAt: now },
            user: {
              id: "usr_admin",
              username: "admin",
              displayName: "Super Admin",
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
        return new Response(
          JSON.stringify({
            ok: true,
            profiles: [
              {
                id: "prof_1",
                userId: "usr_admin",
                name: "Default",
                isDefault: true,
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
            ],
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
      if (pathname === "/v1/cloud-sessions" && method === "GET") {
        return new Response(JSON.stringify({ ok: true, sessions: [], providers: ["gemini"] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === "/v1/cloud-sessions" && method === "POST") {
        // Simulate server returning transcript: null on brand-new session
        return new Response(
          JSON.stringify({
            ok: true,
            session: {
              id: "csess_null_tx",
              userId: "usr_admin",
              profileId: "prof_1",
              title: "你好",
              track: "direct",
              modePreference: "auto",
              providerId: "gemini",
              model: "gemini-4-hydrogen",
              enableGoogleSearch: true,
              transcript: null,
              createdAt: now,
              updatedAt: now,
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/cloud-sessions/csess_null_tx/turns") && method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              providerId: "gemini",
              model: "gemini-4-hydrogen",
              text: "Hello from live Gemini 4 Hydrogen!",
              usage: { inputTokens: 10, outputTokens: 8, totalTokens: 18 },
            },
            session: {
              id: "csess_null_tx",
              userId: "usr_admin",
              profileId: "prof_1",
              title: "你好",
              track: "direct",
              modePreference: "auto",
              providerId: "gemini",
              model: "gemini-4-hydrogen",
              enableGoogleSearch: true,
              transcript: [
                { role: "user", text: "你好" },
                { role: "assistant", text: "Hello from live Gemini 4 Hydrogen!" },
              ],
              createdAt: now,
              updatedAt: now,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: false, error: "not found" }), { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      localStorage.setItem(
        "polyglot_web_connection_v1",
        JSON.stringify({ hubUrl: "http://localhost:5173", token: "pgt_test", demoMode: false }),
      );

      render(<App />);
      expect(await screen.findByText("Hub 已连接")).toBeInTheDocument();

      const composer = screen.getByPlaceholderText(/输入问题或任务/);
      fireEvent.change(composer, { target: { value: "你好" } });
      fireEvent.keyDown(composer, { key: "Enter", code: "Enter" });

      expect(await screen.findByText("Hello from live Gemini 4 Hydrogen!")).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders canonical SoT entries[] on cloud sessions and supports inline PATCH rename and DELETE", async () => {
    const now = new Date().toISOString();
    let renamedTitle = "";
    let deletedSessionId = "";

    const initialSession = {
      id: "csess_sot_1",
      userId: "usr_admin",
      profileId: "prof_1",
      title: "SQLite Durable Chat",
      track: "direct",
      modePreference: "auto",
      providerId: "gemini",
      model: "gemini-4-hydrogen",
      enableGoogleSearch: true,
      entries: [
        {
          type: "user_prompt",
          id: "ent_u1",
          timestamp: now,
          text: "Verify canonical SoT rendering",
        },
        {
          type: "assistant_message",
          id: "ent_a1",
          timestamp: now,
          text: "Rendered via unified TranscriptEntryList!",
          isStreaming: false,
          agentId: "gemini",
          modelId: "gemini-4-hydrogen",
          turnDurationMs: 280,
          turnUsage: { inputTokens: 12, outputTokens: 20, totalTokens: 32 },
        },
      ],
      transcript: [],
      createdAt: now,
      updatedAt: now,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const pathname = new URL(url, "http://localhost").pathname;
      const method = (init?.method ?? "GET").toUpperCase();
      if (pathname === "/v1/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "polyglot-server",
            version: "main-a30eb68",
            protocolVersion: 1,
            onlineNodes: 0,
            storageDriver: "sqlite",
            vaultConfigured: true,
            directLLM: {
              providers: ["gemini"],
              defaultGeminiModel: "gemini-4-hydrogen",
              persistent: true,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/me") || url.endsWith("/v1/profiles") || url.endsWith("/v1/nodes")) {
        return new Response(JSON.stringify({ ok: true, profiles: [], nodes: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === "/v1/cloud-sessions" && method === "GET") {
        return new Response(
          JSON.stringify({ ok: true, sessions: [initialSession], providers: ["gemini"] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (pathname === "/v1/cloud-sessions/csess_sot_1" && method === "GET") {
        return new Response(
          JSON.stringify({
            ok: true,
            session: initialSession,
            pagination: { totalEntryCount: 2, hasMoreBefore: false, oldestSeq: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/cloud-sessions/csess_sot_1") && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { title?: string };
        renamedTitle = body.title ?? "";
        return new Response(
          JSON.stringify({
            ok: true,
            session: { ...initialSession, title: renamedTitle },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/cloud-sessions/csess_sot_1") && method === "DELETE") {
        deletedSessionId = "csess_sot_1";
        return new Response(JSON.stringify({ ok: true, deleted: true, id: "csess_sot_1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: false, error: "not found" }), { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      localStorage.setItem(
        "polyglot_web_connection_v1",
        JSON.stringify({ hubUrl: "http://localhost:5173", token: "pgt_test", demoMode: false }),
      );

      render(<App />);
      expect(await screen.findByText("SQLite 持久化")).toBeInTheDocument();

      // Open the persisted cloud session and confirm SoT entries[] render with duration & tokens
      fireEvent.click(await screen.findByText("SQLite Durable Chat"));
      expect(await screen.findByText("Rendered via unified TranscriptEntryList!")).toBeInTheDocument();
      expect(screen.getByText("280ms")).toBeInTheDocument();
      expect(screen.getByText("32 tok")).toBeInTheDocument();

      // Inline rename via PATCH /v1/cloud-sessions/csess_sot_1
      fireEvent.click(screen.getByRole("button", { name: "重命名会话: SQLite Durable Chat" }));
      const renameInput = screen.getByLabelText("重命名会话");
      fireEvent.change(renameInput, { target: { value: "Pinned Architecture Notes" } });
      fireEvent.submit(renameInput.closest("form")!);

      await waitFor(() => {
        expect(renamedTitle).toBe("Pinned Architecture Notes");
        expect(screen.getAllByText("Pinned Architecture Notes").length).toBeGreaterThanOrEqual(1);
      });

      // Delete via DELETE /v1/cloud-sessions/csess_sot_1
      fireEvent.click(screen.getByRole("button", { name: "删除会话: Pinned Architecture Notes" }));
      await waitFor(() => {
        expect(deletedSessionId).toBe("csess_sot_1");
        expect(screen.getByText("暂无云端会话")).toBeInTheDocument();
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("toggles and persists chain-of-thought visibility from topbar and Settings", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /本地预览模式/ }));

    const topbarBtn = screen.getByTestId("topbar-toggle-cot");
    expect(topbarBtn).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(topbarBtn);
    expect(topbarBtn).toHaveAttribute("aria-pressed", "false");
    expect(
      JSON.parse(localStorage.getItem("polyglot_web_prefs_v1") || "{}").showChainOfThought,
    ).toBe(false);

    // Open Settings and re-enable from SettingsView
    fireEvent.click(screen.getByRole("button", { name: /偏好设置/ }));
    expect(await screen.findByRole("heading", { name: "偏好设置" })).toBeInTheDocument();
    expect(screen.getByTestId("settings-show-cot-off")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByTestId("settings-show-cot-on"));
    expect(screen.getByTestId("settings-show-cot-on")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("topbar-toggle-cot")).toHaveAttribute("aria-pressed", "true");
    expect(
      JSON.parse(localStorage.getItem("polyglot_web_prefs_v1") || "{}").showChainOfThought,
    ).toBe(true);
  });

  it("ignores legacy removed branching preference keys in localStorage without error", async () => {
    localStorage.setItem(
      "polyglot_web_prefs_v1",
      JSON.stringify({
        themeMode: "dark",
        locale: "zh",
        showChainOfThought: false,
        defaultBranchReturnPolicy: "manual",
        defaultSingleRoundDispatch: false,
        agentAutonomousBranchingEnabled: false,
      }),
    );

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /本地预览模式/ }));

    expect(screen.getByTestId("topbar-toggle-cot")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: /偏好设置/ }));
    expect(await screen.findByTestId("settings-branching-card")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开独立分支" })).toHaveClass("active");
    expect(screen.queryByText("允许 Agent 自主分叉与合入")).toBeNull();

    const persisted = JSON.parse(localStorage.getItem("polyglot_web_prefs_v1") || "{}") as Record<
      string,
      unknown
    >;
    expect(persisted.defaultBranchReturnPolicy).toBe("manual");
    expect(persisted.showChainOfThought).toBe(false);
    expect("defaultSingleRoundDispatch" in persisted).toBe(false);
    expect("agentAutonomousBranchingEnabled" in persisted).toBe(false);
  });
});
