import { escapeHtml, getDescPlainText } from '../../lib/dom.js';
import { setRichEditorContent } from '../../lib/checklist.js';
import { getCurrentAuthUser } from '../../services/auth.js';

export const projectsP2Methods = {
  loadP2Projects() {
    if (!this.isGasEnvironment || !getCurrentAuthUser()) {
      this._p2Projects = [];
      this.renderP2Projects();
      this.updateFilterDropdowns();
      return;
    }
    google.script.run
      .withSuccessHandler(pres => {
        this._p2Projects = (pres && Array.isArray(pres.projects)) ? pres.projects : [];
        this.renderAll();
      })
      .withFailureHandler(() => {
        this._p2Projects = [];
        this.renderP2Projects();
      })
      .getProjects();
  },

  _computeP2Status(tasks) {
    if (!tasks || tasks.length === 0) return 'Not started';
    const allDone = tasks.every(t => t.Status === 'Done' || t.IsArchived);
    if (allDone) return 'Done';
    const anyActive = tasks.some(t => t.Status === 'Inprogress' || t.Status === 'Late' || t.Status === 'ReadytoDeploy');
    if (anyActive) return 'In progress';
    const anyStarted = tasks.some(t => t.Status !== 'To do' && !t.IsArchived);
    if (anyStarted) return 'In progress';
    return 'Not started';
  },

  renderP2Projects() {
    if (!this._p2Projects) return; // not loaded yet

    const grid = document.getElementById('p2ProjectGrid');
    const archGrid = document.getElementById('p2ArchivedGrid');
    const archSection = document.getElementById('p2ArchivedSection');
    if (!grid) return;

    const allTasks = this.tasks || [];
    const q = (this.searchQuery || '').trim();
    const active = this._p2Projects.filter(p => {
      if (p.IsArchived) return false;
      if (!q) return true;
      const matchProj = (p.Name && p.Name.toLowerCase().includes(q)) || (p.Description && p.Description.toLowerCase().includes(q));
      const matchTask = allTasks.some(t => t.ProjectId === p.ID && (!t.IsArchived || t.Status === 'Done') && t.Title && t.Title.toLowerCase().includes(q));
      return matchProj || matchTask;
    });
    const archived = this._p2Projects.filter(p => p.IsArchived);

    // Update sidebar badge
    const badge = document.getElementById('badge-p2projects-count');
    if (badge) badge.textContent = active.length || '';

    grid.innerHTML = '';
    active.forEach((proj, idx) => {
      const projTasks = allTasks.filter(t => t.ProjectId === proj.ID && (!t.IsArchived || t.Status === 'Done'));
      const done = projTasks.filter(t => t.Status === 'Done').length;
      const total = projTasks.length;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      const status = this._computeP2Status(projTasks);
      const statusClass = status === 'Done' ? 'done' : (status === 'In progress' ? 'in-progress' : 'not-started');
      const statusLabel = status === 'Done' ? 'Done' : (status === 'In progress' ? 'In progress' : 'Not started');

      const card = document.createElement('div');
      card.className = `p2-project-card status-${statusClass}`;
      card.style.animationDelay = `${idx * 60}ms`;
      card.dataset.projId = proj.ID;
      card.onclick = () => this.openP2Detail(proj.ID);
      card.innerHTML = `
        <div class="p2-card-top">
          <div class="p2-card-name">
            <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${proj.Color};flex-shrink:0;box-shadow:0 0 0 3px ${proj.Color}22;"></span>
            <span class="p2-title-text">${escapeHtml(proj.Name)}</span>
          </div>
          <span class="p2-status-badge ${statusClass}">${statusLabel}</span>
        </div>
        ${proj.Description ? `<div class="p2-card-desc">${escapeHtml(proj.Description)}</div>` : ''}
        <div class="p2-progress-bg">
          <div class="p2-progress-fill" style="width:${pct}%;background:${proj.Color};"></div>
        </div>
        <div class="p2-card-meta">
          <span>${total} task${total !== 1 ? 's' : ''}</span>
          <span>·</span>
          <span>${done} done (${pct}%)</span>
          ${proj.DueDate ? `<span>·</span><span>Due ${escapeHtml(proj.DueDate)}</span>` : ''}
        </div>
      `;
      grid.appendChild(card);

      // Auto-archive if newly Done (guard against duplicate timers)
      if (status === 'Done' && total > 0) {
        card.classList.add('completing');
        if (!this._p2AutoArchiving) this._p2AutoArchiving = new Set();
        if (!this._p2AutoArchiving.has(proj.ID)) {
          this._p2AutoArchiving.add(proj.ID);
          setTimeout(() => {
            this.showToast(`🎉 Project "${proj.Name}" is complete! Auto-archiving…`);
            setTimeout(() => {
              google.script.run
                .withSuccessHandler(() => {
                  proj.IsArchived = true;
                  this._p2AutoArchiving.delete(proj.ID);
                  this.renderP2Projects();
                })
                .withFailureHandler(() => {
                  this._p2AutoArchiving.delete(proj.ID);
                })
                .archiveProject(proj.ID);
            }, 2000);
          }, 1500);
        }
      }
    });

    if (this._currentP2ProjectId) {
      this.renderP2TaskTree(this._currentP2ProjectId);
    }

    if (archived.length > 0) {
      archSection.style.display = '';
      document.getElementById('p2ArchivedLabel').textContent = `Archived (${archived.length})`;
      archGrid.innerHTML = '';
      archived.forEach(proj => {
        const projTasks = allTasks.filter(t => t.ProjectId === proj.ID && (!t.IsArchived || t.Status === 'Done'));
        const done = projTasks.filter(t => t.Status === 'Done').length;
        const total = projTasks.length;
        const card = document.createElement('div');
        card.className = 'p2-project-card status-archived';
        card.innerHTML = `
          <div class="p2-card-top">
            <div class="p2-card-name">
              <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${proj.Color};margin-right:6px;vertical-align:middle;"></span>
              ${escapeHtml(proj.Name)}
            </div>
            <span style="font-size:10px;color:var(--text-tertiary);">Archived</span>
          </div>
          <div class="p2-card-meta" style="margin-top:6px;">${done}/${total} done${proj.DueDate ? ` · Due ${escapeHtml(proj.DueDate)}` : ''}</div>
          <div class="p2-card-actions">
            <button type="button" onclick="app.restoreP2Project('${proj.ID}')">Restore</button>
            <button type="button" onclick="app.openP2Detail('${proj.ID}')">View</button>
            <button type="button" class="danger-action" onclick="app.deleteP2Project('${proj.ID}')">Delete</button>
          </div>
        `;
        archGrid.appendChild(card);
      });
    } else {
      archSection.style.display = 'none';
    }
  },

  toggleP2Archived() {
    const grid = document.getElementById('p2ArchivedGrid');
    const chevron = document.getElementById('p2ArchivedChevron');
    if (!grid) return;
    grid.classList.toggle('open');
    chevron.style.transform = grid.classList.contains('open') ? 'rotate(180deg)' : '';
  },

  openP2Detail(projectId) {
    const proj = (this._p2Projects || []).find(p => p.ID === projectId);
    if (!proj) return;
    this._currentP2ProjectId = projectId;

    const panel = document.getElementById('view-p2projects');
    panel.classList.add('detail-open');

    document.getElementById('p2DetailTitle').textContent = proj.Name;
    document.getElementById('p2DetailDesc').textContent = proj.Description || '';

    this.collapseAllP2Branches();
  },

  closeP2Detail() {
    const panel = document.getElementById('view-p2projects');
    panel.classList.remove('detail-open');
    this._currentP2ProjectId = null;
  },

  setP2AssigneeFilter(val) {
    this._p2AssigneeFilter = val || '';
    if (this._currentP2ProjectId) {
      this.renderP2TaskTree(this._currentP2ProjectId);
    }
  },

  _updateP2AssigneeFilterOptions(projectId) {
    const sel = document.getElementById('p2AssigneeFilter');
    if (!sel) return;
    const projTasks = (this.tasks || []).filter(t => t.ProjectId === projectId && (!t.IsArchived || t.Status === 'Done'));
    const assignees = [...new Set(projTasks.map(t => (t.Assignee || '').trim()).filter(Boolean))].sort();
    const cur = this._p2AssigneeFilter || '';
    sel.innerHTML = '<option value="">All Assignees</option><option value="__me__">Unassigned / Me</option>';
    assignees.forEach(a => {
      const opt = document.createElement('option');
      opt.value = a;
      opt.textContent = a;
      if (a === cur) opt.selected = true;
      sel.appendChild(opt);
    });
    if (cur === '__me__') sel.value = '__me__';
  },

  openP2MilestoneModal(dateYMD, msId) {
    const proj = (this._p2Projects || []).find(p => p.ID === this._currentP2ProjectId);
    if (!proj) return;
    const modal = document.getElementById('p2MilestoneModal');
    const delBtn = document.getElementById('p2MsDeleteBtn');
    if (msId) {
      const ms = (proj.Milestones || []).find(m => m.id === msId);
      if (!ms) return;
      document.getElementById('p2MsModalTitle').textContent = 'Edit Milestone';
      document.getElementById('p2MsId').value = ms.id;
      document.getElementById('p2MsTitle').value = ms.title || '';
      document.getElementById('p2MsDate').value = ms.date || '';
      document.getElementById('p2MsColor').value = ms.color || '#AF52DE';
      if (delBtn) delBtn.style.display = 'inline-flex';
    } else {
      document.getElementById('p2MsModalTitle').textContent = 'Add Timeline Milestone';
      document.getElementById('p2MsId').value = '';
      document.getElementById('p2MsTitle').value = '';
      document.getElementById('p2MsDate').value = dateYMD || '';
      document.getElementById('p2MsColor').value = '#AF52DE';
      if (delBtn) delBtn.style.display = 'none';
    }
    modal.classList.add('active');
    setTimeout(() => document.getElementById('p2MsTitle')?.focus(), 50);
  },

  closeP2MilestoneModal() {
    document.getElementById('p2MilestoneModal').classList.remove('active');
  },

  saveP2Milestone(e) {
    e.preventDefault();
    const proj = (this._p2Projects || []).find(p => p.ID === this._currentP2ProjectId);
    if (!proj) return;
    const id = document.getElementById('p2MsId').value;
    const title = document.getElementById('p2MsTitle').value.trim();
    const date = document.getElementById('p2MsDate').value;
    const color = document.getElementById('p2MsColor').value || '#AF52DE';
    if (!title || !date) return;

    const list = Array.isArray(proj.Milestones) ? [...proj.Milestones] : [];
    if (id) {
      const idx = list.findIndex(m => m.id === id);
      if (idx !== -1) list[idx] = { id, title, date, color };
    } else {
      list.push({ id: 'ms_' + Math.random().toString(36).slice(2, 9), title, date, color });
    }
    proj.Milestones = list;
    google.script.run
      .withSuccessHandler(() => {
        this.closeP2MilestoneModal();
        if (this._p2DetailMode === 'gantt') this.renderP2Gantt(proj.ID);
        this.showToast(id ? 'Milestone updated' : `◆ Milestone "${title}" added`);
      })
      .withFailureHandler(err => this.showToast('Error saving milestone: ' + err.message, 'error'))
      .saveProject(proj);
  },

  deleteP2Milestone() {
    const proj = (this._p2Projects || []).find(p => p.ID === this._currentP2ProjectId);
    const id = document.getElementById('p2MsId').value;
    if (!proj || !id) return;
    proj.Milestones = (proj.Milestones || []).filter(m => m.id !== id);
    google.script.run
      .withSuccessHandler(() => {
        this.closeP2MilestoneModal();
        if (this._p2DetailMode === 'gantt') this.renderP2Gantt(proj.ID);
        this.showToast('Milestone deleted');
      })
      .withFailureHandler(err => this.showToast('Error: ' + err.message, 'error'))
      .saveProject(proj);
  },

  _getFilteredP2Tasks(projectId) {
    const assFilter = this._p2AssigneeFilter || '';
    const base = (this.tasks || []).filter(t => {
      if (t.ProjectId !== projectId || (t.IsArchived && t.Status !== 'Done')) return false;
      if (!assFilter) return true;
      const a = (t.Assignee || '').trim();
      return assFilter === '__me__' ? !a : a === assFilter;
    });
    const q = (this.searchQuery || '').trim();
    if (!q) return base;

    const byId = new Map(base.map(t => [t.ID, t]));
    const keepIds = new Set();
    base.forEach(t => {
      const hit = (t.Title && t.Title.toLowerCase().includes(q)) ||
        (t.Description && t.Description.toLowerCase().includes(q)) ||
        (t.Assignee && t.Assignee.toLowerCase().includes(q)) ||
        (t.Label && t.Label.toLowerCase().includes(q)) ||
        (t.AcceptanceCriteria && getDescPlainText(t.AcceptanceCriteria).toLowerCase().includes(q));
      if (hit) {
        let cur = t;
        while (cur && !keepIds.has(cur.ID)) {
          keepIds.add(cur.ID);
          cur = cur.ParentTaskId ? byId.get(cur.ParentTaskId) : null;
        }
      }
    });
    return base.filter(t => keepIds.has(t.ID));
  },

  _computeP2CriticalIds(allTasks) {
    const criticalIds = new Set();
    const taskMap = new Map(allTasks.map(t => [t.ID, t]));
    const durMap = new Map();
    const toMs = (str) => {
      if (!str) return null;
      const d = new Date(str + 'T00:00:00');
      return isNaN(d.getTime()) ? null : d.getTime();
    };
    allTasks.forEach(t => {
      const s = toMs(t.StartDate || (t.CreatedAt ? t.CreatedAt.slice(0, 10) : ''));
      const e = toMs(t.DueDate);
      const dur = (s !== null && e !== null && e >= s) ? Math.max(1, Math.round((e - s) / 86400000) + 1) : 1;
      durMap.set(t.ID, dur);
    });

    const succs = new Map();
    const inDeg = new Map();
    allTasks.forEach(t => succs.set(t.ID, []));
    allTasks.forEach(t => {
      const validDeps = (t.DependsOn || []).filter(d => taskMap.has(d) && d !== t.ID);
      inDeg.set(t.ID, validDeps.length);
      validDeps.forEach(depId => succs.get(depId).push(t.ID));
    });

    const queue = [];
    allTasks.forEach(t => { if (inDeg.get(t.ID) === 0) queue.push(t.ID); });
    const topo = [];
    while (queue.length > 0) {
      const u = queue.shift();
      topo.push(u);
      (succs.get(u) || []).forEach(v => {
        inDeg.set(v, inDeg.get(v) - 1);
        if (inDeg.get(v) === 0) queue.push(v);
      });
    }

    const es = new Map();
    const ef = new Map();
    topo.forEach(u => {
      const t = taskMap.get(u);
      const dur = durMap.get(u) || 1;
      const deps = (t.DependsOn || []).filter(d => ef.has(d));
      const startVal = deps.length > 0 ? Math.max(...deps.map(d => ef.get(d))) : 0;
      es.set(u, startVal);
      ef.set(u, startVal + dur);
    });

    const maxEF = topo.length > 0 ? Math.max(...topo.map(u => ef.get(u) || 0)) : 0;
    const ls = new Map();
    const lf = new Map();
    [...topo].reverse().forEach(u => {
      const dur = durMap.get(u) || 1;
      const kids = (succs.get(u) || []).filter(v => ls.has(v));
      const finishVal = kids.length > 0 ? Math.min(...kids.map(v => ls.get(v))) : maxEF;
      lf.set(u, finishVal);
      ls.set(u, finishVal - dur);
      if (maxEF > 0 && Math.abs((ls.get(u) - es.get(u))) < 0.001) {
        criticalIds.add(u);
      }
    });
    return criticalIds;
  },

  renderP2TaskTree(projectId) {
    this._updateP2AssigneeFilterOptions(projectId);
    const tree = document.getElementById('p2TaskTree');
    if (!tree) return;
    const proj = (this._p2Projects || []).find(p => p.ID === projectId);
    const projColor = proj?.Color || '#0071e3';
    const allTasks = this._getFilteredP2Tasks(projectId);
    if (!this._p2CollapsedNodes) this._p2CollapsedNodes = new Set();
    const criticalIds = this._computeP2CriticalIds(allTasks);

    const doneCount = allTasks.filter(t => t.Status === 'Done').length;
    const pct = allTasks.length > 0 ? Math.round((doneCount / allTasks.length) * 100) : 0;

    const childrenMap = new Map();
    allTasks.forEach(t => {
      const pid = t.ParentTaskId && allTasks.some(p => p.ID === t.ParentTaskId) ? t.ParentTaskId : '__root__';
      if (!childrenMap.has(pid)) childrenMap.set(pid, []);
      childrenMap.get(pid).push(t);
    });
    // Sort each level: custom SortOrder first, then created_at ascending (top-to-bottom)
    childrenMap.forEach((arr) => {
      arr.sort((a, b) => {
        const sa = (a.SortOrder !== null && a.SortOrder !== undefined) ? a.SortOrder : Number.MAX_SAFE_INTEGER;
        const sb = (b.SortOrder !== null && b.SortOrder !== undefined) ? b.SortOrder : Number.MAX_SAFE_INTEGER;
        if (sa !== sb) return sa - sb;
        return new Date(a.CreatedAt || 0).getTime() - new Date(b.CreatedAt || 0).getTime();
      });
    });

    const countDescendants = (taskId) => {
      const kids = childrenMap.get(taskId) || [];
      return kids.reduce((acc, k) => acc + 1 + countDescendants(k.ID), 0);
    };

    const statusColors = {
      'To do': 'var(--status-todo)',
      'Inprogress': 'var(--status-inprogress)',
      'Done': 'var(--status-done)',
      'Late': 'var(--status-late)',
      'ReadytoDeploy': 'var(--status-readytodeploy)'
    };

    const renderBranch = (task) => {
      const kids = childrenMap.get(task.ID) || [];
      const hasKids = kids.length > 0;
      const isCollapsed = this._p2CollapsedNodes.has(task.ID);
      const isDone = task.Status === 'Done';
      const blockedByIds = (task.DependsOn || []).filter(depId => {
        const dep = (this.tasks || []).find(x => x.ID === depId);
        return dep && dep.Status !== 'Done';
      });
      const isBlocked = blockedByIds.length > 0;
      const countdown = this.getDueCountdown(task.DueDate, task.Status);

      let depBadge = '';
      if (isBlocked) {
        const depNames = blockedByIds.map(id => {
          const dep = (this.tasks || []).find(x => x.ID === id);
          return dep ? dep.Title : id;
        });
        depBadge = `<span class="p2-dep-badge">🔒 ${escapeHtml(depNames.join(', '))}</span>`;
      }

      const descCount = hasKids ? countDescendants(task.ID) : 0;
      const toggleBtn = hasKids
        ? `<button type="button" class="mm-toggle-btn${isCollapsed ? ' is-collapsed' : ''}"
             title="${isCollapsed ? 'Expand branch' : 'Collapse branch'}"
             onclick="event.stopPropagation();app.toggleP2Branch('${task.ID}')">
             ${isCollapsed ? `${descCount} ›` : '‹'}
           </button>`
        : '';

      const childrenHtml = (hasKids && !isCollapsed)
        ? `<div class="mm-children-col" data-parent-id="${task.ID}">${kids.map(renderBranch).join('')}</div>`
        : '';

      const assigneeBadge = (task.Assignee && this.isAssignedToOther(task))
        ? `<span style="display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:600;color:#0071e3;background:rgba(0,113,227,0.10);border-radius:99px;padding:2px 7px;white-space:nowrap;"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>${escapeHtml(task.Assignee)}</span>`
        : '';

      return `
        <div class="mm-branch">
          <div class="mm-node-wrap">
            <div class="mm-node${isDone ? ' done-task' : ''}${isBlocked ? ' is-blocked' : ''}${criticalIds.has(task.ID) ? ' is-critical' : ''}"
                 data-node-id="${task.ID}"
                 draggable="true"
                 ondragstart="app.onMmDragStart(event, '${task.ID}')"
                 ondragover="app.onMmDragOver(event, '${task.ID}')"
                 ondragleave="app.onMmDragLeave(event)"
                 ondrop="app.onMmDrop(event, '${task.ID}')"
                 ondragend="app.onMmDragEnd(event)"
                 onclick="app.openEditModal('${task.ID}')">
              <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${statusColors[task.Status] || '#aaa'};flex-shrink:0;"></span>
              <div class="mm-node-content">
                <div class="mm-node-title">${escapeHtml(task.Title)}</div>
                <div class="mm-node-badges">
                  <span class="due-badge ${countdown.className}" style="font-size:10px;">${countdown.text}</span>
                  ${assigneeBadge}
                  ${depBadge}
                </div>
              </div>
              <button type="button" class="mm-add-sub-btn" title="Add subtask"
                onclick="event.stopPropagation();app.openCreateSubtask('${task.ID}', '${projectId}')">+</button>
            </div>
            ${toggleBtn}
          </div>
          ${childrenHtml}
        </div>
      `;
    };

    const topLevel = childrenMap.get('__root__') || [];
    const rootHtml = `
      <div class="mm-root-node" data-node-id="__root__" style="border-color:${projColor}44;"
           ondragover="app.onMmRootDragOver(event)"
           ondragleave="app.onMmDragLeave(event)"
           ondrop="app.onMmRootDrop(event)">
        <div class="mm-root-title">
          <span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:${projColor};flex-shrink:0;"></span>
          <span>${escapeHtml(proj ? proj.Name : 'Project')}</span>
        </div>
        <div class="mm-root-meta">
          <span>${doneCount}/${allTasks.length} Done · ${pct}%${proj && proj.DueDate ? ` · Due ${escapeHtml(proj.DueDate)}` : ''}</span>
          <button type="button" class="btn-sm btn-primary" style="height:26px;padding:0 10px;font-size:11px;"
            onclick="app.openP2AddTask()">+ Task</button>
        </div>
      </div>
      ${topLevel.length > 0
        ? `<div class="mm-children-col" data-parent-id="__root__">${topLevel.map(renderBranch).join('')}</div>`
        : `<div class="p2-empty-mindmap">
             <span>No tasks in this project yet.</span>
             <button type="button" class="btn-sm btn-primary" onclick="app.openP2AddTask()">+ Add First Task</button>
           </div>`
      }
    `;

    tree.innerHTML = rootHtml;
    this._applyP2MindmapZoom();
    requestAnimationFrame(() => this._drawP2MindmapLines(projColor));
    if (this._p2DetailMode === 'gantt') {
      this.renderP2Gantt(projectId);
    }
  },

  toggleP2BaselineMenu(e) {
    if (e) e.stopPropagation();
    const menu = document.getElementById('p2BaselineMenu');
    if (!menu) return;
    const open = !menu.classList.contains('open');
    menu.classList.toggle('open', open);
    if (open) {
      const close = (ev) => {
        if (!menu.contains(ev.target) && ev.target.id !== 'p2BaselineMenuBtn') {
          menu.classList.remove('open');
          document.removeEventListener('click', close);
        }
      };
      setTimeout(() => document.addEventListener('click', close), 0);
    }
  },

  closeP2BaselineMenu() {
    const menu = document.getElementById('p2BaselineMenu');
    if (menu) menu.classList.remove('open');
  },

  setP2DetailMode(mode) {
    this._p2DetailMode = mode;
    const mmVp = document.getElementById('p2MindmapViewport');
    const gVp = document.getElementById('p2GanttViewport');
    const gGroup = document.getElementById('p2GanttControlsGroup');
    const blSum = document.getElementById('p2BaselineSummary');
    document.querySelectorAll('#p2ViewModeSwitcher .p2-seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.p2mode === mode);
    });
    if (mode === 'gantt') {
      if (mmVp) mmVp.style.display = 'none';
      if (gVp) gVp.style.display = 'flex';
      if (gGroup) gGroup.style.display = 'flex';
      if (this._currentP2ProjectId) this.renderP2Gantt(this._currentP2ProjectId);
    } else {
      if (mmVp) mmVp.style.display = '';
      if (gVp) gVp.style.display = 'none';
      if (gGroup) gGroup.style.display = 'none';
      if (blSum) blSum.style.display = 'none';
      this.closeP2BaselineMenu();
      if (this._currentP2ProjectId) {
        const proj = (this._p2Projects || []).find(p => p.ID === this._currentP2ProjectId);
        requestAnimationFrame(() => this._drawP2MindmapLines(proj?.Color || '#0071e3'));
      }
    }
  },

  calcSignedWorkingDiff(fromYMD, toYMD, cfg) {
    if (!fromYMD || !toYMD || fromYMD === toYMD) return 0;
    const c = cfg || this.getNonWorkingConfig();
    const sign = toYMD > fromYMD ? 1 : -1;
    const lo = sign > 0 ? fromYMD : toYMD;
    const hi = sign > 0 ? toYMD : fromYMD;
    const [ly, lm, ld] = lo.split('-').map(Number);
    const [hy, hm, hd] = hi.split('-').map(Number);
    let cur = new Date(ly, lm - 1, ld);
    cur.setDate(cur.getDate() + 1);
    const end = new Date(hy, hm - 1, hd);
    let count = 0, guard = 0;
    while (cur <= end && guard < 2000) {
      const ymd = `${cur.getFullYear()}-${String(cur.getMonth()+1).padStart(2,'0')}-${String(cur.getDate()).padStart(2,'0')}`;
      if (!this.isNonWorkingDate(ymd, c)) count++;
      cur.setDate(cur.getDate() + 1);
      guard++;
    }
    return sign * count;
  },

  captureP2Baseline() {
    const proj = (this._p2Projects || []).find(p => p.ID === this._currentP2ProjectId);
    if (!proj) return;
    if (proj.BaselineSavedAt && !confirm(`Overwrite the saved baseline for "${proj.Name}" with current task dates?`)) return;

    const todayYMD = new Date().toISOString().slice(0, 10);
    const projTasks = (this.tasks || []).filter(t => t.ProjectId === proj.ID && !t.IsArchived);
    const updates = projTasks.map(t => {
      const bs = t.StartDate || (t.CreatedAt ? t.CreatedAt.slice(0, 10) : todayYMD);
      const bd = t.DueDate || bs;
      return { id: t.ID, baseline_start: bs, baseline_due: bd };
    });
    const savedAt = new Date().toISOString();

    google.script.run
      .withSuccessHandler(() => {
        proj.BaselineSavedAt = savedAt;
        projTasks.forEach((t, i) => {
          t.BaselineStart = updates[i].baseline_start;
          t.BaselineDue = updates[i].baseline_due;
        });
        this._p2ShowBaseline = true;
        this.renderP2Gantt(proj.ID);
        this.showToast(`Baseline saved for ${projTasks.length} tasks`);
      })
      .withFailureHandler(err => this.showToast('Error saving baseline: ' + err.message, 'error'))
      .saveProjectBaseline(proj.ID, updates, savedAt);
  },

  clearP2Baseline() {
    const proj = (this._p2Projects || []).find(p => p.ID === this._currentP2ProjectId);
    if (!proj) return;
    if (!confirm(`Reset / clear the saved baseline for "${proj.Name}"?`)) return;
    google.script.run
      .withSuccessHandler(() => {
        proj.BaselineSavedAt = '';
        (this.tasks || []).filter(t => t.ProjectId === proj.ID).forEach(t => {
          t.BaselineStart = '';
          t.BaselineDue = '';
        });
        this.renderP2Gantt(proj.ID);
        this.showToast('Baseline cleared');
      })
      .withFailureHandler(err => this.showToast('Error clearing baseline: ' + err.message, 'error'))
      .clearProjectBaseline(proj.ID);
  },

  toggleP2BaselineOverlay() {
    this._p2ShowBaseline = this._p2ShowBaseline === false ? true : false;
    if (this._currentP2ProjectId && this._p2DetailMode === 'gantt') {
      this.renderP2Gantt(this._currentP2ProjectId);
    }
  },

  setP2GanttScale(scale) {
    this._p2GanttScale = scale;
    document.querySelectorAll('#p2GanttScaleSwitcher .p2-seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.scale === scale);
    });
    if (this._currentP2ProjectId && this._p2DetailMode === 'gantt') {
      this.renderP2Gantt(this._currentP2ProjectId);
    }
  },

  // ─── Non-Working Days / Holidays Register ───

  getNonWorkingConfig() {
    try {
      const raw = localStorage.getItem('dm2_non_working_days');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          skipWeekends: parsed.skipWeekends !== false,
          holidays: Array.isArray(parsed.holidays) ? parsed.holidays : []
        };
      }
    } catch (e) {}
    return { skipWeekends: true, holidays: [] };
  },

  saveNonWorkingConfig(cfg) {
    try { localStorage.setItem('dm2_non_working_days', JSON.stringify(cfg)); } catch (e) {}
  },

  isNonWorkingDate(ymd, cfg) {
    const c = cfg || this.getNonWorkingConfig();
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const dow = dt.getDay();
    if (c.skipWeekends && (dow === 0 || dow === 6)) return 'Weekend';
    const hit = c.holidays.find(h => h.date === ymd);
    return hit ? (hit.name || 'Holiday') : null;
  },

  calcWorkingDays(startYMD, endYMD, isMilestone, cfg) {
    if (isMilestone) return 0;
    if (!startYMD && !endYMD) return 1;
    const sStr = startYMD || endYMD;
    const eStr = endYMD || startYMD;
    if (eStr < sStr) return 0;
    const c = cfg || this.getNonWorkingConfig();
    const [sy, sm, sd] = sStr.split('-').map(Number);
    const [ey, em, ed] = eStr.split('-').map(Number);
    let cur = new Date(sy, sm - 1, sd);
    const end = new Date(ey, em - 1, ed);
    let count = 0;
    let guard = 0;
    while (cur <= end && guard < 2000) {
      const ymd = `${cur.getFullYear()}-${String(cur.getMonth()+1).padStart(2,'0')}-${String(cur.getDate()).padStart(2,'0')}`;
      if (!this.isNonWorkingDate(ymd, c)) count++;
      cur.setDate(cur.getDate() + 1);
      guard++;
    }
    return Math.max(1, count);
  },

  openHolidaysModal() {
    const cfg = this.getNonWorkingConfig();
    const cb = document.getElementById('holidaySkipWeekends');
    if (cb) cb.checked = cfg.skipWeekends;
    this.renderHolidaysList();
    document.getElementById('p2HolidaysModal').classList.add('active');
  },

  closeHolidaysModal() {
    document.getElementById('p2HolidaysModal').classList.remove('active');
    if (this._currentP2ProjectId && this._p2DetailMode === 'gantt') {
      this.renderP2Gantt(this._currentP2ProjectId);
    }
  },

  toggleHolidayWeekends(checked) {
    const cfg = this.getNonWorkingConfig();
    cfg.skipWeekends = !!checked;
    this.saveNonWorkingConfig(cfg);
  },

  addHoliday() {
    const dEl = document.getElementById('holidayDateInput');
    const nEl = document.getElementById('holidayNameInput');
    const date = dEl ? dEl.value : '';
    const name = nEl ? nEl.value.trim() : '';
    if (!date) { this.showToast('Please select a holiday date', 'warning'); return; }
    const cfg = this.getNonWorkingConfig();
    if (!cfg.holidays.some(h => h.date === date)) {
      cfg.holidays.push({ date, name: name || 'Holiday' });
      cfg.holidays.sort((a, b) => a.date.localeCompare(b.date));
      this.saveNonWorkingConfig(cfg);
    }
    if (dEl) dEl.value = '';
    if (nEl) nEl.value = '';
    this.renderHolidaysList();
  },

  removeHoliday(date) {
    const cfg = this.getNonWorkingConfig();
    cfg.holidays = cfg.holidays.filter(h => h.date !== date);
    this.saveNonWorkingConfig(cfg);
    this.renderHolidaysList();
  },

  renderHolidaysList() {
    const list = document.getElementById('holidaysList');
    if (!list) return;
    const cfg = this.getNonWorkingConfig();
    if (cfg.holidays.length === 0) {
      list.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);text-align:center;padding:12px;">No custom holidays registered.</div>';
      return;
    }
    list.innerHTML = cfg.holidays.map(h => `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-radius:8px;border:1px solid var(--border-subtle);background:var(--bg-surface);">
        <div style="font-size:12.5px;"><strong>${escapeHtml(h.date)}</strong> · ${escapeHtml(h.name)}</div>
        <button type="button" class="btn-sm" style="height:24px;padding:0 8px;color:#D32F2F;" onclick="app.removeHoliday('${escapeHtml(h.date)}')">Remove</button>
      </div>
    `).join('');
  },

  toggleTaskMilestoneOnGantt(taskId) {
    const task = (this.tasks || []).find(t => t.ID === taskId);
    if (!task) return;
    task.IsMilestone = !task.IsMilestone;
    if (task.IsMilestone && task.DueDate) {
      task.StartDate = task.DueDate;
    }
    this.persistTaskUpdate(task);
    if (this._currentP2ProjectId) this.renderP2Gantt(this._currentP2ProjectId);
    this.showToast(task.IsMilestone ? `◆ "${task.Title}" marked as Milestone` : `"${task.Title}" converted back to task bar`);
  },

  renderP2Gantt(projectId) {
    const vp = document.getElementById('p2GanttViewport');
    if (!vp) return;
    const proj = (this._p2Projects || []).find(p => p.ID === projectId);
    const allTasks = this._getFilteredP2Tasks(projectId);
    if (!this._p2CollapsedNodes) this._p2CollapsedNodes = new Set();
    const scale = this._p2GanttScale || 'day';
    const nwCfg = this.getNonWorkingConfig();
    const hasBaseline = !!(proj && proj.BaselineSavedAt);
    const showBaseline = hasBaseline && this._p2ShowBaseline !== false;

    // Update baseline dropdown items
    const setBlLbl = document.getElementById('p2SetBaselineLabel');
    const showBlBtn = document.getElementById('p2ShowBaselineBtn');
    const showBlLbl = document.getElementById('p2ShowBaselineLabel');
    const clrBlBtn = document.getElementById('p2ClearBaselineBtn');
    const blMenuBtn = document.getElementById('p2BaselineMenuBtn');
    const blSum = document.getElementById('p2BaselineSummary');
    if (setBlLbl) setBlLbl.textContent = hasBaseline ? 'Update Baseline' : 'Set Baseline';
    if (showBlBtn) showBlBtn.style.display = hasBaseline ? 'flex' : 'none';
    if (showBlLbl) showBlLbl.textContent = showBaseline ? 'Overlay: ON' : 'Overlay: OFF';
    if (clrBlBtn) clrBlBtn.style.display = hasBaseline ? 'flex' : 'none';
    if (blMenuBtn) {
      blMenuBtn.classList.toggle('btn-primary', showBaseline);
      blMenuBtn.classList.toggle('btn-secondary', !showBaseline);
    }
    vp.classList.toggle('has-baseline', showBaseline);

    const taskMap = new Map(allTasks.map(t => [t.ID, t]));
    const childrenMap = new Map();
    allTasks.forEach(t => {
      const pid = t.ParentTaskId && taskMap.has(t.ParentTaskId) ? t.ParentTaskId : '__root__';
      if (!childrenMap.has(pid)) childrenMap.set(pid, []);
      childrenMap.get(pid).push(t);
    });
    childrenMap.forEach(arr => {
      arr.sort((a, b) => {
        const sa = (a.SortOrder !== null && a.SortOrder !== undefined) ? a.SortOrder : Number.MAX_SAFE_INTEGER;
        const sb = (b.SortOrder !== null && b.SortOrder !== undefined) ? b.SortOrder : Number.MAX_SAFE_INTEGER;
        if (sa !== sb) return sa - sb;
        return new Date(a.CreatedAt || 0).getTime() - new Date(b.CreatedAt || 0).getTime();
      });
    });

    const rows = [];
    const walk = (pid, depth) => {
      (childrenMap.get(pid) || []).forEach(t => {
        const kids = childrenMap.get(t.ID) || [];
        rows.push({ task: t, depth, hasKids: kids.length > 0 });
        if (kids.length > 0 && !this._p2CollapsedNodes.has(t.ID)) {
          walk(t.ID, depth + 1);
        }
      });
    };
    walk('__root__', 0);

    if (rows.length === 0) {
      vp.innerHTML = `<div style="padding:40px;text-align:center;width:100%;color:var(--text-tertiary);">No tasks in this project yet. Click "+ Add Task" to create one.</div>`;
      return;
    }

    const toDate = (ymd) => {
      const [y, m, d] = ymd.split('-').map(Number);
      return new Date(y, m - 1, d);
    };
    const toYMD = (dt) => `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
    const addDays = (dt, n) => { const c = new Date(dt); c.setDate(c.getDate() + n); return c; };
    const todayYMD = toYMD(new Date());
    const todayDt = toDate(todayYMD);

    // Compute effective dates, working durations, and progress %
    const taskMeta = new Map();
    const getProgress = (t) => {
      const kids = childrenMap.get(t.ID) || [];
      if (kids.length > 0) {
        const sum = kids.reduce((acc, k) => acc + getProgress(k), 0);
        return Math.round(sum / kids.length);
      }
      if (t.Status === 'Done') return 100;
      if (t.Status === 'ReadytoDeploy') return 80;
      if (t.Status === 'Inprogress') return 50;
      if (t.Status === 'Late') return 25;
      return 0;
    };

    let minDt = new Date(todayDt);
    let maxDt = new Date(todayDt);
    allTasks.forEach(task => {
      const sStr = task.StartDate || (task.CreatedAt ? task.CreatedAt.slice(0, 10) : todayYMD);
      const eStr = task.DueDate || sStr;
      let sDt = toDate(sStr);
      let eDt = toDate(eStr);
      if (eDt < sDt) eDt = new Date(sDt);
      const isMilestone = !!task.IsMilestone;
      const dur = this.calcWorkingDays(sStr, eStr, isMilestone, nwCfg);
      const progress = getProgress(task);
      const isOverdue = task.Status !== 'Done' && !!task.DueDate && task.DueDate < todayYMD;
      const bStart = task.BaselineStart || '';
      const bEnd = task.BaselineDue || bStart;
      const varDays = (showBaseline && bEnd) ? this.calcSignedWorkingDiff(bEnd, eStr, nwCfg) : null;
      taskMeta.set(task.ID, { sDt, eDt, sStr, eStr, dur, progress, isMilestone, isOverdue, bStart, bEnd, varDays });
      if (sDt < minDt) minDt = new Date(sDt);
      if (eDt > maxDt) maxDt = new Date(eDt);
      if (showBaseline && bStart) {
        const bsDt = toDate(bStart);
        const beDt = toDate(bEnd);
        if (bsDt < minDt) minDt = bsDt;
        if (beDt > maxDt) maxDt = beDt;
      }
    });
    if (proj && proj.DueDate) {
      const pd = toDate(proj.DueDate);
      if (pd > maxDt) maxDt = pd;
      if (pd < minDt) minDt = pd;
    }
    (proj?.Milestones || []).forEach(ms => {
      if (ms.date) {
        const md = toDate(ms.date);
        if (md > maxDt) maxDt = md;
        if (md < minDt) minDt = md;
      }
    });

    // Conflict Detection (circular deps, scheduled before predecessor, exceeds parent end)
    const conflictsMap = new Map();
    const addConflict = (id, msg) => {
      if (!conflictsMap.has(id)) conflictsMap.set(id, []);
      conflictsMap.get(id).push(msg);
    };

    // 1) Circular dependencies (DFS)
    const color = new Map();
    const dfsCycle = (u, stack) => {
      color.set(u, 1);
      stack.push(u);
      const t = taskMap.get(u);
      (t?.DependsOn || []).forEach(v => {
        if (!taskMap.has(v)) return;
        if (color.get(v) === 1) {
          addConflict(u, 'Circular dependency detected');
          addConflict(v, 'Circular dependency detected');
        } else if (!color.get(v)) {
          dfsCycle(v, stack);
        }
      });
      stack.pop();
      color.set(u, 2);
    };
    allTasks.forEach(t => { if (!color.get(t.ID)) dfsCycle(t.ID, []); });

    // 2) Successor before predecessor & 3) Task dated after parent's end
    allTasks.forEach(t => {
      const m = taskMeta.get(t.ID);
      (t.DependsOn || []).forEach(depId => {
        const dep = taskMap.get(depId);
        const dm = taskMeta.get(depId);
        if (dep && dm && m.sStr < dm.eStr) {
          addConflict(t.ID, `Starts (${m.sStr}) before predecessor "${dep.Title}" ends (${dm.eStr})`);
        }
      });
      if (t.ParentTaskId && taskMap.has(t.ParentTaskId)) {
        const parent = taskMap.get(t.ParentTaskId);
        if (parent.DueDate && m.eStr > parent.DueDate) {
          addConflict(t.ID, `Ends (${m.eStr}) after parent "${parent.Title}" ends (${parent.DueDate})`);
        }
      }
      if (t.StartDate && t.DueDate && t.StartDate > t.DueDate) {
        addConflict(t.ID, `Start date (${t.StartDate}) is after Due date (${t.DueDate})`);
      }
    });

    // Critical Path Method (CPM) on DAG (ignoring back-edges if cycle exists)
    const criticalIds = new Set();
    const es = new Map();
    const ef = new Map();
    const succs = new Map();
    allTasks.forEach(t => succs.set(t.ID, []));
    allTasks.forEach(t => {
      (t.DependsOn || []).forEach(depId => {
        if (taskMap.has(depId) && depId !== t.ID) succs.get(depId).push(t.ID);
      });
    });

    // Topological sort (Kahn)
    const inDeg = new Map();
    allTasks.forEach(t => {
      const validDeps = (t.DependsOn || []).filter(d => taskMap.has(d) && d !== t.ID);
      inDeg.set(t.ID, validDeps.length);
    });
    const queue = [];
    allTasks.forEach(t => { if (inDeg.get(t.ID) === 0) queue.push(t.ID); });
    const topo = [];
    while (queue.length > 0) {
      const u = queue.shift();
      topo.push(u);
      (succs.get(u) || []).forEach(v => {
        inDeg.set(v, inDeg.get(v) - 1);
        if (inDeg.get(v) === 0) queue.push(v);
      });
    }

    topo.forEach(u => {
      const t = taskMap.get(u);
      const dur = Math.max(0, taskMeta.get(u)?.dur || 1);
      const deps = (t.DependsOn || []).filter(d => ef.has(d));
      const startVal = deps.length > 0 ? Math.max(...deps.map(d => ef.get(d))) : 0;
      es.set(u, startVal);
      ef.set(u, startVal + dur);
    });

    const maxEF = topo.length > 0 ? Math.max(...topo.map(u => ef.get(u) || 0)) : 0;
    const ls = new Map();
    const lf = new Map();
    [...topo].reverse().forEach(u => {
      const dur = Math.max(0, taskMeta.get(u)?.dur || 1);
      const kids = (succs.get(u) || []).filter(v => ls.has(v));
      const finishVal = kids.length > 0 ? Math.min(...kids.map(v => ls.get(v))) : maxEF;
      lf.set(u, finishVal);
      ls.set(u, finishVal - dur);
      if (maxEF > 0 && Math.abs((ls.get(u) - es.get(u))) < 0.001) {
        criticalIds.add(u);
      }
    });

    // Build timeline columns
    const cols = [];
    let rangeStart, rangeEnd, totalWidth;
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    if (scale === 'day') {
      rangeStart = addDays(minDt, -3);
      rangeEnd = addDays(maxDt, 5);
      const colW = 38;
      for (let d = new Date(rangeStart); d <= rangeEnd; d = addDays(d, 1)) {
        const ymd = toYMD(d);
        const nwReason = this.isNonWorkingDate(ymd, nwCfg);
        const isWknd = nwReason === 'Weekend';
        const isHoliday = nwReason && nwReason !== 'Weekend';
        const isToday = d.getTime() === todayDt.getTime();
        cols.push({
          w: colW,
          dateYMD: ymd,
          isWknd,
          isHoliday,
          nwReason: nwReason || '',
          isToday,
          top: (d.getDate() === 1 || cols.length === 0) ? `${months[d.getMonth()]} ${d.getFullYear()}` : '',
          label: String(d.getDate())
        });
      }
      rangeEnd = addDays(rangeEnd, 1);
      totalWidth = cols.length * colW;
    } else if (scale === 'week') {
      const startMon = new Date(minDt);
      startMon.setDate(startMon.getDate() - ((startMon.getDay() + 6) % 7) - 7);
      const endSun = addDays(maxDt, 14);
      rangeStart = startMon;
      const colW = 96;
      let cur = new Date(startMon);
      while (cur <= endSun) {
        const wkEnd = addDays(cur, 6);
        const isToday = todayDt >= cur && todayDt <= wkEnd;
        cols.push({
          w: colW, dateYMD: toYMD(cur), isWknd: false, isHoliday: false, nwReason: '', isToday,
          top: `${months[cur.getMonth()]} ${cur.getFullYear()}`,
          label: `${months[cur.getMonth()]} ${cur.getDate()}–${wkEnd.getDate()}`
        });
        cur = addDays(cur, 7);
      }
      rangeEnd = cur;
      totalWidth = cols.length * colW;
    } else {
      rangeStart = new Date(minDt.getFullYear(), minDt.getMonth() - 1, 1);
      const endM = new Date(maxDt.getFullYear(), maxDt.getMonth() + 2, 1);
      const colW = 128;
      let cur = new Date(rangeStart);
      while (cur < endM) {
        const nextM = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
        const isToday = todayDt >= cur && todayDt < nextM;
        cols.push({
          w: colW, dateYMD: toYMD(cur), isWknd: false, isHoliday: false, nwReason: '', isToday,
          top: String(cur.getFullYear()),
          label: months[cur.getMonth()]
        });
        cur = nextM;
      }
      rangeEnd = cur;
      totalWidth = cols.length * colW;
    }

    const totalMs = rangeEnd.getTime() - rangeStart.getTime();
    const dateToX = (dt) => ((dt.getTime() - rangeStart.getTime()) / totalMs) * totalWidth;

    const statusColors = {
      'To do': '#8E8E93',
      'Inprogress': '#0071e3',
      'Done': '#34C759',
      'Late': '#FF3B30',
      'ReadytoDeploy': '#009B77'
    };

    // Sidebar HTML with Task/Phase, Duration, Assignee columns
    const sidebarHtml = `
      <div class="gantt-sidebar">
        <div class="gantt-sidebar-header">
          <span style="flex:1;">Phase / Task (${rows.length})</span>
          <span class="gantt-col-dur">Dur.</span>
          <span class="gantt-col-ass">Assignee</span>
        </div>
        ${rows.map(({ task, depth, hasKids }) => {
          const isCollapsed = this._p2CollapsedNodes.has(task.ID);
          const isDone = task.Status === 'Done';
          const meta = taskMeta.get(task.ID);
          const conflicts = conflictsMap.get(task.ID) || [];
          const isPhase = depth === 0;
          const conflictBadge = conflicts.length > 0
            ? `<span class="gantt-conflict-badge" title="${escapeHtml(conflicts.join('\n'))}">⚠ ${conflicts.length}</span>`
            : '';
          const phaseBadge = isPhase ? `<span class="gantt-phase-badge">PHASE</span>` : '';
          let varBadge = '';
          if (showBaseline) {
            if (meta.varDays === null) varBadge = `<span class="gantt-var-badge added" title="Added after baseline">New</span>`;
            else if (meta.varDays > 0) varBadge = `<span class="gantt-var-badge slip" title="Slipped +${meta.varDays} working days vs baseline">+${meta.varDays}d</span>`;
            else if (meta.varDays < 0) varBadge = `<span class="gantt-var-badge ahead" title="Ahead ${Math.abs(meta.varDays)} working days vs baseline">${meta.varDays}d</span>`;
          }
          return `
            <div class="gantt-task-row${isDone ? ' done-task' : ''}${meta.isOverdue ? ' is-overdue' : ''}" style="padding-left:${8 + depth * 14}px;" onclick="app.openEditModal('${task.ID}')">
              ${hasKids
                ? `<button type="button" class="gantt-collapse-btn" onclick="event.stopPropagation();app.toggleP2Branch('${task.ID}')">${isCollapsed ? '▸' : '▾'}</button>`
                : `<span style="width:18px;flex-shrink:0;"></span>`}
              <span style="width:8px;height:8px;border-radius:50%;background:${statusColors[task.Status] || '#8E8E93'};flex-shrink:0;"></span>
              ${phaseBadge}
              <span class="gantt-task-title" title="${escapeHtml(task.Title)}">${escapeHtml(task.Title)}</span>
              ${varBadge}
              ${conflictBadge}
              <span class="gantt-col-dur">${meta.dur}d</span>
              <span class="gantt-col-ass" title="${escapeHtml(task.Assignee || 'Me')}">${escapeHtml(task.Assignee || '—')}</span>
              <button type="button" class="gantt-row-add-sub" title="Add subtask under ${escapeHtml(task.Title)}"
                onclick="event.stopPropagation();app.openCreateSubtask('${task.ID}', '${projectId}')">+</button>
            </div>
          `;
        }).join('')}
      </div>
    `;

    const headerCellsHtml = cols.map(c => `
      <div class="gantt-time-cell${c.isWknd ? ' is-weekend' : ''}${c.isHoliday ? ' is-holiday' : ''}${c.isToday ? ' is-today-col' : ''}"
           style="width:${c.w}px;"
           title="${escapeHtml((c.nwReason ? c.nwReason + ' · ' : '') + 'Click to mark ◆ Milestone on ' + c.dateYMD)}"
           onclick="app.openP2MilestoneModal('${c.dateYMD}')">
        <span style="font-size:9.5px;opacity:0.75;line-height:1.1;">${escapeHtml(c.top)}</span>
        <span style="font-weight:600;line-height:1.2;">${escapeHtml(c.label)}</span>
      </div>
    `).join('');

    // Project timeline milestones rendered on time header + vertical dashed lines
    let headerMilestonesHtml = '';
    let bodyMilestonesHtml = '';
    (proj?.Milestones || []).forEach(ms => {
      if (!ms.date) return;
      const mx = dateToX(toDate(ms.date)) + (scale === 'day' ? 19 : 0);
      if (mx < 0 || mx > totalWidth) return;
      const mc = ms.color || '#AF52DE';
      headerMilestonesHtml += `<div class="gantt-header-ms-marker" style="left:${mx.toFixed(1)}px;background:${mc};" title="◆ ${escapeHtml(ms.title)} (${ms.date}) — Click to edit" onclick="event.stopPropagation();app.openP2MilestoneModal('${ms.date}','${ms.id}')">◆ ${escapeHtml(ms.title)}</div>`;
      bodyMilestonesHtml += `<div class="gantt-ms-vline" style="left:${mx.toFixed(1)}px;border-left-color:${mc};"></div>`;
    });

    const gridColsHtml = cols.map(c => `
      <div class="gantt-grid-col${c.isWknd ? ' is-weekend' : ''}${c.isHoliday ? ' is-holiday' : ''}" style="width:${c.w}px;"></div>
    `).join('');

    const barBoxes = new Map();
    const rowH = showBaseline ? 46 : 40;
    const rowsHtml = rows.map(({ task }, idx) => {
      const meta = taskMeta.get(task.ID);
      const isCritical = criticalIds.has(task.ID);
      const colorBar = statusColors[task.Status] || '#0071e3';
      let baselineBarHtml = '';
      if (showBaseline && meta.bStart) {
        const bx1 = dateToX(toDate(meta.bStart));
        const bx2 = dateToX(addDays(toDate(meta.bEnd), 1));
        const bw = Math.max(12, bx2 - bx1);
        baselineBarHtml = `<div class="gantt-baseline-bar" style="left:${bx1.toFixed(1)}px;width:${bw.toFixed(1)}px;" title="Baseline: ${meta.bStart} → ${meta.bEnd}"></div>`;
      }
      const x1 = dateToX(meta.sDt);
      const x2 = dateToX(addDays(meta.eDt, 1));
      const w = Math.max(28, x2 - x1);
      barBoxes.set(task.ID, { x1, x2: x1 + w, y: idx * rowH + (showBaseline ? 16 : 20) });
      return `
        <div class="gantt-row-track">
          <div class="gantt-bar${meta.isOverdue ? ' is-overdue' : ''}${isCritical ? ' is-critical' : ''}"
               style="left:${x1.toFixed(1)}px;width:${w.toFixed(1)}px;background:${colorBar};"
               title="${escapeHtml(task.Title)} (${meta.sStr} → ${meta.eStr} · ${meta.dur}d · ${meta.progress}%${isCritical ? ' · Critical Path' : ''}${meta.isOverdue ? ' · OVERDUE' : ''}${meta.varDays !== null ? ` · Var: ${meta.varDays > 0 ? '+' : ''}${meta.varDays}d` : ''})"
               onclick="app.openEditModal('${task.ID}')">
            <div class="gantt-bar-progress" style="width:${meta.progress}%;"></div>
            <div class="gantt-bar-label">
              <span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(task.Title)}</span>
              <span style="font-size:9.5px;opacity:0.9;flex-shrink:0;">${meta.progress}%</span>
            </div>
          </div>
          ${baselineBarHtml}
        </div>
      `;
    }).join('');

    // Update Baseline summary strip
    if (blSum) {
      if (showBaseline) {
        const slipped = allTasks.filter(t => (taskMeta.get(t.ID)?.varDays || 0) > 0);
        const maxSlip = slipped.reduce((mx, t) => Math.max(mx, taskMeta.get(t.ID).varDays), 0);
        const actualMaxEnd = allTasks.reduce((mx, t) => { const e = taskMeta.get(t.ID).eStr; return (!mx || e > mx) ? e : mx; }, '');
        const baseMaxEnd = allTasks.reduce((mx, t) => { const e = taskMeta.get(t.ID).bEnd; return (e && (!mx || e > mx)) ? e : mx; }, '');
        const finishVar = (baseMaxEnd && actualMaxEnd) ? this.calcSignedWorkingDiff(baseMaxEnd, actualMaxEnd, nwCfg) : 0;
        const savedDate = proj.BaselineSavedAt ? proj.BaselineSavedAt.slice(0, 10) : '';
        blSum.style.display = 'flex';
        blSum.innerHTML = `
          <span><strong>Baseline:</strong> ${escapeHtml(savedDate)}</span>
          <span><strong>Slipped tasks:</strong> <span style="color:${slipped.length > 0 ? '#D32F2F' : '#1f8a3b'};font-weight:700;">${slipped.length}</span></span>
          <span><strong>Max slip:</strong> <span style="color:${maxSlip > 0 ? '#D32F2F' : 'inherit'};font-weight:700;">+${maxSlip}d</span></span>
          <span><strong>Finish variance:</strong> <span style="color:${finishVar > 0 ? '#D32F2F' : (finishVar < 0 ? '#1f8a3b' : 'inherit')};font-weight:700;">${finishVar > 0 ? '+' : ''}${finishVar}d</span></span>
          <span style="margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:11px;"><span style="display:inline-block;width:18px;height:6px;border-radius:99px;background:rgba(142,142,147,0.55);"></span> Baseline bar</span>
        `;
      } else {
        blSum.style.display = 'none';
      }
    }

    let depPaths = '';
    rows.forEach(({ task }) => {
      const toBox = barBoxes.get(task.ID);
      if (!toBox) return;
      (task.DependsOn || []).forEach(depId => {
        const fromBox = barBoxes.get(depId);
        if (!fromBox) return;
        const sx = fromBox.x2;
        const sy = fromBox.y;
        const tx = toBox.x1;
        const ty = toBox.y;
        const midX = sx + 12;
        if (tx >= sx + 16) {
          depPaths += `<path d="M ${sx.toFixed(1)} ${sy} L ${midX.toFixed(1)} ${sy} L ${midX.toFixed(1)} ${ty} L ${(tx - 2).toFixed(1)} ${ty}" fill="none" stroke="#FF9500" stroke-width="1.6" marker-end="url(#ganttArrow)" />`;
        } else {
          const dropY = sy < ty ? sy + 16 : sy - 16;
          depPaths += `<path d="M ${sx.toFixed(1)} ${sy} L ${(sx + 10).toFixed(1)} ${sy} L ${(sx + 10).toFixed(1)} ${dropY} L ${(tx - 10).toFixed(1)} ${dropY} L ${(tx - 10).toFixed(1)} ${ty} L ${(tx - 2).toFixed(1)} ${ty}" fill="none" stroke="#FF9500" stroke-width="1.6" marker-end="url(#ganttArrow)" />`;
        }
      });
    });

    const todayX = dateToX(todayDt) + (scale === 'day' ? 19 : 0);
    const todayLineHtml = (todayX >= 0 && todayX <= totalWidth)
      ? `<div class="gantt-today-line" style="left:${todayX.toFixed(1)}px;"><span class="gantt-today-tag">Today</span></div>`
      : '';

    let deadlineLineHtml = '';
    if (proj && proj.DueDate) {
      const dlX = dateToX(addDays(toDate(proj.DueDate), 1));
      if (dlX >= 0 && dlX <= totalWidth) {
        deadlineLineHtml = `<div class="gantt-deadline-line" style="left:${dlX.toFixed(1)}px;"><span class="gantt-today-tag" style="background:#FF9500;top:20px;">Deadline</span></div>`;
      }
    }

    const svgHtml = `
      <svg class="gantt-deps-svg">
        <defs>
          <marker id="ganttArrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
            <polygon points="0 0, 7 3.5, 0 7" fill="#FF9500"></polygon>
          </marker>
        </defs>
        ${depPaths}
      </svg>
    `;

    vp.innerHTML = `
      ${sidebarHtml}
      <div class="gantt-timeline" style="min-width:${totalWidth}px;">
        <div class="gantt-time-header" style="width:${totalWidth}px;position:sticky;">${headerCellsHtml}${headerMilestonesHtml}</div>
        <div class="gantt-rows-body" style="width:${totalWidth}px;min-height:${rows.length * rowH}px;">
          <div class="gantt-grid-bg">${gridColsHtml}</div>
          ${todayLineHtml}
          ${deadlineLineHtml}
          ${bodyMilestonesHtml}
          ${svgHtml}
          ${rowsHtml}
        </div>
      </div>
    `;

    // Store snapshot for full-chart PNG / PDF / Excel export
    this._lastGanttSnapshot = {
      proj, rows, cols, taskMeta, criticalIds, conflictsMap,
      todayDt, todayYMD, scale, showBaseline, totalWidth, rowH, barBoxes,
      rangeStart, rangeEnd, totalMs, statusColors
    };
  },

  toggleP2ExportMenu(e) {
    if (e) e.stopPropagation();
    this.closeP2BaselineMenu();
    const menu = document.getElementById('p2ExportMenu');
    if (!menu) return;
    const open = !menu.classList.contains('open');
    menu.classList.toggle('open', open);
    if (open) {
      const close = (ev) => {
        if (!menu.contains(ev.target) && ev.target.id !== 'p2ExportMenuBtn') {
          menu.classList.remove('open');
          document.removeEventListener('click', close);
        }
      };
      setTimeout(() => document.addEventListener('click', close), 0);
    }
  },

  closeP2ExportMenu() {
    const menu = document.getElementById('p2ExportMenu');
    if (menu) menu.classList.remove('open');
  },

  _renderGanttToCanvas() {
    const snap = this._lastGanttSnapshot;
    if (!snap || !snap.rows || snap.rows.length === 0) {
      this.showToast('No Gantt data to export', 'warning');
      return null;
    }
    const { proj, rows, cols, taskMeta, criticalIds, todayDt, scale, showBaseline, totalWidth, rowH, barBoxes, rangeStart, totalMs, statusColors } = snap;
    const sideW = 430;
    const topBannerH = 44;
    const headerH = 52;
    const fullW = sideW + totalWidth;
    const fullH = topBannerH + headerH + rows.length * rowH + 12;
    const dpr = 2;

    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(fullW * dpr);
    canvas.height = Math.ceil(fullH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const toDate = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d); };
    const addDays = (dt, n) => { const c = new Date(dt); c.setDate(c.getDate() + n); return c; };
    const dateToX = (dt) => ((dt.getTime() - rangeStart.getTime()) / totalMs) * totalWidth;
    const roundRect = (x, y, w, h, r) => {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    };

    // Background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, fullW, fullH);

    // Top Title Banner
    ctx.fillStyle = '#F5F5F7';
    ctx.fillRect(0, 0, fullW, topBannerH);
    ctx.fillStyle = proj?.Color || '#0071e3';
    ctx.beginPath();
    ctx.arc(20, topBannerH / 2, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1D1D1F';
    ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(`${proj?.Name || 'Project'} — Gantt Chart (${scale.toUpperCase()})`, 34, 27);
    ctx.fillStyle = '#6E6E73';
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const metaStr = `Exported ${new Date().toISOString().slice(0, 10)}${proj?.DueDate ? ' · Deadline: ' + proj.DueDate : ''}${showBaseline ? ' · Baseline Overlay ON' : ''}`;
    ctx.fillText(metaStr, Math.min(fullW - 280, sideW + 12), 26);

    const bodyTop = topBannerH + headerH;

    // Time Header & Grid Columns
    let curX = sideW;
    cols.forEach(c => {
      if (c.isHoliday) {
        ctx.fillStyle = 'rgba(255,59,48,0.05)';
        ctx.fillRect(curX, topBannerH, c.w, headerH + rows.length * rowH);
      } else if (c.isWknd) {
        ctx.fillStyle = 'rgba(0,0,0,0.02)';
        ctx.fillRect(curX, topBannerH, c.w, headerH + rows.length * rowH);
      }
      if (c.isToday) {
        ctx.fillStyle = 'rgba(255,59,48,0.08)';
        ctx.fillRect(curX, topBannerH, c.w, headerH);
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(curX + c.w, topBannerH);
      ctx.lineTo(curX + c.w, bodyTop + rows.length * rowH);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = c.isToday ? '#FF3B30' : '#86868B';
      ctx.font = '500 9.5px -apple-system, BlinkMacSystemFont, sans-serif';
      if (c.top) ctx.fillText(c.top, curX + c.w / 2, topBannerH + 18);
      ctx.fillStyle = c.isToday ? '#FF3B30' : '#1D1D1F';
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(c.label, curX + c.w / 2, topBannerH + 35);
      curX += c.w;
    });
    ctx.textAlign = 'left';

    // Sidebar Header
    ctx.fillStyle = '#FAFAFC';
    ctx.fillRect(0, topBannerH, sideW, headerH);
    ctx.fillStyle = '#86868B';
    ctx.font = '700 10.5px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(`PHASE / TASK (${rows.length})`, 14, topBannerH + 30);
    ctx.fillText('DUR.', sideW - 142, topBannerH + 30);
    ctx.fillText('ASSIGNEE', sideW - 86, topBannerH + 30);

    // Header bottom border
    ctx.strokeStyle = 'rgba(0,0,0,0.1)';
    ctx.beginPath();
    ctx.moveTo(0, bodyTop);
    ctx.lineTo(fullW, bodyTop);
    ctx.stroke();

    // Rows & Bars
    rows.forEach(({ task, depth }, idx) => {
      const y = bodyTop + idx * rowH;
      const meta = taskMeta.get(task.ID);
      const isCritical = criticalIds.has(task.ID);
      const colorBar = statusColors[task.Status] || '#0071e3';

      // Row separator
      ctx.strokeStyle = 'rgba(0,0,0,0.05)';
      ctx.beginPath();
      ctx.moveTo(0, y + rowH);
      ctx.lineTo(fullW, y + rowH);
      ctx.stroke();

      // Sidebar text
      const indent = 12 + depth * 14;
      ctx.fillStyle = colorBar;
      ctx.beginPath();
      ctx.arc(indent + 4, y + rowH / 2, 4, 0, Math.PI * 2);
      ctx.fill();

      let textX = indent + 14;
      if (depth === 0) {
        ctx.fillStyle = 'rgba(15,76,129,0.12)';
        roundRect(textX, y + rowH / 2 - 8, 38, 16, 4);
        ctx.fill();
        ctx.fillStyle = '#0F4C81';
        ctx.font = '800 8.5px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText('PHASE', textX + 4, y + rowH / 2 + 3);
        textX += 44;
      }

      ctx.fillStyle = meta.isOverdue ? '#D32F2F' : (task.Status === 'Done' ? '#8E8E93' : '#1D1D1F');
      ctx.font = `${meta.isOverdue ? '600' : '500'} 12px -apple-system, BlinkMacSystemFont, sans-serif`;
      const maxTitleW = sideW - 155 - textX;
      let title = task.Title || '';
      while (ctx.measureText(title).width > maxTitleW && title.length > 3) {
        title = title.slice(0, -4) + '…';
      }
      ctx.fillText(title, textX, y + rowH / 2 + 4);

      ctx.fillStyle = '#6E6E73';
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(`${meta.dur}d`, sideW - 142, y + rowH / 2 + 4);
      const ass = (task.Assignee || '—').slice(0, 12);
      ctx.fillText(ass, sideW - 86, y + rowH / 2 + 4);

      // Timeline Bar
      const bx1 = sideW + dateToX(meta.sDt);
      const bx2 = sideW + dateToX(addDays(meta.eDt, 1));
      const bw = Math.max(28, bx2 - bx1);
      const by = showBaseline ? y + 5 : y + 8;
      const bh = showBaseline ? 22 : 24;

      ctx.save();
      roundRect(bx1, by, bw, bh, 7);
      ctx.fillStyle = colorBar;
      ctx.fill();
      if (meta.isOverdue) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#FF3B30';
        ctx.stroke();
      } else if (isCritical) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#AF52DE';
        ctx.stroke();
      }
      ctx.clip();
      if (meta.progress > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.fillRect(bx1, by, (bw * meta.progress) / 100, bh);
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(`${task.Title} (${meta.progress}%)`, bx1 + 7, by + bh / 2 + 3.5);
      ctx.restore();

      // Baseline Bar
      if (showBaseline && meta.bStart) {
        const bbx1 = sideW + dateToX(toDate(meta.bStart));
        const bbx2 = sideW + dateToX(addDays(toDate(meta.bEnd), 1));
        const bbw = Math.max(12, bbx2 - bbx1);
        ctx.fillStyle = 'rgba(142,142,147,0.6)';
        roundRect(bbx1, y + 32, bbw, 6, 3);
        ctx.fill();
      }
    });

    // Dependency Arrows
    ctx.strokeStyle = '#FF9500';
    ctx.fillStyle = '#FF9500';
    ctx.lineWidth = 1.6;
    rows.forEach(({ task }) => {
      const toBox = barBoxes.get(task.ID);
      if (!toBox) return;
      (task.DependsOn || []).forEach(depId => {
        const fromBox = barBoxes.get(depId);
        if (!fromBox) return;
        const sx = sideW + fromBox.x2, sy = bodyTop + fromBox.y;
        const tx = sideW + toBox.x1, ty = bodyTop + toBox.y;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        if (tx >= sx + 16) {
          const mx = sx + 12;
          ctx.lineTo(mx, sy); ctx.lineTo(mx, ty); ctx.lineTo(tx - 2, ty);
        } else {
          const dy = sy < ty ? sy + 16 : sy - 16;
          ctx.lineTo(sx + 10, sy); ctx.lineTo(sx + 10, dy);
          ctx.lineTo(tx - 10, dy); ctx.lineTo(tx - 10, ty); ctx.lineTo(tx - 2, ty);
        }
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(tx, ty); ctx.lineTo(tx - 6, ty - 3.5); ctx.lineTo(tx - 6, ty + 3.5);
        ctx.closePath(); ctx.fill();
      });
    });

    // Milestones & Today & Deadline Lines
    (proj?.Milestones || []).forEach(ms => {
      if (!ms.date) return;
      const mx = sideW + dateToX(toDate(ms.date)) + (scale === 'day' ? 19 : 0);
      if (mx < sideW || mx > fullW) return;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = ms.color || '#AF52DE';
      ctx.beginPath(); ctx.moveTo(mx, bodyTop); ctx.lineTo(mx, bodyTop + rows.length * rowH); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = ms.color || '#AF52DE';
      roundRect(mx - 28, topBannerH + 32, 56, 16, 8);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 9px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`◆ ${ms.title.slice(0, 10)}`, mx, topBannerH + 43);
      ctx.textAlign = 'left';
    });

    const todayX = sideW + dateToX(todayDt) + (scale === 'day' ? 19 : 0);
    if (todayX >= sideW && todayX <= fullW) {
      ctx.strokeStyle = '#FF3B30';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(todayX, bodyTop); ctx.lineTo(todayX, bodyTop + rows.length * rowH); ctx.stroke();
    }

    // Sidebar divider
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(sideW, topBannerH); ctx.lineTo(sideW, fullH); ctx.stroke();

    return { canvas, fullW, fullH, fileName: (proj?.Name || 'project').replace(/[^a-z0-9-_]+/gi, '_') };
  },

  exportGanttPNG() {
    const res = this._renderGanttToCanvas();
    if (!res) return;
    res.canvas.toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${res.fileName}-gantt.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      this.showToast('Gantt PNG exported');
    }, 'image/png');
  },

  async exportGanttPDF() {
    const res = this._renderGanttToCanvas();
    if (!res) return;
    try {
      this.showToast('Generating PDF…');
      await this._loadScriptOnce('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js');
      const { jsPDF } = window.jspdf;
      const imgData = res.canvas.toDataURL('image/png');
      const wPt = Math.max(400, res.fullW * 0.75);
      const hPt = Math.max(250, res.fullH * 0.75);
      const pdf = new jsPDF({ orientation: wPt >= hPt ? 'landscape' : 'portrait', unit: 'pt', format: [wPt, hPt] });
      pdf.addImage(imgData, 'PNG', 0, 0, wPt, hPt);
      pdf.save(`${res.fileName}-gantt.pdf`);
      this.showToast('Gantt PDF exported');
    } catch (err) {
      this.showToast('PDF export error: ' + err.message, 'error');
    }
  },

  async exportGanttExcel() {
    const snap = this._lastGanttSnapshot;
    if (!snap || !snap.rows || snap.rows.length === 0) {
      this.showToast('No Gantt data to export', 'warning');
      return;
    }
    try {
      this.showToast('Generating Excel (.xlsx)…');
      await this._loadScriptOnce('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
      const { proj, rows, cols, taskMeta, criticalIds, conflictsMap, showBaseline, scale } = snap;
      const wb = new window.ExcelJS.Workbook();
      const ws = wb.addWorksheet('Gantt Chart', { views: [{ state: 'frozen', xSplit: 8, ySplit: 3 }] });

      const statusHex = { 'To do': 'FF8E8E93', 'Inprogress': 'FF0071E3', 'Done': 'FF34C759', 'Late': 'FFFF3B30', 'ReadytoDeploy': 'FF009B77' };
      const toDate = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d); };
      const addDays = (dt, n) => { const c = new Date(dt); c.setDate(c.getDate() + n); return c; };

      // Title Row
      ws.mergeCells(1, 1, 1, 8 + cols.length);
      const titleCell = ws.getCell(1, 1);
      titleCell.value = `${proj?.Name || 'Project'} — Gantt Chart (${scale.toUpperCase()})`;
      titleCell.font = { bold: true, size: 13, color: { argb: 'FF1D1D1F' } };
      titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F7' } };

      // Headers
      const baseHeaders = ['Level', 'Task Name', 'Status', 'Duration', 'Assignee', 'Start Date', 'Due Date', 'Progress %'];
      const row2 = ws.getRow(2);
      const row3 = ws.getRow(3);
      baseHeaders.forEach((h, i) => {
        row2.getCell(i + 1).value = '';
        row3.getCell(i + 1).value = h;
        row3.getCell(i + 1).font = { bold: true, size: 10, color: { argb: 'FF6E6E73' } };
        row3.getCell(i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAFAFC' } };
      });
      ws.columns = [
        { width: 9 }, { width: 34 }, { width: 13 }, { width: 10 }, { width: 15 }, { width: 12 }, { width: 12 }, { width: 11 },
        ...cols.map(() => ({ width: scale === 'day' ? 4.2 : 11 }))
      ];

      cols.forEach((c, idx) => {
        const colIdx = 9 + idx;
        row2.getCell(colIdx).value = c.top || '';
        row2.getCell(colIdx).font = { size: 9, color: { argb: 'FF86868B' } };
        const cell = row3.getCell(colIdx);
        cell.value = c.label;
        cell.alignment = { horizontal: 'center' };
        cell.font = { bold: true, size: 9.5, color: { argb: c.isToday ? 'FFFF3B30' : 'FF1D1D1F' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c.isToday ? 'FFFFEBEB' : (c.isHoliday ? 'FFFFF0F0' : 'FFFAFAFC') } };
      });

      // Task rows
      rows.forEach(({ task, depth }, rIdx) => {
        const r = ws.getRow(4 + rIdx);
        const meta = taskMeta.get(task.ID);
        const argb = statusHex[task.Status] || 'FF0071E3';
        r.getCell(1).value = depth === 0 ? 'PHASE' : 'Subtask';
        r.getCell(2).value = `${'  '.repeat(depth)}${task.Title}`;
        r.getCell(3).value = task.Status;
        r.getCell(3).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        r.getCell(3).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
        r.getCell(4).value = `${meta.dur}d`;
        r.getCell(5).value = task.Assignee || '—';
        r.getCell(6).value = meta.sStr;
        r.getCell(7).value = meta.eStr;
        r.getCell(8).value = `${meta.progress}%`;

        cols.forEach((c, cIdx) => {
          const cell = r.getCell(9 + cIdx);
          const cDt = toDate(c.dateYMD);
          const cEnd = scale === 'day' ? cDt : (scale === 'week' ? addDays(cDt, 6) : addDays(new Date(cDt.getFullYear(), cDt.getMonth() + 1, 0), 0));
          const overlaps = meta.sDt <= cEnd && meta.eDt >= cDt;
          if (overlaps) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
            if (criticalIds.has(task.ID)) {
              cell.border = { top: { style: 'thin', color: { argb: 'FFAF52DE' } }, bottom: { style: 'thin', color: { argb: 'FFAF52DE' } } };
            }
          } else if (showBaseline && meta.bStart && toDate(meta.bStart) <= cEnd && toDate(meta.bEnd) >= cDt) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1D1D6' } };
          } else if (c.isHoliday) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2F2' } };
          } else if (c.isWknd) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F7' } };
          }
        });
      });

      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const fn = (proj?.Name || 'project').replace(/[^a-z0-9-_]+/gi, '_');
      a.download = `${fn}-gantt.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      this.showToast('Gantt Excel (.xlsx) exported');
    } catch (err) {
      this.showToast('Excel export error: ' + err.message, 'error');
    }
  },

  toggleP2Branch(taskId) {
    if (!this._p2CollapsedNodes) this._p2CollapsedNodes = new Set();
    if (this._p2CollapsedNodes.has(taskId)) this._p2CollapsedNodes.delete(taskId);
    else this._p2CollapsedNodes.add(taskId);
    if (this._currentP2ProjectId) this.renderP2TaskTree(this._currentP2ProjectId);
  },

  expandAllP2Branches() {
    this._p2CollapsedNodes = new Set();
    if (this._currentP2ProjectId) this.renderP2TaskTree(this._currentP2ProjectId);
  },

  collapseAllP2Branches() {
    if (!this._currentP2ProjectId) return;
    const allTasks = (this.tasks || []).filter(t => t.ProjectId === this._currentP2ProjectId && (!t.IsArchived || t.Status === 'Done'));
    const parentIds = new Set(allTasks.map(t => t.ParentTaskId).filter(Boolean));
    this._p2CollapsedNodes = parentIds;
    this.renderP2TaskTree(this._currentP2ProjectId);
  },

  zoomP2Mindmap(delta) {
    this._p2MindmapZoom = Math.min(1.5, Math.max(0.55, (this._p2MindmapZoom || 1) + delta));
    this._applyP2MindmapZoom();
    if (this._currentP2ProjectId) {
      const proj = (this._p2Projects || []).find(p => p.ID === this._currentP2ProjectId);
      requestAnimationFrame(() => this._drawP2MindmapLines(proj?.Color || '#0071e3'));
    }
  },

  resetP2MindmapZoom() {
    this._p2MindmapZoom = 1;
    this._applyP2MindmapZoom();
    if (this._currentP2ProjectId) {
      const proj = (this._p2Projects || []).find(p => p.ID === this._currentP2ProjectId);
      requestAnimationFrame(() => this._drawP2MindmapLines(proj?.Color || '#0071e3'));
    }
  },

  _applyP2MindmapZoom() {
    const z = this._p2MindmapZoom || 1;
    const stage = document.getElementById('p2MindmapStage');
    const label = document.getElementById('p2ZoomLabel');
    if (stage) stage.style.transform = `scale(${z})`;
    if (label) label.textContent = `${Math.round(z * 100)}%`;
  },

  _drawP2MindmapLines(projColor) {
    const stage = document.getElementById('p2MindmapStage');
    const svg = document.getElementById('p2MindmapSvg');
    if (!stage || !svg) return;

    const z = this._p2MindmapZoom || 1;
    const stageRect = stage.getBoundingClientRect();
    let paths = '';

    stage.querySelectorAll('.mm-children-col[data-parent-id]').forEach(col => {
      const parentId = col.dataset.parentId;
      const parentEl = stage.querySelector(`[data-node-id="${parentId}"]`);
      if (!parentEl) return;

      // If parent has a toggle button next to it, start line from toggle button right edge
      const wrap = parentEl.closest('.mm-node-wrap');
      const toggle = wrap ? wrap.querySelector('.mm-toggle-btn') : null;
      const anchorEl = toggle || parentEl;

      const pRect = anchorEl.getBoundingClientRect();
      const x1 = (pRect.right - stageRect.left) / z;
      const y1 = (pRect.top + pRect.height / 2 - stageRect.top) / z;

      Array.from(col.children).forEach(branch => {
        const childNode = branch.querySelector(':scope > .mm-node-wrap > .mm-node');
        if (!childNode) return;
        const cRect = childNode.getBoundingClientRect();
        const x2 = (cRect.left - stageRect.left) / z;
        const y2 = (cRect.top + cRect.height / 2 - stageRect.top) / z;
        const cx = x1 + (x2 - x1) * 0.52;
        const isDone = childNode.classList.contains('done-task');
        const stroke = isDone ? 'rgba(0,0,0,0.16)' : `${projColor}77`;
        paths += `<path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx.toFixed(1)} ${y1.toFixed(1)}, ${cx.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}" stroke="${stroke}" />`;
      });
    });

    svg.innerHTML = paths;
  },

  openP2AddTask(parentId) {
    // Open create modal pre-filled with current project
    this.openCreateModal();
    // Set project dropdown after modal opens
    setTimeout(() => {
      const sel = document.getElementById('taskProjectId');
      if (sel && this._currentP2ProjectId) {
        sel.value = this._currentP2ProjectId;
        this.handleTaskProjectChange();
      }
      if (parentId) {
        const parentSel = document.getElementById('taskParentId');
        if (parentSel) parentSel.value = parentId;
      }
      if (this.refreshTaskEntryPreviews) this.refreshTaskEntryPreviews();
    }, 50);
  },

  openCreateSubtask(parentTaskId, projectId) {
    this.openCreateModal();
    setTimeout(() => {
      const psel = document.getElementById('taskProjectId');
      if (psel && projectId) {
        psel.value = projectId;
        this.handleTaskProjectChange();
      }
      const ppsel = document.getElementById('taskParentId');
      if (ppsel) ppsel.value = parentTaskId;
      if (this.refreshTaskEntryPreviews) this.refreshTaskEntryPreviews();
    }, 50);
  },

  openP2ProjectModal(projectId) {
    const modal = document.getElementById('p2ProjectModal');
    const archBtn = document.getElementById('p2BtnArchive');
    if (projectId) {
      const proj = (this._p2Projects || []).find(p => p.ID === projectId);
      if (!proj) return;
      document.getElementById('p2ModalTitle').textContent = 'Edit Project';
      document.getElementById('p2ProjectId').value = proj.ID;
      document.getElementById('p2ProjectName').value = proj.Name;
      document.getElementById('p2ProjectDesc').value = proj.Description || '';
      document.getElementById('p2ProjectDueDate').value = proj.DueDate || '';
      document.getElementById('p2ProjectColor').value = proj.Color || '#0071e3';
      if (archBtn) archBtn.style.display = 'inline-flex';
    } else {
      document.getElementById('p2ModalTitle').textContent = 'New Project';
      document.getElementById('p2ProjectId').value = '';
      document.getElementById('p2ProjectName').value = '';
      document.getElementById('p2ProjectDesc').value = '';
      document.getElementById('p2ProjectDueDate').value = '';
      document.getElementById('p2ProjectColor').value = '#0071e3';
      if (archBtn) archBtn.style.display = 'none';
    }
    modal.classList.add('active');
  },

  openP2EditProject(projectId) {
    this.openP2ProjectModal(projectId || this._currentP2ProjectId);
  },

  closeP2ProjectModal() {
    document.getElementById('p2ProjectModal').classList.remove('active');
  },

  handleP2ModalBackdropClick(e) {
    if (e.target === document.getElementById('p2ProjectModal')) this.closeP2ProjectModal();
  },

  handleSaveP2Project(e) {
    e.preventDefault();
    const id = document.getElementById('p2ProjectId').value;
    const existingProj = id ? (this._p2Projects || []).find(p => p.ID === id) : null;
    const data = {
      ID: id || undefined,
      Name: document.getElementById('p2ProjectName').value.trim(),
      Description: document.getElementById('p2ProjectDesc').value.trim(),
      DueDate: document.getElementById('p2ProjectDueDate').value || '',
      Color: document.getElementById('p2ProjectColor').value,
      Status: 'Not started',
      IsArchived: false,
      Milestones: existingProj ? (existingProj.Milestones || []) : []
    };

    google.script.run
      .withSuccessHandler(res => {
        if (!res.success) return;
        const saved = res.project;
        if (id) {
          const idx = (this._p2Projects || []).findIndex(p => p.ID === id);
          if (idx !== -1) this._p2Projects[idx] = { ...this._p2Projects[idx], ...data, ID: saved.ID };
        } else {
          if (!this._p2Projects) this._p2Projects = [];
          this._p2Projects.unshift({ ...data, ID: saved.ID, CreatedAt: new Date().toISOString() });
        }
        this.closeP2ProjectModal();
        this.renderP2Projects();
        this.showToast(id ? 'Project updated' : 'Project created');
      })
      .withFailureHandler(err => this.showToast('Error saving project: ' + err.message, 'error'))
      .saveProject(data);
  },

  archiveP2Project() {
    const id = document.getElementById('p2ProjectId').value;
    if (!id) return;
    if (!confirm('Archive this project?')) return;
    google.script.run
      .withSuccessHandler(() => {
        const proj = (this._p2Projects || []).find(p => p.ID === id);
        if (proj) proj.IsArchived = true;
        this.closeP2ProjectModal();
        this.renderP2Projects();
        this.showToast('Project archived');
      })
      .withFailureHandler(err => this.showToast('Error: ' + err.message, 'error'))
      .archiveProject(id);
  },

  restoreP2Project(id) {
    const proj = (this._p2Projects || []).find(p => p.ID === id);
    if (!proj) return;
    google.script.run
      .withSuccessHandler(() => {
        proj.IsArchived = false;
        this.renderP2Projects();
        this.showToast('Project restored');
      })
      .withFailureHandler(err => this.showToast('Error: ' + err.message, 'error'))
      .saveProject({ ...proj, IsArchived: false });
  },

  deleteP2Project(id) {
    const proj = (this._p2Projects || []).find(p => p.ID === id);
    if (!proj) return;
    if (!confirm(`Permanently delete archived project "${proj.Name}"? Its tasks will remain in your task list.`)) return;
    google.script.run
      .withSuccessHandler(() => {
        this._p2Projects = (this._p2Projects || []).filter(p => p.ID !== id);
        (this.tasks || []).forEach(t => { if (t.ProjectId === id) t.ProjectId = null; });
        if (this._currentP2ProjectId === id) this.closeP2Detail();
        this.renderAll();
        this.showToast('Project deleted');
      })
      .withFailureHandler(err => this.showToast('Error deleting project: ' + err.message, 'error'))
      .deleteProject(id);
  },

  // ─── Mindmap Drag & Drop (Reorder / Reparent / Dependencies) ───

  _closeMmDropMenu() {
    const old = document.getElementById('mmDropMenu');
    if (old) old.remove();
  },

  onMmDragStart(e, taskId) {
    this._mmDraggedTaskId = taskId;
    this._closeMmDropMenu();
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', taskId);
    }
    e.currentTarget.classList.add('mm-dragging');
  },

  onMmDragEnd(e) {
    e.currentTarget.classList.remove('mm-dragging');
    document.querySelectorAll('.mm-drag-over-top,.mm-drag-over-bottom,.mm-drag-over-center').forEach(el => {
      el.classList.remove('mm-drag-over-top', 'mm-drag-over-bottom', 'mm-drag-over-center');
    });
  },

  onMmDragLeave(e) {
    e.currentTarget.classList.remove('mm-drag-over-top', 'mm-drag-over-bottom', 'mm-drag-over-center');
  },

  onMmDragOver(e, targetId) {
    if (!this._mmDraggedTaskId || this._mmDraggedTaskId === targetId) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / rect.height;
    e.currentTarget.classList.remove('mm-drag-over-top', 'mm-drag-over-bottom', 'mm-drag-over-center');
    if (relY < 0.28) e.currentTarget.classList.add('mm-drag-over-top');
    else if (relY > 0.72) e.currentTarget.classList.add('mm-drag-over-bottom');
    else e.currentTarget.classList.add('mm-drag-over-center');
  },

  onMmRootDragOver(e) {
    if (!this._mmDraggedTaskId) return;
    e.preventDefault();
    e.currentTarget.classList.add('mm-drag-over-center');
  },

  onMmRootDrop(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('mm-drag-over-center');
    const dragId = this._mmDraggedTaskId;
    this._mmDraggedTaskId = null;
    if (!dragId) return;
    this._mmSetParent(dragId, null);
  },

  onMmDrop(e, targetId) {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / rect.height;
    el.classList.remove('mm-drag-over-top', 'mm-drag-over-bottom', 'mm-drag-over-center');
    const dragId = this._mmDraggedTaskId;
    this._mmDraggedTaskId = null;
    if (!dragId || dragId === targetId) return;

    if (relY < 0.28) {
      this._mmReorderRelative(dragId, targetId, 'before');
    } else if (relY > 0.72) {
      this._mmReorderRelative(dragId, targetId, 'after');
    } else {
      this._showMmDropMenu(e.clientX, e.clientY, dragId, targetId);
    }
  },

  _isMmDescendant(potentialChildId, ancestorId) {
    let cur = (this.tasks || []).find(t => t.ID === potentialChildId);
    const seen = new Set();
    while (cur && cur.ParentTaskId) {
      if (cur.ParentTaskId === ancestorId) return true;
      if (seen.has(cur.ParentTaskId)) break;
      seen.add(cur.ParentTaskId);
      cur = (this.tasks || []).find(t => t.ID === cur.ParentTaskId);
    }
    return false;
  },

  _mmReorderRelative(dragId, targetId, pos) {
    const dragTask = (this.tasks || []).find(t => t.ID === dragId);
    const targetTask = (this.tasks || []).find(t => t.ID === targetId);
    if (!dragTask || !targetTask) return;
    if (targetTask.ParentTaskId && this._isMmDescendant(targetTask.ParentTaskId, dragId)) {
      this.showToast('Cannot move a parent task inside its own subtask', 'warning');
      return;
    }
    const newParentId = targetTask.ParentTaskId || null;
    dragTask.ParentTaskId = newParentId;

    const siblings = (this.tasks || []).filter(t =>
      t.ProjectId === dragTask.ProjectId && !t.IsArchived &&
      (t.ParentTaskId || null) === newParentId && t.ID !== dragId
    ).sort((a, b) => {
      const sa = (a.SortOrder !== null && a.SortOrder !== undefined) ? a.SortOrder : Number.MAX_SAFE_INTEGER;
      const sb = (b.SortOrder !== null && b.SortOrder !== undefined) ? b.SortOrder : Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      return new Date(a.CreatedAt || 0).getTime() - new Date(b.CreatedAt || 0).getTime();
    });

    const tIdx = siblings.findIndex(t => t.ID === targetId);
    const insertIdx = pos === 'before' ? tIdx : tIdx + 1;
    siblings.splice(Math.max(0, insertIdx), 0, dragTask);

    siblings.forEach((t, idx) => {
      t.SortOrder = (idx + 1) * 10;
      this.persistTaskUpdate(t);
    });
    if (this._currentP2ProjectId) this.renderP2TaskTree(this._currentP2ProjectId);
    this.showToast('Task order updated');
  },

  _mmSetParent(dragId, newParentId) {
    const dragTask = (this.tasks || []).find(t => t.ID === dragId);
    if (!dragTask) return;
    if (newParentId && (dragId === newParentId || this._isMmDescendant(newParentId, dragId))) {
      this.showToast('Cannot nest a task inside itself or its subtask', 'warning');
      return;
    }
    dragTask.ParentTaskId = newParentId || null;
    this.persistTaskUpdate(dragTask);
    if (this._currentP2ProjectId) this.renderP2TaskTree(this._currentP2ProjectId);
    this.showToast(newParentId ? 'Moved under parent task' : 'Moved to top level');
  },

  _mmToggleDependency(dragId, depId) {
    const dragTask = (this.tasks || []).find(t => t.ID === dragId);
    const depTask = (this.tasks || []).find(t => t.ID === depId);
    if (!dragTask || !depTask || dragId === depId) return;
    const deps = Array.isArray(dragTask.DependsOn) ? [...dragTask.DependsOn] : [];
    if (deps.includes(depId)) {
      dragTask.DependsOn = deps.filter(id => id !== depId);
      this.showToast(`Removed dependency on "${depTask.Title}"`);
    } else {
      deps.push(depId);
      dragTask.DependsOn = deps;
      this.showToast(`"${dragTask.Title}" now depends on "${depTask.Title}"`);
    }
    this.persistTaskUpdate(dragTask);
    if (this._currentP2ProjectId) this.renderP2TaskTree(this._currentP2ProjectId);
  },

  _showMmDropMenu(x, y, dragId, targetId) {
    this._closeMmDropMenu();
    const targetTask = (this.tasks || []).find(t => t.ID === targetId);
    const dragTask = (this.tasks || []).find(t => t.ID === dragId);
    if (!targetTask || !dragTask) return;
    const alreadyDep = Array.isArray(dragTask.DependsOn) && dragTask.DependsOn.includes(targetId);

    const menu = document.createElement('div');
    menu.id = 'mmDropMenu';
    menu.className = 'mm-drop-menu';
    menu.style.left = Math.min(x, window.innerWidth - 220) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - 140) + 'px';

    const b1 = document.createElement('button');
    b1.textContent = `Make subtask of "${targetTask.Title.slice(0, 22)}"`;
    b1.onclick = () => { this._closeMmDropMenu(); this._mmSetParent(dragId, targetId); };

    const b2 = document.createElement('button');
    b2.textContent = alreadyDep
      ? `Remove dependency on "${targetTask.Title.slice(0, 20)}"`
      : `Depends on "${targetTask.Title.slice(0, 22)}"`;
    b2.onclick = () => { this._closeMmDropMenu(); this._mmToggleDependency(dragId, targetId); };

    const b3 = document.createElement('button');
    b3.textContent = 'Cancel';
    b3.style.color = 'var(--text-tertiary)';
    b3.onclick = () => this._closeMmDropMenu();

    menu.append(b1, b2, b3);
    document.body.appendChild(menu);
    setTimeout(() => {
      const onDocClick = (ev) => {
        if (!menu.contains(ev.target)) {
          this._closeMmDropMenu();
          document.removeEventListener('mousedown', onDocClick);
        }
      };
      document.addEventListener('mousedown', onDocClick);
    }, 0);
  },

  // Populate task modal project/parent/depends fields

  _populateTaskModalProjectFields(task) {
    window._currentDepsSelection = task ? (task.DependsOn || []) : [];

    // Project dropdown
    const psel = document.getElementById('taskProjectId');
    if (psel) {
      psel.innerHTML = '<option value="">— No Project —</option>';
      (this._p2Projects || []).filter(p => !p.IsArchived).forEach(proj => {
        const opt = document.createElement('option');
        opt.value = proj.ID;
        opt.textContent = proj.Name;
        if (task && task.ProjectId === proj.ID) opt.selected = true;
        psel.appendChild(opt);
      });
    }

    // Parent task dropdown (tasks without a parent, excluding current task)
    const ppsel = document.getElementById('taskParentId');
    if (ppsel) {
      ppsel.innerHTML = '<option value="">— None (top-level) —</option>';
      const projectId = task ? task.ProjectId : null;
      const eligibleParents = (this.tasks || []).filter(t =>
        !t.IsArchived && t.ID !== (task ? task.ID : null) &&
        (projectId ? t.ProjectId === projectId : true)
      );
      eligibleParents.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.ID;
        opt.textContent = t.Title;
        if (task && task.ParentTaskId === t.ID) opt.selected = true;
        ppsel.appendChild(opt);
      });
    }

    // Render deps chips
    this._renderDepsChips();

    // Populate Assignee field & datalist suggestions
    const assInput = document.getElementById('taskAssignee');
    if (assInput) assInput.value = task ? (task.Assignee || '') : '';
    const assList = document.getElementById('assigneeSuggestions');
    if (assList) {
      const names = [...new Set((this.tasks || []).map(t => (t.Assignee || '').trim()).filter(Boolean))].sort();
      assList.innerHTML = names.map(n => `<option value="${escapeHtml(n)}">`).join('');
    }
    const startEl = document.getElementById('taskStartDate');
    if (startEl) startEl.value = task ? (task.StartDate || '') : '';
    const acEl = document.getElementById('taskAcceptanceCriteria');
    if (acEl) setRichEditorContent(acEl, task ? (task.AcceptanceCriteria || '') : '', escapeHtml);

    // Auto-expand Project segment in Project view, collapse in Task views
    this.setProjectSegmentExpanded(this.currentView === 'p2projects');

    this.validateTaskDates();
    this.checkTaskProjectDeadlineWarning();
  },

  validateTaskDates() {
    const startEl = document.getElementById('taskStartDate');
    const dueEl = document.getElementById('taskDueDate');
    const warnEl = document.getElementById('taskStartDateWarning');
    if (!startEl || !dueEl || !warnEl) return true;
    const s = startEl.value;
    const d = dueEl.value;
    if (s && d && s > d) {
      startEl.setCustomValidity('Start date must be on or before Due date');
      warnEl.textContent = 'Start date cannot be after Due date.';
      warnEl.style.display = 'block';
      if (!this._dateInvalidNotified && typeof this.showToast === 'function') {
        this._dateInvalidNotified = true;
        this.showToast('Start date cannot be after Due date', 'warning');
      }
      return false;
    }
    this._dateInvalidNotified = false;
    startEl.setCustomValidity('');
    warnEl.style.display = 'none';
    return true;
  },

  setProjectSegmentExpanded(expanded) {
    const body = document.getElementById('taskProjectSegmentBody');
    const chev = document.getElementById('projectSegmentChevron');
    if (body) body.style.display = expanded ? 'block' : 'none';
    if (chev) chev.style.transform = expanded ? 'rotate(90deg)' : 'rotate(0deg)';
    this._projectSegmentExpanded = !!expanded;
  },

  toggleProjectSegment() {
    this.setProjectSegmentExpanded(!this._projectSegmentExpanded);
  },

  checkTaskProjectDeadlineWarning() {
    const warnEl = document.getElementById('taskDueDateWarning');
    if (!warnEl) return;
    const projId = document.getElementById('taskProjectId')?.value || '';
    const taskDue = document.getElementById('taskDueDate')?.value || '';
    if (!projId || !taskDue) {
      warnEl.style.display = 'none';
      return;
    }
    const proj = (this._p2Projects || []).find(p => p.ID === projId);
    if (proj && proj.DueDate && taskDue > proj.DueDate) {
      warnEl.textContent = `⚠ Task due date (${taskDue}) exceeds project "${proj.Name}" deadline (${proj.DueDate})`;
      warnEl.style.display = 'block';
    } else {
      warnEl.style.display = 'none';
    }
  },

  _renderDepsChips() {
    const wrap = document.getElementById('depsChipsWrap');
    if (!wrap) return;
    // Remove existing chips (not the input)
    wrap.querySelectorAll('.dep-chip').forEach(c => c.remove());
    (window._currentDepsSelection || []).forEach(depId => {
      const task = (this.tasks || []).find(t => t.ID === depId);
      const chip = document.createElement('div');
      chip.className = 'dep-chip';
      chip.dataset.id = depId;
      chip.innerHTML = `<span>${escapeHtml(task ? task.Title : depId)}</span><button type="button" onclick="app.removeDep('${depId}')">×</button>`;
      wrap.insertBefore(chip, wrap.querySelector('#depsSearchInput'));
    });
  },

  showDepsDropdown() {
    const dd = document.getElementById('depsDropdown');
    const wrap = document.getElementById('depsChipsWrap');
    if (!dd || !wrap) return;
    this.filterDepsOptions(document.getElementById('depsSearchInput')?.value || '');
    if (dd.closest('.task-modal-sidebar')) {
      dd.style.width = '';
      dd.style.left = '';
      dd.style.top = '';
      dd.style.bottom = '';
      dd.classList.add('open');
      return;
    }
    const rect = wrap.getBoundingClientRect();
    dd.style.width = Math.max(260, rect.width) + 'px';
    dd.style.left = rect.left + 'px';
    const spaceBelow = window.innerHeight - rect.bottom;
    if (spaceBelow < 230 && rect.top > 230) {
      dd.style.top = 'auto';
      dd.style.bottom = (window.innerHeight - rect.top + 4) + 'px';
    } else {
      dd.style.bottom = 'auto';
      dd.style.top = (rect.bottom + 4) + 'px';
    }
    dd.classList.add('open');
  },

  hideDepsDropdown() {
    setTimeout(() => {
      const dd = document.getElementById('depsDropdown');
      if (dd) dd.classList.remove('open');
    }, 200);
  },

  filterDepsOptions(query) {
    const dd = document.getElementById('depsDropdown');
    if (!dd) return;
    const psel = document.getElementById('taskProjectId');
    const projectId = psel ? psel.value : null;
    const currentId = document.getElementById('taskId').value;
    const q = (query || '').toLowerCase();
    const eligible = (this.tasks || []).filter(t =>
      !t.IsArchived &&
      t.ID !== currentId &&
      !(window._currentDepsSelection || []).includes(t.ID) &&
      (projectId ? t.ProjectId === projectId : true) &&
      (!q || t.Title.toLowerCase().includes(q))
    ).slice(0, 20);

    dd.innerHTML = '';
    if (eligible.length === 0) {
      dd.innerHTML = '<div style="padding:10px 14px; font-size:12px; color:var(--text-tertiary);">No tasks found</div>';
      return;
    }
    eligible.forEach(t => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'task-link-option';
      btn.innerHTML = `
        <span class="tlo-label" style="background:${t.LabelColor || '#0071e3'};color:#fff;">${escapeHtml(t.Label || '')}</span>
        <span class="tlo-title">${escapeHtml(t.Title)}</span>
        <span style="font-size:10px;color:var(--text-tertiary);flex-shrink:0;">${t.Priority || ''}</span>
      `;
      btn.onmousedown = (e) => { e.preventDefault(); this.addDep(t.ID); };
      dd.appendChild(btn);
    });
  },

  addDep(taskId) {
    if (!window._currentDepsSelection) window._currentDepsSelection = [];
    if (!window._currentDepsSelection.includes(taskId)) {
      window._currentDepsSelection.push(taskId);
      this._renderDepsChips();
    }
    const inp = document.getElementById('depsSearchInput');
    if (inp) inp.value = '';
  },

  removeDep(taskId) {
    window._currentDepsSelection = (window._currentDepsSelection || []).filter(id => id !== taskId);
    this._renderDepsChips();
  },

  handleTaskProjectChange() {
    // When project changes, re-filter parent task options and deps
    const taskId = document.getElementById('taskId').value;
    const existing = taskId ? this.tasks.find(t => t.ID === taskId) : null;
    const psel = document.getElementById('taskProjectId');
    const projectId = psel ? psel.value : null;

    const ppsel = document.getElementById('taskParentId');
    if (ppsel) {
      const currentParent = ppsel.value;
      ppsel.innerHTML = '<option value="">— None (top-level) —</option>';
      (this.tasks || []).filter(t =>
        !t.IsArchived && t.ID !== taskId &&
        (projectId ? t.ProjectId === projectId : true)
      ).forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.ID;
        opt.textContent = t.Title;
        if (t.ID === currentParent) opt.selected = true;
        ppsel.appendChild(opt);
      });
    }

    // Clear deps that are from other project
    if (projectId) {
      window._currentDepsSelection = (window._currentDepsSelection || []).filter(depId => {
        const dep = (this.tasks || []).find(t => t.ID === depId);
        return dep && dep.ProjectId === projectId;
      });
      this._renderDepsChips();
    }
    this.checkTaskProjectDeadlineWarning();
  }
};
