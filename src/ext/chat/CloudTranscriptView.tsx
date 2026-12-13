import { ArrowUpRight, Globe } from "lucide-react";

import type { CloudSessionRecord, SessionTelemetry } from "../../core/api/types";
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
}

export function CloudTranscriptView({
  session,
  streaming,
  streamingDraft,
  activeModel,
  telemetry,
  messages,
}: CloudTranscriptViewProps) {
  return (
    <>
      <TranscriptEntryList
        entries={session.entries}
        fallbackAgentId={session.providerId}
        fallbackModel={session.model ?? "default"}
        trackLabel={session.track}
        messages={messages}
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
