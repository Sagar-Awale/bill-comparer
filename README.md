# Bill comparer

**Problem:** Phone, internet and energy bills creep up through small changes, such as a new fee or a discount that ended. Anyone who pays monthly bills can overpay for a long time before noticing.

**Solution:** Drop in two bills from the same company. The tool lines up the items and shows only what was added, removed or went up. The bills never leave your device.

## How to run it

Requires Node.js 20+.

```bash
npm install
npm run bundle:pdfjs
npm start
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173) in your browser and drop in two PDF bills (for example, `samples/bill-january.pdf` and `samples/bill-february.pdf`).

To run the test suite:

```bash
npm test
```

To regenerate the sample PDF bills in `samples/`:

```bash
npm run samples
```
