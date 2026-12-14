export interface ExtractedPage {
  pageNumber: number;
  markdown: string;
}

export interface DocumentChunkInput {
  pageNumber: number;
  content: string;
}

export interface EmbeddedChunkInput extends DocumentChunkInput {
  embedding: number[];
}

export interface DocumentSummary {
  id: string;
  groupKey: string;
  filename: string;
  version: number;
  isActive: boolean;
  chunkCount: number;
  createdAt: Date;
}

export interface StoredDocumentMeta {
  id: string;
  userId: string;
  filePath: string;
}
