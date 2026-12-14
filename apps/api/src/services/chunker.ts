import type { DocumentChunkInput, ExtractedPage } from "../types/documents.js";

export interface ChunkerOptions {
  maxChunkChars?: number;
}

type MarkdownBlock =
  | { kind: "heading"; content: string }
  | { kind: "table"; headerLines: string[]; rowLines: string[] }
  | { kind: "paragraph"; content: string };

const DEFAULT_MAX_CHUNK_CHARS = 1500;
const HEADING_PATTERN = /^#{1,6}\s+\S/;
const TABLE_SEPARATOR_PATTERN = /^\|\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/;

function isTableRowLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.includes("|", 1);
}

function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const rawLine = lines[index] ?? "";
    const trimmed = rawLine.trim();

    if (trimmed.length === 0) {
      index += 1;
      continue;
    }

    if (HEADING_PATTERN.test(trimmed)) {
      blocks.push({ kind: "heading", content: trimmed });
      index += 1;
      continue;
    }

    const nextLine = (lines[index + 1] ?? "").trim();
    if (isTableRowLine(trimmed) && TABLE_SEPARATOR_PATTERN.test(nextLine)) {
      const headerLines = [trimmed, nextLine];
      index += 2;
      const rowLines: string[] = [];

      while (index < lines.length) {
        const candidate = (lines[index] ?? "").trim();
        if (!isTableRowLine(candidate)) {
          break;
        }
        rowLines.push(candidate);
        index += 1;
      }

      blocks.push({ kind: "table", headerLines, rowLines });
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length) {
      const candidateRaw = lines[index] ?? "";
      const candidate = candidateRaw.trim();
      const lookahead = (lines[index + 1] ?? "").trim();

      if (
        candidate.length === 0 ||
        HEADING_PATTERN.test(candidate) ||
        (isTableRowLine(candidate) && TABLE_SEPARATOR_PATTERN.test(lookahead))
      ) {
        break;
      }

      paragraphLines.push(candidateRaw.trimEnd());
      index += 1;
    }

    const paragraph = paragraphLines.join("\n").trim();
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", content: paragraph });
    }
  }

  return blocks;
}

function splitLongParagraph(text: string, maxChunkChars: number): string[] {
  if (text.length <= maxChunkChars) {
    return [text];
  }

  const lines = text.split("\n");
  const parts: string[] = [];
  let buffer = "";

  const pushPart = (value: string): void => {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      parts.push(trimmed);
    }
  };

  for (const line of lines) {
    const candidate = buffer.length > 0 ? `${buffer}\n${line}` : line;
    if (candidate.length <= maxChunkChars) {
      buffer = candidate;
      continue;
    }

    if (buffer.length > 0) {
      pushPart(buffer);
      buffer = "";
    }

    if (line.length <= maxChunkChars) {
      buffer = line;
      continue;
    }

    const words = line.split(/\s+/);
    let wordBuffer = "";
    for (const word of words) {
      const nextWordBuffer = wordBuffer.length > 0 ? `${wordBuffer} ${word}` : word;
      if (nextWordBuffer.length <= maxChunkChars) {
        wordBuffer = nextWordBuffer;
      } else {
        if (wordBuffer.length > 0) {
          pushPart(wordBuffer);
          wordBuffer = word;
        } else {
          pushPart(word);
          wordBuffer = "";
        }
      }
    }
    if (wordBuffer.length > 0) {
      buffer = wordBuffer;
    }
  }

  if (buffer.length > 0) {
    pushPart(buffer);
  }

  return parts;
}

function splitTableByRow(
  headerLines: string[],
  rowLines: string[],
  maxChunkChars: number,
): string[] {
  const headerText = headerLines.join("\n");
  if (rowLines.length === 0) {
    return [headerText];
  }

  const fullTable = `${headerText}\n${rowLines.join("\n")}`;
  if (fullTable.length <= maxChunkChars) {
    return [fullTable];
  }

  const chunks: string[] = [];
  let currentRows: string[] = [];

  for (const row of rowLines) {
    const candidateRows = [...currentRows, row];
    const candidate = `${headerText}\n${candidateRows.join("\n")}`;

    if (candidate.length <= maxChunkChars || currentRows.length === 0) {
      currentRows = candidateRows;
      continue;
    }

    chunks.push(`${headerText}\n${currentRows.join("\n")}`);
    currentRows = [row];
  }

  if (currentRows.length > 0) {
    chunks.push(`${headerText}\n${currentRows.join("\n")}`);
  }

  return chunks;
}

/**
 * Chunks extracted Markdown pages along heading and table boundaries,
 * never splitting mid-table row, and attaches page_number to each chunk.
 */
export function chunkExtractedPages(
  pages: readonly ExtractedPage[],
  options: ChunkerOptions = {},
): DocumentChunkInput[] {
  const maxChunkChars = options.maxChunkChars ?? DEFAULT_MAX_CHUNK_CHARS;
  if (maxChunkChars <= 0) {
    throw new Error("maxChunkChars must be a positive integer");
  }

  const chunks: DocumentChunkInput[] = [];

  for (const page of pages) {
    const blocks = parseMarkdownBlocks(page.markdown);
    let activeChunk = "";

    const flush = (): void => {
      const trimmed = activeChunk.trim();
      if (trimmed.length > 0) {
        chunks.push({
          pageNumber: page.pageNumber,
          content: trimmed,
        });
      }
      activeChunk = "";
    };

    const appendText = (text: string): void => {
      if (activeChunk.length === 0) {
        activeChunk = text;
        return;
      }

      const candidate = `${activeChunk}\n\n${text}`;
      if (candidate.length <= maxChunkChars) {
        activeChunk = candidate;
      } else {
        flush();
        activeChunk = text;
      }
    };

    for (const block of blocks) {
      if (block.kind === "heading") {
        if (activeChunk.length > 0) {
          flush();
        }
        activeChunk = block.content;
        continue;
      }

      if (block.kind === "table") {
        const tableSegments = splitTableByRow(block.headerLines, block.rowLines, maxChunkChars);
        for (let i = 0; i < tableSegments.length; i += 1) {
          const segment = tableSegments[i]!;
          if (i === 0 && activeChunk.length > 0) {
            const combined = `${activeChunk}\n\n${segment}`;
            if (combined.length <= maxChunkChars) {
              activeChunk = combined;
            } else {
              flush();
              activeChunk = segment;
            }
          } else {
            flush();
            activeChunk = segment;
          }
        }
        continue;
      }

      const paragraphParts = splitLongParagraph(block.content, maxChunkChars);
      for (const part of paragraphParts) {
        appendText(part);
      }
    }

    flush();
  }

  return chunks;
}
