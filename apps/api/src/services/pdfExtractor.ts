import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import { BadRequestError } from "../errors.js";
import type { ExtractedPage } from "../types/documents.js";

const execFileAsync = promisify(execFile);

const extractionResultSchema = z.object({
  pages: z.array(
    z.object({
      pageNumber: z.number().int().positive(),
      markdown: z.string(),
    }),
  ),
});

export interface PdfExtractor {
  extractPages(filePath: string): Promise<ExtractedPage[]>;
}

export interface PdfplumberExtractorOptions {
  pythonBin?: string;
  scriptPath?: string;
  timeoutMs?: number;
}

const DEFAULT_SCRIPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../scripts/extract_pdf.py",
);

/** Extracts per-page Markdown with tables preserved using the local pdfplumber sidecar. */
export class PdfplumberExtractor implements PdfExtractor {
  private readonly pythonBin: string;
  private readonly scriptPath: string;
  private readonly timeoutMs: number;

  constructor(options: PdfplumberExtractorOptions = {}) {
    this.pythonBin = options.pythonBin ?? process.env.PYTHON_BIN ?? "python";
    this.scriptPath = options.scriptPath ?? DEFAULT_SCRIPT_PATH;
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  async extractPages(filePath: string): Promise<ExtractedPage[]> {
    let stdout: string;
    try {
      const result = await execFileAsync(this.pythonBin, [this.scriptPath, filePath], {
        timeout: this.timeoutMs,
        maxBuffer: 25 * 1024 * 1024,
        windowsHide: true,
      });
      stdout = result.stdout;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to extract PDF with pdfplumber";
      throw new BadRequestError(`Unable to extract text from PDF: ${message}`);
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stdout);
    } catch {
      throw new Error("Invalid JSON output from PDF extraction sidecar");
    }

    const validated = extractionResultSchema.parse(parsedJson);
    return validated.pages;
  }
}

export interface LlamaParseExtractorOptions {
  apiKey: string;
  baseUrl?: string;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

interface LlamaParseJsonResult {
  pages?: Array<{
    page?: number;
    md?: string;
    text?: string;
  }>;
}

/** Optional LlamaParse cloud extractor preserving Markdown tables and page numbers. */
export class LlamaParseExtractor implements PdfExtractor {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly pollIntervalMs: number;
  private readonly maxPollAttempts: number;

  constructor(options: LlamaParseExtractorOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "https://api.cloud.llamaindex.ai/api/v1/parsing").replace(
      /\/+$/,
      "",
    );
    this.pollIntervalMs = options.pollIntervalMs ?? 1_500;
    this.maxPollAttempts = options.maxPollAttempts ?? 60;
  }

  async extractPages(filePath: string): Promise<ExtractedPage[]> {
    const fileBytes = await readFile(filePath);
    const form = new FormData();
    form.append(
      "file",
      new Blob([fileBytes], { type: "application/pdf" }),
      path.basename(filePath),
    );

    const uploadRes = await fetch(`${this.baseUrl}/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: form,
    });

    if (!uploadRes.ok) {
      throw new Error(`LlamaParse upload failed with status ${uploadRes.status}`);
    }

    const uploadData = (await uploadRes.json()) as { id?: string };
    if (!uploadData.id) {
      throw new Error("LlamaParse upload did not return a job ID");
    }

    for (let attempt = 0; attempt < this.maxPollAttempts; attempt += 1) {
      const statusRes = await fetch(`${this.baseUrl}/job/${uploadData.id}`, {
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
      });
      if (!statusRes.ok) {
        throw new Error(`LlamaParse status check failed with status ${statusRes.status}`);
      }

      const statusData = (await statusRes.json()) as { status?: string };
      if (statusData.status === "SUCCESS") {
        const resultRes = await fetch(`${this.baseUrl}/job/${uploadData.id}/result/json`, {
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
          },
        });
        if (!resultRes.ok) {
          throw new Error(`LlamaParse result fetch failed with status ${resultRes.status}`);
        }
        const jsonResult = (await resultRes.json()) as LlamaParseJsonResult;
        return (jsonResult.pages ?? []).map((page, index) => ({
          pageNumber: typeof page.page === "number" && page.page > 0 ? page.page : index + 1,
          markdown: (page.md ?? page.text ?? "").trim(),
        }));
      }

      if (statusData.status === "ERROR" || statusData.status === "CANCELED") {
        throw new Error(`LlamaParse job ended with status ${statusData.status}`);
      }

      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }

    throw new Error("LlamaParse extraction timed out");
  }
}

export function createDefaultPdfExtractor(options: {
  llamaCloudApiKey?: string;
  pythonBin?: string;
}): PdfExtractor {
  if (options.llamaCloudApiKey) {
    return new LlamaParseExtractor({ apiKey: options.llamaCloudApiKey });
  }
  return new PdfplumberExtractor({ pythonBin: options.pythonBin });
}
