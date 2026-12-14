"use client";

import { useEffect, useRef, useState, type SubmitEvent, type KeyboardEvent } from "react";
import { ApiClientError, askQuestion } from "@/lib/apiClient";
import type { ChatMessage } from "@/lib/types";
import { AssistantMessageBody } from "./CitationPills";

export interface ChatPanelProps {
  hasDocuments: boolean;
  onUnauthorized: () => void;
}

/** Right-hand grounded RAG chat panel with message history and citation inspection. */
export function ChatPanel({ hasDocuments, onUnauthorized }: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  async function submitQuestion() {
    const trimmed = question.trim();
    if (!trimmed || isSending) {
      return;
    }

    setErrorMessage(null);
    const userMessage: ChatMessage = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: "user",
      content: trimmed,
    };

    setMessages((prev) => [...prev, userMessage]);
    setQuestion("");
    setIsSending(true);

    try {
      const response = await askQuestion(trimmed);
      const assistantMessage: ChatMessage = {
        id: `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: "assistant",
        content: response.answer,
        abstained: response.abstained,
        citations: response.citations,
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        onUnauthorized();
        return;
      }

      const message =
        error instanceof ApiClientError ? error.message : "Failed to generate an answer.";
      setErrorMessage(message);
    } finally {
      setIsSending(false);
    }
  }

  function handleFormSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuestion();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitQuestion();
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-neutral-950">
      <div className="flex items-center justify-between border-b border-neutral-800 px-6 py-3.5">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-white">Document Chat</h2>
          <p className="text-xs text-neutral-400">
            Answers are strictly grounded in your active PDFs with inline page citations.
          </p>
        </div>

        {messages.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setErrorMessage(null);
            }}
            disabled={isSending}
            className="rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1 text-xs font-medium text-neutral-300 transition hover:bg-neutral-800 hover:text-white disabled:opacity-50"
          >
            Clear chat
          </button>
        ) : null}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        {messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center">
            <div className="rounded-full border border-neutral-800 bg-neutral-900 px-3 py-1 text-xs font-medium text-neutral-300">
              Grounded Q&amp;A
            </div>
            <h3 className="mt-4 text-lg font-semibold text-white">
              Ask a question about your uploaded PDFs
            </h3>
            <p className="mt-2 text-sm text-neutral-400">
              {hasDocuments
                ? "Every claim is cited with [1] pills linking to the exact filename, page number, and source snippet."
                : "Upload a PDF in the Documents sidebar first, or ask a question to test abstention."}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={
                    message.role === "user"
                      ? "max-w-[85%] rounded-2xl bg-indigo-600 px-4 py-3 text-sm text-white shadow-sm"
                      : `w-full max-w-[92%] rounded-2xl border px-4 py-3.5 shadow-sm ${message.abstained
                        ? "border-amber-500/35 bg-amber-950/20"
                        : "border-neutral-800 bg-neutral-900/80"
                      }`
                  }
                >
                  {message.role === "user" ? (
                    <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
                  ) : (
                    <AssistantMessageBody
                      content={message.content}
                      abstained={message.abstained}
                      citations={message.citations ?? []}
                    />
                  )}
                </div>
              </div>
            ))}

            {isSending ? (
              <div className="flex justify-start">
                <div
                  role="status"
                  className="inline-flex items-center gap-2.5 rounded-2xl border border-neutral-800 bg-neutral-900/80 px-4 py-3 text-xs text-neutral-300"
                >
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-400/30 border-t-indigo-400" />
                  <span>Searching document chunks and generating grounded answer...</span>
                </div>
              </div>
            ) : null}

            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="mx-4 mb-3 flex items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 sm:mx-6"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="rounded px-1.5 py-0.5 text-red-300 hover:bg-red-500/20 hover:text-white"
            aria-label="Dismiss chat error"
          >
            ✕
          </button>
        </div>
      ) : null}

      <form onSubmit={handleFormSubmit} className="border-t border-neutral-800 bg-neutral-900/40 p-4 sm:px-6">
        <div className="mx-auto flex max-w-3xl items-end gap-3">
          <textarea
            rows={2}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isSending}
            placeholder="Ask a question about your documents... (Enter to send, Shift+Enter for new line)"
            aria-label="Question"
            className="min-h-[44px] flex-1 resize-none rounded-xl border border-neutral-700 bg-neutral-950 px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={isSending || question.trim().length === 0}
            className="inline-flex h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-medium text-white transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSending ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                <span>Thinking...</span>
              </>
            ) : (
              <span>Ask</span>
            )}
          </button>
        </div>
      </form>
    </section>
  );
}
