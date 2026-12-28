import { describe, expect, it } from "vitest";

import {
  DEFAULT_REMOTE_PROVIDERS,
  PROVIDER_BRAND_META,
  PROVIDER_CATALOG,
  detectProviderBrand,
  providerBrandColor,
} from "../theme/presets";
import { isAgentAvailable } from "./branchHelpers";
import {
  describeToolKind,
  formatToolKindLabel,
  toolKindTone,
} from "./transcriptBlocks";

describe("Enum & provider metadata contracts", () => {
  it("evaluates agent availability via positive authStatus enum and fails closed on unknown failures", () => {
    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: true, authStatus: "signed_in" })).toBe(true);
    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: true, authStatus: "signedIn" })).toBe(true);
    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: true, authStatus: "unknown" })).toBe(true);
    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: true })).toBe(true);

    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: false, authStatus: "signed_in" })).toBe(false);
    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: true, authStatus: "not_signed_in" })).toBe(false);
    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: true, authStatus: "notSignedIn" })).toBe(false);
    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: true, authStatus: "unauthenticated" })).toBe(false);
    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: true, authStatus: "expired" })).toBe(false);
    expect(isAgentAvailable({ id: "codex", name: "Codex", installed: true, authStatus: "revoked" })).toBe(false);
  });

  it("unifies tool kind label and tone in a single switch including write", () => {
    expect(describeToolKind("write")).toEqual({ label: "write", tone: "edit" });
    expect(formatToolKindLabel("write")).toBe("write");
    expect(toolKindTone("write")).toBe("edit");

    expect(describeToolKind("edit")).toEqual({ label: "edit", tone: "edit" });
    expect(describeToolKind("move")).toEqual({ label: "move", tone: "edit" });
    expect(describeToolKind("delete")).toEqual({ label: "delete", tone: "danger" });
    expect(describeToolKind("execute")).toEqual({ label: "run", tone: "exec" });
    expect(describeToolKind("terminal")).toEqual({ label: "run", tone: "exec" });
    expect(describeToolKind("shell")).toEqual({ label: "run", tone: "exec" });
    expect(describeToolKind("grep")).toEqual({ label: "search", tone: "neutral" });
    expect(describeToolKind("web")).toEqual({ label: "fetch", tone: "neutral" });
    expect(describeToolKind("read")).toEqual({ label: "read", tone: "neutral" });
    expect(describeToolKind("think")).toEqual({ label: "think", tone: "neutral" });
    expect(describeToolKind("")).toBeNull();
  });

  it("unifies provider brand colors and prefers wire providerKind over agentId heuristics", () => {
    const geminiCatalog = PROVIDER_CATALOG.find((p) => p.id === "gemini");
    expect(geminiCatalog?.brandColor).toBe("#4B8BF5");
    expect(geminiCatalog?.brandColor).toBe(PROVIDER_BRAND_META.gemini.darkColor);
    expect(providerBrandColor("gemini", "dark")).toBe("#4B8BF5");

    // Wire providerKind wins even for arbitrary agent IDs
    expect(detectProviderBrand("my-local-wrapper", "antigravity")).toBe("antigravity");
    expect(detectProviderBrand("internal-runner", "codex")).toBe("codex");
    expect(detectProviderBrand("custom-slot", "grok")).toBe("grok");

    // Wire providerKind "custom" falls back to agentId heuristics (e.g. Claude CLI)
    expect(detectProviderBrand("claude-code", "custom")).toBe("claude");
    expect(detectProviderBrand("unknown-cli", "custom")).toBe("custom");

    expect(DEFAULT_REMOTE_PROVIDERS.map((p) => p.kind)).toEqual([
      "antigravity",
      "codex",
      "grok",
    ]);
  });
});
