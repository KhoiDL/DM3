import { escapeHtml } from '../lib/dom.js';
import { getCurrentAuthEmail, getUserPreferences, saveUserPreferences } from '../services/auth.js';
import { gcalSync } from '../services/gcalSync.js';
import {
  tableAddRow,
  tableDeleteRow,
  tableAddCol,
  tableDeleteCol,
  tableDeleteFull,
  tableCopyFull,
} from '../lib/tableEditor.js';
import { tasksMethods } from './features/tasks.js';
import { projectsP2Methods } from './features/projectsP2.js';
import { goalsMethods } from './features/goals.js';
import { notesMethods } from './features/notes.js';

/**
 * Core application controller. Feature domains are composed onto
 * DailyApp.prototype from ./features/*.js to keep each domain cohesive.
 */
export class DailyApp {
  constructor() {
    window.app = this;
    this.tasks = [];
    this.goals = [];
    this.notes = [];
    this.currentView = 'kanban';
    this.searchQuery = '';
    this.filterLabel = '';
    this.filterPriority = '';
    this.filterProject = '';
    this.filterAssignee = '';
    this.showOthersTasks = false;
    this.filterTodayOnly = false;
    this.draggedTaskId = null;
    this.userEmail = 'Personal Profile';
    this.sheetName = 'Tasks';
    this.isGasEnvironment = (typeof google !== 'undefined' && google.script && google.script.run);
    this.modalImages = [];
    this._goalsCategory = '';
    this._goalsColor = '#0071e3';
    this._goalsFilterCat = '';
    this._goalsSearchQuery = '';
    this._goalsSortOrder = 'default';
    this._notesFolder = 'Notes';
    this._openNoteFolders = new Set(['Notes']);
    this._notesQuery = '';
    this._selectedNoteId = null;
    this._noteDirty = false;
    this._noteSaveTimer = null;
    this._noteRange = null;
      this._recurringCycle = 'weekly';
      this._recurringDay = 1;
      this._rteSavedRange = null;
      this._rtePickerSavedRange = null;
      this.DRAFT_KEY = 'daily_mgmt_new_task_draft';
      this._memoryDraft = null;

    this.init();
  }

  /**
   * Normalizes any Date object or date string into YYYY-MM-DD
   */

  normalizeDateYMD(val) {
    if (!val) return '';
    if (val instanceof Date) {
      if (isNaN(val.getTime())) return '';
      const y = val.getFullYear();
      const m = String(val.getMonth() + 1).padStart(2, '0');
      const d = String(val.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    const s = String(val).trim();
    if (!s) return '';
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) {
      return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    }
    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const mo = String(parsed.getMonth() + 1).padStart(2, '0');
      const dy = String(parsed.getDate()).padStart(2, '0');
      return `${y}-${mo}-${dy}`;
    }
    return '';
  }


  init() {
    if (localStorage.getItem('dm2_sidebar_hidden') === '1') {
      document.body.classList.add('sidebar-hidden');
    }
    this.applyUserPrefs(true);
    this.buildColorSwatches();
    this.buildGoalColorSwatches();
    this.initImageDropzoneAndPaste();
    this.initDraftListeners();
    this.initRecurringUI();
    this.loadGoals();
    this.loadNotes();
    this.loadTasks();
    this.initNoteEditorExtras();
  }


  updateUserProfileDisplay() {
    const emailEl = document.getElementById('headerUserEmail');
    const avatarEl = document.getElementById('userAvatarInitial');
    const modalEmailEl = document.getElementById('modalUserEmail');
    const modalSheetEl = document.getElementById('modalSheetName');

    if (emailEl) emailEl.textContent = this.userEmail;
    if (modalEmailEl) modalEmailEl.textContent = this.userEmail;
    if (modalSheetEl) modalSheetEl.textContent = this.sheetName;

    const initial = (this.userEmail && this.userEmail.length > 0) ? this.userEmail.charAt(0).toUpperCase() : 'U';
    avatarEl.textContent = initial;
  }


  getDueCountdown(dueDateStr, status) {
    if (!dueDateStr) return { text: 'No due date', className: '' };

    if (status === 'Done') {
      return { text: 'Done', className: 'completed' };
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [y, m, d] = dueDateStr.split('-').map(Number);
    const due = new Date(y, m - 1, d);
    due.setHours(0, 0, 0, 0);

    const diffTime = due.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      const overdueDays = Math.abs(diffDays);
      return {
        text: `Overdue ${overdueDays}d`,
        className: 'overdue'
      };
    } else if (diffDays === 0) {
      return { text: 'Due Today', className: 'due-today' };
    } else if (diffDays === 1) {
      return { text: 'Due Tomorrow', className: 'due-soon' };
    } else {
      return { text: `${diffDays} days left`, className: 'due-soon' };
    }
  }

  /**
   * Render All Views & Counters
   */

  renderAll() {
    this.updateFilterDropdowns();
    this.updateProjectTagSuggestions();
    this.renderKanban();
    this.renderMatrix();
    this.renderProjects();
    this.renderList();
    this.renderGoals();
    this.renderNotes();
    this.renderP2Projects();
    this.updateHeaderBadges();
  }


  // ═══════════════════════════════════════════════════════════════
  // P2 PROJECTS FEATURE
  // ═══════════════════════════════════════════════════════════════


  _loadScriptOnce(url) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${url}"]`);
      if (existing && existing.dataset.loaded === '1') { resolve(); return; }
      const s = document.createElement('script');
      s.src = url;
      s.onload = () => { s.dataset.loaded = '1'; resolve(); };
      s.onerror = () => reject(new Error('Failed to load ' + url));
      document.head.appendChild(s);
    });
  }


  isAssignedToOther(task) {
    const a = (task.Assignee || '').trim();
    if (!a) return false;
    const low = a.toLowerCase();
    const myEmail = (this.userEmail || '').trim().toLowerCase();
    const authEmail = (typeof getCurrentAuthEmail() !== 'undefined' && getCurrentAuthEmail()) ? getCurrentAuthEmail().trim().toLowerCase() : '';
    if (low === 'me' || low === 'tôi' || (myEmail && low === myEmail) || (authEmail && low === authEmail)) return false;
    return true;
  }


  toggleShowOthersTasks() {
    this.showOthersTasks = !this.showOthersTasks;
    this.renderAll();
  }


  toggleFilterTodayOnly() {
    this.filterTodayOnly = !this.filterTodayOnly;
    this.renderAll();
  }


  clearFilters() {
    this.filterLabel = '';
    this.filterPriority = '';
    this.filterProject = '';
    this.filterAssignee = '';
    this.filterTodayOnly = false;
    this.showOthersTasks = false;
    this.searchQuery = '';
    ['searchInput', 'filterLabel', 'filterPriority', 'filterProject', 'filterAssignee'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    this.renderAll();
  }


  getFilteredTasks() {
    const active = this.getActiveTasks();
    const todayIdSet = this.filterTodayOnly && typeof this.getTodayTaskIds === 'function'
      ? new Set(this.getTodayTaskIds())
      : null;
    return active.filter(t => {
      if (todayIdSet && !todayIdSet.has(t.ID)) return false;
      const matchQuery = !this.searchQuery ||
        (t.Title && t.Title.toLowerCase().includes(this.searchQuery)) ||
        (t.Description && t.Description.toLowerCase().includes(this.searchQuery)) ||
        (t.Label && t.Label.toLowerCase().includes(this.searchQuery)) ||
        (t.Assignee && t.Assignee.toLowerCase().includes(this.searchQuery));

      const matchLabel = !this.filterLabel || t.Label === this.filterLabel;
      const matchPriority = !this.filterPriority || t.Priority === this.filterPriority;
      const matchProject = !this.filterProject ||
        (this.filterProject === '__none__' ? !t.ProjectId : t.ProjectId === this.filterProject);
      const taskAssignee = (t.Assignee || '').trim();
      const matchAssignee = !this.filterAssignee ||
        (this.filterAssignee === '__me__' ? !this.isAssignedToOther(t) : taskAssignee === this.filterAssignee);

      const matchVisibility = this.showOthersTasks || !!this.filterAssignee || !this.isAssignedToOther(t);

      return matchQuery && matchLabel && matchPriority && matchProject && matchAssignee && matchVisibility;
    });
  }


  updateFilterDropdowns() {
    const active = this.getActiveTasks();

    // 1. Labels
    const select = document.getElementById('filterLabel');
    if (select) {
      const currentVal = this.filterLabel || select.value;
      const labels = [...new Set(active.map(t => t.Label).filter(Boolean))];
      select.innerHTML = '<option value="">All Labels</option>';
      labels.forEach(lbl => {
        const opt = document.createElement('option');
        opt.value = lbl;
        opt.textContent = lbl;
        if (lbl === currentVal) opt.selected = true;
        select.appendChild(opt);
      });
    }

    // 2. Priority sync
    const pSel = document.getElementById('filterPriority');
    if (pSel) pSel.value = this.filterPriority || '';

    // 3. Projects
    const projSel = document.getElementById('filterProject');
    if (projSel) {
      const curProj = this.filterProject || projSel.value;
      projSel.innerHTML = '<option value="">All Projects</option><option value="__none__">No Project</option>';
      (this._p2Projects || []).filter(p => !p.IsArchived).forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.ID;
        opt.textContent = p.Name;
        if (p.ID === curProj) opt.selected = true;
        projSel.appendChild(opt);
      });
      if (curProj === '__none__') projSel.value = '__none__';
    }

    // 4. Assignees
    const assSel = document.getElementById('filterAssignee');
    const othersCount = active.filter(t => this.isAssignedToOther(t)).length;
    if (assSel) {
      const curAss = this.filterAssignee || assSel.value;
      const assignees = [...new Set(active.filter(t => this.isAssignedToOther(t)).map(t => t.Assignee.trim()))].sort();
      assSel.innerHTML = '<option value="">All Assignees</option><option value="__me__">My Tasks Only</option>';
      assignees.forEach(a => {
        const opt = document.createElement('option');
        opt.value = a;
        opt.textContent = a;
        if (a === curAss) opt.selected = true;
        assSel.appendChild(opt);
      });
      if (curAss === '__me__') assSel.value = '__me__';
    }

    // 5. Toggle Others button
    const toggleBtn = document.getElementById('btnToggleDelegated');
    const toggleTxt = document.getElementById('toggleDelegatedText');
    const toggleIcon = document.getElementById('toggleDelegatedIcon');
    if (toggleBtn && toggleTxt) {
      toggleTxt.textContent = this.showOthersTasks ? `Hide Others (${othersCount})` : `Others (${othersCount})`;
      if (toggleIcon) {
        toggleIcon.innerHTML = this.showOthersTasks
          ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>'
          : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>';
      }
      toggleBtn.classList.toggle('btn-primary', this.showOthersTasks);
      toggleBtn.classList.toggle('btn-secondary', !this.showOthersTasks);
    }

    // 5b. Today filter toggle button
    const todayBtn = document.getElementById('btnFilterToday');
    const todayTxt = document.getElementById('filterTodayText');
    if (todayBtn && todayTxt) {
      const todayIds = typeof this.getTodayTaskIds === 'function' ? this.getTodayTaskIds() : [];
      const activeIds = new Set(active.map(t => t.ID));
      const todayCount = todayIds.filter(id => activeIds.has(id)).length;
      todayTxt.textContent = `Today (${todayCount})`;
      todayBtn.classList.toggle('btn-primary', !!this.filterTodayOnly);
      todayBtn.classList.toggle('btn-secondary', !this.filterTodayOnly);
    }

    // 6. Sync compact filter pill labels & active states
    const syncFilterPill = (selectId, displayId, pillId, fallback, shortVal) => {
      const sel = document.getElementById(selectId);
      const disp = document.getElementById(displayId);
      const pill = document.getElementById(pillId);
      const val = sel ? sel.value : '';
      if (disp) {
        if (!val) {
          disp.textContent = fallback;
        } else if (shortVal) {
          disp.textContent = shortVal;
        } else {
          disp.textContent = sel.options[sel.selectedIndex]?.textContent || val;
        }
      }
      if (pill) pill.classList.toggle('is-active', !!val);
    };
    syncFilterPill('filterLabel', 'filterLabelDisplay', 'pillFilterLabel', 'Labels');
    syncFilterPill('filterPriority', 'filterPriorityDisplay', 'pillFilterPriority', 'Priority', this.filterPriority || '');
    syncFilterPill('filterProject', 'filterProjectDisplay', 'pillFilterProject', 'Project');
    syncFilterPill('filterAssignee', 'filterAssigneeDisplay', 'pillFilterAssignee', 'Assignee');

    // 7. Clear Filters button & mobile filter count badge
    const activeDropdownCount = [this.filterLabel, this.filterPriority, this.filterProject, this.filterAssignee].filter(Boolean).length;
    const mobileFilterBtn = document.getElementById('btnMobileFilterToggle');
    const mobileFilterCount = document.getElementById('mobileFilterCount');
    if (mobileFilterBtn) mobileFilterBtn.classList.toggle('has-active', activeDropdownCount > 0);
    if (mobileFilterCount) {
      mobileFilterCount.textContent = String(activeDropdownCount);
      mobileFilterCount.style.display = activeDropdownCount > 0 ? 'inline-flex' : 'none';
    }
    const clearBtn = document.getElementById('btnClearFilters');
    if (clearBtn) {
      const hasAny = !!(activeDropdownCount > 0 || this.filterTodayOnly || this.showOthersTasks || this.searchQuery);
      clearBtn.style.display = hasAny ? 'inline-flex' : 'none';
    }
  }

  toggleMobileFilters() {
    const bar = document.getElementById('taskFilterBar');
    const btn = document.getElementById('btnMobileFilterToggle');
    if (!bar) return;
    const isOpen = bar.classList.toggle('is-filters-open');
    if (btn) {
      btn.classList.toggle('is-open', isOpen);
      btn.setAttribute('aria-expanded', String(isOpen));
    }
  }

  /**
   * PROJECT TAG SUGGESTIONS & AUTOCOMPLETE
   */

  updateHeaderBadges() {
    const activeCount = this.getActiveTasks().length;
    const archivedCount = this.getArchivedTasks().length;

    document.getElementById('badge-kanban-count').textContent = activeCount;
    document.getElementById('badge-matrix-count').textContent = activeCount;
    document.getElementById('badge-archive-count').textContent = archivedCount;

    const projectCount = new Set(this.getActiveTasks().map(t => t.Label).filter(Boolean)).size;
    document.getElementById('badge-projects-count').textContent = projectCount;

    const goalsEl = document.getElementById('badge-goals-count');
    if (goalsEl) goalsEl.textContent = (this.goals || []).length;
    const notesEl = document.getElementById('badge-notes-count');
    if (notesEl) notesEl.textContent = this.notes.filter(n => !n.IsArchived).length;
  }

  /**
   * VIEW 1: KANBAN RENDERING
   */

  switchView(viewName) {
    if (this.currentView === 'notes' && viewName !== 'notes') {
      if (this.noteStopVoiceInput) this.noteStopVoiceInput();
      this.flushNoteSave();
      if (this._discardEmptyDraftIfNeeded) this._discardEmptyDraftIfNeeded();
    }
    this.currentView = viewName;
    localStorage.setItem('dm2_active_view', viewName);

    document.querySelectorAll('.sidebar-nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.mobile-bottom-nav button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    document.querySelectorAll('.view-panel').forEach(panel => {
      panel.classList.toggle('active', panel.id === `view-${viewName}`);
    });

    document.body.classList.toggle('is-notes-view', viewName === 'notes');

    const filterBar = document.getElementById('taskFilterBar');
    if (filterBar) filterBar.style.display = (viewName === 'notes' || viewName === 'p2projects') ? 'none' : '';

    const label = document.getElementById('headerPrimaryLabel');
    if (label) {
      if (viewName === 'notes') label.textContent = 'New Note';
      else if (viewName === 'goals') label.textContent = 'New Goal';
      else if (viewName === 'p2projects') label.textContent = 'New Project';
      else label.textContent = 'New Task';
    }

    const search = document.getElementById('searchInput');
    if (search) {
      search.placeholder = viewName === 'notes' ? 'Search notes…' : 'Search tasks, notes, labels...';
    }

    this.closeMobileSidebar();
    this.renderAll();
  }

  // ─── Workspace Preferences (Dark Mode, Views, Brand Icon) ───

  getUserPrefs() {
    const defaults = {
      darkMode: false,
      defaultView: 'kanban',
      visibleViews: ['kanban', 'p2projects'],
      brandTag: '⚔️'
    };
    const remote = getUserPreferences()?.workspacePrefs;
    if (remote && typeof remote === 'object') {
      return {
        darkMode: !!remote.darkMode,
        defaultView: remote.defaultView || 'kanban',
        visibleViews: Array.isArray(remote.visibleViews) && remote.visibleViews.length > 0 ? remote.visibleViews : defaults.visibleViews,
        brandTag: remote.brandTag !== undefined ? String(remote.brandTag) : defaults.brandTag
      };
    }
    try {
      const raw = localStorage.getItem('dm2_user_prefs');
      if (raw) {
        const p = JSON.parse(raw);
        return {
          darkMode: !!p.darkMode,
          defaultView: p.defaultView || 'kanban',
          visibleViews: Array.isArray(p.visibleViews) && p.visibleViews.length > 0 ? p.visibleViews : defaults.visibleViews,
          brandTag: p.brandTag !== undefined ? String(p.brandTag) : defaults.brandTag
        };
      }
    } catch (e) {}
    return defaults;
  }


  saveUserPrefs(prefs) {
    try { localStorage.setItem('dm2_user_prefs', JSON.stringify(prefs)); } catch (e) {}
    saveUserPreferences({ workspacePrefs: prefs });
  }


  applyUserPrefs(isStartup = false) {
    const prefs = this.getUserPrefs();
    // 1. Dark Mode
    document.body.classList.toggle('dark-mode', !!prefs.darkMode);
    const dmBtn = document.getElementById('btnDarkModeToggle');
    if (dmBtn) {
      dmBtn.innerHTML = prefs.darkMode
        ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>'
        : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';
    }

    // 2. Brand Tag Icon
    const tagEl = document.getElementById('brandTagBadge');
    if (tagEl) {
      if (prefs.brandTag.trim()) {
        tagEl.textContent = prefs.brandTag.trim();
        tagEl.style.display = 'inline-block';
      } else {
        tagEl.style.display = 'none';
      }
    }

    // 3. Visible Views in Sidebar & Mobile Bottom Nav
    const visSet = new Set(prefs.visibleViews);
    document.querySelectorAll('.sidebar-nav-item[data-view], .mobile-bottom-nav button[data-view]').forEach(btn => {
      btn.style.display = visSet.has(btn.dataset.view) ? '' : 'none';
    });
    const notesLbl = document.getElementById('sidebarNotesLabel');
    if (notesLbl) notesLbl.style.display = visSet.has('notes') ? '' : 'none';

    // 4. Default View on startup or if current view is hidden
    if (isStartup) {
      const target = visSet.has(prefs.defaultView) ? prefs.defaultView : (prefs.visibleViews[0] || 'kanban');
      this.switchView(target);
    } else if (!visSet.has(this.currentView)) {
      const target = visSet.has(prefs.defaultView) ? prefs.defaultView : (prefs.visibleViews[0] || 'kanban');
      this.switchView(target);
    }
  }


  toggleDarkMode() {
    const prefs = this.getUserPrefs();
    prefs.darkMode = !prefs.darkMode;
    this.saveUserPrefs(prefs);
    this.applyUserPrefs(false);
  }


  _syncPreferencesUI() {
    const prefs = this.getUserPrefs();
    const dmCb = document.getElementById('prefDarkMode');
    if (dmCb) dmCb.checked = !!prefs.darkMode;
    const tagIn = document.getElementById('prefBrandTag');
    if (tagIn) tagIn.value = prefs.brandTag || '';
    const defSel = document.getElementById('prefDefaultView');
    if (defSel) defSel.value = prefs.defaultView || 'kanban';
    const visSet = new Set(prefs.visibleViews);
    document.querySelectorAll('#prefViewsList input[type="checkbox"]').forEach(cb => {
      cb.checked = visSet.has(cb.value);
    });
  }


  openPreferencesModal() {
    this.openProfileModal();
  }


  closePreferencesModal() {
    this.closeProfileModal();
  }


  savePreferencesForm(e) {
    if (e) e.preventDefault();
    const checkedViews = [...document.querySelectorAll('#prefViewsList input[type="checkbox"]:checked')].map(cb => cb.value);
    if (checkedViews.length === 0) {
      this.showToast('Select at least 1 visible view', 'warning');
      return;
    }
    let defaultView = document.getElementById('prefDefaultView')?.value || 'kanban';
    if (!checkedViews.includes(defaultView)) defaultView = checkedViews[0];
    const prefs = {
      darkMode: !!(document.getElementById('prefDarkMode')?.checked),
      defaultView,
      visibleViews: checkedViews,
      brandTag: (document.getElementById('prefBrandTag')?.value || '').trim()
    };
    this.saveUserPrefs(prefs);
    this.applyUserPrefs(false);
    this.showToast('Preferences saved');
  }


  toggleSidebar() {
    if (window.innerWidth <= 768) {
      this.openProfileModal();
      return;
    }
    const hidden = document.body.classList.toggle('sidebar-hidden');
    try { localStorage.setItem('dm2_sidebar_hidden', hidden ? '1' : '0'); } catch (e) {}
    if (this._currentP2ProjectId && this._p2DetailMode !== 'gantt') {
      const proj = (this._p2Projects || []).find(p => p.ID === this._currentP2ProjectId);
      setTimeout(() => this._drawP2MindmapLines(proj?.Color || '#0071e3'), 300);
    }
  }


  openMobileSidebar() {
    document.getElementById('app-sidebar').classList.add('mobile-open');
    document.getElementById('sidebarBackdrop').classList.add('visible');
  }


  closeMobileSidebar() {
    document.getElementById('app-sidebar').classList.remove('mobile-open');
    document.getElementById('sidebarBackdrop').classList.remove('visible');
  }


  handleHeaderPrimary() {
    if (this.currentView === 'notes') this.createNote();
    else if (this.currentView === 'goals') this.openGoalModal();
    else if (this.currentView === 'p2projects') this.openP2ProjectModal();
    else this.openCreateModal();
  }

  /**
   * Search & Filters
   */

  handleSearch(val) {
    this.searchQuery = val.toLowerCase().trim();
    if (this.currentView === 'notes') {
      this._notesQuery = this.searchQuery;
      const ni = document.getElementById('notesSearchInput');
      if (ni) ni.value = val;
    }
    this.renderAll();
  }


  applyFilters() {
    this.filterLabel = document.getElementById('filterLabel')?.value || '';
    this.filterPriority = document.getElementById('filterPriority')?.value || '';
    this.filterProject = document.getElementById('filterProject')?.value || '';
    this.filterAssignee = document.getElementById('filterAssignee')?.value || '';
    this.renderAll();
  }

  /**
   * Task Modal Dialog (Create & Edit)
   */


  openProfileModal() {
    this.updateUserProfileDisplay();
    if (window.gcalSync) window.gcalSync.renderProfileUI();
    this._syncPreferencesUI();
    document.getElementById('profileModal').classList.add('active');
  }


  closeProfileModal() {
    document.getElementById('profileModal').classList.remove('active');
  }


  handleProfileModalBackdropClick(e) {
    if (e.target === document.getElementById('profileModal')) {
      this.closeProfileModal();
    }
  }

  /**
   * Persistence Layer (GAS + LocalStorage)
   */

  showToast(msg, type = 'info', opts = null) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type === 'warning' ? 'toast-warning' : type === 'error' ? 'toast-error' : ''}`;
    const iconSvg = type === 'warning'
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`
      : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
    const actionHtml = opts && opts.actionUrl
      ? `<a href="${escapeHtml(opts.actionUrl)}" target="_blank" rel="noopener" style="margin-left:8px;color:#60a5fa;font-weight:600;text-decoration:underline;white-space:nowrap;">${escapeHtml(opts.actionLabel || 'Open')}</a>`
      : '';
    toast.innerHTML = `
      ${iconSvg}
      <span>${escapeHtml(msg)}</span>${actionHtml}
    `;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 2800);
  }
}

Object.assign(
  DailyApp.prototype,
  tasksMethods,
  projectsP2Methods,
  goalsMethods,
  notesMethods,
  {
    tableAddRow,
    tableDeleteRow,
    tableAddCol,
    tableDeleteCol,
    tableDeleteFull,
    tableCopyFull() {
      return tableCopyFull((msg, type) => this.showToast(msg, type));
    },
  }
);
