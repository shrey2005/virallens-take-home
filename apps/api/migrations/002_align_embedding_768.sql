DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'chunks'
      AND a.attname = 'embedding'
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND format_type(a.atttypid, a.atttypmod) <> 'vector(768)'
  ) THEN
    DROP INDEX IF EXISTS idx_chunks_embedding_hnsw;
    TRUNCATE TABLE chunks;
    ALTER TABLE chunks ALTER COLUMN embedding TYPE vector(768);
    CREATE INDEX IF NOT EXISTS idx_chunks_embedding_hnsw
      ON chunks USING hnsw (embedding vector_cosine_ops);
  END IF;
END $$;
