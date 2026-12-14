import json
import statistics
import sys
from typing import Any

import pdfplumber


def clean_cell(value: Any) -> str:
    if value is None:
        return ""
    text = " ".join(str(value).split())
    return text.replace("|", "\\|")


def table_to_markdown(rows: list[list[Any]]) -> str:
    cleaned_rows: list[list[str]] = []
    for row in rows:
        cleaned = [clean_cell(cell) for cell in row]
        if any(cell != "" for cell in cleaned):
            cleaned_rows.append(cleaned)

    if not cleaned_rows:
        return ""

    col_count = max(len(r) for r in cleaned_rows)
    if col_count == 0:
        return ""

    normalized = [r + [""] * (col_count - len(r)) for r in cleaned_rows]
    header = "| " + " | ".join(normalized[0]) + " |"
    separator = "| " + " | ".join(["---"] * col_count) + " |"
    body = ["| " + " | ".join(r) + " |" for r in normalized[1:]]

    return "\n".join([header, separator, *body])


def is_char_outside_tables(char: dict[str, Any], bboxes: list[tuple[float, float, float, float]]) -> bool:
    if char.get("object_type") != "char":
        return True
    cx = (float(char["x0"]) + float(char["x1"])) / 2.0
    cy = (float(char["top"]) + float(char["bottom"])) / 2.0
    for x0, top, x1, bottom in bboxes:
        if (x0 - 1.0) <= cx <= (x1 + 1.0) and (top - 1.0) <= cy <= (bottom + 1.0):
            return False
    return True


def estimate_body_font_size(page: pdfplumber.page.Page) -> float:
    sizes = [
        float(c["size"])
        for c in page.chars
        if c.get("size") is not None and str(c.get("text", "")).strip() != ""
    ]
    if not sizes:
        return 11.0
    return statistics.median(sizes)


def format_text_line(line: dict[str, Any], body_size: float) -> str:
    text = str(line.get("text", "")).strip()
    if not text:
        return ""
    if text.startswith("#"):
        return text

    chars = line.get("chars") or []
    sizes = [
        float(c["size"])
        for c in chars
        if c.get("size") is not None and str(c.get("text", "")).strip() != ""
    ]
    if sizes and len(text) <= 120:
        avg_size = sum(sizes) / len(sizes)
        if avg_size >= body_size * 1.45:
            return f"# {text}"
        if avg_size >= body_size * 1.2:
            return f"## {text}"

    return text


def extract_page_markdown(page: pdfplumber.page.Page) -> str:
    tables = page.find_tables() or []
    table_bboxes = [tuple(float(v) for v in t.bbox) for t in tables]

    elements: list[tuple[float, str, str]] = []

    for table in tables:
        md_table = table_to_markdown(table.extract() or [])
        if md_table:
            elements.append((float(table.bbox[1]), "table", md_table))

    body_size = estimate_body_font_size(page)
    filtered_page = (
        page.filter(lambda obj: is_char_outside_tables(obj, table_bboxes))
        if table_bboxes
        else page
    )

    lines = filtered_page.extract_text_lines(return_chars=True) or []
    for line in lines:
        formatted = format_text_line(line, body_size)
        if formatted:
            kind = "heading" if formatted.startswith("#") else "text"
            elements.append((float(line["top"]), kind, formatted))

    elements.sort(key=lambda item: item[0])

    blocks: list[str] = []
    text_buffer: list[str] = []

    def flush_text() -> None:
        if text_buffer:
            blocks.append("\n".join(text_buffer))
            text_buffer.clear()

    for _, kind, content in elements:
        if kind == "text":
            text_buffer.append(content)
        else:
            flush_text()
            blocks.append(content)

    flush_text()
    return "\n\n".join(blocks).strip()


def extract_pdf(pdf_path: str) -> dict[str, Any]:
    pages: list[dict[str, Any]] = []
    with pdfplumber.open(pdf_path) as pdf:
        for page_number, page in enumerate(pdf.pages, start=1):
            markdown = extract_page_markdown(page)
            pages.append({
                "pageNumber": page_number,
                "markdown": markdown,
            })
    return {"pages": pages}


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    if len(sys.argv) < 2:
        sys.stderr.write("Usage: extract_pdf.py <pdf_path>\n")
        return 1

    result = extract_pdf(sys.argv[1])
    sys.stdout.write(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
