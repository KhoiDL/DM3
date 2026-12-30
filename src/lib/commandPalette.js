import { escapeHtml } from './dom.js';

let overlayEl = null;
let inputEl = null;
let listEl = null;
let activeIndex = 0;
let currentItems = [];
let boundApp = null;

function isEditableTarget(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (el.isContentEditable) return true;
  return !!el.closest?.('[contenteditable="true"]');
}

function getBaseCommands(app) {
  return [
    {
      id: 'cmd-new-task',
      type: 'command',
      label: 'New task',
      hint: 'Create',
      keywords: 'new task create add',
      icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
      run: () => app.openCreateModal?.(),
    },
    {
      id: 'cmd-projects',
      type: 'command',
      label: 'Project view',
      hint: 'View',
      keywords: 'project gantt mindmap',
      icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect><rect x="14" y="14" width="7" height="7" rx="1"></rect></svg>',
      run: () => app.switchView?.('p2projects'),
    },
    {
      id: 'cmd-notes',
      type: 'command',
      label: 'Note view',
      hint: 'View',
      keywords: 'note notes',
      icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>',
      run: () => {
        app.switchView?.('notes');
        app.createNote?.();
      },
    },
    {
      id: 'cmd-kanban',
      type: 'command',
      label: 'Kanban view',
      hint: 'View',
      keywords: 'kanban board status',
      icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="18" rx="1"></rect><rect x="14" y="3" width="7" height="10" rx="1"></rect></svg>',
      run: () => app.switchView?.('kanban'),
    },
    {
      id: 'cmd-labels',
      type: 'command',
      label: 'Label view',
      hint: 'View',
      keywords: 'label labels tag',
      icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line></svg>',
      run: () => app.switchView?.('projects'),
    },
    {
      id: 'cmd-preference',
      type: 'command',
      label: 'Preference',
      hint: 'Settings',
      keywords: 'preference preferences settings profile dark mode',
      icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>',
      run: () => app.openProfileModal?.(),
    },
  ];
}

function ensureDom() {
  if (overlayEl) return;
  const wrap = document.createElement('div');
  wrap.id = 'cmdPaletteOverlay';
  wrap.className = 'cmd-palette-overlay';
  wrap.innerHTML = `
    <div class="cmd-palette-sheet" role="dialog" aria-label="Navigator">
      <div class="cmd-palette-input-row">
        <svg class="cmd-palette-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <input type="text" id="cmdPaletteInput" class="cmd-palette-input" placeholder="Search tasks or jump to..." autocomplete="off" spellcheck="false">
        <kbd class="cmd-palette-kbd">ESC</kbd>
      </div>
      <div id="cmdPaletteList" class="cmd-palette-list"></div>
    </div>
  `;
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap) closeCommandPalette();
  });
  document.body.appendChild(wrap);
  overlayEl = wrap;
  inputEl = wrap.querySelector('#cmdPaletteInput');
  listEl = wrap.querySelector('#cmdPaletteList');

  inputEl.addEventListener('input', () => {
    activeIndex = 0;
    renderResults(inputEl.value);
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (currentItems.length) {
        activeIndex = (activeIndex + 1) % currentItems.length;
        updateActiveRow();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentItems.length) {
        activeIndex = (activeIndex - 1 + currentItems.length) % currentItems.length;
        updateActiveRow();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = currentItems[activeIndex];
      if (item) {
        closeCommandPalette();
        item.run();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCommandPalette();
    }
  });
}

function updateActiveRow() {
  if (!listEl) return;
  const rows = listEl.querySelectorAll('.cmd-palette-item');
  rows.forEach((row, idx) => {
    const isAct = idx === activeIndex;
    row.classList.toggle('is-active', isAct);
    if (isAct) row.scrollIntoView({ block: 'nearest' });
  });
}

function renderResults(rawQuery) {
  if (!listEl || !boundApp) return;
  const q = (rawQuery || '').trim().toLowerCase();
  const commands = getBaseCommands(boundApp);

  const matchedTasks = (boundApp.tasks || [])
    .filter((t) => !t.IsArchived && (!q || (t.Title || '').toLowerCase().includes(q) || (t.Label || '').toLowerCase().includes(q)))
    .slice(0, q ? 8 : 4)
    .map((t) => ({
      id: `task-${t.ID}`,
      type: 'task',
      label: t.Title || 'Untitled task',
      hint: t.Status || 'To do',
      color: t.LabelColor || '#0071e3',
      run: () => boundApp.openEditModal?.(t.ID),
    }));

  const matchedCommands = commands.filter((c) =>
    !q || c.label.toLowerCase().includes(q) || c.keywords.includes(q)
  );

  currentItems = q ? [...matchedTasks, ...matchedCommands] : [...matchedTasks, ...matchedCommands];
  if (activeIndex >= currentItems.length) activeIndex = 0;

  if (currentItems.length === 0) {
    listEl.innerHTML = '<div class="cmd-palette-empty">No matching tasks or commands</div>';
    return;
  }

  let html = '';
  let renderedTaskHead = false;
  let renderedCmdHead = false;

  currentItems.forEach((item, idx) => {
    if (item.type === 'task' && !renderedTaskHead) {
      renderedTaskHead = true;
      html += '<div class="cmd-palette-section">Tasks</div>';
    }
    if (item.type === 'command' && !renderedCmdHead) {
      renderedCmdHead = true;
      html += '<div class="cmd-palette-section">Navigate</div>';
    }
    const lead = item.type === 'task'
      ? `<span class="cmd-palette-dot" style="background:${item.color};"></span>`
      : `<span class="cmd-palette-icon">${item.icon}</span>`;
    html += `
      <button type="button" class="cmd-palette-item${idx === activeIndex ? ' is-active' : ''}" data-idx="${idx}">
        ${lead}
        <span class="cmd-palette-label">${escapeHtml(item.label)}</span>
        <span class="cmd-palette-hint">${escapeHtml(item.hint)}</span>
      </button>
    `;
  });

  listEl.innerHTML = html;
  listEl.querySelectorAll('.cmd-palette-item').forEach((btn) => {
    btn.addEventListener('mouseenter', () => {
      activeIndex = Number(btn.dataset.idx);
      updateActiveRow();
    });
    btn.addEventListener('click', () => {
      const item = currentItems[Number(btn.dataset.idx)];
      if (item) {
        closeCommandPalette();
        item.run();
      }
    });
  });
}

export function openCommandPalette(app) {
  if (app) boundApp = app;
  ensureDom();
  overlayEl.classList.add('open');
  activeIndex = 0;
  inputEl.value = '';
  renderResults('');
  setTimeout(() => inputEl && inputEl.focus(), 10);
}

export function closeCommandPalette() {
  if (overlayEl) overlayEl.classList.remove('open');
}

export function initCommandPalette(app) {
  boundApp = app;
  document.addEventListener('keydown', (e) => {
    if (document.body.classList.contains('auth-locked')) return;
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditableTarget(document.activeElement)) {
      e.preventDefault();
      openCommandPalette(app);
    }
  });
}
