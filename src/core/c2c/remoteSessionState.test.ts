import { beforeEach, describe, expect, it } from "vitest";

import type { HubNodeAgent, HubNodeInfo } from "../api/types";
import {
  BYPASS_PERMISSIONS_MODE_ID,
  applyNodeInventory,
  backfillNodeAgentCapabilities,
  hydrateNodesWithAgentCache,
  projectAgentConfigOptions,
  resolveRemoteConfigSlots,
  saveCachedNodeAgents,
} from "./remoteSessionState";

describe("remoteSessionState capability caching and pagination preservation", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("projects per-model configOptions and hides thought_level when a model explicitly maps to empty array", () => {
    const agent: HubNodeAgent = {
      id: "agy",
      name: "Antigravity",
      installed: true,
      configOptions: [
        {
          id: "model",
          name: "Model",
          category: "model",
          currentValue: "model-a",
          options: [
            { value: "model-a", name: "Model A" },
            { value: "model-b", name: "Model B" },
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
          options: [{ value: "default", name: "Default" }],
        },
      ],
      modelConfigOptions: {
        "model-a": [
          {
            id: "thought_level",
            name: "Reasoning",
            category: "thought_level",
            currentValue: "high",
            options: [
              { value: "medium", name: "Medium" },
              { value: "high", name: "High" },
            ],
          },
        ],
        "model-b": [],
      },
    };

    const optsA = projectAgentConfigOptions(agent, {
      modelId: "model-a",
      modeId: BYPASS_PERMISSIONS_MODE_ID,
    });
    const slotsA = resolveRemoteConfigSlots(optsA);
    expect(slotsA.model?.currentValue).toBe("model-a");
    expect(slotsA.thought?.currentValue).toBe("high");
    expect(slotsA.thought?.options.map((o) => o.value)).toEqual(["medium", "high"]);
    expect(slotsA.mode?.currentValue).toBe(BYPASS_PERMISSIONS_MODE_ID);

    const optsB = projectAgentConfigOptions(agent, { modelId: "model-b" });
    const slotsB = resolveRemoteConfigSlots(optsB);
    expect(slotsB.model?.currentValue).toBe("model-b");
    expect(slotsB.thought).toBeNull();
  });

  it("preserves older paginated sessions on capped node.inventory push and keeps cached agents when omitted", () => {
    const initial: HubNodeInfo[] = [
      {
        nodeId: "node-1",
        name: "Mac Studio",
        online: true,
        agents: [{ id: "codex", name: "Codex", installed: true }],
        sessions: [
          { id: "s1", nodeId: "node-1", title: "Session 1" },
          { id: "s2", nodeId: "node-1", title: "Session 2" },
          { id: "s3", nodeId: "node-1", title: "Older Paginated Session 3" },
        ],
        totalSessionCount: 4,
        hasMoreSessions: true,
      },
    ];

    // Routine capped push omits `agents` and only includes top 2 sessions with hasMoreSessions: true
    const next = applyNodeInventory(initial, {
      nodeId: "node-1",
      sessions: [
        { id: "s0", nodeId: "node-1", title: "Newest Session 0" },
        { id: "s1", nodeId: "node-1", title: "Session 1 Updated" },
      ],
      totalSessionCount: 5,
      hasMoreSessions: true,
    });

    expect(next[0].agents).toEqual([{ id: "codex", name: "Codex", installed: true }]);
    expect(next[0].sessions?.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3"]);
    expect(next[0].sessions?.[1].title).toBe("Session 1 Updated");
    expect(next[0].hasMoreSessions).toBe(true);
  });

  it("persists and hydrates node agent capabilities in localStorage and supports snapshot backfill", () => {
    saveCachedNodeAgents("node-cache", [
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
            currentValue: "gemini-4-neon",
            options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }],
          },
        ],
      },
    ]);

    const bareNodes: HubNodeInfo[] = [
      {
        nodeId: "node-cache",
        name: "Cached Node",
        online: true,
      },
    ];

    const hydrated = hydrateNodesWithAgentCache(bareNodes);
    expect(hydrated[0].agents?.[0].tierLabel).toBe("Google AI Ultra");
    expect(hydrated[0].agents?.[0].configOptions?.[0].currentValue).toBe("gemini-4-neon");

    const backfilled = backfillNodeAgentCapabilities(hydrated, "node-cache", "codex", [
      {
        id: "model",
        name: "Model",
        category: "model",
        currentValue: "gpt-5-codex",
        options: [{ value: "gpt-5-codex", name: "gpt-5-codex" }],
      },
    ]);
    expect(backfilled[0].agents?.find((a) => a.id === "codex")?.configOptions).toHaveLength(1);
  });
});
