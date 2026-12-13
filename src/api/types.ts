export interface CapabilityPolicy {
  allowedProviders?: string[];
  allowedModels?: string[];
  allowShell: boolean;
  allowFileWrite: boolean;
  allowNetwork: boolean;
  allowComputerUse: boolean;
  monthlyBudgetCents: number;
}

export interface HealthResponse {
  ok: boolean;
  service: string;
  version: string;
  protocolVersion: number;
  onlineNodes: number;
  storageDriver?: string;
  vaultConfigured?: boolean;
  workerLauncher?: {
    enabled: boolean;
    activeWorkers: number;
  };
  directLLM?: {
    providers: string[];
    defaultGeminiModel: string;
  };
}

export interface RoleRecord {
  id: string;
  name: string;
  baseTier: "SA" | "A" | "M";
  isPreset: boolean;
  createdByUserId?: string;
  permissions: string[];
  capabilityPolicy: CapabilityPolicy;
  createdAt: string;
  updatedAt: string;
}

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  roleId: string;
  disabledAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceView {
  id: string;
  userId?: string;
  name: string;
  role: string;
  createdAt: string;
  lastSeenAt?: string | null;
  revokedAt?: string | null;
}

export interface ProfileRecord {
  id: string;
  userId: string;
  name: string;
  isDefault: boolean;
  capabilityPolicy: CapabilityPolicy;
  createdAt: string;
  updatedAt: string;
}

export interface CredentialBindingView {
  id: string;
  profileId: string;
  providerId: string;
  mode: "remote_node" | "oauth_home" | "api_key";
  keyVersion: number;
  hasSecret: boolean;
  meta?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface MeResponse {
  ok: boolean;
  device: DeviceView;
  user: UserRecord;
  role: RoleRecord;
  profiles?: ProfileRecord[];
  storageDriver?: string;
  vaultConfigured: boolean;
}

export interface HubNodeInfo {
  nodeId: string;
  deviceId?: string;
  name: string;
  kind?: string;
  platform?: string;
  arch?: string;
  appVersion?: string;
  online?: boolean;
  pendingApprovalCount?: number;
  projects?: Array<{ id?: string; name?: string; path?: string }>;
  sessions?: Array<{ id: string; title?: string; status?: string; agentId?: string }>;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
}

export type ExecutionTrack = "direct" | "worker" | "c2c";
export type ModePreference = "auto" | "direct" | "worker" | "c2c";

export interface TurnUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface TurnResult {
  providerId: string;
  model: string;
  text: string;
  finishReason?: string;
  usage?: TurnUsage;
  groundingSources?: string[];
}

export interface CloudSessionRecord {
  id: string;
  userId: string;
  profileId?: string;
  title: string;
  track: ExecutionTrack;
  modePreference: ModePreference;
  routingReason?: string;
  providerId: string;
  model?: string;
  systemPrompt?: string;
  enableGoogleSearch: boolean;
  workerId?: string;
  nodeId?: string;
  upgradedFrom?: string;
  hydrated?: boolean;
  transcript: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface SessionTelemetry {
  lastUsage?: TurnUsage;
  totalInputTokens: number;
  totalOutputTokens: number;
  groundingSources: string[];
  trackEvents: Array<{ from: string; to: string; at: string }>;
}

export interface ConnectionConfig {
  hubUrl: string;
  token: string;
  demoMode: boolean;
}
