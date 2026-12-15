# ViralLens Demo Video Script (2–3 Minutes)

## Part 1 — Live Product Demo (~90 seconds)

### 0:00–0:15 | Launch & Sign Up
- Show `docker compose up --build` already running (`http://localhost:3000` and `http://localhost:4000`).
- Open `http://localhost:3000` -> redirects to `/login` -> click **Create an account** (`/signup`).
- Sign up as **User A** (`alice@acme.test`). Explain that auth uses bcrypt + an HttpOnly JWT cookie, so `user_id` is derived server-side on every request.

### 0:15–0:35 | Upload Table-Heavy PDF
- In the left `DocumentsSidebar`, upload **Acme Cloud Services Pricing and SLA Schedule.pdf** (v1).
- Briefly point out the pipeline running behind the scenes: `pdfplumber` extracts per-page Markdown tables, the chunker preserves table headers/rows with page numbers, `gemini-embedding-001` generates 768-dim vectors, and PostgreSQL persists the document + chunks in a single transaction.

### 0:35–0:55 | Table Cell Query + Inline Citation Snippet
- Ask: *"What is the Annual Fee for the Growth plan?"*
- Show the grounded answer with inline citation pills (e.g. `[1]`).
- Click the citation pill / source card to expand the exact retrieved snippet, filename, similarity score, and **page number** from the table.

### 0:55–1:10 | Unanswerable Question -> Abstention
- Ask an out-of-scope question: *"What is the company's dental insurance reimbursement limit?"*
- Show the explicit abstention (`"I could not find this in your uploaded documents."`) with zero citations—no hallucination.

### 1:10–1:30 | Document Versioning (v1 -> v2) & Hard Delete
- Click **Replace / New Version** on the document and upload **v2** (with updated pricing/terms).
- Re-ask the question -> show the answer updates to v2 only (`is_active = TRUE`), never citing stale v1 data.
- Click **Delete** -> confirm in the modal -> show the document disappears from the sidebar.
- Re-ask the same question -> show it immediately abstains because `ON DELETE CASCADE` removed all chunks atomically.

*(Optional 10s bonus if time permits: show `npm test -w apps/api` passing `security-rag.test.ts`, including User B tenant isolation and prompt-injection defense.)*

---

## Part 2 — Hardest-Defended Decision (~45 seconds)

> **"If I had to defend one architectural decision hardest, it's keeping everything—users, document versions, and 768-dimensional vector embeddings—inside a single PostgreSQL + `pgvector` database instead of adding a separate vector DB like Pinecone or Qdrant."**

### Talking Points
1. **Atomic Versioning & Zero Sync Bugs**: When a user uploads v2 to replace v1, marking v1 `is_active = FALSE`, inserting v2, and writing all new chunk vectors happen inside **one ACID PostgreSQL transaction**. With an external vector DB, dual-writes can fail mid-flight and leak stale v1 chunks into answers.
2. **True Hard Deletes via `ON DELETE CASCADE`**: Deleting a document atomically deletes every chunk and embedding in the same database operation—no orphan vectors, no eventual-consistency window where deleted secrets are still searchable.
3. **Database-Enforced Tenant Isolation**: Every similarity search joins `chunks` and `documents` with `WHERE c.user_id = $1 AND d.user_id = $1 AND d.is_active = TRUE`. Privacy doesn't depend on keeping metadata filters in sync across two different datastores.
4. **Operational Simplicity**: One container (`pgvector/pgvector:pg16`), one migration path, and one `docker compose up --build` command.
