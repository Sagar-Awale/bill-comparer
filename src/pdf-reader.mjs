/**
 * Extract positioned text items from a PDF buffer using PDF.js.
 * Works in both the browser (with bundled public/vendor/pdf.min.mjs)
 * and Node.js (with pdfjs-dist/legacy/build/pdf.mjs).
 */

export async function extractPagesFromPdf(pdfBytes, { pdfjsLib, workerSrc } = {}) {
  if (!pdfjsLib) {
    throw new Error('pdfjsLib must be provided to extractPagesFromPdf');
  }

  if (workerSrc && pdfjsLib.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
  }

  // Copy into a plain Uint8Array so:
  // 1) Node Buffers (subclasses of Uint8Array) become plain Uint8Arrays for PDF.js, and
  // 2) transferring the buffer to a worker never detaches the caller's buffer.
  const view = pdfBytes instanceof ArrayBuffer ? new Uint8Array(pdfBytes) : pdfBytes;
  const data = Uint8Array.from(view);

  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  const pages = [];

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();

      const items = [];
      for (const item of textContent.items) {
        if (!item || typeof item.str !== 'string') continue;
        if (item.str.trim() === '') continue;

        const tx = item.transform || [1, 0, 0, 1, 0, 0];
        const x = tx[4];
        const y = tx[5];
        const height = Math.abs(tx[3]) || Math.abs(item.height) || 10;
        const width = typeof item.width === 'number' && item.width > 0
          ? item.width
          : item.str.length * height * 0.5;

        items.push({
          str: item.str,
          x,
          y,
          width,
          height,
          page: pageNumber,
        });
      }

      pages.push({
        pageNumber,
        width: viewport.width,
        height: viewport.height,
        items,
      });
    }
  } finally {
    await pdf.destroy();
  }

  return { pages };
}
