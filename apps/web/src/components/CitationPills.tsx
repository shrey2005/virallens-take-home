"use client";

import { useState, type ReactNode } from "react";
import type { ChatCitation } from "@/lib/types";

interface RenderedAnswerProps {
  text: string;
  citations: ChatCitation[];
  activeChunkId: string | null;
  onSelectChunk: (chunkId: string) => void;
}

/**
 * Renders assistant text with inline clickable [chunkId] citation pills
 * when the bracket reference matches a returned citation.
 */
export function RenderedCitedAnswer({
  text,
  citations,
  activeChunkId,
  onSelectChunk,
}: RenderedAnswerProps) {
  const citationIds = new Set(citations.map((citation) => citation.chunkId));
  if (citationIds.size === 0) {
    return <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-100">{text}</p>;
  }

  const parts: ReactNode[] = [];
  const pattern = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
  let lastIndex = 0;

  for (const match of text.matchAll(pattern)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIndex) {
      parts.push(text.slice(lastIndex, matchIndex));
    }

    const rawGroup = match[1] ?? "";
    const ids = rawGroup
      .split(",")
      .map((part) => part.trim())
      .filter((id) => citationIds.has(id));

    if (ids.length === 0) {
      parts.push(match[0]);
    } else {
      parts.push(
        <span key={`cite-group-${matchIndex}`} className="mx-0.5 inline-flex items-center gap-1">
          {ids.map((id, idx) => {
            const isSelected = activeChunkId === id;
            return (
              <button
                key={`inline-${matchIndex}-${id}-${idx}`}
                type="button"
                onClick={() => onSelectChunk(id)}
                className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-medium transition ${
                  isSelected
                    ? "border-indigo-400 bg-indigo-500 text-white"
                    : "border-indigo-500/40 bg-indigo-500/15 text-indigo-300 hover:border-indigo-400 hover:bg-indigo-500/30"
                }`}
                aria-expanded={isSelected}
                title={`View source [${id}]`}
              >
                [{id}]
              </button>
            );
          })}
        </span>,
      );
    }

    lastIndex = matchIndex + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-100">{parts}</p>;
}

export interface CitationPillsProps {
  citations: ChatCitation[];
  activeChunkId: string | null;
  onToggleChunk: (chunkId: string) => void;
}

/** Clickable citation pills that expand inline to show filename, pageNumber, and snippet. */
export function CitationPills({ citations, activeChunkId, onToggleChunk }: CitationPillsProps) {
  if (citations.length === 0) {
    return null;
  }

  const activeCitation = citations.find((citation) => citation.chunkId === activeChunkId) ?? null;

  return (
    <div className="mt-3 border-t border-neutral-800/80 pt-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] font-medium uppercase tracking-wider text-neutral-500">
          Sources
        </span>
        {citations.map((citation) => {
          const isSelected = citation.chunkId === activeChunkId;
          return (
            <button
              key={citation.chunkId}
              type="button"
              onClick={() => onToggleChunk(citation.chunkId)}
              aria-expanded={isSelected}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                isSelected
                  ? "border-indigo-400 bg-indigo-500 text-white"
                  : "border-neutral-700 bg-neutral-900 text-neutral-200 hover:border-indigo-500/60 hover:bg-neutral-800"
              }`}
            >
              <span className="font-mono">[{citation.chunkId}]</span>
              <span className="max-w-36 truncate text-[11px] opacity-85">{citation.filename}</span>
              <span className="text-[11px] opacity-70">p.{citation.pageNumber}</span>
            </button>
          );
        })}
      </div>

      {activeCitation ? (
        <div
          role="region"
          aria-label={`Citation ${activeCitation.chunkId} details`}
          className="mt-2.5 rounded-xl border border-indigo-500/30 bg-neutral-950/90 p-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium text-indigo-300">
              <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[11px]">
                [{activeCitation.chunkId}]
              </span>
              <span className="text-neutral-100">{activeCitation.filename}</span>
            </div>
            <span className="rounded-md border border-neutral-800 bg-neutral-900 px-2 py-0.5 text-[11px] text-neutral-300">
              Page {activeCitation.pageNumber}
            </span>
          </div>
          <blockquote className="mt-2 rounded-lg border border-neutral-800 bg-neutral-900/70 p-2.5 font-mono text-[11px] leading-relaxed text-neutral-300">
            {activeCitation.snippet}
          </blockquote>
        </div>
      ) : null}
    </div>
  );
}

/** Stateful wrapper combining inline answer citations and expandable source drawer. */
export function AssistantMessageBody({
  content,
  abstained,
  citations,
}: {
  content: string;
  abstained?: boolean;
  citations: ChatCitation[];
}) {
  const [activeChunkId, setActiveChunkId] = useState<string | null>(null);

  function toggleChunk(chunkId: string) {
    setActiveChunkId((current) => (current === chunkId ? null : chunkId));
  }

  return (
    <div>
      {abstained ? (
        <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          <span>Abstained · Insufficient evidence in uploaded documents</span>
        </div>
      ) : null}

      <RenderedCitedAnswer
        text={content}
        citations={citations}
        activeChunkId={activeChunkId}
        onSelectChunk={toggleChunk}
      />

      <CitationPills
        citations={citations}
        activeChunkId={activeChunkId}
        onToggleChunk={toggleChunk}
      />
    </div>
  );
}
