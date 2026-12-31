export type Locale = "zh" | "en";

export interface Messages {
  appName: string;
  newSession: string;
  searchSessions: string;
  cloudSessions: string;
  c2cNodes: string;
  noSessionsYet: string;
  noNodesOnline: string;
  workbench: string;
  adminConsole: string;
  settings: string;
  commandPalette: string;
  heroTitle: string;
  heroSubtitle: string;
  composerPlaceholder: string;
  composerHint: string;
  send: string;
  stop: string;
  googleSearch: string;
  trackAuto: string;
  trackDirect: string;
  trackWorker: string;
  trackC2C: string;
  switchTrack: string;
  upgradeToWorker: string;
  handoffToDesktop: string;
  downgradeToDirect: string;
  copyCode: string;
  copied: string;
  groundingSources: string;
  connectTitle: string;
  connectSubtitle: string;
  hubUrlLabel: string;
  pairCodeTab: string;
  tokenTab: string;
  pairCodeLabel: string;
  deviceNameLabel: string;
  tokenLabel: string;
  connectAction: string;
  enterDemoMode: string;
  disconnect: string;
  hubConnected: string;
  demoModeBadge: string;
  sqliteBadge: string;
  vaultActive: string;
  vaultUnconfigured: string;
  onlineNodesCount: (n: number) => string;
  contextTabSession: string;
  contextTabNodes: string;
  contextTabTelemetry: string;
  appearance: string;
  themeMode: string;
  themeSystem: string;
  themeDark: string;
  themeLight: string;
  accentPreset: string;
  atmosphereBackdrop: string;
  language: string;
  hubConnection: string;
  profilesAndVault: string;
  usersAndInvites: string;
  rolesAndPolicy: string;
  devices: string;
  addProfile: string;
  bindCredential: string;
  createUser: string;
  mintPairingCode: string;
  revoke: string;
  save: string;
  cancel: string;
  demoBanner: string;
  newRemoteSession: string;
  noRemoteSessions: string;
  workspaceLabel: string;
  agentLabel: string;
  sessionTitleOptional: string;
  createSession: string;
  creatingSession: string;
  syncingRemoteSession: string;
  remoteEmptyHint: (nodeName: string) => string;
  thinkingLabel: string;
  thoughtLabel: string;
  toolStepsSummary: (count: number) => string;
  toolRunningLabel: string;
  toolFailedLabel: string;
  toolFailedCount: (count: number) => string;
  toolDiffTruncated: string;
  remoteBusyPlaceholder: string;
  composerEnqueue: string;
  composerSteer: string;
  composerQueueShort: string;
  composerSteerShort: string;
  queueHeaderCount: (count: number) => string;
  queueAutoSendHint: string;
  queuePausedLabel: string;
  queuePauseAction: string;
  queueResumeAction: string;
  queueClearAction: string;
  queueRemoveTooltip: string;
  steerAwaitingToolBoundary: string;
  steerCancelling: string;
  steerForceInterruptNow: string;
  backgroundTaskRunningLabel: string;
  approvalRequired: string;
  approveCancel: string;
  approveDecline: string;
  approveSubmit: string;
  remoteComposerPlaceholder: (nodeName: string) => string;
  nodeOfflineNotice: string;
  wsLive: string;
  wsReconnecting: string;
  wsOffline: string;
  renameSession: string;
  deleteSession: string;
  sqlitePersistent: string;
  switchAgentLabel: string;
  switchingAgent: string;
  reasoningEffortLabel: string;
  executionModeLabel: string;
  modelLabel: string;
  previewFile: string;
  previewFilePlaceholder: string;
  loadingFile: string;
  fileNotFound: string;
  rawSource: string;
  renderedPreview: string;
  diffPreview: string;
  truncatedBadge: string;
  binaryBadge: string;
  refresh: string;
  openFileAction: string;
  notInstalled: string;
  copyPath: string;
  pathCopied: string;
  copyMessage: string;
  quoteMessage: string;
  quoteComment: string;
  quoteCommentPlaceholder: string;
  quoteCardCommentPlaceholder: string;
  quoteJumpToSource: string;
  quoteAddAction: string;
  quoteTurnLabel: (start: number, end?: number) => string;
  download: string;
  zoomActual: string;
  zoomFit: string;
  inspectImage: string;
  imageNotFound: string;
  loadingImage: string;
  jumpToLatest: string;
  shellSharedPill: string;
  shellPrivatePill: string;
  shellSharedSubtitle: string;
  shellPrivateSubtitle: string;
  shellSharedPlaceholder: string;
  shellPrivatePlaceholder: string;
  shellToggleToPrivate: string;
  shellToggleToShared: string;
  shellExitTooltip: string;
  shellRunAction: string;
  slashHeaderTitle: (agentName: string) => string;
  mentionHeaderTitle: (query: string) => string;
  mentionEmpty: string;
  mentionScanning: string;
  mentionMatches: (n: number) => string;
  mentionSectionSessions: string;
  mentionSectionFiles: string;
  shellCompleteHeader: string;
  moreAttachments: (n: number) => string;
  attachFilesAction: string;
  attachFilesTooltip: string;
  dropFilesOverlayTitle: string;
  dropFilesOverlaySubtitle: string;
  uploadRetryTooltip: string;
  uploadWaitingHint: string;
  uploadFailedShort: string;
  focusModeOpen: string;
  focusModeClose: string;
  focusModeTooltip: string;
  focusModeWrite: string;
  focusModeSplit: string;
  focusModePreview: string;
  focusModePlaceholder: string;
  focusModePreviewEmpty: string;
  focusModeShortcutHint: string;
  focusModeStats: (chars: number, lines: number) => string;

  // ADR 0007 — Branching, Multi-Agent Broadcast, Turn Graph & Dispatch Settings
  contextTabGraph: string;
  turnGraphTitle: string;
  turnGraphEpoch: (epoch: number) => string;
  turnGraphShowDetached: string;
  turnGraphUndoReset: string;
  turnGraphUndoResetTooltip: string;
  turnGraphSearchPlaceholder: string;
  turnGraphSearchAria: string;
  turnGraphFilterAll: string;
  turnGraphFilterActive: string;
  turnGraphFilterLanded: string;
  turnGraphFilterPinned: string;
  turnGraphProviderAll: string;
  turnGraphProviderFilterAria: string;
  turnGraphEmpty: string;
  turnGraphEarlierTurnsGroup: string;
  turnGraphLoadEarlierAnchor: string;
  turnGraphFollowResume: string;
  turnGraphCrossPageMarker: string;
  turnGraphUserLabel: string;
  turnGraphAssistantLabel: string;
  turnGraphLandedPrefix: string;
  turnGraphMergedPrefix: string;
  turnGraphHiddenTurns: (count: number) => string;
  turnGraphBranchFallbackLabel: (agentName: string) => string;
  turnGraphStatusActive: string;
  turnGraphStatusLanded: string;
  turnGraphStatusDetached: string;
  turnGraphStatusStreaming: string;
  turnGraphStatusReady: string;
  turnGraphStatusError: string;
  turnGraphForkTooltip: string;
  turnGraphResetTooltip: string;
  turnGraphResetConfirmTitle: string;
  turnGraphResetConfirmBody: string;
  turnGraphResetUserConfirmBody: string;
  turnGraphResetConfirmAction: string;
  turnGraphPinTooltip: string;
  turnGraphUnpinTooltip: string;
  turnGraphRenameTagTooltip: string;
  turnGraphBranchTitlePlaceholder: string;
  turnGraphBranchTagsPlaceholder: string;
  turnGraphAdoptAction: string;
  turnGraphAlsoLandAction: string;
  turnGraphReplaceAdoptedAction: string;
  turnGraphReplaceAdoptedConfirm: string;
  turnGraphRelandAction: string;
  turnGraphLandSelected: (count: number) => string;
  turnGraphLandAllActive: string;
  turnGraphSelectAllUnlanded: string;
  turnGraphClearSelection: string;
  turnGraphPruneTooltip: string;
  turnGraphRestoreTooltip: string;
  turnGraphCancelTurnTooltip: string;
  turnGraphInspectBranch: string;
  turnGraphExpandGraph: string;
  turnGraphCloseInspector: string;
  turnGraphBranchEntriesCount: (count: number) => string;
  turnGraphFollowupPlaceholder: string;
  turnGraphFollowupAria: string;
  turnGraphFollowupSend: string;
  turnGraphDetachedBanner: string;
  turnGraphMainlineStaleHint: (turns: number) => string;
  turnGraphWorktreeBadge: string;
  turnGraphPeekPeers: string;
  turnGraphPeekingPeers: string;
  turnGraphPeekTitle: string;
  turnGraphPeekMainlineDelta: (count: number) => string;
  turnGraphPeekSiblings: (count: number) => string;
  turnGraphPeekEmpty: string;
  turnGraphSelectBranchAria: (label: string) => string;
  turnGraphStatusFilterAria: string;
  turnGraphRailAria: string;

  // Inline Anchor Side-Branches Strip & Landed Provenance
  branchStripTitle: (total: number, adopted: number) => string;
  branchStripCompareView: string;
  branchStripCompactView: string;
  branchStripSingleView: string;
  branchStripCompareTwoView: string;
  branchCardOpenThread: string;
  branchCardMoreActions: string;
  branchCardAdoptedBadge: string;
  branchCardReturnedByAgent: string;
  branchCardAutoLanded: string;
  branchCardUpdatedNeedsReland: string;
  branchCardSuppressedQuestions: (count: number) => string;
  branchCardPolicyDirect: string;
  branchCardPolicyManual: string;
  branchCardPolicyAgentDecided: string;
  branchCardViewMore: string;
  branchSummarizingLand: string;
  branchLandingProgress: string;
  branchReadOnlyArchiveBadge: string;
  branchReopenAction: string;
  branchMergeGroupTitle: (count: number) => string;
  branchMergeGroupSideBySide: string;
  branchMergeGroupStacked: string;
  branchProvenanceLandedFrom: (branchLabel: string) => string;
  branchProvenanceInspect: string;
  branchProvenanceInspectArrow: string;
  branchProvenanceTurns: (turns: number) => string;
  branchToolFanoutLabel: (count: number) => string;
  branchToolPeekLabel: string;
  branchToolPeekTargetLabel: (target: string) => string;
  branchToolViewInGraph: string;
  branchToolReturnLabel: string;
  branchApprovalTag: (branchLabel: string) => string;
  topbarActiveBranches: (count: number) => string;
  sidebarActiveBranches: (count: number) => string;

  // Composer Multi-Agent Broadcast & Unified Fork Strip
  composerBroadcastToggle: string;
  composerBroadcastTooltip: string;
  composerBroadcastTargetsLabel: string;
  composerBroadcastTargetsCount: (count: number) => string;
  composerBroadcastMaxTargetsHint: string;
  composerBroadcastAddTarget: string;
  composerBroadcastRemoveTarget: string;
  composerBroadcastSlotProviderAria: string;
  composerBroadcastSlotModelAria: string;
  composerBroadcastSlotEffortAria: string;
  composerBroadcastHighConcurrencyHint: (count: number) => string;
  composerBroadcastPolicyLabel: string;
  composerBroadcastPolicyDirect: string;
  composerBroadcastPolicyManual: string;
  composerBroadcastPolicyAgent: string;
  composerBroadcastHintDirect: string;
  composerBroadcastHintManual: string;
  composerBroadcastHintAgent: string;
  composerBroadcastOneRound: string;
  composerBroadcastStayInBroadcast: string;
  composerBroadcastPlaceholder: (count: number) => string;
  composerBroadcastSendAction: (count: number) => string;
  composerForkStripTitle: (turnIndex: number) => string;
  composerForkPlaceholder: (count: number) => string;
  composerForkSendAction: (count: number) => string;
  composerForkDismissTooltip: string;

  // Settings — Branching & Multi-Agent Dispatch (Gap #4)
  settingsBranchingTitle: string;
  settingsSingleRoundLabel: string;
  settingsSingleRoundHint: string;
  settingsSingleRoundOn: string;
  settingsSingleRoundOff: string;
  settingsDefaultReturnPolicyLabel: string;
  settingsDefaultReturnPolicyHint: string;
  settingsAutonomousBranchingLabel: string;
  settingsAutonomousBranchingHint: string;
  settingsShowChainOfThoughtLabel: string;
  settingsShowChainOfThoughtHint: string;
  settingsShowChainOfThoughtShow: string;
  settingsShowChainOfThoughtHide: string;
  toggleChainOfThoughtHide: string;
  toggleChainOfThoughtShow: string;
  settingsEnabled: string;
  settingsDisabled: string;

  // Command Palette ADR 0007 Commands
  cmdToggleTurnGraph: string;
  cmdToggleBroadcast: string;
  cmdToggleChainOfThought: string;

  // Sidebar Projects vs Knowledge Topics Switcher (ADR 0016)
  sidebarViewProjects: string;
  sidebarViewTopics: string;

  // Child Session Completion Capsule (TD-002a)
  childCompletionBadgeLabel: string;
  childCompletionCompleted: string;
  childCompletionFailed: string;
  childCompletionCancelled: string;
  childCompletionOpenSession: string;
  childCompletionExpandDetails: string;
  childCompletionCollapseDetails: string;
  childCompletionSummaryLabel: string;
  childCompletionErrorLabel: string;

  // ADR 0007 On-Demand Detail & Oversized Approval Pagination
  detailLoadingLabel: string;
  detailIncompleteNotice: string;
  detailStaleNotice: string;
  detailTimeoutNotice: string;
  detailRetryAction: string;
  detailLoadMoreAction: string;
  detailAssetRefNotice: (assetId: string) => string;
  approvalPartialContentNotice: string;
  shellExpandOutputAction: string;
  shellCollapseOutputAction: string;
}

export const MESSAGES: Record<Locale, Messages> = {
  zh: {
    appName: "Polyglot",
    newSession: "新建会话",
    searchSessions: "筛选会话…",
    cloudSessions: "云端会话",
    c2cNodes: "远程节点",
    noSessionsYet: "暂无云端会话",
    noNodesOnline: "暂无在线桌面节点",
    workbench: "对话工作台",
    adminConsole: "管理与凭证",
    settings: "偏好设置",
    commandPalette: "命令面板",
    heroTitle: "今天想一起探索什么？",
    heroSubtitle: "直连官方模型流式响应，随时可切换隔离 Worker 或远程桌面节点。",
    composerPlaceholder: "输入问题或任务…（Enter 发送，Shift+Enter 换行）",
    composerHint: "支持官方 API 直连与 Google Search 联网引用",
    send: "发送",
    stop: "停止",
    googleSearch: "联网搜索",
    trackAuto: "自动路由",
    trackDirect: "云端直连",
    trackWorker: "隔离 Worker",
    trackC2C: "个人电脑 C2C",
    switchTrack: "切换执行轨",
    upgradeToWorker: "升级至隔离 Worker",
    handoffToDesktop: "交接给桌面 C2C",
    downgradeToDirect: "切回直连省成本",
    copyCode: "复制",
    copied: "已复制",
    groundingSources: "搜索来源",
    connectTitle: "连接到 Polyglot Hub",
    connectSubtitle: "输入你的自托管 Hub 地址，通过 12 位配对码或已有设备 Token 完成接入。",
    hubUrlLabel: "Hub 地址",
    pairCodeTab: "使用配对码",
    tokenTab: "已有 Token",
    pairCodeLabel: "12 位配对码",
    deviceNameLabel: "设备名称",
    tokenLabel: "Bearer Token (pgt_...)",
    connectAction: "连接 Hub",
    enterDemoMode: "本地预览模式（无需后端）",
    disconnect: "断开连接",
    hubConnected: "Hub 已连接",
    demoModeBadge: "本地预览",
    sqliteBadge: "SQLite",
    vaultActive: "Vault 就绪",
    vaultUnconfigured: "Vault 未配置",
    onlineNodesCount: (n) => `${n} 个在线节点`,
    contextTabSession: "会话",
    contextTabNodes: "节点",
    contextTabTelemetry: "用量",
    appearance: "外观与语言",
    themeMode: "主题模式",
    themeSystem: "跟随系统",
    themeDark: "深色",
    themeLight: "浅色",
    accentPreset: "主题强调色",
    atmosphereBackdrop: "背景视觉插件",
    language: "界面语言",
    hubConnection: "Hub 连接",
    profilesAndVault: "Profile 与密钥金库",
    usersAndInvites: "用户与邀请码",
    rolesAndPolicy: "角色与能力边界",
    devices: "已配对设备",
    addProfile: "新建 Profile",
    bindCredential: "绑定 API Key",
    createUser: "新建成员",
    mintPairingCode: "签发配对码",
    revoke: "吊销",
    save: "保存",
    cancel: "取消",
    demoBanner: "当前处于本地预览模式，所有对话与管理操作均为本地模拟数据；随时可在设置中接入真实 Hub。",
    newRemoteSession: "在此节点新建远程会话",
    noRemoteSessions: "该节点暂无远程会话",
    workspaceLabel: "项目 / 工作区",
    agentLabel: "Agent 引擎",
    sessionTitleOptional: "会话标题（可选）",
    createSession: "创建会话",
    creatingSession: "创建中…",
    syncingRemoteSession: "正在同步远程桌面会话快照…",
    remoteEmptyHint: (nodeName) => `已连接到桌面节点「${nodeName}」，发送指令即可远程操控该会话。`,
    thinkingLabel: "思考中…",
    thoughtLabel: "思考过程",
    toolStepsSummary: (n) => `${n} 步工具调用`,
    toolRunningLabel: "运行中",
    toolFailedLabel: "失败",
    toolFailedCount: (n) => `${n} 项失败`,
    toolDiffTruncated: "已精简展示变更片段",
    remoteBusyPlaceholder: "运行中：回车加入队列，Ctrl+Enter 中途打断插话…",
    composerEnqueue: "加入队列，当前回复完成后自动发送 (Enter)",
    composerSteer: "中途打断并立即发送 (Ctrl+Enter)",
    composerQueueShort: "排队",
    composerSteerShort: "插话",
    queueHeaderCount: (n) => `队列中 (${n})`,
    queueAutoSendHint: "当前回复完成后自动发送",
    queuePausedLabel: "队列已暂停",
    queuePauseAction: "暂停",
    queueResumeAction: "恢复",
    queueClearAction: "清空",
    queueRemoveTooltip: "移出队列",
    steerAwaitingToolBoundary: "当前步骤完成后发送",
    steerCancelling: "正在发送",
    steerForceInterruptNow: "立即发送",
    backgroundTaskRunningLabel: "后台运行",
    approvalRequired: "需要确认审批",
    approveCancel: "取消 / 拒绝",
    approveDecline: "拒绝",
    approveSubmit: "提交回复",
    remoteComposerPlaceholder: (nodeName) => `向桌面节点 ${nodeName} 发送指令…（! 终端 · / 命令 · @ 引用）`,
    nodeOfflineNotice: "目标桌面节点已离线，暂时无法发送指令。",
    wsLive: "WS 实时",
    wsReconnecting: "WS 重连中",
    wsOffline: "WS 离线",
    renameSession: "重命名会话",
    deleteSession: "删除会话",
    sqlitePersistent: "SQLite 持久化",
    switchAgentLabel: "接力 Agent",
    switchingAgent: "接力中…",
    reasoningEffortLabel: "推理强度",
    executionModeLabel: "权限模式",
    modelLabel: "模型",
    previewFile: "预览文件",
    previewFilePlaceholder: "输入工作区路径，如 src/App.tsx",
    loadingFile: "正在从远程桌面读取文件…",
    fileNotFound: "远程节点上未找到该文件",
    rawSource: "源码",
    renderedPreview: "渲染",
    diffPreview: "差异",
    truncatedBadge: "已截断",
    binaryBadge: "二进制",
    refresh: "刷新",
    openFileAction: "打开",
    notInstalled: "未安装",
    copyPath: "复制路径",
    pathCopied: "已复制路径",
    copyMessage: "复制回复",
    quoteMessage: "引用",
    quoteComment: "批注",
    quoteCommentPlaceholder: "输入批注，回车添加到输入框…",
    quoteCardCommentPlaceholder: "为这条引用添加批注…",
    quoteJumpToSource: "跳转到原消息",
    quoteAddAction: "添加",
    quoteTurnLabel: (start, end) =>
      end && end > start ? `第 ${start}–${end} 轮` : `第 ${start} 轮`,
    download: "下载原图",
    zoomActual: "1:1 原尺寸",
    zoomFit: "适应窗口",
    inspectImage: "查看大图",
    imageNotFound: "未找到",
    loadingImage: "正在加载图片…",
    jumpToLatest: "回到底部",
    shellSharedPill: "! Shell",
    shellPrivatePill: "!! Private",
    shellSharedSubtitle: "输出将作为上下文同步给 Agent",
    shellPrivateSubtitle: "仅节点本地执行，不对 Agent 可见",
    shellSharedPlaceholder: "输入在桌面节点执行的 Shell 命令…（Tab 补全，Enter 执行，Esc 退出）",
    shellPrivatePlaceholder: "输入仅本地私密执行的命令…（Tab 补全，Enter 执行，Backspace 降级为 !）",
    shellToggleToPrivate: "点击切换为 !! 私密本地执行",
    shellToggleToShared: "点击切换为 ! 同步给 Agent",
    shellExitTooltip: "退出 Shell 模式（Esc）",
    shellRunAction: "执行 Shell 命令",
    slashHeaderTitle: (agentName) => `SLASH COMMANDS · ${agentName.toUpperCase()} + POLYGLOT`,
    mentionHeaderTitle: (q) => (q ? `ADD CONTEXT · @${q}` : "ADD CONTEXT · SESSIONS & FILES"),
    mentionEmpty: "没有匹配的会话、文件或目录。",
    mentionScanning: "检索中…",
    mentionMatches: (n) => `${n} 项匹配`,
    mentionSectionSessions: "会话引用",
    mentionSectionFiles: "工作区文件与目录",
    shellCompleteHeader: "SHELL COMPLETIONS",
    moreAttachments: (n) => `+${n} 更多`,
    attachFilesAction: "上传本地文件",
    attachFilesTooltip: "上传本地文件或图片到远程桌面节点（支持多选与拖拽，单文件 ≤ 50 MB）",
    dropFilesOverlayTitle: "松开即可上传到远程节点",
    dropFilesOverlaySubtitle: "文件将流式分片暂存到目标节点隔离目录，不落盘服务器",
    uploadRetryTooltip: "断点续传重试",
    uploadWaitingHint: "等待附件上传完成…",
    uploadFailedShort: "上传失败",
    focusModeOpen: "展开专注模式",
    focusModeClose: "收起专注模式",
    focusModeTooltip: "专注模式编辑 Prompt (Ctrl+Shift+E)",
    focusModeWrite: "编辑",
    focusModeSplit: "分屏",
    focusModePreview: "预览",
    focusModePlaceholder: "在专注模式中从容编写长 Prompt、需求说明或代码片段…（支持 Markdown 实时预览）",
    focusModePreviewEmpty: "左侧输入 Markdown 内容，此处将实时渲染预览。",
    focusModeShortcutHint: "Enter 换行 · Ctrl+Enter 发送 · Esc 收起",
    focusModeStats: (chars, lines) => `${chars} 字符 · ${lines} 行`,

    contextTabGraph: "分支图",
    turnGraphTitle: "对话分支图",
    turnGraphEpoch: (epoch) => `主线 #${epoch}`,
    turnGraphShowDetached: "已归档",
    turnGraphUndoReset: "撤销重置",
    turnGraphUndoResetTooltip: "撤销上一次主线重置，恢复已分离的轮次与分支",
    turnGraphSearchPlaceholder: "按内容、Agent 或标签筛选…",
    turnGraphSearchAria: "筛选对话轮次与侧分支",
    turnGraphFilterAll: "全部",
    turnGraphFilterActive: "未合流",
    turnGraphFilterLanded: "已合入",
    turnGraphFilterPinned: "已置顶",
    turnGraphProviderAll: "全部 Agent",
    turnGraphProviderFilterAria: "按 Agent 筛选分支",
    turnGraphEmpty: "暂无匹配的轮次或侧分支。",
    turnGraphEarlierTurnsGroup: "更早轮次上的分支",
    turnGraphLoadEarlierAnchor: "加载更早消息",
    turnGraphFollowResume: "跟随主线",
    turnGraphCrossPageMarker: "↑ 更早分叉",
    turnGraphUserLabel: "你",
    turnGraphAssistantLabel: "助手",
    turnGraphLandedPrefix: "已合入",
    turnGraphMergedPrefix: "已合并",
    turnGraphHiddenTurns: (count) => `省略 ${count} 轮`,
    turnGraphBranchFallbackLabel: (agentName) => `${agentName} 分支`,
    turnGraphStatusActive: "未合流",
    turnGraphStatusLanded: "已合入",
    turnGraphStatusDetached: "已分离",
    turnGraphStatusStreaming: "生成中…",
    turnGraphStatusReady: "等待追问",
    turnGraphStatusError: "出错",
    turnGraphForkTooltip: "从此轮分叉出侧分支",
    turnGraphResetTooltip: "将主线重置到此锚点（可撤销）",
    turnGraphResetConfirmTitle: "确认重置主线？",
    turnGraphResetConfirmBody: "此锚点之后的主线消息与侧分支将进入分离态（不丢失数据，随时可点击「撤销重置」恢复）。",
    turnGraphResetUserConfirmBody: "将撤回此轮提问及其后的主线消息与分支，并把提问原文回填到输入框方便修改重发（可随时「撤销重置」恢复）。",
    turnGraphResetConfirmAction: "确认重置",
    turnGraphPinTooltip: "置顶分支",
    turnGraphUnpinTooltip: "取消置顶",
    turnGraphRenameTagTooltip: "重命名与编辑标签",
    turnGraphBranchTitlePlaceholder: "自定义分支标题",
    turnGraphBranchTagsPlaceholder: "标签（用逗号分隔）",
    turnGraphAdoptAction: "合入主线",
    turnGraphAlsoLandAction: "一并合入",
    turnGraphReplaceAdoptedAction: "替换已合入回复",
    turnGraphReplaceAdoptedConfirm: "将用此分支替换同一锚点下此前已合入的主线回复，确定继续？",
    turnGraphRelandAction: "重新合入",
    turnGraphLandSelected: (count) => `合入所选 (${count})`,
    turnGraphLandAllActive: "全部合入",
    turnGraphSelectAllUnlanded: "全选未合入",
    turnGraphClearSelection: "清空选择",
    turnGraphPruneTooltip: "修剪侧分支（移入已归档）",
    turnGraphRestoreTooltip: "恢复已修剪的侧分支",
    turnGraphCancelTurnTooltip: "中止此分支当前生成",
    turnGraphInspectBranch: "展开分支详情",
    turnGraphExpandGraph: "放大查看分支图",
    turnGraphCloseInspector: "关闭",
    turnGraphBranchEntriesCount: (count) => `${count} 条记录`,
    turnGraphFollowupPlaceholder: "在此侧分支内继续追问…（Enter 发送，Shift+Enter 换行）",
    turnGraphFollowupAria: "侧分支追问输入框",
    turnGraphFollowupSend: "发送追问",
    turnGraphDetachedBanner: "此侧分支当前已分离归档，恢复后可继续对话或合入主线。",
    turnGraphMainlineStaleHint: (turns) => `主线已前进 +${turns} 轮`,
    turnGraphWorktreeBadge: "Worktree",
    turnGraphPeekPeers: "窥视同级分支",
    turnGraphPeekingPeers: "同步中…",
    turnGraphPeekTitle: "主线增量与同级分支摘要",
    turnGraphPeekMainlineDelta: (count) => `主线新增 ${count} 条`,
    turnGraphPeekSiblings: (count) => `${count} 个同级分支`,
    turnGraphPeekEmpty: "暂无同级摘要或主线增量。",
    turnGraphSelectBranchAria: (label) => `选择分支 ${label}`,
    turnGraphStatusFilterAria: "按分支状态筛选",
    turnGraphRailAria: "对话分支拓扑轨道",

    branchStripTitle: (total, adopted) =>
      adopted > 0 ? `侧分支 (${total}) · 已合入 ${adopted}` : `侧分支 (${total})`,
    branchStripCompareView: "并排对比",
    branchStripCompactView: "紧凑条",
    branchStripSingleView: "单卡",
    branchStripCompareTwoView: "双卡对比",
    branchCardOpenThread: "展开完整对话",
    branchCardMoreActions: "更多分支操作",
    branchCardAdoptedBadge: "已合入",
    branchCardReturnedByAgent: "Agent 自主合入",
    branchCardAutoLanded: "自动合入",
    branchCardUpdatedNeedsReland: "有新进展",
    branchCardSuppressedQuestions: (count) => `已静默 ${count} 条只读询问`,
    branchCardPolicyDirect: "直接入主线",
    branchCardPolicyManual: "开独立分支",
    branchCardPolicyAgentDecided: "Agent 自主决策",
    branchCardViewMore: "展开详情",
    branchSummarizingLand: "总结并合入中…",
    branchLandingProgress: "合入中…",
    branchReadOnlyArchiveBadge: "已合入主线 · 只读归档",
    branchReopenAction: "重新打开分支",
    branchMergeGroupTitle: (count) => `已合并 · ${count} 个模型`,
    branchMergeGroupSideBySide: "并排",
    branchMergeGroupStacked: "纵向",
    branchProvenanceLandedFrom: (branchLabel) => `合入自 ${branchLabel}`,
    branchProvenanceInspect: "查看原分支",
    branchProvenanceInspectArrow: "查看原分支 ↗",
    branchProvenanceTurns: (turns) => `${turns} 轮`,
    branchToolFanoutLabel: (count) => `派发 ${count} 个并行侧分支`,
    branchToolPeekLabel: "查看主线与同级分支摘要",
    branchToolPeekTargetLabel: (target) => `查看分支 · ${target}`,
    branchToolViewInGraph: "在对话图中查看 ↗",
    branchToolReturnLabel: "自主整理并合入主线",
    branchApprovalTag: (branchLabel) => `来自侧分支 · ${branchLabel}`,
    topbarActiveBranches: (count) => `${count} 个未合流分支`,
    sidebarActiveBranches: (count) => `${count} 分支`,

    composerBroadcastToggle: "多模型派发",
    composerBroadcastTooltip: "将同一提示词并行派发到多个模型槽位对比或汇聚直出",
    composerBroadcastTargetsLabel: "目标模型",
    composerBroadcastTargetsCount: (count) => `已选 ${count} 个`,
    composerBroadcastMaxTargetsHint: "最多 10 个",
    composerBroadcastAddTarget: "添加模型",
    composerBroadcastRemoveTarget: "移除此目标",
    composerBroadcastSlotProviderAria: "选择 Agent",
    composerBroadcastSlotModelAria: "选择模型",
    composerBroadcastSlotEffortAria: "选择推理强度",
    composerBroadcastHighConcurrencyHint: (count) =>
      `同时运行 ${count} 个目标会增加本地内存与 API 配额消耗。`,
    composerBroadcastPolicyLabel: "回复去向",
    composerBroadcastPolicyDirect: "直接入主线",
    composerBroadcastPolicyManual: "开独立分支",
    composerBroadcastPolicyAgent: "Agent 自主合入",
    composerBroadcastHintDirect: "各答一轮，自动合并到主对话（发完自动退出并行输入）。",
    composerBroadcastHintManual: "各自独立多轮追问，稍后手动或由智能体合并（发完自动退出并行输入）。",
    composerBroadcastHintAgent: "分支 Agent 可自主调用 peek / return 工具决定何时总结并合入主线。",
    composerBroadcastOneRound: "仅派发 1 轮",
    composerBroadcastStayInBroadcast: "持续派发",
    composerBroadcastPlaceholder: (count) => `向已选的 ${count} 个目标模型并行派发指令…（Enter 发送）`,
    composerBroadcastSendAction: (count) => `派发到 ${count} 个目标`,
    composerForkStripTitle: (turnIndex) => `从第 ${turnIndex} 轮分叉`,
    composerForkPlaceholder: (count) => `输入分叉追问，派生 ${count} 个目标侧分支…（Enter 发送）`,
    composerForkSendAction: (count) => `分叉 (${count})`,
    composerForkDismissTooltip: "退出分叉 (Esc)",

    settingsBranchingTitle: "分支与多模型派发",
    settingsSingleRoundLabel: "默认仅派发 1 轮",
    settingsSingleRoundHint: "开启后，「一轮直出」提交 1 轮后自动退回单模型主线输入（每次派发仍可临时切换）。",
    settingsSingleRoundOn: "默认 1 轮后退回",
    settingsSingleRoundOff: "保持多模型派发态",
    settingsDefaultReturnPolicyLabel: "默认派发去向",
    settingsDefaultReturnPolicyHint: "决定并行派发或分叉回复的默认处理方式（每次派发后均自动退出并行输入）。",
    settingsAutonomousBranchingLabel: "允许 Agent 自主分叉与合入",
    settingsAutonomousBranchingHint: "控制侧分支协作提示与前端自主合入状态展示（需桌面节点支持分支 MCP 工具）。",
    settingsShowChainOfThoughtLabel: "显示思考过程 (CoT)",
    settingsShowChainOfThoughtHint: "在对话流、落地轨迹与侧分支中显示或隐藏 Agent 的思考卡片（不会修改已保存的记录）。",
    settingsShowChainOfThoughtShow: "显示",
    settingsShowChainOfThoughtHide: "隐藏",
    toggleChainOfThoughtHide: "隐藏思考过程",
    toggleChainOfThoughtShow: "显示思考过程",
    settingsEnabled: "开启",
    settingsDisabled: "关闭",

    cmdToggleTurnGraph: "切换对话分支图 (Turn Graph)",
    cmdToggleBroadcast: "切换多 Agent 并行派发模式",
    cmdToggleChainOfThought: "切换显示/隐藏思考过程 (CoT)",

    sidebarViewProjects: "项目",
    sidebarViewTopics: "主题",

    childCompletionBadgeLabel: "子会话",
    childCompletionCompleted: "已完成",
    childCompletionFailed: "失败",
    childCompletionCancelled: "已取消",
    childCompletionOpenSession: "打开子会话",
    childCompletionExpandDetails: "展开详情",
    childCompletionCollapseDetails: "收起详情",
    childCompletionSummaryLabel: "摘要",
    childCompletionErrorLabel: "错误",

    detailLoadingLabel: "正在按需加载详情…",
    detailIncompleteNotice: "内容未完整加载",
    detailStaleNotice: "内容可能已过期，请重新加载",
    detailTimeoutNotice: "加载详情超时（15 秒）",
    detailRetryAction: "重试",
    detailLoadMoreAction: "加载更多",
    detailAssetRefNotice: (assetId) => `图片资源引用 (${assetId})`,
    approvalPartialContentNotice: "内容仅显示了一部分，可直接审批或继续加载",
    shellExpandOutputAction: "查看输出",
    shellCollapseOutputAction: "收起输出",
  },
  en: {
    appName: "Polyglot",
    newSession: "New session",
    searchSessions: "Filter sessions…",
    cloudSessions: "Cloud Sessions",
    c2cNodes: "Remote Nodes",
    noSessionsYet: "No cloud sessions yet",
    noNodesOnline: "No desktop nodes online",
    workbench: "Workbench",
    adminConsole: "Admin & Vault",
    settings: "Settings",
    commandPalette: "Command Palette",
    heroTitle: "What shall we chart today?",
    heroSubtitle: "Stream directly from official APIs, or switch to an isolated worker or remote desktop node anytime.",
    composerPlaceholder: "Ask anything or assign a task… (Enter to send, Shift+Enter for newline)",
    composerHint: "Direct official API streaming with optional Google Search grounding",
    send: "Send",
    stop: "Stop",
    googleSearch: "Web Search",
    trackAuto: "Auto Route",
    trackDirect: "Cloud Direct",
    trackWorker: "Isolated Worker",
    trackC2C: "Desktop C2C",
    switchTrack: "Switch track",
    upgradeToWorker: "Upgrade to Worker",
    handoffToDesktop: "Hand off to Desktop",
    downgradeToDirect: "Switch to Direct",
    copyCode: "Copy",
    copied: "Copied",
    groundingSources: "Sources",
    connectTitle: "Connect to Polyglot Hub",
    connectSubtitle: "Enter your self-hosted Hub origin and authenticate via a 12-character pairing code or existing device token.",
    hubUrlLabel: "Hub Origin URL",
    pairCodeTab: "Pairing Code",
    tokenTab: "Bearer Token",
    pairCodeLabel: "12-char Pairing Code",
    deviceNameLabel: "Device Name",
    tokenLabel: "Bearer Token (pgt_...)",
    connectAction: "Connect Hub",
    enterDemoMode: "Preview Locally (Demo Mode)",
    disconnect: "Disconnect",
    hubConnected: "Hub Online",
    demoModeBadge: "Local Preview",
    sqliteBadge: "SQLite",
    vaultActive: "Vault Active",
    vaultUnconfigured: "Vault Unset",
    onlineNodesCount: (n) => `${n} online ${n === 1 ? "node" : "nodes"}`,
    contextTabSession: "Session",
    contextTabNodes: "Nodes",
    contextTabTelemetry: "Usage",
    appearance: "Appearance & Language",
    themeMode: "Theme Mode",
    themeSystem: "System",
    themeDark: "Dark",
    themeLight: "Light",
    accentPreset: "Accent Color",
    atmosphereBackdrop: "Background Plugin",
    language: "Language",
    hubConnection: "Hub Connection",
    profilesAndVault: "Profiles & Vault",
    usersAndInvites: "Users & Invites",
    rolesAndPolicy: "Roles & Policies",
    devices: "Paired Devices",
    addProfile: "New Profile",
    bindCredential: "Bind API Key",
    createUser: "New Member",
    mintPairingCode: "Mint Pairing Code",
    revoke: "Revoke",
    save: "Save",
    cancel: "Cancel",
    demoBanner: "Previewing in local demo mode with simulated responses. Connect your live Hub anytime from Settings.",
    newRemoteSession: "New remote session on node",
    noRemoteSessions: "No remote sessions yet",
    workspaceLabel: "Project / Workspace",
    agentLabel: "Agent",
    sessionTitleOptional: "Session title (optional)",
    createSession: "Create",
    creatingSession: "Creating…",
    syncingRemoteSession: "Syncing remote Desktop session snapshot…",
    remoteEmptyHint: (nodeName) => `Connected to ${nodeName}. Send a prompt below to control this Desktop session remotely.`,
    thinkingLabel: "Thinking…",
    thoughtLabel: "Thought",
    toolStepsSummary: (n) => `${n} tool ${n === 1 ? "call" : "calls"}`,
    toolRunningLabel: "running",
    toolFailedLabel: "failed",
    toolFailedCount: (n) => `${n} failed`,
    toolDiffTruncated: "Showing changed hunk",
    remoteBusyPlaceholder: "Running: Enter to queue next, Ctrl+Enter to steer…",
    composerEnqueue: "Queue next after current turn (Enter)",
    composerSteer: "Steer / interrupt now (Ctrl+Enter)",
    composerQueueShort: "Queue",
    composerSteerShort: "Steer",
    queueHeaderCount: (n) => `Queued (${n})`,
    queueAutoSendHint: "Auto-sends after current turn",
    queuePausedLabel: "Queue paused",
    queuePauseAction: "Pause",
    queueResumeAction: "Resume",
    queueClearAction: "Clear",
    queueRemoveTooltip: "Remove from queue",
    steerAwaitingToolBoundary: "Sending after current step",
    steerCancelling: "Sending now",
    steerForceInterruptNow: "Send now",
    backgroundTaskRunningLabel: "Background",
    approvalRequired: "Approval Required",
    approveCancel: "Cancel / Deny",
    approveDecline: "Decline",
    approveSubmit: "Submit",
    remoteComposerPlaceholder: (nodeName) => `Send a prompt to ${nodeName}… (! shell · / commands · @ context)`,
    nodeOfflineNotice: "Target Desktop node is offline.",
    wsLive: "WS Live",
    wsReconnecting: "WS Reconnecting",
    wsOffline: "WS Offline",
    renameSession: "Rename session",
    deleteSession: "Delete session",
    sqlitePersistent: "SQLite Persistent",
    switchAgentLabel: "Handoff Agent",
    switchingAgent: "Switching…",
    reasoningEffortLabel: "Reasoning",
    executionModeLabel: "Mode",
    modelLabel: "Model",
    previewFile: "Preview File",
    previewFilePlaceholder: "Workspace path, e.g. src/App.tsx",
    loadingFile: "Loading file from remote Desktop…",
    fileNotFound: "File not found on remote node",
    rawSource: "Raw",
    renderedPreview: "Preview",
    diffPreview: "Diff",
    truncatedBadge: "truncated",
    binaryBadge: "binary",
    refresh: "Refresh",
    openFileAction: "Open",
    notInstalled: "not installed",
    copyPath: "Copy path",
    pathCopied: "Path copied",
    copyMessage: "Copy message",
    quoteMessage: "Quote",
    quoteComment: "Comment",
    quoteCommentPlaceholder: "Add comment, press Enter…",
    quoteCardCommentPlaceholder: "Add comment for this quote…",
    quoteJumpToSource: "Jump to source message",
    quoteAddAction: "Add",
    quoteTurnLabel: (start, end) =>
      end && end > start ? `Turns ${start}–${end}` : `Turn ${start}`,
    download: "Download image",
    zoomActual: "Actual size (1:1)",
    zoomFit: "Fit to view",
    inspectImage: "Inspect",
    imageNotFound: "Not found",
    loadingImage: "Loading image…",
    jumpToLatest: "Jump to latest",
    shellSharedPill: "! Shell",
    shellPrivatePill: "!! Private",
    shellSharedSubtitle: "Output shared with Agent context",
    shellPrivateSubtitle: "Local only · hidden from Agent",
    shellSharedPlaceholder: "Run shell command on Desktop node… (Tab complete, Enter run, Esc exit)",
    shellPrivatePlaceholder: "Run private shell command… (Tab complete, Enter run, Backspace → !)",
    shellToggleToPrivate: "Switch to !! private local-only shell",
    shellToggleToShared: "Switch to ! agent-aware shell",
    shellExitTooltip: "Exit shell mode (Esc)",
    shellRunAction: "Run shell command",
    slashHeaderTitle: (agentName) => `SLASH COMMANDS · ${agentName.toUpperCase()} + POLYGLOT`,
    mentionHeaderTitle: (q) => (q ? `ADD CONTEXT · @${q}` : "ADD CONTEXT · SESSIONS & FILES"),
    mentionEmpty: "No matching sessions, files, or folders.",
    mentionScanning: "Scanning…",
    mentionMatches: (n) => `${n} ${n === 1 ? "match" : "matches"}`,
    mentionSectionSessions: "SESSIONS",
    mentionSectionFiles: "WORKSPACE FILES & FOLDERS",
    shellCompleteHeader: "SHELL COMPLETIONS",
    moreAttachments: (n) => `+${n} more`,
    attachFilesAction: "Upload files",
    attachFilesTooltip: "Upload local files or photos to remote Desktop node (multi-select & drag-drop, up to 50 MB)",
    dropFilesOverlayTitle: "Drop files to upload to remote node",
    dropFilesOverlaySubtitle: "Streamed directly to the node staging directory without server disk storage",
    uploadRetryTooltip: "Retry / resume upload",
    uploadWaitingHint: "Waiting for uploads to finish…",
    uploadFailedShort: "Failed",
    focusModeOpen: "Expand Focus Mode",
    focusModeClose: "Collapse Focus Mode",
    focusModeTooltip: "Edit prompt in Focus Mode (Ctrl+Shift+E)",
    focusModeWrite: "Write",
    focusModeSplit: "Split",
    focusModePreview: "Preview",
    focusModePlaceholder: "Draft detailed prompts, specs, or code snippets calmly… (live Markdown preview supported)",
    focusModePreviewEmpty: "Type Markdown on the left to preview it live here.",
    focusModeShortcutHint: "Enter for newline · Ctrl+Enter to send · Esc to collapse",
    focusModeStats: (chars, lines) => `${chars} chars · ${lines} ${lines === 1 ? "line" : "lines"}`,

    contextTabGraph: "Graph",
    turnGraphTitle: "Turn Graph",
    turnGraphEpoch: (epoch) => `Epoch #${epoch}`,
    turnGraphShowDetached: "Detached",
    turnGraphUndoReset: "Undo reset",
    turnGraphUndoResetTooltip: "Undo the last mainline reset and restore detached turns & branches",
    turnGraphSearchPlaceholder: "Filter by text, agent, or tag…",
    turnGraphSearchAria: "Filter turns and side branches",
    turnGraphFilterAll: "All",
    turnGraphFilterActive: "Open",
    turnGraphFilterLanded: "Landed",
    turnGraphFilterPinned: "Pinned",
    turnGraphProviderAll: "All agents",
    turnGraphProviderFilterAria: "Filter branches by agent",
    turnGraphEmpty: "No matching turns or side branches.",
    turnGraphEarlierTurnsGroup: "Branches on earlier turns",
    turnGraphLoadEarlierAnchor: "Load earlier turns",
    turnGraphFollowResume: "Follow",
    turnGraphCrossPageMarker: "↑ earlier",
    turnGraphUserLabel: "You",
    turnGraphAssistantLabel: "Assistant",
    turnGraphLandedPrefix: "Landed",
    turnGraphMergedPrefix: "Merged",
    turnGraphHiddenTurns: (count) => `${count} ${count === 1 ? "turn" : "turns"} hidden`,
    turnGraphBranchFallbackLabel: (agentName) => `${agentName} branch`,
    turnGraphStatusActive: "Open",
    turnGraphStatusLanded: "Adopted",
    turnGraphStatusDetached: "Detached",
    turnGraphStatusStreaming: "Streaming…",
    turnGraphStatusReady: "Ready for follow-up",
    turnGraphStatusError: "Error",
    turnGraphForkTooltip: "Fork a side branch from this turn",
    turnGraphResetTooltip: "Reset mainline to this anchor (undoable)",
    turnGraphResetConfirmTitle: "Reset mainline to this turn?",
    turnGraphResetConfirmBody: "Subsequent mainline turns and side branches will be detached safely (reversible via Undo Reset).",
    turnGraphResetUserConfirmBody: "Detaches this prompt and everything after it, restoring its text into the Composer for editing (reversible via Undo Reset).",
    turnGraphResetConfirmAction: "Reset mainline",
    turnGraphPinTooltip: "Pin branch",
    turnGraphUnpinTooltip: "Unpin branch",
    turnGraphRenameTagTooltip: "Rename & tag branch",
    turnGraphBranchTitlePlaceholder: "Branch title",
    turnGraphBranchTagsPlaceholder: "Tags (comma-separated)",
    turnGraphAdoptAction: "Adopt",
    turnGraphAlsoLandAction: "Also land",
    turnGraphReplaceAdoptedAction: "Replace adopted",
    turnGraphReplaceAdoptedConfirm: "Replace previously adopted mainline reply at this anchor with this branch?",
    turnGraphRelandAction: "Re-land",
    turnGraphLandSelected: (count) => `Land selected (${count})`,
    turnGraphLandAllActive: "Land all",
    turnGraphSelectAllUnlanded: "Select unlanded",
    turnGraphClearSelection: "Clear",
    turnGraphPruneTooltip: "Prune side branch (move to detached)",
    turnGraphRestoreTooltip: "Restore pruned side branch",
    turnGraphCancelTurnTooltip: "Cancel active branch turn",
    turnGraphInspectBranch: "Inspect branch thread",
    turnGraphExpandGraph: "Expand Turn Graph",
    turnGraphCloseInspector: "Close",
    turnGraphBranchEntriesCount: (count) => `${count} ${count === 1 ? "entry" : "entries"}`,
    turnGraphFollowupPlaceholder: "Send a follow-up inside this side branch… (Enter to send, Shift+Enter newline)",
    turnGraphFollowupAria: "Branch follow-up prompt",
    turnGraphFollowupSend: "Send follow-up",
    turnGraphDetachedBanner: "This side branch is detached. Restore it to continue chatting or land onto mainline.",
    turnGraphMainlineStaleHint: (turns) => `Mainline +${turns} ${turns === 1 ? "turn" : "turns"}`,
    turnGraphWorktreeBadge: "Worktree",
    turnGraphPeekPeers: "Peek peers",
    turnGraphPeekingPeers: "Peeking…",
    turnGraphPeekTitle: "Mainline Delta & Sibling Summaries",
    turnGraphPeekMainlineDelta: (count) => `${count} mainline delta`,
    turnGraphPeekSiblings: (count) => `${count} ${count === 1 ? "sibling" : "siblings"}`,
    turnGraphPeekEmpty: "No mainline delta or sibling summaries yet.",
    turnGraphSelectBranchAria: (label) => `Select branch ${label}`,
    turnGraphStatusFilterAria: "Filter branches by status",
    turnGraphRailAria: "Turn Graph Git Rail",

    branchStripTitle: (total, adopted) =>
      adopted > 0 ? `Side Branches (${total}) · ${adopted} adopted` : `Side Branches (${total})`,
    branchStripCompareView: "Side-by-side",
    branchStripCompactView: "Compact",
    branchStripSingleView: "Single",
    branchStripCompareTwoView: "Compare 2",
    branchCardOpenThread: "Open thread",
    branchCardMoreActions: "More branch actions",
    branchCardAdoptedBadge: "Adopted",
    branchCardReturnedByAgent: "Returned by agent",
    branchCardAutoLanded: "Auto-landed",
    branchCardUpdatedNeedsReland: "Updated",
    branchCardSuppressedQuestions: (count) => `${count} read-only ${count === 1 ? "question" : "questions"} suppressed`,
    branchCardPolicyDirect: "Merge to mainline",
    branchCardPolicyManual: "Open side branches",
    branchCardPolicyAgentDecided: "Agent decides",
    branchCardViewMore: "Expand",
    branchSummarizingLand: "Summarizing…",
    branchLandingProgress: "Landing…",
    branchReadOnlyArchiveBadge: "Landed to mainline · Read-only archive",
    branchReopenAction: "Reopen branch",
    branchMergeGroupTitle: (count) => `Merged · ${count} models`,
    branchMergeGroupSideBySide: "Side-by-side",
    branchMergeGroupStacked: "Stacked",
    branchProvenanceLandedFrom: (branchLabel) => `Landed from ${branchLabel}`,
    branchProvenanceInspect: "Inspect branch",
    branchProvenanceInspectArrow: "View branch ↗",
    branchProvenanceTurns: (turns) => `${turns} ${turns === 1 ? "turn" : "turns"}`,
    branchToolFanoutLabel: (count) => `Spawned ${count} parallel side ${count === 1 ? "branch" : "branches"}`,
    branchToolPeekLabel: "Peeked mainline & peer branch summaries",
    branchToolPeekTargetLabel: (target) => `Peeked · ${target}`,
    branchToolViewInGraph: "View in Turn Graph ↗",
    branchToolReturnLabel: "Autonomously returned branch to mainline",
    branchApprovalTag: (branchLabel) => `Side branch · ${branchLabel}`,
    topbarActiveBranches: (count) => `${count} open ${count === 1 ? "branch" : "branches"}`,
    sidebarActiveBranches: (count) => `${count} br`,

    composerBroadcastToggle: "Broadcast",
    composerBroadcastTooltip: "Fan out the same prompt to multiple model slots in parallel",
    composerBroadcastTargetsLabel: "Target models",
    composerBroadcastTargetsCount: (count) => `${count} selected`,
    composerBroadcastMaxTargetsHint: "max 10",
    composerBroadcastAddTarget: "Add model",
    composerBroadcastRemoveTarget: "Remove target",
    composerBroadcastSlotProviderAria: "Select agent",
    composerBroadcastSlotModelAria: "Select model",
    composerBroadcastSlotEffortAria: "Select reasoning effort",
    composerBroadcastHighConcurrencyHint: (count) =>
      `Running ${count} parallel targets increases local memory and API quota usage.`,
    composerBroadcastPolicyLabel: "Reply handling",
    composerBroadcastPolicyDirect: "Merge to mainline",
    composerBroadcastPolicyManual: "Open side branches",
    composerBroadcastPolicyAgent: "Agent decides",
    composerBroadcastHintDirect: "One reply each, auto-merged into mainline (exits broadcast after send).",
    composerBroadcastHintManual: "Isolated multi-turn threads; merge manually or let agents return (exits broadcast after send).",
    composerBroadcastHintAgent: "Branch agents autonomously peek peers and call polyglot_branch_return when ready.",
    composerBroadcastOneRound: "1-round",
    composerBroadcastStayInBroadcast: "Stay on",
    composerBroadcastPlaceholder: (count) => `Broadcast prompt to ${count} selected ${count === 1 ? "target" : "targets"}… (Enter to send)`,
    composerBroadcastSendAction: (count) => `Broadcast (${count})`,
    composerForkStripTitle: (turnIndex) => `Fork from Turn ${turnIndex}`,
    composerForkPlaceholder: (count) => `Draft fork prompt for ${count} ${count === 1 ? "target" : "targets"}… (Enter to send)`,
    composerForkSendAction: (count) => `Fork (${count})`,
    composerForkDismissTooltip: "Cancel fork (Esc)",

    settingsBranchingTitle: "Branching & Multi-Model Dispatch",
    settingsSingleRoundLabel: "Default to 1-round dispatch",
    settingsSingleRoundHint: "Automatically exit multi-model broadcast back to single-agent mainline after submitting 1 round (overrideable per send).",
    settingsSingleRoundOn: "1-round auto-exit",
    settingsSingleRoundOff: "Stay in broadcast",
    settingsDefaultReturnPolicyLabel: "Default dispatch behavior",
    settingsDefaultReturnPolicyHint: "Choose where parallel replies go by default. Broadcast closes automatically after each send.",
    settingsAutonomousBranchingLabel: "Autonomous agent branching & merge",
    settingsAutonomousBranchingHint: "Enable agent-decided merge controls and branch MCP collaboration badges when supported by the connected Desktop node.",
    settingsShowChainOfThoughtLabel: "Show chain of thought",
    settingsShowChainOfThoughtHint: "Show or hide agent thought cards across transcripts, landed traces, and side branches without altering saved history.",
    settingsShowChainOfThoughtShow: "Show",
    settingsShowChainOfThoughtHide: "Hide",
    toggleChainOfThoughtHide: "Hide chain of thought",
    toggleChainOfThoughtShow: "Show chain of thought",
    settingsEnabled: "Enabled",
    settingsDisabled: "Disabled",

    cmdToggleTurnGraph: "Toggle Turn Graph",
    cmdToggleBroadcast: "Toggle Multi-Agent Broadcast",
    cmdToggleChainOfThought: "Toggle Chain of Thought",

    sidebarViewProjects: "Projects",
    sidebarViewTopics: "Topics",

    childCompletionBadgeLabel: "Child session",
    childCompletionCompleted: "Completed",
    childCompletionFailed: "Failed",
    childCompletionCancelled: "Cancelled",
    childCompletionOpenSession: "Open session",
    childCompletionExpandDetails: "Show details",
    childCompletionCollapseDetails: "Hide details",
    childCompletionSummaryLabel: "Summary",
    childCompletionErrorLabel: "Error",

    detailLoadingLabel: "Loading details…",
    detailIncompleteNotice: "Content incomplete",
    detailStaleNotice: "Content may be outdated",
    detailTimeoutNotice: "Detail request timed out (15s)",
    detailRetryAction: "Retry",
    detailLoadMoreAction: "Load more",
    detailAssetRefNotice: (assetId) => `Image asset (${assetId})`,
    approvalPartialContentNotice: "Content partially shown — approve/reject anytime or load more",
    shellExpandOutputAction: "Show output",
    shellCollapseOutputAction: "Hide output",
  },
};
