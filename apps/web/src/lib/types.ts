export interface AuthUser {
  id: string;
  email: string;
  createdAt?: string;
}

export interface DocumentSummary {
  id: string;
  groupKey: string;
  filename: string;
  version: number;
  isActive: boolean;
  chunkCount: number;
  createdAt: string;
}

export interface ChatCitation {
  chunkId: string;
  documentId: string;
  filename: string;
  pageNumber: number;
  snippet: string;
}

export interface ChatResponse {
  answer: string;
  abstained: boolean;
  citations: ChatCitation[];
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  abstained?: boolean;
  citations?: ChatCitation[];
  error?: string;
}
