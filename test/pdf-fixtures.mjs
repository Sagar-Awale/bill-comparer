/**
 * Minimal zero-dependency PDF 1.4 generator for sample bills and test fixtures.
 * Renders positioned Helvetica text onto a US Letter page (612 x 792 pt).
 */

function escapePdfText(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/€/g, '\\200'); // The euro sign in WinAnsiEncoding
}

/**
 * Create a single-page PDF buffer from a list of text draw commands:
 *   { text, x, y, size?, rightAlign? }
 */
export function buildSimplePdf(entries) {
  const lines = [];
  for (const entry of entries) {
    const size = entry.size || 11;
    // Approximate Helvetica width (~0.52 * fontSize per char) for right-alignment
    const approxWidth = entry.text.length * size * 0.52;
    const x = entry.rightAlign ? entry.x - approxWidth : entry.x;
    lines.push('BT');
    lines.push(`/F1 ${size} Tf`);
    lines.push(`1 0 0 1 ${x.toFixed(2)} ${entry.y.toFixed(2)} Tm`);
    lines.push(`(${escapePdfText(entry.text)}) Tj`);
    lines.push('ET');
  }

  const streamContent = lines.join('\n') + '\n';
  const streamBytes = Buffer.byteLength(streamContent, 'latin1');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
    `5 0 obj\n<< /Length ${streamBytes} >>\nstream\n${streamContent}endstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  const offsets = [0];
  let body = header;

  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += obj;
  }

  const xrefStart = Buffer.byteLength(body, 'latin1');
  let xref = `xref\n0 ${objects.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }

  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF\n`;

  return new Uint8Array(Buffer.from(body + xref + trailer, 'latin1'));
}

/**
 * Convenience helper to render a realistic bill PDF with configurable layout coordinates.
 */
export function buildBillPdf({
  company = 'Northstar Fiber & Mobile',
  statementPeriod = 'Jan 1, 2026 - Jan 31, 2026',
  accountNumber = 'Account # 4829-1039',
  rows = [],
  totalLabel = 'Total Amount Due',
  totalAmount = null,
  labelX = 56,
  amountX = 550,
  rightAlignAmount = true,
}) {
  const entries = [
    { text: company, x: labelX, y: 740, size: 16 },
    { text: `Statement Period: ${statementPeriod}`, x: labelX, y: 718, size: 10 },
    { text: accountNumber, x: labelX, y: 702, size: 10 },
    { text: 'Description', x: labelX, y: 668, size: 11 },
    { text: 'Amount', x: amountX, y: 668, size: 11, rightAlign: rightAlignAmount },
  ];

  let y = 642;
  for (const row of rows) {
    if (row.rawOnly) {
      entries.push({ text: row.rawOnly, x: labelX, y, size: 11 });
    } else {
      if (row.label) {
        entries.push({ text: row.label, x: labelX, y, size: 11 });
      }
      if (row.amount !== undefined && row.amount !== null) {
        entries.push({
          text: row.amount,
          x: amountX,
          y,
          size: 11,
          rightAlign: rightAlignAmount,
        });
      }
    }
    y -= 24;
  }

  if (totalAmount !== null) {
    y -= 12;
    entries.push({ text: totalLabel, x: labelX, y, size: 12 });
    entries.push({
      text: totalAmount,
      x: amountX,
      y,
      size: 12,
      rightAlign: rightAlignAmount,
    });
  }

  return buildSimplePdf(entries);
}
