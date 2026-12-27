import type { Locale } from "../../core/i18n/messages";
import type { TimeBucketId } from "./knowledgeStore";

export interface KnowledgeMessages {
  viewTopics: string;
  viewTime: string;
  inboxLabel: string;
  allTags: string;
  clearFilters: string;
  refreshTooltip: string;
  syncingLabel: string;
  syncedRevTooltip: (rev: number, nodeName: string) => string;
  offlineTitle: string;
  offlineBody: string;
  backToProjects: string;
  retrySync: string;
  noMatchingSessions: string;
  emptyFolderHint: string;
  pinnedBadge: string;
  offlineNodeBadge: string;
  activeSessionPillLabel: string;
  fileAction: string;
  filePopoverTitle: string;
  folderLabel: string;
  pinLabel: string;
  pinHint: string;
  tagsLabel: string;
  addTagPlaceholder: string;
  addTagAction: string;
  tagLimitReached: (max: number) => string;
  aliasFoldHint: (canonicalName: string) => string;
  digestLabel: string;
  digestPlaceholder: string;
  saveAction: string;
  savingAction: string;
  cancelAction: string;
  timeBuckets: Record<TimeBucketId, string>;
}

const ZH_MESSAGES: KnowledgeMessages = {
  viewTopics: "主题文件夹",
  viewTime: "时间视图",
  inboxLabel: "收件箱",
  allTags: "全部标签",
  clearFilters: "清除筛选",
  refreshTooltip: "同步知识视图",
  syncingLabel: "同步中…",
  syncedRevTooltip: (rev, nodeName) => `已与 ${nodeName} 同步 · 版本 r${rev}`,
  offlineTitle: "知识主节点未在线",
  offlineBody: "当你的桌面主节点上线后，主题文件夹、动态时间视图与规范标签将自动同步，不影响正常使用项目会话。",
  backToProjects: "返回项目视图",
  retrySync: "重试同步",
  noMatchingSessions: "没有符合当前筛选条件的会话。",
  emptyFolderHint: "暂无归档会话",
  pinnedBadge: "已固定",
  offlineNodeBadge: "离线节点",
  activeSessionPillLabel: "当前会话归档",
  fileAction: "归档",
  filePopoverTitle: "归档与标签",
  folderLabel: "主题文件夹",
  pinLabel: "固定归档位置",
  pinHint: "保护此会话不被自动整理覆盖",
  tagsLabel: "规范标签",
  addTagPlaceholder: "输入标签后回车…",
  addTagAction: "添加",
  tagLimitReached: (max) => `每个会话最多 ${max} 个标签`,
  aliasFoldHint: (canonicalName) => `将自动归一为 #${canonicalName}`,
  digestLabel: "一句话摘要",
  digestPlaceholder: "可选：140 字以内的进展结论…",
  saveAction: "保存更改",
  savingAction: "提交中…",
  cancelAction: "取消",
  timeBuckets: {
    today: "今天",
    week: "本周",
    month: "本月",
    earlier: "更早",
  },
};

const EN_MESSAGES: KnowledgeMessages = {
  viewTopics: "Topics",
  viewTime: "Time",
  inboxLabel: "Inbox",
  allTags: "All tags",
  clearFilters: "Clear filters",
  refreshTooltip: "Sync knowledge view",
  syncingLabel: "Syncing…",
  syncedRevTooltip: (rev, nodeName) => `Synced with ${nodeName} · rev ${rev}`,
  offlineTitle: "Knowledge authority offline",
  offlineBody:
    "Topic folders, dynamic time views, and canonical tags sync automatically once a Primary Authority node is online. Project sessions continue working normally.",
  backToProjects: "Back to Projects",
  retrySync: "Retry sync",
  noMatchingSessions: "No sessions match the current filter.",
  emptyFolderHint: "No filed sessions yet",
  pinnedBadge: "Pinned",
  offlineNodeBadge: "Offline node",
  activeSessionPillLabel: "Active session filing",
  fileAction: "File",
  filePopoverTitle: "File & Tag Session",
  folderLabel: "Topic folder",
  pinLabel: "Pin placement",
  pinHint: "Prevent autonomous curation from moving this session",
  tagsLabel: "Canonical tags",
  addTagPlaceholder: "Add tag and press Enter…",
  addTagAction: "Add",
  tagLimitReached: (max) => `Up to ${max} tags per session`,
  aliasFoldHint: (canonicalName) => `Folds into #${canonicalName}`,
  digestLabel: "1-line digest",
  digestPlaceholder: "Optional concise summary (<= 140 chars)…",
  saveAction: "Save",
  savingAction: "Saving…",
  cancelAction: "Cancel",
  timeBuckets: {
    today: "Today",
    week: "This Week",
    month: "This Month",
    earlier: "Earlier",
  },
};

export function getKnowledgeMessages(locale: Locale): KnowledgeMessages {
  return locale === "en" ? EN_MESSAGES : ZH_MESSAGES;
}
