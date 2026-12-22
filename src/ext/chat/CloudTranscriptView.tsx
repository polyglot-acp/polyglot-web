import type { RefObject } from "react";
import { ArrowUpRight, Globe } from "lucide-react";

import type {
  CloudSessionRecord,
  ComposerAttachment,
  SessionTelemetry,
} from "../../core/api/types";
import type { Messages } from "../../core/i18n/messages";
import { MarkdownView } from "../../core/ui/MarkdownView";
import { TranscriptEntryList } from "../../core/ui/TranscriptEntryList";

export interface CloudTranscriptViewProps {
  session: CloudSessionRecord;
  streaming: boolean;
  streamingDraft: string;
  activeModel: string;
  telemetry: SessionTelemetry | null;
  messages: Messages;
  showThoughts?: boolean;
  scrollElementRef?: RefObject<HTMLDivElement | null>;
  loadingOlderEntries?: boolean;
  onLoadEarlier?: () => void;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onQuote?: (attachment: ComposerAttachment) => void;
  jumpToEntryRequest?: { entryId: string; nonce: number } | null;
}

export function CloudTranscriptView({
  session,
  streaming,
  streamingDraft,
  activeModel,
  telemetry,
  messages,
  showThoughts = true,
  scrollElementRef,
  loadingOlderEntries = false,
  onLoadEarlier,
  onOpenLightbox,
  onQuote,
  jumpToEntryRequest,
}: CloudTranscriptViewProps) {
  return (
    <>
      <TranscriptEntryList
        sessionId={session.id}
        sessionKey={session.id}
        entries={session.entries}
        showThoughts={showThoughts}
        fallbackAgentId={session.providerId}
        fallbackModel={session.model ?? "default"}
        trackLabel={session.track}
        messages={messages}
        scrollElementRef={scrollElementRef}
        hasMoreBefore={Boolean(session.hasMoreBefore)}
        totalEntryCount={session.entryCount}
        loadingMoreBefore={loadingOlderEntries}
        onLoadEarlier={onLoadEarlier}
        onOpenLightbox={onOpenLightbox}
        onQuote={onQuote}
        jumpToEntryRequest={jumpToEntryRequest}
      />

      {streaming && (
        <div className="turn-assistant">
          <div className="turn-meta">
            <span>{session.providerId}</span>
            <span>·</span>
            <span>{session.model ?? activeModel}</span>
            <span>·</span>
            <span>streaming</span>
          </div>
          <MarkdownView
            content={streamingDraft || " "}
            streaming
            copyLabel={messages.copyCode}
            copiedLabel={messages.copied}
            onOpenLightbox={onOpenLightbox}
          />
        </div>
      )}

      {session.upgradedFrom && (
        <div className="track-divider">
          <span>
            {session.upgradedFrom} → {session.track}
            {session.hydrated ? " · hydrated" : ""}
          </span>
        </div>
      )}

      {telemetry && telemetry.groundingSources.length > 0 && (
        <div className="grounding-strip">
          <span className="pill mono">
            <Globe size={11} />
            {messages.groundingSources}
          </span>
          {telemetry.groundingSources.map((url) => (
            <a
              key={url}
              href={url}
              target="_blank"
              rel="noreferrer"
              className="grounding-link"
            >
              <ArrowUpRight size={11} />
              <span>{url.replace(/^https?:\/\//, "")}</span>
            </a>
          ))}
        </div>
      )}
    </>
  );
}
