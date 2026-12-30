import { escapeHtml, getDescPlainText, handleCleanPaste } from '../../lib/dom.js';
import { toggleChecklistInEditor, handleChecklistKeydown, indentChecklistInEditor } from '../../lib/checklist.js';
import { insertTableInEditor, handleTableKeydown } from '../../lib/tableEditor.js';
import { getCurrentAuthUser, getUserPreferences, saveUserPreferences } from '../../services/auth.js';

export const notesMethods = {
  loadNotes() {
    if (this.isGasEnvironment) {
      google.script.run
        .withSuccessHandler(res => {
          if (res && res.success && Array.isArray(res.notes)) {
            this.notes = res.notes.map(n => this.normalizeNote(n));
          } else {
            this.notes = this.getLocalNotes();
          }
          this.saveLocalNotes();
          this.renderNotes();
          this.updateHeaderBadges();
        })
        .withFailureHandler(err => {
          console.warn('GAS getNotes failed:', err);
          this.notes = this.getLocalNotes();
          this.renderNotes();
          this.updateHeaderBadges();
        })
        .getNotes();
    } else {
      this.notes = this.getLocalNotes();
      this.renderNotes();
      this.updateHeaderBadges();
    }
  },

  normalizeNote(n) {
    return {
      ID: n.ID || n.id || ('note_' + Date.now()),
      Title: n.Title || n.title || '',
      Body: n.Body || n.body || '',
      Folder: n.Folder || n.folder || 'Notes',
      IsPinned: !!(n.IsPinned === true || n.IsPinned === 'true'),
      IsBookmark: !!(n.IsBookmark === true || n.IsBookmark === 'true'),
      Bookmarks: Array.isArray(n.Bookmarks) ? n.Bookmarks : [],
      LinkedNoteIds: Array.isArray(n.LinkedNoteIds) ? n.LinkedNoteIds : [],
      LinkedTaskIds: Array.isArray(n.LinkedTaskIds) ? n.LinkedTaskIds : [],
      Color: n.Color || '#FFF9E6',
      IsArchived: !!(n.IsArchived === true || n.IsArchived === 'true'),
      CreatedAt: n.CreatedAt || new Date().toISOString(),
      UpdatedAt: n.UpdatedAt || n.CreatedAt || new Date().toISOString()
    };
  },

  getLocalNotes() {
    const saved = localStorage.getItem('daily_management_notes');
    if (saved) {
      try { return JSON.parse(saved).map(n => this.normalizeNote(n)); } catch (e) { }
    }
    return [];
  },

  saveLocalNotes() {
    try { localStorage.setItem('daily_management_notes', JSON.stringify(this.notes)); } catch (e) { }
  },

  persistNoteSave(note) {
    if (typeof getCurrentAuthUser() !== 'undefined' && !getCurrentAuthUser()) {
      return;
    }
    this.saveLocalNotes();
    if (!this.isGasEnvironment) return;
    google.script.run
      .withSuccessHandler(res => {
        if (res && res.success && res.note) {
          const idx = this.notes.findIndex(n => n.ID === res.note.ID);
          if (idx !== -1) {
            this.notes[idx] = this.normalizeNote({ ...this.notes[idx], ...res.note });
            this.saveLocalNotes();
            const editor = document.getElementById('noteBodyEditor');
            const focused = document.activeElement === editor || document.activeElement === document.getElementById('noteTitleInput');
            if (this._selectedNoteId === res.note.ID && !this._noteDirty && !focused && editor) {
              editor.innerHTML = this.notes[idx].Body || '';
            }
          }
        }
      })
      .withFailureHandler(err => {
        console.error('GAS saveNote failed:', err);
        this.showToast('Could not save note', 'error');
      })
      .saveNote(note);
  },

  persistNoteArchive(noteId) {
    this.saveLocalNotes();
    if (this.isGasEnvironment) {
      google.script.run.withFailureHandler(err => console.error(err)).archiveNote(noteId);
    }
  },

  persistNoteRestore(noteId) {
    this.saveLocalNotes();
    if (this.isGasEnvironment) {
      google.script.run.withFailureHandler(err => console.error(err)).restoreNote(noteId);
    }
  },

  persistNoteDelete(noteId) {
    this.saveLocalNotes();
    if (this.isGasEnvironment) {
      google.script.run.withFailureHandler(err => console.error(err)).deleteNote(noteId);
    }
  },

  getFilteredNotes() {
    return this.notes.filter(n => !n.IsArchived).sort((a, b) => {
      if (!!b.IsPinned - !!a.IsPinned) return (!!b.IsPinned) - (!!a.IsPinned);
      return new Date(b.UpdatedAt || 0) - new Date(a.UpdatedAt || 0);
    });
  },

  onNotesSearch() {},

  renderNotes() {
    this.renderNotesList();
    if (this._selectedNoteId && !this.notes.some(n => n.ID === this._selectedNoteId)) {
      this._selectedNoteId = null;
      this.showNotesEmpty(true);
    }
  },

  renderNotesFolders() {},

  toggleNoteFolderOpen(folderKey) {
    if (!this._openNoteFolders) this._openNoteFolders = new Set();
    if (this._openNoteFolders.has(folderKey)) this._openNoteFolders.delete(folderKey);
    else this._openNoteFolders = new Set([folderKey]);
    this.renderNotesList();
  },

  _folderColorsKey() {
    const uid = getCurrentAuthUser()?.id || 'local';
    return `dm2_note_folder_colors_${uid}`;
  },

  getNoteFolderColors() {
    const prefs = getUserPreferences();
    if (prefs?.noteFolderColors && typeof prefs.noteFolderColors === 'object') {
      return { ...prefs.noteFolderColors };
    }
    try {
      const raw = localStorage.getItem(this._folderColorsKey());
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  },

  saveNoteFolderColors(map) {
    const clean = { ...(map || {}) };
    try {
      localStorage.setItem(this._folderColorsKey(), JSON.stringify(clean));
    } catch (e) {}
    saveUserPreferences({ noteFolderColors: clean });
  },

  openNoteFolderMenu(e, folderKey) {
    if (e) e.stopPropagation();
    const menu = document.getElementById('noteFolderMenu');
    if (!menu) return;
    if (menu.classList.contains('open') && this._activeMenuFolder === folderKey) {
      this.closeNoteFolderMenu();
      return;
    }
    this._activeMenuFolder = folderKey;
    const rect = e?.currentTarget?.getBoundingClientRect();
    menu.classList.add('open');
    if (rect) {
      menu.style.left = Math.min(Math.max(8, rect.left), window.innerWidth - 210) + 'px';
      menu.style.top = Math.min(rect.bottom + 6, window.innerHeight - 140) + 'px';
    }
  },

  closeNoteFolderMenu() {
    const menu = document.getElementById('noteFolderMenu');
    if (menu) menu.classList.remove('open');
    this._activeMenuFolder = null;
  },

  renameActiveNoteFolder() {
    const oldName = this._activeMenuFolder;
    this.closeNoteFolderMenu();
    if (!oldName || oldName === '__trash__') return;
    const nextRaw = prompt('Rename folder:', oldName);
    const newName = (nextRaw || '').trim();
    if (!newName || newName === oldName) return;

    const now = new Date().toISOString();
    this.notes.forEach(n => {
      if (!n.IsArchived && ((n.Folder || 'Notes').trim() || 'Notes') === oldName) {
        n.Folder = newName;
        n.UpdatedAt = now;
        if (this._draftNoteId !== n.ID) this.persistNoteSave(n);
      }
    });

    const colors = this.getNoteFolderColors();
    if (colors[oldName]) {
      colors[newName] = colors[oldName];
      delete colors[oldName];
      this.saveNoteFolderColors(colors);
    }

    if (this._notesFolder === oldName) this._notesFolder = newName;
    if (this._openNoteFolders?.has(oldName)) this._openNoteFolders = new Set([newName]);

    const cur = this.currentNote();
    if (cur) this.syncNoteChrome(cur);
    this.renderNotesList();
    this.showToast(`Folder renamed to "${newName}"`);
  },

  setActiveNoteFolderColor(hex) {
    const folder = this._activeMenuFolder;
    this.closeNoteFolderMenu();
    if (!folder || folder === '__trash__') return;
    const colors = this.getNoteFolderColors();
    colors[folder] = hex;
    this.saveNoteFolderColors(colors);
    this.renderNotesList();
  },

  deleteActiveNoteFolder() {
    const folder = this._activeMenuFolder;
    this.closeNoteFolderMenu();
    if (!folder || folder === '__trash__') return;
    const folderNotes = this.notes.filter(n => !n.IsArchived && ((n.Folder || 'Notes').trim() || 'Notes') === folder);
    if (!confirm(`Delete folder "${folder}" and move ${folderNotes.length} note(s) to Recently Deleted?`)) return;

    const now = new Date().toISOString();
    folderNotes.forEach(n => {
      if (this._draftNoteId === n.ID) {
        this._draftNoteId = null;
        this.notes = this.notes.filter(item => item.ID !== n.ID);
        return;
      }
      n.IsArchived = true;
      n.UpdatedAt = now;
      this.persistNoteArchive(n.ID);
    });

    const colors = this.getNoteFolderColors();
    if (colors[folder]) {
      delete colors[folder];
      this.saveNoteFolderColors(colors);
    }

    if (this._selectedNoteId && folderNotes.some(n => n.ID === this._selectedNoteId)) {
      this._selectedNoteId = null;
      this.showNotesEmpty(true);
    }
    this.renderNotes();
    this.updateHeaderBadges();
    this.showToast(`Folder "${folder}" moved to Recently Deleted`);
  },

  _isNoteEmpty(note) {
    if (!note) return true;
    const title = (note.Title || '').trim();
    if (title) return false;
    const body = note.Body || '';
    if (/<(img|table)\b/i.test(body)) return false;
    return !getDescPlainText(body).trim();
  },

  _discardEmptyDraftIfNeeded(excludeId = null) {
    if (!this._draftNoteId || (excludeId && this._draftNoteId === excludeId)) return;
    const draft = this.notes.find(n => n.ID === this._draftNoteId);
    if (draft && this._isNoteEmpty(draft)) {
      this.notes = this.notes.filter(n => n.ID !== this._draftNoteId);
      if (this._selectedNoteId === this._draftNoteId) this._selectedNoteId = null;
    }
    this._draftNoteId = null;
  },

  setNotesFolder(folder) {
    this.flushNoteSave();
    this._discardEmptyDraftIfNeeded();
    this._notesFolder = folder;
    this._openNoteFolders = new Set([folder]);
    this.renderNotesList();
  },

  renderNotesList() {
    const list = document.getElementById('notesList');
    if (!list) return;
    if (!this._openNoteFolders) this._openNoteFolders = new Set(['Notes']);

    const active = this.notes.filter(n => !n.IsArchived);
    const archived = this.notes.filter(n => n.IsArchived).sort((a, b) => new Date(b.UpdatedAt || 0) - new Date(a.UpdatedAt || 0));

    if (!active.length && !archived.length) {
      list.innerHTML = '<div class="notes-empty-list">No notes yet. Click + to create one.</div>';
      return;
    }

    const groups = new Map();
    active.forEach(n => {
      const folder = (n.Folder || 'Notes').trim() || 'Notes';
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder).push(n);
    });

    const sortedFolders = [...groups.keys()].sort((a, b) => {
      if (a === 'Notes') return -1;
      if (b === 'Notes') return 1;
      return a.localeCompare(b);
    });

    list.innerHTML = '';

    const appendFolderGroup = (folderKey, label, folderNotes, isTrash = false) => {
      folderNotes.sort((a, b) => {
        if (!!b.IsPinned - !!a.IsPinned) return (!!b.IsPinned) - (!!a.IsPinned);
        return new Date(b.UpdatedAt || 0) - new Date(a.UpdatedAt || 0);
      });

      const isOpen = this._openNoteFolders.has(folderKey);
      const groupEl = document.createElement('div');
      groupEl.className = 'notes-folder-group' + (isOpen ? ' is-open' : '') + (isTrash ? ' is-trash' : '');

      const folderColors = this.getNoteFolderColors();
      const folderColor = isTrash ? 'var(--status-late)' : (folderColors[folderKey] || 'var(--pantone-classic-blue)');

      const headerWrap = document.createElement('div');
      headerWrap.className = 'notes-folder-header-wrap';

      const headerBtn = document.createElement('button');
      headerBtn.type = 'button';
      headerBtn.className = 'notes-folder-header';
      headerBtn.innerHTML = `
        <svg class="notes-folder-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="9 18 15 12 9 6"></polyline>
        </svg>
        <svg class="notes-folder-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${folderColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          ${isTrash
            ? '<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>'
            : '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>'}
        </svg>
        <span class="notes-folder-name">${escapeHtml(label)}</span>
        <span class="notes-folder-count">${folderNotes.length}</span>
      `;
      headerBtn.onclick = () => this.toggleNoteFolderOpen(folderKey);
      headerWrap.appendChild(headerBtn);

      if (!isTrash) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'notes-folder-more-btn';
        moreBtn.title = 'Folder options';
        moreBtn.innerHTML = '⋯';
        moreBtn.onclick = (ev) => this.openNoteFolderMenu(ev, folderKey);
        headerWrap.appendChild(moreBtn);
      }

      groupEl.appendChild(headerWrap);

      if (isOpen) {
        const itemsWrap = document.createElement('div');
        itemsWrap.className = 'notes-folder-items';
        folderNotes.forEach(n => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'notes-list-item' + (n.ID === this._selectedNoteId ? ' active' : '');
          const snippet = getDescPlainText(n.Body) || 'No additional text';
          const when = this.formatNoteWhen(n.UpdatedAt);
          btn.innerHTML = `
            <div class="notes-list-title">${n.IsPinned ? '<span class="pin-dot">📌</span>' : ''}${escapeHtml(n.Title || 'New Note')}</div>
            <div class="notes-list-snippet">${escapeHtml(snippet)}</div>
            <div class="notes-list-meta"><span>${escapeHtml(when)}</span></div>
          `;
          btn.onclick = () => this.openNote(n.ID);
          itemsWrap.appendChild(btn);
        });
        groupEl.appendChild(itemsWrap);
      }

      list.appendChild(groupEl);
    };

    sortedFolders.forEach(f => appendFolderGroup(f, f, groups.get(f), false));
    if (archived.length) {
      appendFolderGroup('__trash__', 'Recently Deleted', archived, true);
    }
  },

  formatNoteWhen(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  },

  showNotesEmpty(empty) {
    const pane = document.getElementById('notesEditorPane');
    const hero = document.getElementById('notesEmptyHero');
    const editor = document.getElementById('notesEditor');
    if (!pane) return;
    pane.classList.toggle('empty-state', empty);
    if (hero) hero.style.display = empty ? '' : 'none';
    if (editor) editor.style.display = empty ? 'none' : 'flex';
  },

  toggleNotesRail(forceHidden = null) {
    const appEl = document.querySelector('#view-notes .notes-app');
    if (!appEl) return;
    const hide = forceHidden !== null ? !!forceHidden : !appEl.classList.contains('rail-hidden');
    appEl.classList.toggle('rail-hidden', hide);
    const btn = document.getElementById('noteToggleRailBtn');
    if (btn) btn.classList.toggle('active', !hide);
  },

  createNote() {
    this.flushNoteSave();
    this._discardEmptyDraftIfNeeded();
    this.toggleNotesRail(true);
    const now = new Date().toISOString();
    const activeNote = this.currentNote();
    const folder = (activeNote && !activeNote.IsArchived && activeNote.Folder)
      ? activeNote.Folder
      : ((!this._notesFolder || ['all', 'pinned', 'bookmarks', 'trash', '__trash__'].includes(this._notesFolder)) ? 'Notes' : this._notesFolder);
    const note = {
      ID: 'note_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      Title: '',
      Body: '',
      Folder: folder,
      IsPinned: false,
      IsBookmark: false,
      Bookmarks: [],
      LinkedNoteIds: [],
      LinkedTaskIds: [],
      Color: '#FFF9E6',
      IsArchived: false,
      CreatedAt: now,
      UpdatedAt: now
    };
    this._openNoteFolders = new Set([folder]);
    this._draftNoteId = note.ID;
    this.notes.unshift(note);
    this.openNote(note.ID, true);
    this.renderNotes();
    setTimeout(() => {
      const t = document.getElementById('noteTitleInput');
      if (t) t.focus();
    }, 40);
  },

  openNote(noteId, isNew) {
    if (this._selectedNoteId && this._selectedNoteId !== noteId) {
      this.noteStopVoiceInput();
      this.flushNoteSave();
      this._discardEmptyDraftIfNeeded(noteId);
    }
    const note = this.notes.find(n => n.ID === noteId);
    if (!note) return;
    this._selectedNoteId = noteId;
    this._noteDirty = false;
    this._openNoteFolders = new Set([note.IsArchived ? '__trash__' : (note.Folder || 'Notes')]);
    this.showNotesEmpty(false);
    const title = document.getElementById('noteTitleInput');
    const body = document.getElementById('noteBodyEditor');
    const updated = document.getElementById('noteUpdatedLabel');
    if (title) title.value = note.Title || '';
    if (body && !isNew) body.innerHTML = note.Body || '';
    if (body && isNew) body.innerHTML = '';
    if (updated) updated.textContent = note.UpdatedAt ? `Edited ${this.formatNoteWhen(note.UpdatedAt)}` : '';
    this.syncNoteChrome(note);
    this.renderNotesList();
    const autosave = document.getElementById('noteAutosaveLabel');
    if (autosave) autosave.textContent = '';
  },

  currentNote() {
    return this.notes.find(n => n.ID === this._selectedNoteId) || null;
  },

  syncNoteChrome(note) {
    const pin = document.getElementById('notePinBtn');
    const trash = document.getElementById('noteTrashBtn');
    if (pin) {
      pin.classList.toggle('on', !!note.IsPinned || !!note.IsArchived);
      pin.title = note.IsArchived ? 'Restore note' : 'Pin';
    }
    if (trash) trash.title = note.IsArchived ? 'Delete permanently' : 'Move to Recently Deleted';
    const sel = document.getElementById('noteFolderSelect');
    if (sel) {
      const folders = [...new Set(['Notes', ...this.notes.filter(n => !n.IsArchived).map(n => n.Folder || 'Notes')])];
      sel.innerHTML = folders.map(f => `<option value="${escapeHtml(f)}" ${f === (note.Folder || 'Notes') ? 'selected' : ''}>${escapeHtml(f)}</option>`).join('')
        + `<option value="__new__">New folder…</option>`;
    }
  },

  onNoteEditorChange() {
    const note = this.currentNote();
    if (!note) return;
    const title = document.getElementById('noteTitleInput');
    const body = document.getElementById('noteBodyEditor');
    note.Title = title ? title.value : note.Title;
    note.Body = body ? body.innerHTML : note.Body;
    note.UpdatedAt = new Date().toISOString();
    this._noteDirty = true;
    const label = document.getElementById('noteAutosaveLabel');
    if (label) label.textContent = 'Editing…';
    this.renderNotesList();
    clearTimeout(this._noteSaveTimer);
    this._noteSaveTimer = setTimeout(() => this.flushNoteSave(), 700);
  },

  flushNoteSave() {
    clearTimeout(this._noteSaveTimer);
    if (!this._noteDirty) return;
    const note = this.currentNote();
    if (!note) { this._noteDirty = false; return; }
    const title = document.getElementById('noteTitleInput');
    const body = document.getElementById('noteBodyEditor');
    if (title) note.Title = title.value;
    if (body) note.Body = body.innerHTML;

    // Never persist a brand-new note that has no input
    if (this._isNoteEmpty(note)) {
      this._noteDirty = false;
      const label = document.getElementById('noteAutosaveLabel');
      if (label) label.textContent = '';
      return;
    }

    if (this._draftNoteId === note.ID) {
      this._draftNoteId = null;
    }

    if (!note.Title || !note.Title.trim()) {
      const plain = getDescPlainText(note.Body);
      note.Title = plain ? plain.slice(0, 48) : 'New Note';
      if (title && !title.value.trim()) title.value = note.Title;
    }
    this.collectNoteLinks(note);
    this._noteDirty = false;
    this.persistNoteSave(note);
    const label = document.getElementById('noteAutosaveLabel');
    if (label) label.textContent = 'Saved';
    const updated = document.getElementById('noteUpdatedLabel');
    if (updated) updated.textContent = `Edited ${this.formatNoteWhen(note.UpdatedAt)}`;
    this.renderNotesList();
  },

  collectNoteLinks(note) {
    const body = document.getElementById('noteBodyEditor');
    if (!body) return;
    note.LinkedTaskIds = [...body.querySelectorAll('a[data-task-id]')].map(a => a.getAttribute('data-task-id')).filter(Boolean);
    note.LinkedNoteIds = [...body.querySelectorAll('a[data-note-id]')].map(a => a.getAttribute('data-note-id')).filter(Boolean);
  },

  toggleNotePin() {
    const note = this.currentNote();
    if (!note) return;
    if (note.IsArchived) {
      this.restoreCurrentNote();
      return;
    }
    note.IsPinned = !note.IsPinned;
    this.syncNoteChrome(note);
    this._noteDirty = true;
    this.flushNoteSave();
  },

  noteChangeFolder(val) {
    const note = this.currentNote();
    if (!note) return;
    if (val === '__new__') {
      const name = prompt('Folder name');
      if (!name || !name.trim()) {
        this.syncNoteChrome(note);
        return;
      }
      note.Folder = name.trim();
    } else {
      note.Folder = val;
    }
    this._openNoteFolders = new Set([note.Folder]);
    this._noteDirty = true;
    this.flushNoteSave();
    this.syncNoteChrome(note);
  },

  trashCurrentNote() {
    const note = this.currentNote();
    if (!note) return;
    this.flushNoteSave();
    if (note.IsArchived) {
      if (!confirm('Delete this note permanently?')) return;
      this.notes = this.notes.filter(n => n.ID !== note.ID);
      this.persistNoteDelete(note.ID);
      this._selectedNoteId = null;
      this.showNotesEmpty(true);
      this.renderNotes();
      this.updateHeaderBadges();
      this.showToast('Note deleted');
      return;
    }
    note.IsArchived = true;
    note.UpdatedAt = new Date().toISOString();
    this.persistNoteArchive(note.ID);
    this._selectedNoteId = null;
    this.showNotesEmpty(true);
    this.renderNotes();
    this.updateHeaderBadges();
    this.showToast('Moved to Recently Deleted');
  },

  restoreCurrentNote() {
    const note = this.currentNote();
    if (!note) return;
    note.IsArchived = false;
    note.UpdatedAt = new Date().toISOString();
    this.persistNoteRestore(note.ID);
    this._notesFolder = 'all';
    this.syncNoteChrome(note);
    this.renderNotes();
    this.updateHeaderBadges();
    this.showToast('Note restored');
  },

  noteFocusBody() {
    const editor = document.getElementById('noteBodyEditor');
    if (editor) editor.focus();
    return editor;
  },

  noteCmd(command, value) {
    const editor = this.noteFocusBody();
    if (!editor) return;
    if (command === 'indent' || command === 'outdent') {
      const handled = indentChecklistInEditor(editor, command === 'indent' ? 1 : -1);
      if (handled) {
        this.onNoteEditorChange();
        return;
      }
    }
    document.execCommand(command, false, value);
    this.noteUpdateToolbarState();
    this.onNoteEditorChange();
  },

  noteSetFontSize(size) {
    this.noteCmd('fontSize', size);
  },

  toggleNoteColorMenu(e) {
    if (e) e.stopPropagation();
    const menu = document.getElementById('noteColorMenu');
    const btn = document.getElementById('noteColorBtn');
    if (!menu || !btn) return;
    const isOpen = menu.classList.contains('open');
    if (isOpen) {
      menu.classList.remove('open');
      return;
    }
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) this._noteRange = sel.getRangeAt(0).cloneRange();
    const rect = btn.getBoundingClientRect();
    menu.style.left = Math.min(Math.max(8, rect.left), window.innerWidth - 190) + 'px';
    menu.style.top = (rect.bottom + 8) + 'px';
    menu.classList.add('open');
  },

  noteSetColor(color) {
    if (this._noteRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(this._noteRange);
      this._noteRange = null;
    }
    this.noteCmd('foreColor', color);
    const preview = document.getElementById('noteColorPreviewDot');
    if (preview) preview.style.background = color;
    document.querySelectorAll('.notes-color-dot').forEach(d => {
      d.classList.toggle('active', d.dataset.color === color);
    });
    document.getElementById('noteColorMenu')?.classList.remove('open');
  },

  noteUpdateToolbarState() {
    ['noteB', 'noteI', 'noteU'].forEach((id, i) => {
      const cmd = ['bold', 'italic', 'underline'][i];
      const btn = document.getElementById(id);
      if (btn) btn.classList.toggle('active', document.queryCommandState(cmd));
    });
  },

  noteToggleChecklist() {
    const editor = document.getElementById('noteBodyEditor');
    if (!editor) return;
    toggleChecklistInEditor(editor);
    this.onNoteEditorChange();
  },

  noteInsertTable() {
    const editor = document.getElementById('noteBodyEditor');
    if (!editor) return;
    insertTableInEditor(editor, 3, 3, () => this.onNoteEditorChange());
  },

  noteHandleKeydown(e) {
    const editor = document.getElementById('noteBodyEditor');
    if (handleTableKeydown(e, editor, () => this.onNoteEditorChange())) {
      return;
    }
    if (handleChecklistKeydown(e, editor)) {
      this.onNoteEditorChange();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
      if (e.key === 'b' || e.key === 'B') { e.preventDefault(); this.noteCmd('bold'); return; }
      if (e.key === 'i' || e.key === 'I') { e.preventDefault(); this.noteCmd('italic'); return; }
      if (e.key === 'u' || e.key === 'U') { e.preventDefault(); this.noteCmd('underline'); return; }
      if (e.key === 's' || e.key === 'S') { e.preventDefault(); this.flushNoteSave(); return; }
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      this.noteCmd(e.shiftKey ? 'outdent' : 'indent');
    }
  },

  noteOpenLinkPrompt(e) {
    if (e) e.stopPropagation();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) this._noteRange = sel.getRangeAt(0).cloneRange();
    const prompt = document.getElementById('noteLinkPrompt');
    if (!prompt) return;
    document.getElementById('noteLinkText').value = sel ? sel.toString() : '';
    document.getElementById('noteLinkUrl').value = '';
    prompt.classList.add('open');
    const btn = document.getElementById('noteLinkBtn');
    if (btn) {
      const rect = btn.getBoundingClientRect();
      prompt.style.left = Math.min(rect.left, window.innerWidth - 300) + 'px';
      prompt.style.top = (rect.bottom + 8) + 'px';
    } else {
      prompt.style.left = '40%';
      prompt.style.top = '120px';
    }
    setTimeout(() => document.getElementById('noteLinkUrl')?.focus(), 20);
  },

  noteInsertLink() {
    let url = (document.getElementById('noteLinkUrl').value || '').trim();
    const text = (document.getElementById('noteLinkText').value || '').trim();
    if (!url) { this.noteCancelLink(); return; }
    if (!/^(https?:\/\/|mailto:|#)/i.test(url)) url = 'https://' + url;
    const editor = this.noteFocusBody();
    if (!editor) return;
    if (this._noteRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(this._noteRange);
    }
    const selText = window.getSelection().toString();
    const linkLabel = text || selText || url;
    const a = document.createElement('a');
    a.href = url;
    a.textContent = linkLabel;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.execCommand('insertHTML', false, a.outerHTML + '&#8203;');
    this.noteCancelLink();
    this.onNoteEditorChange();
  },

  noteCancelLink() {
    const prompt = document.getElementById('noteLinkPrompt');
    if (prompt) prompt.classList.remove('open');
    this._noteRange = null;
  },

  noteToggleTaskPicker(e) {
    if (e) e.stopPropagation();
    const dropdown = document.getElementById('noteTaskPickerDropdown');
    const other = document.getElementById('noteNotePickerDropdown');
    if (other) other.classList.remove('open');
    if (!dropdown) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) this._noteRange = sel.getRangeAt(0).cloneRange();
    if (dropdown.classList.contains('open')) { dropdown.classList.remove('open'); return; }
    this.noteFilterTaskPicker('');
    dropdown.classList.add('open');
    dropdown.style.left = Math.min((e && e.clientX) || 240, window.innerWidth - 280) + 'px';
    dropdown.style.top = ((e && e.clientY) || 140) + 8 + 'px';
    setTimeout(() => document.getElementById('noteTaskPickerSearch')?.focus(), 40);
  },

  noteFilterTaskPicker(query) {
    const list = document.getElementById('noteTaskPickerList');
    if (!list) return;
    const q = (query || '').toLowerCase();
    const candidates = this.getActiveTasks().filter(t => !q || (t.Title || '').toLowerCase().includes(q)).slice(0, 20);
    list.innerHTML = '';
    if (!candidates.length) {
      list.innerHTML = '<div style="padding:10px 14px;font-size:12px;color:var(--text-tertiary);">No tasks found</div>';
      return;
    }
    candidates.forEach(t => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'task-link-option';
      btn.innerHTML = `<span class="tlo-label" style="background:${t.LabelColor || '#0071e3'};color:#fff;">${escapeHtml(t.Label || '')}</span><span class="tlo-title">${escapeHtml(t.Title)}</span>`;
      btn.onclick = (ev) => { ev.stopPropagation(); this.noteInsertTaskLink(t); };
      list.appendChild(btn);
    });
  },

  noteInsertTaskLink(task) {
    const editor = this.noteFocusBody();
    if (!editor) return;
    if (this._noteRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(this._noteRange);
    }
    const chip = `<a href="#task-${task.ID}" class="task-chip" data-task-id="${task.ID}">${escapeHtml(task.Title)}</a>&#8203;`;
    document.execCommand('insertHTML', false, chip);
    document.getElementById('noteTaskPickerDropdown')?.classList.remove('open');
    this.onNoteEditorChange();
  },

  noteToggleNotePicker(e) {
    if (e) e.stopPropagation();
    const dropdown = document.getElementById('noteNotePickerDropdown');
    const other = document.getElementById('noteTaskPickerDropdown');
    if (other) other.classList.remove('open');
    if (!dropdown) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) this._noteRange = sel.getRangeAt(0).cloneRange();
    if (dropdown.classList.contains('open')) { dropdown.classList.remove('open'); return; }
    this.noteFilterNotePicker('');
    dropdown.classList.add('open');
    dropdown.style.left = Math.min((e && e.clientX) || 240, window.innerWidth - 280) + 'px';
    dropdown.style.top = ((e && e.clientY) || 140) + 8 + 'px';
    setTimeout(() => document.getElementById('noteNotePickerSearch')?.focus(), 40);
  },

  noteFilterNotePicker(query) {
    const list = document.getElementById('noteNotePickerList');
    if (!list) return;
    const q = (query || '').toLowerCase();
    const candidates = this.notes.filter(n =>
      !n.IsArchived && n.ID !== this._selectedNoteId && (!q || (n.Title || '').toLowerCase().includes(q))
    ).slice(0, 20);
    list.innerHTML = '';
    if (!candidates.length) {
      list.innerHTML = '<div style="padding:10px 14px;font-size:12px;color:var(--text-tertiary);">No notes found</div>';
      return;
    }
    candidates.forEach(n => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'task-link-option';
      btn.innerHTML = `<span class="tlo-title">${escapeHtml(n.Title || 'Untitled')}</span>`;
      btn.onclick = (ev) => { ev.stopPropagation(); this.noteInsertNoteLink(n); };
      list.appendChild(btn);
    });
  },

  noteInsertNoteLink(n) {
    const editor = this.noteFocusBody();
    if (!editor) return;
    if (this._noteRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(this._noteRange);
    }
    const chip = `<a href="#note-${n.ID}" class="note-chip" data-note-id="${n.ID}">${escapeHtml(n.Title || 'Untitled')}</a>&#8203;`;
    document.execCommand('insertHTML', false, chip);
    document.getElementById('noteNotePickerDropdown')?.classList.remove('open');
    this.onNoteEditorChange();
  },

  noteHandleImageFile(e) {
    const file = e.target.files && e.target.files[0];
    if (file) this.noteInsertImageFile(file);
    e.target.value = '';
  },

  noteInsertImageFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const editor = this.noteFocusBody();
      if (!editor) return;
      const img = `<img src="${reader.result}" alt="Note image">`;
      document.execCommand('insertHTML', false, img);
      this.onNoteEditorChange();
    };
    reader.readAsDataURL(file);
  },

  _commitVoiceInterim(removeOnly = false) {
    const span = this._voiceInterimNode;
    if (!span) return false;
    this._voiceInterimNode = null;
    const text = (span.textContent || '').trim();
    const parent = span.parentNode;
    if (!parent) return false;
    if (removeOnly || !text) {
      parent.removeChild(span);
      return false;
    }
    const textNode = document.createTextNode(text + ' ');
    parent.replaceChild(textNode, span);
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.setStartAfter(textNode);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return true;
  },

  _ensureVoiceInterimSpan(editor) {
    if (this._voiceInterimNode && editor.contains(this._voiceInterimNode)) {
      return this._voiceInterimNode;
    }
    const span = document.createElement('span');
    span.className = 'note-voice-interim';
    if (document.activeElement !== editor) {
      editor.focus();
    }
    const sel = window.getSelection();
    let range = (sel && sel.rangeCount > 0 && editor.contains(sel.getRangeAt(0).commonAncestorContainer))
      ? sel.getRangeAt(0)
      : null;
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
    } else {
      range.deleteContents();
    }
    range.insertNode(span);
    const after = document.createRange();
    after.setStartAfter(span);
    after.collapse(true);
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(after);
    }
    this._voiceInterimNode = span;
    return span;
  },

  noteToggleVoiceInput() {
    if (this._noteListening) {
      this.noteStopVoiceInput();
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      this.showToast('Voice input is not supported in this browser', 'warning');
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language || 'vi-VN';
    recognition.continuous = true;
    recognition.interimResults = true;

    const btn = document.getElementById('noteVoiceBtn');
    recognition.onstart = () => {
      this._noteListening = true;
      this._voiceInterimNode = null;
      if (btn) btn.classList.add('is-recording');
      this.showToast('Listening… click mic to stop');
    };
    recognition.onresult = (event) => {
      const editor = document.getElementById('noteBodyEditor');
      if (!editor) return;

      let finalText = '';
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const piece = res[0]?.transcript || '';
        if (res.isFinal) {
          finalText += piece;
        } else {
          interimText += piece;
        }
      }

      const cleanFinal = finalText.trim();
      const cleanInterim = interimText.trim();

      if (cleanFinal) {
        const span = this._ensureVoiceInterimSpan(editor);
        const textNode = document.createTextNode(cleanFinal + ' ');
        span.parentNode?.replaceChild(textNode, span);
        this._voiceInterimNode = null;
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.setStartAfter(textNode);
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        this.onNoteEditorChange();
      }

      if (cleanInterim) {
        const span = this._ensureVoiceInterimSpan(editor);
        span.textContent = cleanInterim;
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.setStartAfter(span);
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      } else if (!cleanFinal && this._voiceInterimNode) {
        this._commitVoiceInterim(true);
      }
    };
    recognition.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        this.showToast('Voice input error: ' + event.error, 'error');
      }
      this.noteStopVoiceInput();
    };
    recognition.onend = () => {
      if (this._commitVoiceInterim(false)) {
        this.onNoteEditorChange();
      }
      this._noteListening = false;
      this._noteRecognition = null;
      if (btn) btn.classList.remove('is-recording');
    };

    this._noteRecognition = recognition;
    try {
      recognition.start();
    } catch (err) {
      this.noteStopVoiceInput();
    }
  },

  noteStopVoiceInput() {
    if (this._noteRecognition) {
      try { this._noteRecognition.stop(); } catch (e) {}
      this._noteRecognition = null;
    }
    if (this._commitVoiceInterim(false)) {
      this.onNoteEditorChange();
    }
    this._noteListening = false;
    const btn = document.getElementById('noteVoiceBtn');
    if (btn) btn.classList.remove('is-recording');
  },

  initNoteEditorExtras() {
    if (this._noteExtrasInit) return;
    const pane = document.getElementById('notesEditorPane');
    const body = document.getElementById('noteBodyEditor');
    if (!pane || !body) return;
    this._noteExtrasInit = true;
    pane.addEventListener('dragover', (e) => {
      if ([...e.dataTransfer.items].some(i => i.kind === 'file' && i.type.startsWith('image/'))) {
        e.preventDefault();
        pane.classList.add('dragging');
      }
    });
    pane.addEventListener('dragleave', () => pane.classList.remove('dragging'));
    pane.addEventListener('drop', (e) => {
      pane.classList.remove('dragging');
      e.preventDefault();
      [...(e.dataTransfer.files || [])].filter(f => f.type.startsWith('image/')).forEach(f => this.noteInsertImageFile(f));
    });
    body.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (items) {
        for (const item of items) {
          if (item.type && item.type.startsWith('image/')) {
            e.preventDefault();
            this.noteInsertImageFile(item.getAsFile());
            return;
          }
        }
      }
      const pastedText = (e.clipboardData?.getData('text/plain') || '').trim();
      if (/^https?:\/\/[^\s<>"]+$/i.test(pastedText)) {
        e.preventDefault();
        const sel = window.getSelection();
        const selText = sel ? sel.toString().trim() : '';
        const a = document.createElement('a');
        a.href = pastedText;
        a.textContent = selText || pastedText;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.execCommand('insertHTML', false, a.outerHTML + '&#8203;');
        this.onNoteEditorChange();
        return;
      }
      handleCleanPaste(e, () => this.onNoteEditorChange());
    });
  }

  /**
   * Apple-style Toast notification
   */
};
