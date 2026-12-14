"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { ApiClientError, deleteDocument, uploadDocument } from "@/lib/apiClient";
import type { DocumentSummary } from "@/lib/types";
import { ConfirmDialog } from "./ConfirmDialog";

export interface DocumentsSidebarProps {
  documents: DocumentSummary[];
  isLoadingDocuments: boolean;
  onDocumentsChanged: () => Promise<void>;
  onUnauthorized: () => void;
}

/** Left sidebar for uploading, versioning, listing, and deleting active PDFs. */
export function DocumentsSidebar({
  documents,
  isLoadingDocuments,
  onDocumentsChanged,
  onUnauthorized,
}: DocumentsSidebarProps) {
  const newUploadInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingReplaceDoc, setPendingReplaceDoc] = useState<DocumentSummary | null>(null);
  const [pendingDeleteDoc, setPendingDeleteDoc] = useState<DocumentSummary | null>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [replacingDocId, setReplacingDocId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isProcessingUpload = isUploading || replacingDocId !== null;

  function handleApiError(error: unknown, fallback: string) {
    if (error instanceof ApiClientError) {
      if (error.status === 401) {
        onUnauthorized();
        return;
      }
      setErrorMessage(error.message);
      return;
    }
    setErrorMessage(fallback);
  }

  async function processFileUpload(file: File, replaceDoc?: DocumentSummary | null) {
    setErrorMessage(null);
    if (replaceDoc) {
      setReplacingDocId(replaceDoc.id);
    } else {
      setIsUploading(true);
    }

    try {
      await uploadDocument({
        file,
        replaceDocumentId: replaceDoc?.id,
      });
      await onDocumentsChanged();
    } catch (error) {
      handleApiError(error, "Failed to upload and process PDF.");
    } finally {
      setIsUploading(false);
      setReplacingDocId(null);
      setPendingReplaceDoc(null);
    }
  }

  async function handleNewFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    await processFileUpload(file, null);
  }

  async function handleReplaceFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const targetDoc = pendingReplaceDoc;
    event.target.value = "";
    if (!file || !targetDoc) {
      setPendingReplaceDoc(null);
      return;
    }
    await processFileUpload(file, targetDoc);
  }

  function startReplaceVersion(doc: DocumentSummary) {
    setErrorMessage(null);
    setPendingReplaceDoc(doc);
    replaceInputRef.current?.click();
  }

  async function handleConfirmDelete() {
    if (!pendingDeleteDoc) return;
    setErrorMessage(null);
    setIsDeleting(true);
    try {
      await deleteDocument(pendingDeleteDoc.id);
      setPendingDeleteDoc(null);
      await onDocumentsChanged();
    } catch (error) {
      setPendingDeleteDoc(null);
      handleApiError(error, "Failed to delete document.");
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-neutral-800 bg-neutral-900/50 md:w-80 md:border-r md:border-b-0 lg:w-96">
      <div className="flex items-center justify-between border-b border-neutral-800 px-4 py-3.5">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-white">Documents</h2>
          <p className="text-xs text-neutral-400">
            {documents.length} active {documents.length === 1 ? "PDF" : "PDFs"}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            newUploadInputRef.current?.click();
          }}
          disabled={isProcessingUpload || isDeleting}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isUploading ? (
            <>
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              <span>Uploading...</span>
            </>
          ) : (
            <span>+ Upload PDF</span>
          )}
        </button>

        <input
          ref={newUploadInputRef}
          type="file"
          accept="application/pdf,.pdf"
          onChange={handleNewFileChange}
          className="hidden"
          aria-label="Upload PDF"
        />
        <input
          ref={replaceInputRef}
          type="file"
          accept="application/pdf,.pdf"
          onChange={handleReplaceFileChange}
          className="hidden"
          aria-label="Upload new document version"
        />
      </div>

      {isProcessingUpload ? (
        <div
          role="status"
          className="flex items-center gap-2.5 border-b border-indigo-500/20 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200"
        >
          <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-indigo-300/30 border-t-indigo-300" />
          <span>
            {replacingDocId
              ? "Processing new document version and embeddings..."
              : "Extracting PDF tables and generating embeddings..."}
          </span>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 border-b border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          <span className="leading-relaxed">{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="shrink-0 rounded px-1.5 py-0.5 text-red-300 hover:bg-red-500/20 hover:text-white"
            aria-label="Dismiss document error"
          >
            ✕
          </button>
        </div>
      ) : null}

      <div className="flex-1 overflow-y-auto p-3">
        {isLoadingDocuments ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-neutral-400">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-600 border-t-neutral-200" />
            <span>Loading documents...</span>
          </div>
        ) : documents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-neutral-800 bg-neutral-950/50 p-5 text-center">
            <p className="text-xs font-medium text-neutral-300">No documents uploaded yet</p>
            <p className="mt-1 text-xs text-neutral-500">
              Upload a PDF to extract tables, index chunks, and start asking cited questions.
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {documents.map((doc) => {
              const isReplacingThis = replacingDocId === doc.id;
              return (
                <li
                  key={doc.id}
                  className="rounded-xl border border-neutral-800 bg-neutral-950/70 p-3 transition hover:border-neutral-700"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p
                      className="min-w-0 flex-1 truncate text-xs font-medium text-neutral-100"
                      title={doc.filename}
                    >
                      {doc.filename}
                    </p>
                    <span className="shrink-0 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-300">
                      v{doc.version}
                    </span>
                  </div>

                  <p className="mt-1 text-[11px] text-neutral-500">
                    {doc.chunkCount} {doc.chunkCount === 1 ? "chunk" : "chunks"} indexed
                  </p>

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => startReplaceVersion(doc)}
                      disabled={isProcessingUpload || isDeleting}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-[11px] font-medium text-neutral-200 transition hover:border-neutral-600 hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isReplacingThis ? (
                        <>
                          <span className="h-3 w-3 animate-spin rounded-full border-2 border-neutral-400/30 border-t-neutral-200" />
                          <span>Updating...</span>
                        </>
                      ) : (
                        <span>Upload New Version</span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setPendingDeleteDoc(doc)}
                      disabled={isProcessingUpload || isDeleting}
                      className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-medium text-red-300 transition hover:bg-red-500/20 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={pendingDeleteDoc !== null}
        title="Delete document?"
        description={
          pendingDeleteDoc
            ? `This will permanently delete "${pendingDeleteDoc.filename}" (v${pendingDeleteDoc.version}) and all indexed chunks and embeddings.`
            : ""
        }
        confirmLabel="Delete"
        isBusy={isDeleting}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
        onCancel={() => setPendingDeleteDoc(null)}
      />
    </aside>
  );
}
