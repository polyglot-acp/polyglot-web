import type { HubNodeAgent } from "../api/types";

const AGENT_ID_ALIASES: Record<string, string[]> = {
  antigravity: ["agy"],
  agy: ["antigravity"],
  "claude-code": ["claude"],
  claude: ["claude-code"],
};

export function buildAgentNameMap(agents?: HubNodeAgent[]): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(agents)) return map;
  for (const agent of agents) {
    if (!agent.id) continue;
    const display = agent.name?.trim() || agent.id;
    map.set(agent.id, display);
    const aliases = AGENT_ID_ALIASES[agent.id.toLowerCase()];
    if (aliases) {
      for (const alias of aliases) {
        if (!map.has(alias)) map.set(alias, display);
      }
    }
  }
  return map;
}

export function resolveAgentDisplayName(
  agentId: string | null | undefined,
  agentNameById?: ReadonlyMap<string, string>,
): string {
  if (!agentId) return "Agent";
  const direct = agentNameById?.get(agentId);
  if (direct) return direct;
  const aliases = AGENT_ID_ALIASES[agentId.toLowerCase()];
  if (aliases && agentNameById) {
    for (const alias of aliases) {
      const hit = agentNameById.get(alias);
      if (hit) return hit;
    }
  }
  return agentId;
}

export function stripMarkdownForPreview(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(^|\n)\s{0,3}#{1,6}\s+/g, "$1")
    .replace(/(^|\n)\s{0,3}>\s?/g, "$1")
    .replace(/(^|\n)\s*[-*+]\s+/g, "$1")
    .replace(/[`*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
