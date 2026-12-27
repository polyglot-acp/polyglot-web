import { useMemo, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, Folder, Pin, Plus, Tag, X } from "lucide-react";

import type { KnowledgeMessages } from "./i18n";
import {
  getTagDisplayLabel,
  normalizeTagName,
  resolveTagToCanonicalId,
  type KnowledgeSessionItem,
  type KnowledgeState,
} from "./knowledgeStore";
import {
  KNOWLEDGE_GUARDRAILS,
  type TagEntry,
  type TopicFolder,
} from "./types";
import type { FileSessionMutationInput } from "./useKnowledge";

export interface SessionFilingPopoverProps {
  item: KnowledgeSessionItem;
  state: KnowledgeState;
  activeFolders: readonly TopicFolder[];
  activeTags: readonly TagEntry[];
  messages: KnowledgeMessages;
  disabled?: boolean;
  saving?: boolean;
  trigger: React.ReactNode;
  onSave: (input: FileSessionMutationInput) => Promise<boolean> | boolean;
}

interface SessionFilingFormProps {
  item: KnowledgeSessionItem;
  state: KnowledgeState;
  activeFolders: readonly TopicFolder[];
  activeTags: readonly TagEntry[];
  messages: KnowledgeMessages;
  saving: boolean;
  onClose: () => void;
  onSave: (input: FileSessionMutationInput) => Promise<boolean> | boolean;
}

/**
 * Mounted strictly while the popover is open so closed rows incur zero form
 * state/memos and incoming `nodes` updates never wipe in-progress user edits.
 */
function SessionFilingForm({
  item,
  state,
  activeFolders,
  activeTags,
  messages,
  saving,
  onClose,
  onSave,
}: SessionFilingFormProps) {
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(item.folderId);
  const [userPinned, setUserPinned] = useState<boolean>(item.userPinned);
  const [selectedTags, setSelectedTags] = useState<string[]>(item.topicTags);
  const [digestSummary, setDigestSummary] = useState<string>(item.digestSummary ?? "");
  const [tagDraft, setTagDraft] = useState("");

  const draftAliasTarget = useMemo(() => {
    const norm = normalizeTagName(tagDraft);
    if (!norm) return null;
    const alias = state.aliasesByNorm[norm];
    if (!alias) return null;
    return getTagDisplayLabel(alias.canonicalTagId, state.tagsById);
  }, [state.aliasesByNorm, state.tagsById, tagDraft]);

  const atTagLimit = selectedTags.length >= KNOWLEDGE_GUARDRAILS.maxTagsPerItem;

  function toggleTag(tagId: string) {
    const canonical = resolveTagToCanonicalId(tagId, state.tagsById, state.aliasesByNorm);
    if (!canonical) return;
    setSelectedTags((prev) => {
      if (prev.includes(canonical)) {
        return prev.filter((t) => t !== canonical);
      }
      if (prev.length >= KNOWLEDGE_GUARDRAILS.maxTagsPerItem) {
        return prev;
      }
      return [...prev, canonical];
    });
  }

  function handleAddDraftTag() {
    const resolved = resolveTagToCanonicalId(tagDraft, state.tagsById, state.aliasesByNorm);
    if (!resolved) return;
    setSelectedTags((prev) => {
      if (prev.includes(resolved) || prev.length >= KNOWLEDGE_GUARDRAILS.maxTagsPerItem) {
        return prev;
      }
      return [...prev, resolved];
    });
    setTagDraft("");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await onSave({
      anchor: {
        nodeId: item.nodeId,
        sessionId: item.sessionId,
        entryId: null,
      },
      folderId: selectedFolderId,
      tags: selectedTags,
      userPinned,
      digestSummary: digestSummary.trim() || null,
    });
    if (ok) {
      onClose();
    }
  }

  return (
    <form className="kb-popover-form" onSubmit={(e) => void handleSubmit(e)}>
      <div className="kb-popover-header">
        <span className="kb-popover-title">{messages.filePopoverTitle}</span>
        <button
          type="button"
          className="kb-icon-btn"
          aria-label={messages.cancelAction}
          onClick={onClose}
        >
          <X size={13} />
        </button>
      </div>

      <div className="kb-popover-session-preview" title={item.title}>
        {item.title}
      </div>

      <div className="kb-field">
        <label className="kb-field-label" htmlFor={`kb-folder-${item.sessionKey}`}>
          <Folder size={11} />
          <span>{messages.folderLabel}</span>
        </label>
        <select
          id={`kb-folder-${item.sessionKey}`}
          className="kb-select"
          value={selectedFolderId ?? ""}
          onChange={(e) => setSelectedFolderId(e.target.value || null)}
        >
          <option value="">{messages.inboxLabel}</option>
          {activeFolders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folder.name}
            </option>
          ))}
        </select>
      </div>

      <label className="kb-pin-toggle">
        <input
          type="checkbox"
          checked={userPinned}
          onChange={(e) => setUserPinned(e.target.checked)}
        />
        <Pin size={12} className={userPinned ? "kb-pin-icon active" : "kb-pin-icon"} />
        <div className="kb-pin-copy">
          <span className="kb-pin-title">{messages.pinLabel}</span>
          <span className="kb-pin-hint">{messages.pinHint}</span>
        </div>
      </label>

      <div className="kb-field">
        <div className="kb-field-label-row">
          <span className="kb-field-label">
            <Tag size={11} />
            <span>{messages.tagsLabel}</span>
          </span>
          <span className="kb-field-counter">
            {selectedTags.length}/{KNOWLEDGE_GUARDRAILS.maxTagsPerItem}
          </span>
        </div>

        {selectedTags.length > 0 && (
          <div className="kb-chip-list">
            {selectedTags.map((tagId) => (
              <button
                key={tagId}
                type="button"
                className="kb-chip active"
                onClick={() => toggleTag(tagId)}
              >
                <span>#{getTagDisplayLabel(tagId, state.tagsById)}</span>
                <X size={10} />
              </button>
            ))}
          </div>
        )}

        {activeTags.length > 0 && (
          <div className="kb-chip-list">
            {activeTags
              .filter((t) => !selectedTags.includes(t.id))
              .slice(0, 10)
              .map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  className="kb-chip"
                  disabled={atTagLimit}
                  onClick={() => toggleTag(tag.id)}
                >
                  <Plus size={9.5} />
                  <span>{tag.canonicalName}</span>
                </button>
              ))}
          </div>
        )}

        <div className="kb-tag-input-row">
          <input
            type="text"
            className="kb-input"
            value={tagDraft}
            disabled={atTagLimit}
            placeholder={
              atTagLimit
                ? messages.tagLimitReached(KNOWLEDGE_GUARDRAILS.maxTagsPerItem)
                : messages.addTagPlaceholder
            }
            aria-label={messages.tagsLabel}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddDraftTag();
              }
            }}
          />
          <button
            type="button"
            className="kb-btn-secondary"
            disabled={atTagLimit || !normalizeTagName(tagDraft)}
            onClick={handleAddDraftTag}
          >
            {messages.addTagAction}
          </button>
        </div>
        {draftAliasTarget && (
          <div className="kb-alias-hint">{messages.aliasFoldHint(draftAliasTarget)}</div>
        )}
      </div>

      <div className="kb-field">
        <label className="kb-field-label" htmlFor={`kb-digest-${item.sessionKey}`}>
          <span>{messages.digestLabel}</span>
        </label>
        <input
          id={`kb-digest-${item.sessionKey}`}
          type="text"
          className="kb-input"
          maxLength={KNOWLEDGE_GUARDRAILS.maxDigestSummaryChars}
          value={digestSummary}
          placeholder={messages.digestPlaceholder}
          onChange={(e) => setDigestSummary(e.target.value)}
        />
      </div>

      <div className="kb-popover-actions">
        <button type="button" className="kb-btn-secondary" onClick={onClose}>
          {messages.cancelAction}
        </button>
        <button type="submit" className="kb-btn-primary" disabled={saving}>
          <Check size={12} />
          <span>{saving ? messages.savingAction : messages.saveAction}</span>
        </button>
      </div>
    </form>
  );
}

export function SessionFilingPopover({
  item,
  state,
  activeFolders,
  activeTags,
  messages,
  disabled = false,
  saving = false,
  trigger,
  onSave,
}: SessionFilingPopoverProps) {
  const [open, setOpen] = useState(false);

  return (
    <Popover.Root open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="kb-popover"
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          onClick={(e) => e.stopPropagation()}
        >
          {open && (
            <SessionFilingForm
              key={item.sessionKey}
              item={item}
              state={state}
              activeFolders={activeFolders}
              activeTags={activeTags}
              messages={messages}
              saving={saving}
              onClose={() => setOpen(false)}
              onSave={onSave}
            />
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
