"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ApiClientError, getMe, listDocuments, logout } from "@/lib/apiClient";
import type { AuthUser, DocumentSummary } from "@/lib/types";
import { ChatPanel } from "./ChatPanel";
import { DocumentsSidebar } from "./DocumentsSidebar";

/** Authenticated split-pane workspace (Documents sidebar + Grounded RAG chat). */
export function WorkspaceShell() {
  const router = useRouter();

  const [user, setUser] = useState<AuthUser | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);

  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [isLoadingDocuments, setIsLoadingDocuments] = useState(true);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleUnauthorized = useCallback(() => {
    router.replace("/login");
  }, [router]);

  const refreshDocuments = useCallback(async () => {
    setIsLoadingDocuments(true);
    try {
      const docs = await listDocuments();
      setDocuments(docs);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        handleUnauthorized();
        return;
      }
      throw error;
    } finally {
      setIsLoadingDocuments(false);
    }
  }, [handleUnauthorized]);

  const initializeWorkspace = useCallback(async () => {
    setIsCheckingAuth(true);
    setAuthLoadError(null);
    try {
      const currentUser = await getMe();
      setUser(currentUser);
      setIsCheckingAuth(false);
      await refreshDocuments().catch(() => {
        // Document errors after auth are handled inside the workspace.
      });
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace("/login");
        return;
      }
      setAuthLoadError(
        error instanceof ApiClientError
          ? error.message
          : "Unable to verify session with the API server.",
      );
      setIsCheckingAuth(false);
    }
  }, [refreshDocuments, router]);

  useEffect(() => {
    void initializeWorkspace();
  }, [initializeWorkspace]);

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await logout();
    } finally {
      router.replace("/login");
    }
  }

  if (isCheckingAuth) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-neutral-950 px-4">
        <div className="flex items-center gap-3 text-sm text-neutral-400">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-600 border-t-indigo-400" />
          <span>Verifying session...</span>
        </div>
      </main>
    );
  }

  if (authLoadError || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-neutral-950 px-4">
        <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-6 text-center">
          <h1 className="text-base font-semibold text-white">Session check failed</h1>
          <p className="mt-2 text-sm text-red-300">
            {authLoadError ?? "Not authenticated."}
          </p>
          <div className="mt-5 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                void initializeWorkspace();
              }}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
            >
              Retry
            </button>
            <Link
              href="/login"
              className="rounded-lg border border-neutral-700 bg-neutral-800 px-4 py-2 text-xs font-medium text-neutral-200 hover:bg-neutral-700"
            >
              Go to Sign in
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-neutral-950 text-neutral-100">
      <header className="flex shrink-0 items-center justify-between border-b border-neutral-800 bg-neutral-900/80 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
            VL
          </span>
          <span className="text-sm font-semibold tracking-tight text-white">ViralLens</span>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-neutral-400 sm:inline">{user.email}</span>
          <button
            type="button"
            onClick={() => {
              void handleLogout();
            }}
            disabled={isLoggingOut}
            className="rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-neutral-200 transition hover:bg-neutral-800 disabled:opacity-50"
          >
            {isLoggingOut ? "Signing out..." : "Sign out"}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <DocumentsSidebar
          documents={documents}
          isLoadingDocuments={isLoadingDocuments}
          onDocumentsChanged={refreshDocuments}
          onUnauthorized={handleUnauthorized}
        />
        <ChatPanel
          hasDocuments={documents.length > 0}
          onUnauthorized={handleUnauthorized}
        />
      </div>
    </div>
  );
}
