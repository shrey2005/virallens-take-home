import type { AuthUser, ChatResponse, DocumentSummary } from "./types";

const DEFAULT_API_BASE_URL = "http://localhost:4000";

function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  const base = configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  return base.replace(/\/+$/, "");
}

/** Typed HTTP error returned by the Express API. */
export class ApiClientError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
  }
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: unknown };
    if (typeof data?.error === "string" && data.error.trim().length > 0) {
      return data.error;
    }
  } catch {
    // Fall back to HTTP status text when response body is not JSON.
  }
  return response.statusText || `Request failed with status ${response.status}`;
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}${path}`, {
      ...init,
      headers,
      credentials: "include",
    });
  } catch {
    throw new ApiClientError(0, "Unable to reach the API server. Ensure it is running.");
  }

  if (!response.ok) {
    throw new ApiClientError(response.status, await parseErrorMessage(response));
  }

  return (await response.json()) as T;
}

/** Fetches the currently authenticated user via cookie session. */
export async function getMe(): Promise<AuthUser> {
  const data = await requestJson<{ user: AuthUser }>("/api/auth/me", { method: "GET" });
  return data.user;
}

/** Creates a new user account and sets the session cookie. */
export async function signup(email: string, password: string): Promise<AuthUser> {
  const data = await requestJson<{ user: AuthUser }>("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  return data.user;
}

/** Authenticates an existing user and sets the session cookie. */
export async function login(email: string, password: string): Promise<AuthUser> {
  const data = await requestJson<{ user: AuthUser }>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  return data.user;
}

/** Clears the session cookie on the API server. */
export async function logout(): Promise<void> {
  await requestJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
}

/** Lists active documents owned by the authenticated user. */
export async function listDocuments(): Promise<DocumentSummary[]> {
  const data = await requestJson<{ documents: DocumentSummary[] }>("/api/documents", {
    method: "GET",
  });
  return data.documents;
}

/** Uploads a PDF document or creates a new version replacing an existing document. */
export async function uploadDocument(params: {
  file: File;
  replaceDocumentId?: string;
}): Promise<DocumentSummary> {
  const formData = new FormData();
  formData.append("file", params.file);
  if (params.replaceDocumentId) {
    formData.append("replaceDocumentId", params.replaceDocumentId);
  }

  const data = await requestJson<{ document: DocumentSummary }>("/api/documents", {
    method: "POST",
    body: formData,
  });
  return data.document;
}

/** Deletes a document and cascades to its chunks/embeddings. */
export async function deleteDocument(documentId: string): Promise<void> {
  await requestJson<{ ok: boolean; id: string }>(
    `/api/documents/${encodeURIComponent(documentId)}`,
    { method: "DELETE" },
  );
}

/** Submits a grounded RAG question against the user's active documents. */
export async function askQuestion(question: string): Promise<ChatResponse> {
  return requestJson<ChatResponse>("/api/chat", {
    method: "POST",
    body: JSON.stringify({ question }),
  });
}
