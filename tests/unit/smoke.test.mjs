import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Provide minimal browser globals before importing app modules
const storageStub = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};

const mkEl = (id = '') => {
  let _innerHTML = '';
  let _textContent = '';
  return {
    id,
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    insertBefore() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { top: 0, left: 0, right: 100, bottom: 30, width: 100, height: 30 }; },
    get innerHTML() { return _innerHTML; },
    set innerHTML(val) {
      _innerHTML = String(val ?? '');
      _textContent = _innerHTML.replace(/<img[^>]*>/gi, '').replace(/<[^>]+>/g, '');
    },
    get textContent() { return _textContent; },
    set textContent(val) { _textContent = String(val ?? ''); },
    value: '',
    checked: false,
    focus() {},
    setCustomValidity() {},
    options: [],
    children: [],
  };
};

const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
const domCache = new Map();
const getMockEl = (id) => {
  if (!html.includes(`id="${id}"`)) return null;
  if (!domCache.has(id)) domCache.set(id, mkEl(id));
  return domCache.get(id);
};

globalThis.localStorage = storageStub();
globalThis.sessionStorage = storageStub();
globalThis.requestAnimationFrame = (fn) => fn();
globalThis.window = globalThis;
globalThis.window.location = { origin: 'http://localhost:3000' };
globalThis.window.innerWidth = 1280;
globalThis.window.addEventListener = () => {};
globalThis.document = {
  getElementById: getMockEl,
  querySelector: () => mkEl('qs'),
  querySelectorAll: () => [],
  createElement: (tag) => mkEl(tag),
  addEventListener() {},
  body: mkEl('body'),
  documentElement: mkEl('html'),
  readyState: 'complete',
};

// 1. Validate index.html structure & hygiene
assert.ok(html.includes('<script type="module" src="/src/main.js"></script>'), 'index.html must mount /src/main.js');
assert.ok(!/<style[\s>]/i.test(html), 'index.html must not embed inline <style> blocks');
assert.ok(!html.includes('fxxbzsuradbzkucuxoiu'), 'index.html must not hardcode Supabase project URL');
assert.ok(!html.includes('__GOOGLE_CLIENT_ID__'), 'index.html must not contain unreplaced placeholders');

const requiredDomIds = [
  'app-sidebar', 'view-kanban', 'view-matrix', 'view-projects', 'view-list',
  'view-goals', 'view-notes', 'view-p2projects', 'taskModal',
  'noteFolderMenu', 'noteVoiceBtn', 'todayTasksCard', 'today-tasks-list', 'listBulkBar', 'listSelectAllCb',
  'taskStatusBtn', 'taskStatusMenu', 'dmTableToolbar', 'archiveModal', 'profileModal', 'authModal',
  'goalModal', 'p2ProjectModal', 'p2HolidaysModal', 'p2MilestoneModal', 'imgLightbox', 'toastContainer',
];
for (const id of requiredDomIds) {
  assert.ok(html.includes(`id="${id}"`), `Missing required DOM id="${id}" in index.html`);
}

// 2. Validate helper utilities
const { escapeHtml, getDescPlainText, countDescImages } = await import('../../src/lib/dom.js');
const { getDateOffset, PANTONE_PALETTE, INITIAL_SAMPLE_TASKS } = await import('../../src/lib/constants.js');

assert.equal(escapeHtml('<script>"a"&\'b\'</script>'), '&lt;script&gt;&quot;a&quot;&amp;&#039;b&#039;&lt;/script&gt;');
assert.equal(getDescPlainText('<p>Hello <b>world</b><img src="x"></p>'), 'Hello world');
assert.equal(countDescImages('<p><img src="a"><img src="b"></p>'), 2);
assert.match(getDateOffset(0), /^\d{4}-\d{2}-\d{2}$/);
assert.ok(PANTONE_PALETTE.length >= 10);
assert.ok(INITIAL_SAMPLE_TASKS.length >= 7);

// 3. Validate Google GAS bridge preserves GIS accounts object
globalThis.window.google = { accounts: { oauth2: { initTokenClient: () => ({}) } } };
const { installGasBridge } = await import('../../src/services/dataAdapter.js');
installGasBridge();
assert.ok(globalThis.window.google.accounts?.oauth2, 'installGasBridge must preserve GIS window.google.accounts');
assert.ok(globalThis.window.google.script?.run, 'installGasBridge must expose window.google.script.run');

// 4. Validate DailyApp initialization & all critical methods
const { DailyApp } = await import('../../src/app/DailyApp.js');
const { registerGlobalEvents } = await import('../../src/app/events.js');
const { gcalSync } = await import('../../src/services/gcalSync.js');

globalThis.window.gcalSync = gcalSync;
const app = new DailyApp();
globalThis.window.app = app;
registerGlobalEvents(app);

const requiredMethods = [
  'switchView', 'handleHeaderPrimary', 'openCreateModal', 'openEditModal', 'closeModal',
  'saveFormDraft', 'openP2ProjectModal', 'openProfileModal', 'closeProfileModal',
  'applyFilters', 'toggleDarkMode', 'toggleSidebar', 'renderAll', 'initNoteEditorExtras',
  'renderP2Gantt', 'renderGoals', 'renderNotes', 'exportGanttPNG', 'exportGanttPDF', 'exportGanttExcel',
  'toggleTaskEntry', 'resetTaskModalEntries', 'toggleTaskStatusMenu', 'selectTaskStatus',
  'updateTaskStatusUI', 'refreshTaskEntryPreviews', 'rteToggleChecklist', 'noteToggleChecklist',
  'rteInsertTable', 'noteInsertTable', 'tableAddRow', 'tableDeleteRow', 'tableAddCol', 'tableDeleteCol', 'tableCopyFull', 'tableDeleteFull',
  'moveSelectedToToday', 'removeTaskFromToday', 'markTodayTaskDone', 'reconcileTodayQueue',
  'openNoteFolderMenu', 'renameActiveNoteFolder', 'setActiveNoteFolderColor', 'deleteActiveNoteFolder', 'noteToggleVoiceInput',
];
for (const method of requiredMethods) {
  assert.equal(typeof app[method], 'function', `Missing DailyApp method: ${method}`);
}

// 5. Exercise view switching, rendering, dark mode & draft persistence
for (const view of ['kanban', 'matrix', 'projects', 'list', 'goals', 'notes', 'p2projects']) {
  app.switchView(view);
  assert.equal(app.currentView, view);
}
app.renderAll();
app.renderGoals();
app.renderNotes();
app.toggleDarkMode();
app.saveFormDraft();
assert.ok(app.loadFormDraft(), 'saveFormDraft should persist in storage');

// 6. Regression: creating a new note while another note is open must keep the draft open
app.notes = [{ ID: 'existing_note', Title: 'Existing', Body: 'Hello', Folder: 'Notes', IsArchived: false }];
app.openNote('existing_note');
app.createNote();
assert.notEqual(app._selectedNoteId, 'existing_note', 'createNote() must switch to the new draft note');
assert.ok(app.notes.some((n) => n.ID === app._selectedNoteId), 'New draft note must not be discarded during openNote()');

console.log(`SMOKE TEST PASSED (${requiredMethods.length} critical methods + 7 views + HTML/bridge/util checks)`);
