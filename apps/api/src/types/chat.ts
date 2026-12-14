export interface RetrievedChunk {
  dbChunkId: string;
  documentId: string;
  filename: string;
  pageNumber: number;
  content: string;
  similarity: number;
}

export interface FormattedContextChunk extends RetrievedChunk {
  chunkId: string;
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
