import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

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

    expect(screen.getByText("今天想一起做什么？")).toBeInTheDocument();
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
        expect(screen.getByText(/Sandbox-Free Direct Track/)).toBeInTheDocument();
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

    // Open Command Palette via Ctrl+K and switch to Flight Manual light theme
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const paletteInput = screen.getByPlaceholderText(/命令面板/);
    fireEvent.change(paletteInput, { target: { value: "Flight Manual" } });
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
  });
});
