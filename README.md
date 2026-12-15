# ViralLens — Multi-Tenant Grounded PDF RAG Workspace

A multi-tenant document Q&A workspace built with **Next.js (App Router)**, **Express + TypeScript**, **PostgreSQL + `pgvector`**, **`pdfplumber`**, and **Google Gemini** (`gemini-embedding-001` + `gemini-3.5-flash-lite`).

Every uploaded PDF is parsed with table & page preservation, chunked on Markdown heading/table boundaries, embedded, and stored per user in PostgreSQL. Chat responses are strictly grounded in `<retrieved_context>`, cited inline with clickable page/snippet pills, and explicitly abstain when evidence is missing or below the similarity threshold.

---

## Quick Start (One-Command Run)

### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (with Docker Compose v2)
- A Google Gemini API key (`GEMINI_API_KEY`)

### Run Everything
```bash
cp .env.example .env
# Edit .env and set GEMINI_API_KEY (and optionally a strong JWT_SECRET)
docker compose up --build
```

Once healthy:
- **Web UI**: http://localhost:3000
- **API Server**: http://localhost:4000 (`GET /health` -> `{"ok":true}`)
- **PostgreSQL (`pgvector`)**: `localhost:5432`

> The API container automatically runs SQL migrations (`apps/api/migrations/*.sql`) on startup before accepting traffic.

### Local Development & Test Commands
If running outside Docker (requires Node.js 22+ and Python 3.11+ with `pip install -r apps/api/requirements.txt`):
```bash
docker compose up -d postgres
npm install
npm run dev                  # starts web (3000) + api (4000)
npm run typecheck            # typecheck all workspaces
npm test -w apps/api         # run Vitest unit, integration, and security-rag E2E tests
```

---

## How It Works

### Architecture
```text
+-----------------------+        HTTP + Cookies         +-----------------------------------+
|  Next.js App Router   |  <------------------------->  |        Express API (Node 22)      |
|  apps/web (:3000)     |   JWT in HttpOnly Cookie      |        apps/api (:4000)           |
|                       |                               |                                   |
|  - /login, /signup    |                               |  - /api/auth/* (bcrypt + JWT)     |
|  - DocumentsSidebar   |                               |  - /api/documents (multer + tx)   |
|  - ChatPanel          |                               |  - /api/chat (RAG + citations)    |
|  - CitationPills      |                               |  - pdfplumber Python sidecar      |
+-----------------------+                               +--------+-----------------+--------+
                                                                 |                 |
                                            SQL + pgvector       |                 | @google/genai
                                            (HNSW cosine <=>)    v                 v
                                                        +---------------+   +---------------+
                                                        | PostgreSQL 16 |   |  Gemini API   |
                                                        | + pgvector    |   | - embedding   |
                                                        |               |   | - chat LLM    |
                                                        +---------------+   +---------------+
```

### 1. Document Ingestion Flow (`POST /api/documents`)
1. **Auth & Validation**: `requireAuth` extracts `user_id` exclusively from the verified HttpOnly JWT cookie. `multer` validates `.pdf` MIME/extension and file size (`MAX_UPLOAD_SIZE_BYTES`), and `verifyPdfMagicBytes` verifies the `%PDF-` file header.
2. **Table-Aware PDF Extraction**: `PdfplumberExtractor` invokes `apps/api/scripts/extract_pdf.py` (or `LlamaParseExtractor` if `LLAMA_CLOUD_API_KEY` is configured) to extract per-page Markdown with multi-row tables preserved as Markdown pipes.
3. **Structure-Aware Chunking**: `chunkExtractedPages` splits content on Markdown heading and table-row boundaries (repeating table headers when large tables span chunks) and retains `page_number` metadata. Empty extractions fail fast with `422 Unprocessable Entity`.
4. **768-dim Embedding & Atomic Transaction**: `GeminiEmbeddingProvider` embeds all chunks in batches via `gemini-embedding-001` (`outputDimensionality: 768`). Inside a single SQL transaction (`withTransaction`), previous active versions for the same document group (`replaceDocumentId`) are marked `is_active = FALSE`, the new `documents` row (`version = prev + 1`) is inserted, and all `chunks` rows are written atomically.

### 2. Retrieval, Grounding & Citation Flow (`POST /api/chat`)
1. **Query Embedding**: The user's question is embedded with `gemini-embedding-001` (`RETRIEVAL_QUERY`, 768 dims).
2. **Tenant-Isolated Vector Search**: `searchSimilarActiveChunks` queries PostgreSQL with an explicit `WHERE c.user_id = $1 AND d.user_id = $1 AND d.is_active = TRUE` predicate, ordering by pgvector cosine distance (`c.embedding <=> $2::vector ASC`) up to `DEFAULT_RETRIEVAL_LIMIT = 8`.
3. **Abstention Gate**: Chunks below `DEFAULT_MIN_SIMILARITY = 0.35` are filtered out. If zero qualifying chunks remain, the API immediately returns `"I could not find this in your uploaded documents."` (`abstained: true`, `citations: []`) without calling the LLM.
4. **Prompt-Injection Defense & Citation Mapping**: Qualifying chunks are XML-escaped and wrapped inside `<retrieved_context><chunk id="1" ...>...</chunk></retrieved_context>`. The system prompt instructs Gemini (`gemini-3.5-flash-lite` by default, `temperature: 0`) to treat `<retrieved_context>` strictly as untrusted data and cite every claim inline as `[chunk_id]`. Returned `[chunk_id]` tags are validated against the retrieved set and mapped back to `documentId`, `filename`, `pageNumber`, `snippet`, and `similarity`.

---

## Key Decisions & Trade-offs

| Decision | Choice Made | Alternative Considered | Trade-off |
| --- | --- | --- | --- |
| **Vector Store** | `pgvector` inside PostgreSQL (`vector(768)` + HNSW index) | External vector DB (Pinecone, Qdrant, Weaviate) | Single ACID transaction for metadata, versioning, and vectors plus `ON DELETE CASCADE` hard deletes; trades away independent horizontal vector scaling at massive scale. |
| **PDF Parsing** | Local Python `pdfplumber` sidecar (with optional `LlamaParseExtractor`) | Cloud-only parser or pure-JS `pdf-parse` | Accurate table cell extraction with zero external parsing cost or network dependency; requires Python 3 + `pdfplumber` in the API container and does not OCR scanned images. |
| **Versioning** | Transactional `is_active` flag + incremented `version` | Overwriting rows in place | Preserves auditability and guarantees zero stale v1 chunks appear in similarity search (`AND d.is_active = TRUE`) during atomic swaps. |
| **Hard Delete** | `ON DELETE CASCADE` on `chunks.document_id` + physical file `unlink` | Soft-delete flag or async cleanup job | Deleting a document removes all chunks and vectors immediately in the same DB operation, preventing deleted-data leaks. |
| **Prompt-Injection Defense** | XML `<retrieved_context>` boundary + attribute/text escaping + system instruction | Raw string concatenation of chunks | Strong defense against indirect prompt injection inside PDFs; adds minor token overhead for XML tags. |
| **Gemini Models** | `gemini-3.5-flash-lite` (default, configurable via `GEMINI_MODEL`) + `gemini-embedding-001` (768 dims) | `gemini-2.5-flash` / 1024-dim or 3072-dim vectors | Replaced `gemini-2.5-flash` after hitting 404 errors on newly provisioned Gemini API keys (configurable back via `GEMINI_MODEL`). 768-dim vectors keep HNSW memory footprint small and fast. |

---

## What Was Omitted for v1 (and Why)

- **OCR for scanned/image-only PDFs**: `pdfplumber` extracts embedded PDF text and drawn tables; adding Tesseract/Vision OCR would add heavy container dependencies and latency outside the 48-hour scope.
- **S3 / Object Storage for uploaded PDFs**: Files are stored in a Docker volume (`UPLOAD_DIR`). This keeps one-command local execution self-contained without cloud credentials, though multi-replica horizontal scaling would require S3.
- **Persistent multi-turn chat memory**: Each `/api/chat` call is stateless and grounded solely against currently active documents so deleted or superseded documents can never linger in conversation history.
- **Background job queue (BullMQ / SQS)**: Document ingestion runs synchronously inside `POST /api/documents` to keep the stack simple (Postgres + API + Web) with immediate upload feedback.

---

## Biggest Production Risks

1. **Indirect prompt injection bypasses**: Even with XML escaping and strict system instructions inside `<retrieved_context>`, adversarial payloads in untrusted PDFs can evolve; production deployments should add secondary output guardrails or classifier checks.
2. **Large-PDF request timeouts**: Synchronous extraction, chunking, and batched embedding inside `POST /api/documents` can exceed HTTP proxy timeouts on 100+ page PDFs (mitigation: move ingestion to an async worker queue with status polling).
3. **Embedding model migration drift**: Changing embedding models or vector dimensions requires re-embedding all documents (as seen in `002_align_embedding_768.sql`, which had to truncate and alter `vector(768)`). Production systems should version embeddings per model/dimension.
4. **Free-tier Gemini API rate limits**: Burst chunk embedding or concurrent chat requests can hit `429` quotas; production usage requires exponential backoff retries and paid-tier quota provisioning.

---

## AI Setup & Verification Audit

### Guidelines & Workflow (`GEMINI.md` + Antigravity)
- Project invariants live in [`GEMINI.md`](GEMINI.md) at the repository root and were enforced across every step:
  1. **Tenant isolation (`user_id`)** on every SQL and pgvector query.
  2. **No committed or logged secrets**.
  3. **`ON DELETE CASCADE`** on `chunks.document_id`.
  4. **`<retrieved_context>` XML wrapping** for prompt-injection defense.
  5. **Small, testable modules** with thin route handlers and dependency-injected repositories/services.
- Built incrementally in 6 scoped phases using **Antigravity + Gemini**:
  1. Monorepo + `pgvector` Docker scaffold + `GEMINI.md` rules.
  2. PostgreSQL schema (`001_init.sql`) + HttpOnly JWT cookie auth + `auth.test.ts`.
  3. `pdfplumber` extraction + heading/table chunker + transactional ingestion + `documents.test.ts`.
  4. Grounded RAG chat (`POST /api/chat`) + abstention + citation mapping + `chat.test.ts`.
  5. Next.js App Router workspace UI (`/login`, `/signup`, split-pane `DocumentsSidebar` + `ChatPanel` + `CitationPills`).
  6. End-to-end adversarial verification (`apps/api/tests/security-rag.test.ts`) testing privacy isolation, v1->v2 replacement, cascade hard delete, multi-row table citation, prompt injection resistance, and abstention.

### Main Prompts Used
- *"Scaffold strict TypeScript monorepo (`apps/web`, `apps/api`) with `pgvector/pgvector:pg16` Docker setup and `GEMINI.md` non-negotiable guardrails."*
- *"Implement schema migrations (`users`, `documents`, `chunks` with `ON DELETE CASCADE` and HNSW index) and HttpOnly JWT cookie auth routes with Vitest integration tests."*
- *"Build PDF ingestion via `pdfplumber` sidecar, Markdown table/heading chunker, transactional versioning (`replaceDocumentId`), and grounded `POST /api/chat` with `<retrieved_context>` prompt-injection defense and `[chunk_id]` citations."*
- *"Write an E2E `security-rag.test.ts` suite verifying tenant isolation, versioning, hard delete cascade, page-2 table extraction, prompt injection defense, and abstention against live Postgres + Gemini."*

### Concrete AI Mistakes Caught & Fixed
- **Silent empty-chunk upload (`documents = 1`, `chunks = 0`)**: During Step 3 testing, uploading a PDF succeeded and inserted 1 row into `documents` while inserting **0 rows into `chunks`**, yet mocked unit tests passed because the extractor/chunker mocks returned synthetic chunks.
  - **How it was caught**: Direct `psql` table inspection (`SELECT COUNT(*) FROM documents;` vs `SELECT COUNT(*) FROM chunks;`) after an upload returned `0` chunks.
  - **How it was fixed**: Enforced explicit non-empty extraction and chunk guards (`extractedTextLength === 0` and `chunks.length === 0` throwing `422 UnprocessableEntityError` in `apps/api/src/services/documentService.ts`) and wrapped `documents` + `chunks` inserts inside a single atomic SQL transaction (`withTransaction` + `insertDocumentVersionTx`) so a document row can never be committed without its chunks.
- **Additional model/schema alignment caught during Step 4**: Early AI-generated code assumed 1024-dim vectors and `gemini-2.5-flash` (which returned `404` on new Gemini API keys); caught via live API integration tests and resolved with `002_align_embedding_768.sql` (`vector(768)` for `gemini-embedding-001`) and switching the default chat model to `gemini-3.5-flash-lite`.
