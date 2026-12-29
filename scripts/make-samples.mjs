import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBillPdf } from '../test/pdf-fixtures.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const samplesDir = resolve(root, 'samples');

await mkdir(samplesDir, { recursive: true });

// Sample 1: January bill
const januaryPdf = buildBillPdf({
  company: 'Northstar Fiber & Mobile',
  statementPeriod: 'Jan 1, 2026 - Jan 31, 2026',
  rows: [
    { label: 'Fiber Internet 500Mbps (01/01 - 01/31)', amount: '$65.00' },
    { label: 'Wi-Fi Router Rental (Jan 2026)', amount: '$10.00' },
    { label: 'Cloud DVR Storage', amount: '$12.00' },
    { label: '12-Month Promo Discount', amount: '-$15.00' },
    { label: 'Local Taxes & Surcharges', amount: '$6.50' },
  ],
  totalLabel: 'Total Amount Due',
  totalAmount: '$78.50',
});

// Sample 2: February bill
// - Price rise: Fiber Internet went from $65.00 to $70.00 (with shifted dates & wording)
// - Renamed & unchanged: "Wi-Fi Router Rental" -> "WiFi Router Equipment Rental" ($10.00) -> hidden
// - Reordered & unchanged: "Cloud DVR Storage" ($12.00) -> hidden
// - Ended discount: "12-Month Promo Discount" (-$15.00) removed -> shown (+$15.00 impact)
// - New fee: "Network Enhancement Fee" ($4.95) added -> shown (+$4.95)
// - Unchanged: "Local Taxes & Surcharges" ($6.50) -> hidden
const februaryPdf = buildBillPdf({
  company: 'Northstar Fiber & Mobile',
  statementPeriod: 'Feb 1, 2026 - Feb 28, 2026',
  rows: [
    { label: 'Cloud DVR Storage', amount: '$12.00' },
    { label: 'Fiber Internet 500 Mbps Plan (02/01 - 02/28)', amount: '$70.00' },
    { label: 'WiFi Router Equipment Rental (Feb 2026)', amount: '$10.00' },
    { label: 'Network Enhancement Fee', amount: '$4.95' },
    { label: 'Local Taxes & Surcharges', amount: '$6.50' },
  ],
  totalLabel: 'Total Amount Due',
  totalAmount: '$103.45',
});

await writeFile(resolve(samplesDir, 'bill-january.pdf'), januaryPdf);
await writeFile(resolve(samplesDir, 'bill-february.pdf'), februaryPdf);

console.log(`Generated sample PDFs in ${samplesDir}:`);
console.log('  - bill-january.pdf');
console.log('  - bill-february.pdf');
