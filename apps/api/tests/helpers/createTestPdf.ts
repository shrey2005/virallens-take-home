function pdfEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildPage1Stream(): string {
  const ops: string[] = [];

  // Heading
  ops.push("BT /F1 18 Tf 50 740 Td (" + pdfEscape("Quarterly Revenue Report") + ") Tj ET");
  // Body paragraph
  ops.push("BT /F1 11 Tf 50 710 Td (" + pdfEscape("Summary of regional performance.") + ") Tj ET");

  // Drawn 3x3 table grid: x in [50, 200, 320, 440], y in [660, 635, 610, 585]
  const xs = [50, 200, 320, 440];
  const ys = [660, 635, 610, 585];
  ops.push("0.5 w");
  for (const y of ys) {
    ops.push(`${xs[0]} ${y} m ${xs[3]} ${y} l S`);
  }
  for (const x of xs) {
    ops.push(`${x} ${ys[0]} m ${x} ${ys[3]} l S`);
  }

  const rows = [
    ["Region", "Q1", "Q2"],
    ["North", "120", "145"],
    ["South", "95", "110"],
  ];

  rows.forEach((row, rIdx) => {
    const textY = ys[rIdx]! - 17;
    row.forEach((cell, cIdx) => {
      const textX = xs[cIdx]! + 8;
      ops.push(`BT /F1 10 Tf ${textX} ${textY} Td (${pdfEscape(cell)}) Tj ET`);
    });
  });

  return ops.join("\n");
}

function buildPage2Stream(): string {
  return [
    "BT /F1 18 Tf 50 740 Td (" + pdfEscape("Appendix Notes") + ") Tj ET",
    "BT /F1 11 Tf 50 710 Td (" + pdfEscape("All figures are audited.") + ") Tj ET",
  ].join("\n");
}

/** Builds a valid 2-page PDF buffer containing headings, paragraphs, and a vector-grid table. */
export function createSampleTablePdfBuffer(): Buffer {
  const page1Content = buildPage1Stream();
  const page2Content = buildPage2Stream();

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(page1Content, "utf8")} >>\nstream\n${page1Content}\nendstream\nendobj\n`,
    `6 0 obj\n<< /Length ${Buffer.byteLength(page2Content, "utf8")} >>\nstream\n${page2Content}\nendstream\nendobj\n`,
    "7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  const header = "%PDF-1.4\n";
  const parts: string[] = [header];
  const offsets: number[] = [0];
  let byteOffset = Buffer.byteLength(header, "utf8");

  for (const obj of objects) {
    offsets.push(byteOffset);
    parts.push(obj);
    byteOffset += Buffer.byteLength(obj, "utf8");
  }

  const xrefStart = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from([...parts, ...xrefLines, trailer].join(""), "utf8");
}

/** Builds a valid 1-page PDF buffer containing no extractable text. */
export function createBlankPdfBuffer(): Buffer {
  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n",
    "4 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n",
  ];

  const header = "%PDF-1.4\n";
  const parts: string[] = [header];
  const offsets: number[] = [0];
  let byteOffset = Buffer.byteLength(header, "utf8");

  for (const obj of objects) {
    offsets.push(byteOffset);
    parts.push(obj);
    byteOffset += Buffer.byteLength(obj, "utf8");
  }

  const xrefStart = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from([...parts, ...xrefLines, trailer].join(""), "utf8");
}
