import * as pdfjsLib from './vendor/pdf.min.mjs';
import { comparePdfBills } from '/src/compare.mjs';
import { formatCents } from '/src/matcher.mjs';

const WORKER_SRC = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const state = {
  older: null,
  newer: null,
};

const dropOlder = document.getElementById('drop-older');
const dropNewer = document.getElementById('drop-newer');
const inputOlder = document.getElementById('file-older');
const inputNewer = document.getElementById('file-newer');
const nameOlder = document.getElementById('name-older');
const nameNewer = document.getElementById('name-newer');
const actionsEl = document.getElementById('actions');
const resetBtn = document.getElementById('reset-btn');
const statusEl = document.getElementById('status');
const resultsEl = document.getElementById('results');
const totalCard = document.getElementById('total-card');
const totalBreakdownEl = document.getElementById('total-breakdown');
const totalDeltaEl = document.getElementById('total-delta');
const unexplainedNote = document.getElementById('unexplained-note');
const changesContainer = document.getElementById('changes-container');
const unreadableSection = document.getElementById('unreadable-section');
const unreadableList = document.getElementById('unreadable-list');

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle('error', isError);
}

function wireDropZone(zone, input, hintEl, slot) {
  const handleFile = async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setStatus(`"${file.name}" does not look like a PDF file.`, true);
      return;
    }
    state[slot] = file;
    hintEl.textContent = file.name;
    zone.classList.add('loaded');
    actionsEl.hidden = false;
    await maybeCompare();
  };

  input.addEventListener('change', () => {
    if (input.files && input.files[0]) {
      handleFile(input.files[0]);
    }
  });

  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    zone.classList.add('drag-over');
  });

  zone.addEventListener('dragleave', () => {
    zone.classList.remove('drag-over');
  });

  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('drag-over');
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) {
      handleFile(file);
    }
  });
}

resetBtn.addEventListener('click', () => {
  state.older = null;
  state.newer = null;
  inputOlder.value = '';
  inputNewer.value = '';
  nameOlder.textContent = 'Drop a PDF here or click to choose';
  nameNewer.textContent = 'Drop a PDF here or click to choose';
  dropOlder.classList.remove('loaded');
  dropNewer.classList.remove('loaded');
  actionsEl.hidden = true;
  resultsEl.hidden = true;
  setStatus('');
});

async function maybeCompare() {
  if (!state.older || !state.newer) {
    setStatus('Drop in the second PDF bill to compare.');
    resultsEl.hidden = true;
    return;
  }

  setStatus('Reading both PDFs locally...');
  resultsEl.hidden = true;

  try {
    const [olderBuf, newerBuf] = await Promise.all([
      state.older.arrayBuffer(),
      state.newer.arrayBuffer(),
    ]);

    const result = await comparePdfBills(olderBuf, newerBuf, {
      pdfjsLib,
      workerSrc: WORKER_SRC,
      labels: [state.older.name, state.newer.name],
    });

    renderResult(result);
    setStatus('');
  } catch (err) {
    setStatus(`Could not read one of the PDFs: ${err.message}`, true);
  }
}

function renderResult(result) {
  const { currency, totals, changes, unreadable, billsWithoutItems } = result;
  const comparable = billsWithoutItems.length === 0;

  totalCard.hidden = !comparable && totals.source !== 'bill-total';
  totalBreakdownEl.textContent = `${formatCents(totals.olderCents, currency)} → ${formatCents(totals.newerCents, currency)}`;
  totalDeltaEl.textContent = formatCents(totals.deltaCents, currency, { signed: true });
  totalDeltaEl.classList.toggle('up', totals.deltaCents > 0);

  unexplainedNote.hidden = !comparable || totals.unexplainedCents === 0;
  unexplainedNote.textContent = `The total went up by ${formatCents(totals.unexplainedCents, currency)} more than the lines this tool could read. Check your PDF for the rest, such as an unpaid earlier balance.`;

  changesContainer.innerHTML = '';

  if (!comparable || changes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = comparable
      ? totals.unexplainedCents === 0 && unreadable.length === 0
        ? 'Nothing was added, removed, or went up.'
        : 'Nothing was added, removed, or went up in the lines that could be read.'
      : `Could not read any charges in ${billsWithoutItems.join(' or ')}, so these bills cannot be compared. A scanned or photographed bill has no text to read.`;
    changesContainer.appendChild(empty);
  } else {
    const table = document.createElement('table');
    table.className = 'changes-table';

    const thead = document.createElement('thead');
    thead.innerHTML = `
      <tr>
        <th>Status</th>
        <th>Item</th>
        <th class="num">Older</th>
        <th class="num">Newer</th>
        <th class="num">Change</th>
      </tr>
    `;
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const change of changes) {
      const tr = document.createElement('tr');

      const statusTd = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge badge-${change.type}`;
      badge.textContent =
        change.type === 'added'
          ? 'Added'
          : change.type === 'removed'
            ? 'Removed'
            : 'Went up';
      statusTd.appendChild(badge);

      const nameTd = document.createElement('td');
      nameTd.textContent = change.name;
      if (change.previousName) {
        const prev = document.createElement('span');
        prev.className = 'prev-name';
        prev.textContent = `Previously: ${change.previousName}`;
        nameTd.appendChild(prev);
      }

      const oldTd = document.createElement('td');
      oldTd.className = 'num';
      oldTd.textContent = change.oldCents === null ? '—' : formatCents(change.oldCents, currency);

      const newTd = document.createElement('td');
      newTd.className = 'num';
      newTd.textContent = change.newCents === null ? '—' : formatCents(change.newCents, currency);

      const deltaTd = document.createElement('td');
      deltaTd.className = `num delta-cell${change.deltaCents > 0 ? ' up' : ''}`;
      deltaTd.textContent = formatCents(change.deltaCents, currency, { signed: true });

      tr.append(statusTd, nameTd, oldTd, newTd, deltaTd);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    changesContainer.appendChild(table);
  }

  unreadableList.innerHTML = '';
  if (unreadable.length > 0) {
    unreadableSection.hidden = false;
    for (const line of unreadable) {
      const li = document.createElement('li');
      li.className = 'unreadable-item';

      const tag = document.createElement('span');
      tag.className = 'unreadable-tag';
      tag.textContent = "couldn't read this line";

      const meta = document.createElement('span');
      meta.textContent = `${line.bill} (page ${line.page})`;

      const raw = document.createElement('code');
      raw.className = 'unreadable-raw';
      raw.textContent = line.raw;

      li.append(tag, meta, raw);
      unreadableList.appendChild(li);
    }
  } else {
    unreadableSection.hidden = true;
  }

  resultsEl.hidden = false;
}

wireDropZone(dropOlder, inputOlder, nameOlder, 'older');
wireDropZone(dropNewer, inputNewer, nameNewer, 'newer');
