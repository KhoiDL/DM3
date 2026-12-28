/**
 * Shared semantic HTML table helpers for contenteditable editors
 * (#taskDescription, #taskAcceptanceCriteria, #noteBodyEditor).
 *
 * Uses inline borders/padding on <table>/<th>/<td> so copy-paste into
 * Gmail, Outlook, Google Docs, Google Sheets, and Excel preserves format.
 */

const TABLE_STYLE = 'border-collapse:collapse;width:100%;margin:8px 0;font-size:13.5px;border:1px solid #d1d5db;';
const TH_STYLE = 'border:1px solid #d1d5db;padding:7px 10px;background:#f3f4f6;font-weight:700;text-align:left;vertical-align:top;min-width:64px;';
const TD_STYLE = 'border:1px solid #d1d5db;padding:7px 10px;text-align:left;vertical-align:top;min-width:64px;';

let _activeCell = null;
let _activeEditor = null;
let _onChangeCallback = null;

function createCell(tag, html = '') {
  const cell = document.createElement(tag);
  cell.setAttribute('style', tag === 'th' ? TH_STYLE : TD_STYLE);
  if (html) cell.innerHTML = html;
  else cell.innerHTML = '<br>';
  return cell;
}

function getActiveTable() {
  if (!_activeCell || !_activeCell.isConnected) return null;
  return _activeCell.closest('table');
}

function notifyChange() {
  if (typeof _onChangeCallback === 'function' && _activeEditor) {
    _onChangeCallback(_activeEditor);
  }
}

/**
 * Inserts a clean 3x3 semantic HTML table at the current caret/end of `editor`.
 */
export function insertTableInEditor(editor, rows = 3, cols = 3, onChange = null) {
  if (!editor) return null;
  editor.focus();

  const table = document.createElement('table');
  table.className = 'dm-rte-table';
  table.setAttribute('border', '1');
  table.setAttribute('cellspacing', '0');
  table.setAttribute('cellpadding', '6');
  table.setAttribute('style', TABLE_STYLE);

  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  for (let c = 0; c < cols; c++) {
    headerRow.appendChild(createCell('th', `Column ${c + 1}`));
  }
  thead.appendChild(headerRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  for (let r = 1; r < rows; r++) {
    const tr = document.createElement('tr');
    for (let c = 0; c < cols; c++) {
      tr.appendChild(createCell('td', ''));
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  const spacer = document.createElement('div');
  spacer.innerHTML = '<br>';

  const sel = window.getSelection();
  const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
  if (range && editor.contains(range.commonAncestorContainer)) {
    const curBlock = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)
      ?.closest('div, p, li');
    if (curBlock && curBlock !== editor && editor.contains(curBlock)) {
      curBlock.after(table, spacer);
    } else {
      range.deleteContents();
      range.insertNode(spacer);
      range.insertNode(table);
    }
  } else {
    editor.appendChild(table);
    editor.appendChild(spacer);
  }

  // Place caret inside first header cell
  const firstCell = table.querySelector('th, td');
  if (firstCell && sel) {
    const r = document.createRange();
    r.selectNodeContents(firstCell);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
    showTableToolbar(firstCell, editor, onChange);
  }

  if (typeof onChange === 'function') onChange(editor);
  return table;
}

/**
 * Ensures any table copied/pasted into an editor keeps clean semantic styling.
 */
export function buildTableClipboardData(table) {
  if (!table) return { html: '', tsv: '' };
  const clone = table.cloneNode(true);
  clone.removeAttribute('class');
  clone.setAttribute('border', '1');
  clone.setAttribute('cellspacing', '0');
  clone.setAttribute('cellpadding', '6');
  clone.setAttribute('style', TABLE_STYLE);

  clone.querySelectorAll('th').forEach((th) => th.setAttribute('style', TH_STYLE));
  clone.querySelectorAll('td').forEach((td) => td.setAttribute('style', TD_STYLE));

  const lines = [];
  table.querySelectorAll('tr').forEach((tr) => {
    const vals = [];
    tr.querySelectorAll('th, td').forEach((cell) => {
      const txt = (cell.innerText || cell.textContent || '')
        .replace(/\u00A0/g, ' ')
        .replace(/\r?\n/g, ' ')
        .replace(/\t/g, ' ')
        .trim();
      vals.push(txt);
    });
    lines.push(vals.join('\t'));
  });

  return {
    html: clone.outerHTML,
    tsv: lines.join('\n'),
  };
}

/**
 * Handles Tab / Shift+Tab navigation inside table cells (and adds a row when Tabbing past the end).
 */
export function handleTableKeydown(e, editor, onChange = null) {
  if (!editor || e.key !== 'Tab') return false;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
  const cell = anchorEl && editor.contains(anchorEl) ? anchorEl.closest('td, th') : null;
  if (!cell) return false;

  const table = cell.closest('table');
  if (!table) return false;

  e.preventDefault();
  const cells = [...table.querySelectorAll('th, td')];
  const idx = cells.indexOf(cell);
  if (idx === -1) return false;

  let targetCell = null;
  if (e.shiftKey) {
    targetCell = idx > 0 ? cells[idx - 1] : null;
  } else if (idx < cells.length - 1) {
    targetCell = cells[idx + 1];
  } else {
    // Tab on very last cell: append a new body row and focus its first cell
    const row = cell.closest('tr');
    const colCount = row ? row.children.length : 1;
    const tbody = table.querySelector('tbody') || table.appendChild(document.createElement('tbody'));
    const newRow = document.createElement('tr');
    for (let c = 0; c < colCount; c++) newRow.appendChild(createCell('td', ''));
    tbody.appendChild(newRow);
    targetCell = newRow.querySelector('td');
    if (typeof onChange === 'function') onChange(editor);
  }

  if (targetCell) {
    const r = document.createRange();
    r.selectNodeContents(targetCell);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    showTableToolbar(targetCell, editor, onChange);
  }
  return true;
}

/**
 * Intercepts copy inside a table when copying full rows/table so Google Sheets / Excel / Email
 * receive clean TSV (`text/plain`) and inline-styled `<table>` (`text/html`).
 */
export function handleTableCopy(e, editor) {
  if (!editor || !e.clipboardData) return false;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer)) return false;

  const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const endEl = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
  const startCell = startEl?.closest('td, th');
  const endCell = endEl?.closest('td, th');
  if (!startCell && !endCell) return false;

  // Single-cell partial text copy -> let browser copy plain text normally
  if (startCell && endCell && startCell === endCell) return false;

  const table = (startCell || endCell).closest('table');
  if (!table) return false;

  const { html, tsv } = buildTableClipboardData(table);
  e.preventDefault();
  e.clipboardData.setData('text/html', html);
  e.clipboardData.setData('text/plain', tsv);
  return true;
}

/**
 * Floating table toolbar positioned above the active table.
 */
export function showTableToolbar(cell, editor, onChange = null) {
  const bar = document.getElementById('dmTableToolbar');
  if (!bar || !cell || !editor) return;
  const table = cell.closest('table');
  if (!table) {
    hideTableToolbar();
    return;
  }

  _activeCell = cell;
  _activeEditor = editor;
  _onChangeCallback = onChange;

  table.classList.add('dm-table-active');
  document.querySelectorAll('.dm-table-active').forEach((t) => {
    if (t !== table) t.classList.remove('dm-table-active');
  });

  bar.classList.add('open');
  const rect = table.getBoundingClientRect();
  const barW = Math.min(bar.offsetWidth || 360, window.innerWidth - 16);
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - barW - 8));
  const top = rect.top > 46 ? rect.top - 40 : Math.min(rect.bottom + 6, window.innerHeight - 44);
  bar.style.left = `${left}px`;
  bar.style.top = `${top}px`;
}

export function hideTableToolbar() {
  const bar = document.getElementById('dmTableToolbar');
  if (bar) bar.classList.remove('open');
  document.querySelectorAll('.dm-table-active').forEach((t) => t.classList.remove('dm-table-active'));
  _activeCell = null;
  _activeEditor = null;
  _onChangeCallback = null;
}

export function tableAddRow() {
  const table = getActiveTable();
  const row = _activeCell?.closest('tr');
  if (!table || !row) return;
  const colCount = row.children.length || 1;
  const newRow = document.createElement('tr');
  for (let c = 0; c < colCount; c++) newRow.appendChild(createCell('td', ''));

  if (row.parentElement?.tagName === 'THEAD') {
    const tbody = table.querySelector('tbody') || table.appendChild(document.createElement('tbody'));
    tbody.prepend(newRow);
  } else {
    row.after(newRow);
  }
  showTableToolbar(newRow.querySelector('td') || _activeCell, _activeEditor, _onChangeCallback);
  notifyChange();
}

export function tableDeleteRow() {
  const table = getActiveTable();
  const row = _activeCell?.closest('tr');
  if (!table || !row) return;

  const allRows = [...table.querySelectorAll('tr')];
  if (allRows.length <= 1) {
    tableDeleteFull();
    return;
  }

  const idx = allRows.indexOf(row);
  const nextRow = allRows[idx + 1] || allRows[idx - 1];
  const parent = row.parentElement;
  row.remove();
  if (parent && (parent.tagName === 'THEAD' || parent.tagName === 'TBODY') && !parent.children.length) {
    parent.remove();
  }
  const nextCell = nextRow?.querySelector('th, td');
  if (nextCell) showTableToolbar(nextCell, _activeEditor, _onChangeCallback);
  else hideTableToolbar();
  notifyChange();
}

export function tableAddCol() {
  const table = getActiveTable();
  const cell = _activeCell;
  if (!table || !cell) return;
  const row = cell.closest('tr');
  const colIdx = row ? [...row.children].indexOf(cell) : -1;
  if (colIdx < 0) return;

  table.querySelectorAll('tr').forEach((tr) => {
    const refCell = tr.children[colIdx];
    const isHeader = tr.parentElement?.tagName === 'THEAD' || refCell?.tagName === 'TH';
    const newCell = createCell(isHeader ? 'th' : 'td', isHeader ? 'Col' : '');
    if (refCell) refCell.after(newCell);
    else tr.appendChild(newCell);
  });
  showTableToolbar(cell, _activeEditor, _onChangeCallback);
  notifyChange();
}

export function tableDeleteCol() {
  const table = getActiveTable();
  const cell = _activeCell;
  if (!table || !cell) return;
  const row = cell.closest('tr');
  const colIdx = row ? [...row.children].indexOf(cell) : -1;
  if (colIdx < 0) return;
  const colCount = row.children.length;
  if (colCount <= 1) {
    tableDeleteFull();
    return;
  }

  table.querySelectorAll('tr').forEach((tr) => {
    if (tr.children[colIdx]) tr.children[colIdx].remove();
  });
  const nextCell = row.children[Math.max(0, colIdx - 1)] || table.querySelector('th, td');
  if (nextCell) showTableToolbar(nextCell, _activeEditor, _onChangeCallback);
  else hideTableToolbar();
  notifyChange();
}

export function tableDeleteFull() {
  const table = getActiveTable();
  const editor = _activeEditor;
  const cb = _onChangeCallback;
  if (!table) return;
  table.remove();
  hideTableToolbar();
  if (editor) editor.focus();
  if (typeof cb === 'function' && editor) cb(editor);
}

export async function tableCopyFull(onToast) {
  const table = getActiveTable();
  if (!table) return;
  const { html, tsv } = buildTableClipboardData(table);
  try {
    if (navigator.clipboard && window.ClipboardItem) {
      await navigator.clipboard.write([
        new window.ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([tsv], { type: 'text/plain' }),
        }),
      ]);
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(tsv);
    } else {
      const ta = document.createElement('textarea');
      ta.value = tsv;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    if (typeof onToast === 'function') onToast('Table copied (ready for Sheets / Email)');
  } catch (err) {
    if (typeof onToast === 'function') onToast('Could not copy table', 'error');
  }
}
