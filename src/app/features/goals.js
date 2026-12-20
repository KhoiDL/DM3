import { escapeHtml } from '../../lib/dom.js';
import { getCurrentAuthUser, openAuthModal } from '../../services/auth.js';

export const goalsMethods = {
  loadGoals() {
    if (this.isGasEnvironment) {
      google.script.run
        .withSuccessHandler(res => {
          if (res && res.success && Array.isArray(res.goals)) {
            this.goals = res.goals;
          } else {
            this.goals = [];
          }
          this.renderGoals();
          this.updateHeaderBadges();
        })
        .withFailureHandler(err => {
          console.error('GAS getGoals error:', err);
          this.showToast('Could not load goals from Yearlygoal sheet');
          this.goals = [];
          this.renderGoals();
          this.updateHeaderBadges();
        })
        .getGoals();
    } else {
      // Dev preview without GAS runtime (no localStorage used)
      this.goals = [];
      this.renderGoals();
      this.updateHeaderBadges();
    }
  },

  persistGoalSave(goalData) {
    if (typeof getCurrentAuthUser() !== 'undefined' && !getCurrentAuthUser()) {
      this.showToast('Please sign in to save goals', 'warning');
      if (typeof openAuthModal === 'function') openAuthModal();
      return;
    }
    if (this.isGasEnvironment) {
      google.script.run
        .withSuccessHandler(res => {
          if (res && res.success && res.goal) {
            const idx = this.goals.findIndex(g => g.id === res.goal.id);
            if (idx !== -1) {
              this.goals[idx] = { ...this.goals[idx], ...res.goal };
              this.renderGoals();
            }
          }
        })
        .withFailureHandler(err => {
          console.error('GAS saveGoal error:', err);
          this.showToast('Could not save goal to Yearlygoal sheet');
        })
        .saveGoal(goalData);
    }
  },

  persistGoalDelete(goalId) {
    if (this.isGasEnvironment) {
      google.script.run
        .withSuccessHandler(res => {
          if (res && !res.success) {
            this.showToast('Could not delete goal from Yearlygoal sheet');
          }
        })
        .withFailureHandler(err => {
          console.error('GAS deleteGoal error:', err);
          this.showToast('Error deleting goal from sheet');
        })
        .deleteGoal(goalId);
    }
  },

  /**
   * Determines if a milestone is completed:
   * If linked to a task in the task pool, milestone status matches task.Status === 'Done'.
   * Otherwise falls back to milestone.done boolean.
   */

  isMilestoneDone(m) {
    if (!m) return false;
    // Support array of taskIds (multi-task milestones)
    const taskIds = Array.isArray(m.taskIds) ? m.taskIds : (m.taskId ? [m.taskId] : []);
    if (taskIds.length > 0) {
      // Done only when ALL linked tasks are done
      return taskIds.every(tid => {
        const task = this.tasks.find(t => t.ID === tid);
        return task ? task.Status === 'Done' : false;
      });
    }
    return !!m.done;
  },

  getMilestoneTask(m) {
    if (!m || !m.taskId) return null;
    return this.tasks.find(t => t.ID === m.taskId) || null;
  },

  computeGoalProgress(goal) {
    if (!goal) return 0;
    const miles = goal.milestones || [];
    if (miles.length === 0) return Math.min(100, Math.max(0, goal.progress || 0));
    const doneCount = miles.filter(m => this.isMilestoneDone(m)).length;
    return Math.round((doneCount / miles.length) * 100);
  },

  buildGoalColorSwatches() {
    const GOAL_COLORS = [
      '#0071e3', '#FF6F61', '#009B77', '#5F4B8B', '#2A9D8F',
      '#FFBE98', '#457B9D', '#E08785', '#939597', '#D97706',
      '#E63946', '#F5DF4D'
    ];
    const container = document.getElementById('goalColorRow');
    if (!container) return;
    container.innerHTML = '';
    GOAL_COLORS.forEach((hex, i) => {
      const sw = document.createElement('div');
      sw.className = `goal-color-swatch ${i === 0 ? 'selected' : ''}`;
      sw.style.backgroundColor = hex;
      sw.title = hex;
      sw.onclick = () => {
        document.querySelectorAll('.goal-color-swatch').forEach(s => s.classList.remove('selected'));
        sw.classList.add('selected');
        document.getElementById('goalColor').value = hex;
        this._goalsColor = hex;
      };
      container.appendChild(sw);
    });
  },

  selectGoalColorSwatch(hex) {
    this._goalsColor = hex;
    document.getElementById('goalColor').value = hex;
    document.querySelectorAll('.goal-color-swatch').forEach(sw => {
      sw.classList.toggle('selected',
        sw.style.backgroundColor === hex ||
        sw.style.backgroundColor.toLowerCase() === hex.toLowerCase());
    });
  },

  selectGoalCategory(cat) {
    this._goalsCategory = cat;
    document.getElementById('goalCategory').value = cat;
    document.querySelectorAll('.goal-cat-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cat === cat);
    });
  },

  _renderMilestoneRowTasks(taskIds = []) {
    const validIds = Array.isArray(taskIds) ? taskIds : (taskIds ? [taskIds] : []);
    const pillsHtml = validIds.map(tid => {
      const task = this.tasks.find(t => t.ID === tid);
      if (!task) return '';
      const statusClass = `status-${String(task.Status || 'todo').toLowerCase()}`;
      return `
        <div class="milestone-task-pill" data-task-id="${escapeHtml(task.ID)}" title="Linked to task pool: ${escapeHtml(task.Title)}">
          <span class="milestone-pill-tag ${statusClass}">${escapeHtml(task.Status)}</span>
          <span class="milestone-pill-name" onclick="event.stopPropagation(); app.openEditModal('${task.ID}')" title="Click to view task">${escapeHtml(task.Title)}</span>
          <button type="button" class="milestone-pill-unlink-btn" onclick="app.unlinkMilestoneTask(this, '${task.ID}')" title="Unlink task">×</button>
        </div>
      `;
    }).filter(Boolean).join('');

    return `
      <div class="milestone-linked-tasks-list" style="display:inline-flex;flex-wrap:wrap;gap:6px;align-items:center;">
        ${pillsHtml}
        <button type="button" class="btn-milestone-link-task" onclick="app.openMilestoneTaskPicker(this)">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
          </svg>
          <span>${validIds.length > 0 ? '+ Add Task' : 'Link Task'}</span>
        </button>
      </div>
    `;
  },

  addMilestoneRow(text = '', done = false, taskIdOrIds = null, deadline = '') {
    const builder = document.getElementById('milestonesBuilder');
    if (!builder) return;
    const idx = builder.children.length;
    const row = document.createElement('div');
    row.className = 'milestone-row';

    let taskIds = [];
    if (Array.isArray(taskIdOrIds)) {
      taskIds = [...taskIdOrIds];
    } else if (taskIdOrIds) {
      taskIds = [taskIdOrIds];
    }
    const effectiveDone = taskIds.length > 0
      ? taskIds.every(tid => {
        const t = this.tasks.find(task => task.ID === tid);
        return t && t.Status === 'Done';
      })
      : !!done;

    row.dataset.done = effectiveDone ? 'true' : 'false';
    if (effectiveDone) row.classList.add('is-done');
    row.dataset.taskIds = JSON.stringify(taskIds);
    row.dataset.taskId = taskIds[0] || '';

    const firstTask = taskIds.length > 0 ? this.tasks.find(t => t.ID === taskIds[0]) : null;
    const initialText = text || (firstTask ? firstTask.Title : '');
    const cleanDeadline = this.normalizeDateYMD(deadline);

    row.innerHTML = `
      <div class="milestone-row-top">
        <button type="button" class="goal-milestone-check ${effectiveDone ? 'checked' : ''}" onclick="app.toggleModalMilestone(this)" title="${effectiveDone ? 'Mark undone' : 'Mark done'}" style="flex-shrink:0;cursor:pointer;">
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </button>
        <span class="milestone-num-badge">${idx + 1}</span>
        <input type="text" class="milestone-input" placeholder="Milestone ${idx + 1}" value="${escapeHtml(initialText)}" style="flex:1;padding:4px 6px;font-size:13px;font-family:inherit;border:none;background:transparent;color:var(--text-primary);outline:none;min-width:80px;${effectiveDone ? 'text-decoration:line-through;opacity:0.65;' : ''}">
        <button type="button" class="milestone-remove-btn" title="Remove milestone" onclick="this.closest('.milestone-row').remove(); app.updateModalGoalProgress();">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>
      </div>
      <div class="milestone-row-meta">
        <div class="milestone-deadline-wrap">
          <label>Deadline*</label>
          <input type="date" class="milestone-deadline-input${!cleanDeadline ? ' missing' : ''}" value="${escapeHtml(cleanDeadline)}" title="Milestone deadline (required)" onchange="this.classList.toggle('missing', !this.value)">
        </div>
        <div class="milestone-row-task-slot">
          ${this._renderMilestoneRowTasks(taskIds)}
        </div>
      </div>
    `;
    builder.appendChild(row);
    this.updateModalGoalProgress();
  },

  toggleModalMilestone(btn) {
    const row = btn.closest('.milestone-row');
    if (!row) return;
    const newDone = row.dataset.done !== 'true';
    row.dataset.done = newDone ? 'true' : 'false';
    row.classList.toggle('is-done', newDone);
    btn.classList.toggle('checked', newDone);
    btn.title = newDone ? 'Mark undone' : 'Mark done';

    const input = row.querySelector('.milestone-input');
    if (input) {
      input.style.textDecoration = newDone ? 'line-through' : 'none';
      input.style.opacity = newDone ? '0.65' : '1';
    }

    // If milestone has linked tasks, sync their Status too
    let taskIds = [];
    try { taskIds = JSON.parse(row.dataset.taskIds || '[]'); } catch (e) { }
    if (taskIds.length > 0) {
      const targetStatus = newDone ? 'Done' : 'To do';
      const now = new Date().toISOString();
      taskIds.forEach(tid => {
        const t = this.tasks.find(task => task.ID === tid);
        if (t) {
          t.Status = targetStatus;
          t.DoneAt = newDone ? now : '';
          t.UpdatedAt = now;
          this.persistTaskUpdate(t);
        }
      });
      const slot = row.querySelector('.milestone-row-task-slot');
      if (slot) slot.innerHTML = this._renderMilestoneRowTasks(taskIds);
    }

    this.updateModalGoalProgress();
  },

  updateModalGoalProgress() {
    const milestones = this._getMilestonesFromBuilder();
    let pct = 0;
    if (milestones.length > 0) {
      const doneCount = milestones.filter(m => this.isMilestoneDone(m)).length;
      pct = Math.round((doneCount / milestones.length) * 100);
    }
    const inputEl = document.getElementById('goalProgress');
    const labelEl = document.getElementById('goalProgressLabel');
    const fillEl = document.getElementById('goalProgressBarFill');
    if (inputEl) inputEl.value = pct;
    if (labelEl) labelEl.textContent = pct + '%';
    if (fillEl) fillEl.style.width = pct + '%';
  },

  openMilestoneTaskPicker(btn) {
    this._activeMilestoneRow = btn.closest('.milestone-row');
    const picker = document.getElementById('milestoneTaskPicker');
    if (!picker) return;

    const searchInput = document.getElementById('milestonePickerSearch');
    if (searchInput) searchInput.value = '';

    const rowInput = this._activeMilestoneRow ? this._activeMilestoneRow.querySelector('.milestone-input') : null;
    const rowText = rowInput ? rowInput.value.trim() : '';
    const createLabel = document.getElementById('milestonePickerCreateLabel');
    if (createLabel) {
      createLabel.textContent = rowText ? `Create "${rowText}" as new task in pool` : 'Create new task in pool';
    }

    this.renderMilestonePickerList('');

    // Position popup near the button
    picker.style.display = 'flex';
    const rect = btn.getBoundingClientRect();
    const pickerWidth = 330;
    let left = rect.right - pickerWidth;
    if (left < 16) left = 16;
    let top = rect.bottom + 6;
    if (top + 340 > window.innerHeight) {
      top = Math.max(10, rect.top - 340);
    }
    picker.style.left = `${left}px`;
    picker.style.top = `${top}px`;

    setTimeout(() => searchInput && searchInput.focus(), 50);
  },

  closeMilestoneTaskPicker() {
    const picker = document.getElementById('milestoneTaskPicker');
    if (picker) picker.style.display = 'none';
    this._activeMilestoneRow = null;
  },

  filterMilestonePicker(val) {
    this.renderMilestonePickerList(val.toLowerCase().trim());
  },

  renderMilestonePickerList(query = '') {
    const listContainer = document.getElementById('milestonePickerList');
    if (!listContainer) return;
    listContainer.innerHTML = '';

    const activeTasks = this.getActiveTasks();
    const filtered = query
      ? activeTasks.filter(t => (t.Title && t.Title.toLowerCase().includes(query)) || (t.Label && t.Label.toLowerCase().includes(query)))
      : activeTasks;

    if (filtered.length === 0) {
      listContainer.innerHTML = '<div style="padding:16px;text-align:center;font-size:12px;color:var(--text-tertiary);">No tasks found</div>';
      return;
    }

    const PRIORITY_ICONS = { Q1: '🔴', Q2: '🟡', Q3: '🟠', Q4: '⚪' };

    filtered.slice(0, 30).forEach(task => {
      const item = document.createElement('div');
      item.className = 'milestone-picker-item';
      const pIcon = PRIORITY_ICONS[task.Priority] || '•';
      const statusClass = `status-${String(task.Status || 'todo').toLowerCase()}`;

      item.innerHTML = `
        <span style="font-size:11px;flex-shrink:0;">${pIcon}</span>
        <span class="milestone-picker-item-title">${escapeHtml(task.Title)}</span>
        <span class="milestone-picker-item-label">${escapeHtml(task.Label || 'General')}</span>
        <span class="milestone-pill-tag ${statusClass}" style="flex-shrink:0;">${escapeHtml(task.Status)}</span>
      `;
      item.onclick = () => this.selectTaskForMilestone(task.ID);
      listContainer.appendChild(item);
    });
  },

  selectTaskForMilestone(taskId) {
    if (!this._activeMilestoneRow) return;
    const task = this.tasks.find(t => t.ID === taskId);
    if (!task) return;

    // Ensure milestone has deadline
    const milestoneDeadlineEl = this._activeMilestoneRow.querySelector('.milestone-deadline-input');
    const milestoneDeadline = milestoneDeadlineEl ? this.normalizeDateYMD(milestoneDeadlineEl.value) : '';
    if (!milestoneDeadline) {
      this.showToast('Please set a milestone deadline first.', 'warning');
      if (milestoneDeadlineEl) milestoneDeadlineEl.focus();
      return;
    }

    // Validate: task due date must not exceed milestone deadline
    const taskDue = this.normalizeDateYMD(task.DueDate);
    if (taskDue && taskDue > milestoneDeadline) {
      this.showToast("This task's due date needs to be adjusted", 'warning');
      this.closeMilestoneTaskPicker();
      return;
    }

    // Get current linked taskIds
    let currentTaskIds = [];
    try {
      currentTaskIds = JSON.parse(this._activeMilestoneRow.dataset.taskIds || '[]');
    } catch (e) { currentTaskIds = []; }
    if (this._activeMilestoneRow.dataset.taskId && !currentTaskIds.includes(this._activeMilestoneRow.dataset.taskId)) {
      currentTaskIds.push(this._activeMilestoneRow.dataset.taskId);
    }

    if (currentTaskIds.includes(taskId)) {
      this.showToast('Task already linked to this milestone');
      this.closeMilestoneTaskPicker();
      return;
    }

    currentTaskIds.push(taskId);
    this._activeMilestoneRow.dataset.taskIds = JSON.stringify(currentTaskIds);
    this._activeMilestoneRow.dataset.taskId = currentTaskIds[0];

    const input = this._activeMilestoneRow.querySelector('.milestone-input');
    if (input && !input.value.trim()) {
      input.value = task.Title;
    }

    const slot = this._activeMilestoneRow.querySelector('.milestone-row-task-slot');
    if (slot) slot.innerHTML = this._renderMilestoneRowTasks(currentTaskIds);

    this.closeMilestoneTaskPicker();
  },

  createTaskForMilestone() {
    if (!this._activeMilestoneRow) return;
    const input = this._activeMilestoneRow.querySelector('.milestone-input');
    const milestoneTitle = (input ? input.value.trim() : '') || 'New Milestone Task';

    const milestoneDeadlineEl = this._activeMilestoneRow.querySelector('.milestone-deadline-input');
    const milestoneDeadline = milestoneDeadlineEl ? this.normalizeDateYMD(milestoneDeadlineEl.value) : '';
    const goalDeadline = this.normalizeDateYMD(document.getElementById('goalDeadline').value);
    const taskDueDate = milestoneDeadline || goalDeadline || '';

    const goalTitle = document.getElementById('goalTitle').value.trim();
    const goalCategory = this._goalsCategory || 'General';
    const goalColor = this._goalsColor || '#0071e3';

    const newTask = {
      ID: 'task_' + Math.random().toString(36).substr(2, 9),
      Title: milestoneTitle,
      Description: goalTitle ? `Linked to Goal: ${goalTitle}` : 'Linked to Yearly Goal',
      DueDate: taskDueDate,
      Label: goalCategory,
      LabelColor: goalColor,
      Priority: 'Q2',
      Status: 'To do',
      CreatedAt: new Date().toISOString(),
      UpdatedAt: new Date().toISOString(),
      IsArchived: false,
      DoneAt: '',
      Images: []
    };

    this.tasks.unshift(newTask);
    this.persistTaskCreate(newTask);
    this.showToast(`Created task "${newTask.Title}" in pool ✓`);

    let currentTaskIds = [];
    try {
      currentTaskIds = JSON.parse(this._activeMilestoneRow.dataset.taskIds || '[]');
    } catch (e) { currentTaskIds = []; }
    currentTaskIds.push(newTask.ID);

    this._activeMilestoneRow.dataset.taskIds = JSON.stringify(currentTaskIds);
    this._activeMilestoneRow.dataset.taskId = currentTaskIds[0];
    if (input && !input.value.trim()) input.value = newTask.Title;

    const slot = this._activeMilestoneRow.querySelector('.milestone-row-task-slot');
    if (slot) slot.innerHTML = this._renderMilestoneRowTasks(currentTaskIds);

    this.closeMilestoneTaskPicker();
    this.renderAll();
  },

  unlinkMilestoneTask(btn, taskId) {
    const row = btn.closest('.milestone-row');
    if (!row) return;
    let currentTaskIds = [];
    try {
      currentTaskIds = JSON.parse(row.dataset.taskIds || '[]');
    } catch (e) { currentTaskIds = []; }
    if (row.dataset.taskId && !currentTaskIds.includes(row.dataset.taskId)) {
      currentTaskIds.push(row.dataset.taskId);
    }
    currentTaskIds = currentTaskIds.filter(id => id !== taskId);
    row.dataset.taskIds = JSON.stringify(currentTaskIds);
    row.dataset.taskId = currentTaskIds.length > 0 ? currentTaskIds[0] : '';

    const slot = row.querySelector('.milestone-row-task-slot');
    if (slot) slot.innerHTML = this._renderMilestoneRowTasks(currentTaskIds);
  },

  _getMilestonesFromBuilder() {
    const rows = document.querySelectorAll('#milestonesBuilder .milestone-row');
    const milestones = [];
    rows.forEach(row => {
      const input = row.querySelector('.milestone-input');
      const txt = input ? input.value.trim() : '';
      let taskIds = [];
      try {
        taskIds = JSON.parse(row.dataset.taskIds || '[]');
      } catch (e) { taskIds = []; }
      if (row.dataset.taskId && !taskIds.includes(row.dataset.taskId)) {
        taskIds.push(row.dataset.taskId);
      }
      const done = row.dataset.done === 'true';
      const deadlineEl = row.querySelector('.milestone-deadline-input');
      const deadline = deadlineEl ? this.normalizeDateYMD(deadlineEl.value) : '';
      if (txt || taskIds.length > 0) {
        milestones.push({
          text: txt,
          done: done,
          taskId: taskIds[0] || null,
          taskIds: taskIds,
          deadline: deadline
        });
      }
    });
    return milestones;
  },

  filterGoalsByCategory(cat) {
    this._goalsFilterCat = cat;
    document.querySelectorAll('.goals-cat-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cat === cat);
    });
    this.renderGoals();
  },

  onGoalsSearch(val) {
    this._goalsSearchQuery = val.trim().toLowerCase();
    const clearBtn = document.getElementById('goalsSearchClear');
    if (clearBtn) clearBtn.style.display = val ? 'flex' : 'none';
    this.renderGoals();
  },

  clearGoalsSearch() {
    this._goalsSearchQuery = '';
    const inp = document.getElementById('goalsSearchInput');
    if (inp) inp.value = '';
    const clearBtn = document.getElementById('goalsSearchClear');
    if (clearBtn) clearBtn.style.display = 'none';
    this.renderGoals();
  },

  onGoalsSortChange(val) {
    this._goalsSortOrder = val;
    this.renderGoals();
  },

  openGoalModal(goalId = null) {
    const goal = goalId ? this.goals.find(g => g.id === goalId) : null;
    document.getElementById('goalModalTitle').textContent = goal ? 'Edit Goal' : 'New Goal';
    document.getElementById('goalId').value = goalId || '';
    document.getElementById('goalTitle').value = goal ? goal.title : '';
    document.getElementById('goalDescription').value = goal ? (goal.description || '') : '';
    document.getElementById('goalYear').value = goal ? goal.year : new Date().getFullYear();
    document.getElementById('goalDeadline').value = goal ? this.normalizeDateYMD(goal.deadline) : '';

    const progressVal = goal ? this.computeGoalProgress(goal) : 0;
    document.getElementById('goalProgress').value = progressVal;
    document.getElementById('goalProgressLabel').textContent = progressVal + '%';

    // Category: for new goals start with NO selection (force explicit pick)
    const cat = goal ? (goal.category || '') : '';
    this._goalsCategory = cat;
    document.getElementById('goalCategory').value = cat;
    document.querySelectorAll('.goal-cat-btn').forEach(btn => {
      btn.classList.toggle('active', !!cat && btn.dataset.cat === cat);
    });
    const errEl = document.getElementById('goalCategoryError');
    if (errEl) errEl.style.display = 'none';

    const color = goal ? (goal.color || '#0071e3') : '#0071e3';
    this.selectGoalColorSwatch(color);

    // Rebuild milestone rows (pass deadline and taskIds)
    const builder = document.getElementById('milestonesBuilder');
    if (builder) {
      builder.innerHTML = '';
      const miles = goal ? (goal.milestones || []) : [];
      miles.forEach(m => {
        const tIds = Array.isArray(m.taskIds) ? m.taskIds : (m.taskId ? [m.taskId] : []);
        this.addMilestoneRow(m.text, m.done, tIds, m.deadline || '');
      });
      if (miles.length === 0) this.addMilestoneRow();
    }
    this.updateModalGoalProgress();

    document.getElementById('btnDeleteGoal').style.display = goalId ? 'inline-flex' : 'none';
    document.getElementById('goalModal').classList.add('active');
    document.getElementById('goalTitle').focus();
  },

  closeGoalModal() {
    document.getElementById('goalModal').classList.remove('active');
    this.closeMilestoneTaskPicker();
  },

  handleGoalModalBackdrop(e) {
    if (e.target === document.getElementById('goalModal')) this.closeGoalModal();
  },

  handleSaveGoal() {
    const title = document.getElementById('goalTitle').value.trim();
    if (!title) {
      document.getElementById('goalTitle').focus();
      return;
    }

    // Validate category is explicitly selected
    if (!this._goalsCategory) {
      const errEl = document.getElementById('goalCategoryError');
      if (errEl) errEl.style.display = 'block';
      document.getElementById('goalCategoryGrid').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const errEl = document.getElementById('goalCategoryError');
    if (errEl) errEl.style.display = 'none';

    const id = document.getElementById('goalId').value || 'goal_' + Math.random().toString(36).substr(2, 9);
    const milestones = this._getMilestonesFromBuilder();

    // Validate: all milestones must have a deadline
    const missingDeadlines = milestones.filter(m => !m.deadline);
    if (missingDeadlines.length > 0) {
      this.showToast('Every milestone must have a deadline.', 'warning');
      document.querySelectorAll('.milestone-deadline-input').forEach(el => {
        if (!this.normalizeDateYMD(el.value)) el.classList.add('missing');
      });
      return;
    }

    // Validate: task due date cannot be later than milestone deadline
    for (const m of milestones) {
      const tids = Array.isArray(m.taskIds) ? m.taskIds : (m.taskId ? [m.taskId] : []);
      for (const tid of tids) {
        const task = this.tasks.find(t => t.ID === tid);
        if (task && task.DueDate) {
          const taskDue = this.normalizeDateYMD(task.DueDate);
          if (taskDue && m.deadline && taskDue > m.deadline) {
            this.showToast("This task's due date needs to be adjusted", 'warning');
            return;
          }
        }
      }
    }

    // Calculate progress automatically from milestones (read-only)
    let progress = 0;
    if (milestones.length > 0) {
      const doneCount = milestones.filter(m => this.isMilestoneDone(m)).length;
      progress = Math.round((doneCount / milestones.length) * 100);
    }

    const goalDeadline = this.normalizeDateYMD(document.getElementById('goalDeadline').value);

    const goalData = {
      id,
      title,
      description: document.getElementById('goalDescription').value.trim(),
      category: this._goalsCategory,
      color: this._goalsColor,
      year: parseInt(document.getElementById('goalYear').value) || new Date().getFullYear(),
      deadline: goalDeadline,
      progress,
      milestones,
      createdAt: new Date().toISOString()
    };

    const existing = this.goals.findIndex(g => g.id === id);
    if (existing !== -1) {
      this.goals[existing] = { ...this.goals[existing], ...goalData };
      this.showToast('Goal updated ✓');
    } else {
      this.goals.push(goalData);
      this.showToast('New goal created ✓');
    }

    this.persistGoalSave(goalData);
    this.closeGoalModal();
    this.renderGoals();
    this.updateHeaderBadges();
  },

  handleDeleteGoal() {
    const id = document.getElementById('goalId').value;
    if (!id) return;
    if (!confirm('Delete this goal permanently from Google Sheet?')) return;
    this.goals = this.goals.filter(g => g.id !== id);
    this.persistGoalDelete(id);
    this.closeGoalModal();
    this.showToast('Goal deleted');
    this.renderGoals();
    this.updateHeaderBadges();
  },

  toggleMilestone(goalId, milestoneIdx) {
    const goal = this.goals.find(g => g.id === goalId);
    if (!goal || !goal.milestones || !goal.milestones[milestoneIdx]) return;
    const milestone = goal.milestones[milestoneIdx];

    const taskIds = Array.isArray(milestone.taskIds) ? milestone.taskIds : (milestone.taskId ? [milestone.taskId] : []);
    if (taskIds.length > 0) {
      // If milestone is linked to tasks, toggle all linked tasks
      const allDone = taskIds.every(tid => {
        const t = this.tasks.find(task => task.ID === tid);
        return t && t.Status === 'Done';
      });
      const targetStatus = allDone ? 'To do' : 'Done';
      const now = new Date().toISOString();
      taskIds.forEach(tid => {
        const t = this.tasks.find(task => task.ID === tid);
        if (t) {
          t.Status = targetStatus;
          t.DoneAt = (targetStatus === 'Done') ? now : '';
          t.UpdatedAt = now;
          this.persistTaskUpdate(t);
        }
      });
      this.showToast(`Milestone tasks marked ${targetStatus}`);
      goal.progress = this.computeGoalProgress(goal);
      this.persistGoalSave(goal);
      this.renderAll();
      return;
    }

    // Unlinked milestone: toggle manual flag
    milestone.done = !milestone.done;
    goal.progress = this.computeGoalProgress(goal);

    this.persistGoalSave(goal);
    this.renderGoals();
  },

  renderGoals() {
    const year = new Date().getFullYear();
    const dayOfYear = (d) => {
      const start = new Date(d.getFullYear(), 0, 0);
      const diff = d - start;
      const oneDay = 1000 * 60 * 60 * 24;
      return Math.floor(diff / oneDay);
    };
    const isLeap = year => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const daysInYear = isLeap(year) ? 366 : 365;
    const todayDoy = dayOfYear(new Date());
    const yearPct = Math.round((todayDoy / daysInYear) * 100);

    // Update year bar
    const yearBarFill = document.getElementById('goalsYearBarFill');
    const yearBarPct = document.getElementById('goalsYearPctLabel');
    const heroYear = document.getElementById('goalsHeroYear');
    if (yearBarFill) yearBarFill.style.width = yearPct + '%';
    if (yearBarPct) yearBarPct.textContent = yearPct + '%';
    if (heroYear) heroYear.textContent = `${year} · Annual Vision`;

    const goals = this.goals || [];

    // Dynamic progress computation based on milestones & linked tasks
    goals.forEach(g => {
      if (g.milestones && g.milestones.length > 0) {
        g.progress = this.computeGoalProgress(g);
      }
    });

    // Apply category filter
    let filtered = this._goalsFilterCat
      ? goals.filter(g => g.category === this._goalsFilterCat)
      : [...goals];

    // Apply search filter
    const sq = (this._goalsSearchQuery || '').trim().toLowerCase();
    if (sq) {
      filtered = filtered.filter(g =>
        (g.title || '').toLowerCase().includes(sq) ||
        (g.description || '').toLowerCase().includes(sq) ||
        (g.category || '').toLowerCase().includes(sq)
      );
    }

    // Apply sort
    const sortBy = this._goalsSortOrder || 'default';
    if (sortBy === 'deadline_asc') {
      filtered.sort((a, b) => (a.deadline || '9999') < (b.deadline || '9999') ? -1 : 1);
    } else if (sortBy === 'deadline_desc') {
      filtered.sort((a, b) => (a.deadline || '') > (b.deadline || '') ? -1 : 1);
    } else if (sortBy === 'progress_desc') {
      filtered.sort((a, b) => (b.progress || 0) - (a.progress || 0));
    } else if (sortBy === 'progress_asc') {
      filtered.sort((a, b) => (a.progress || 0) - (b.progress || 0));
    } else if (sortBy === 'title_asc') {
      filtered.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    }


    // Hero stats
    const total = goals.length;
    const completed = goals.filter(g => (g.progress || 0) >= 100).length;
    const inProgress = goals.filter(g => (g.progress || 0) > 0 && (g.progress || 0) < 100).length;
    const milestonesHit = goals.reduce((acc, g) => acc + (g.milestones || []).filter(m => this.isMilestoneDone(m)).length, 0);

    const statTotal = document.getElementById('goalsStatTotal');
    const statCompleted = document.getElementById('goalsStatCompleted');
    const statInProgress = document.getElementById('goalsStatInProgress');
    const statMilestones = document.getElementById('goalsStatMilestones');
    if (statTotal) statTotal.textContent = total;
    if (statCompleted) statCompleted.textContent = completed;
    if (statInProgress) statInProgress.textContent = inProgress;
    if (statMilestones) statMilestones.textContent = milestonesHit;

    // Ring
    const ringPct = total > 0 ? Math.round((completed / total) * 100) : 0;
    const ringCircum = 2 * Math.PI * 46;
    const ringOffset = ringCircum - (ringPct / 100) * ringCircum;
    const ringFill = document.getElementById('goalsRingFill');
    const ringPctEl = document.getElementById('goalsRingPct');
    if (ringFill) ringFill.style.strokeDashoffset = ringOffset;
    if (ringPctEl) ringPctEl.textContent = ringPct + '%';

    // Grid
    const grid = document.getElementById('goalsGrid');
    if (!grid) return;
    grid.innerHTML = '';

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="goals-empty-state">
          <div class="goals-empty-icon">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <circle cx="12" cy="12" r="10"></circle>
              <circle cx="12" cy="12" r="6"></circle>
              <circle cx="12" cy="12" r="2"></circle>
            </svg>
          </div>
          <div class="goals-empty-title">No goals yet</div>
          <div class="goals-empty-desc">Set your first yearly goal to start tracking your progress. Break it down into milestones linked directly to your task pool.</div>
          <button class="btn-primary" onclick="app.openGoalModal()" style="height:40px;padding:0 20px;">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-right:6px;"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
            Create Your First Goal
          </button>
        </div>
      `;
      return;
    }

    const CAT_COLORS = {
      Health: '#D32F2F', Career: '#0071e3', Finance: '#155724',
      Learning: '#92400E', Personal: '#5F4B8B', Relationships: '#C0392B', Other: '#616161'
    };
    const CAT_BG = {
      Health: '#FFE8E6', Career: '#E8F0FE', Finance: '#D4EDDA',
      Learning: '#FEF3C7', Personal: '#F3E8FF', Relationships: '#FFEBE8', Other: '#EEEEEE'
    };

    filtered.forEach(goal => {
      const pct = Math.min(100, Math.max(0, goal.progress || 0));
      const isComplete = pct >= 100;
      const cat = goal.category || 'Other';
      const color = goal.color || '#0071e3';
      const catColor = CAT_COLORS[cat] || '#616161';
      const catBg = CAT_BG[cat] || '#EEEEEE';
      const miles = goal.milestones || [];
      const mileDone = miles.filter(m => this.isMilestoneDone(m)).length;

      const card = document.createElement('div');
      card.className = `goal-card${isComplete ? ' goal-completed' : ''}`;

      let deadlineHtml = '';
      const cleanDeadline = this.normalizeDateYMD(goal.deadline);
      if (cleanDeadline) {
        const [y, mo, dy] = cleanDeadline.split('-').map(Number);
        const dDate = new Date(y, mo - 1, dy);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const diffDays = Math.ceil((dDate - today) / 86400000);
        const deadlineStr = dDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        const urgencyColor = diffDays < 0 ? 'var(--status-late)' : diffDays < 30 ? '#D97706' : 'var(--text-secondary)';
        deadlineHtml = `<span class="goal-deadline-badge" style="color:${urgencyColor}">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
          ${deadlineStr}
        </span>`;
      } else {
        deadlineHtml = `<span class="goal-deadline-badge">No deadline</span>`;
      }

      // Sort milestones: incomplete first, done last
      const sortedMiles = [...miles].sort((a, b) => {
        const aDone = this.isMilestoneDone(a) ? 1 : 0;
        const bDone = this.isMilestoneDone(b) ? 1 : 0;
        return aDone - bDone;
      });
      const displayMiles = sortedMiles.slice(0, 4);

      const milestonesHtml = miles.length > 0 ? `
        <div class="goal-milestones">
          ${displayMiles.map((m) => {
        const origIdx = miles.indexOf(m);
        const isDone = this.isMilestoneDone(m);
        const taskIds = Array.isArray(m.taskIds) ? m.taskIds : (m.taskId ? [m.taskId] : []);
        const linkedTasks = taskIds.map(tid => this.tasks.find(t => t.ID === tid)).filter(Boolean);
        const cleanMDeadline = this.normalizeDateYMD(m.deadline);
        const mDeadlineStr = cleanMDeadline ? ` · <span style="font-size:9px;color:${isDone ? 'var(--text-tertiary)' : 'var(--text-secondary)'};margin-left:2px;">${cleanMDeadline}</span>` : '';
        return `
            <div class="goal-milestone-item ${isDone ? 'is-done' : ''}" style="cursor:default;">
              <div class="goal-milestone-check ${isDone ? 'checked' : ''}" style="cursor:default;" title="Open Goal to update milestone status">
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3">
                  <polyline points="20 6 9 17 4 12"></polyline>
                </svg>
              </div>
              <div class="goal-milestone-body">
                <span class="goal-milestone-text ${isDone ? 'done-text' : ''}">${escapeHtml(m.text || (linkedTasks[0] ? linkedTasks[0].Title : ''))}${mDeadlineStr}</span>
                ${linkedTasks.length > 0 ? `
                  <div class="goal-milestone-tasks-wrap" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:3px;">
                    ${linkedTasks.map(task => {
          const taskStatusClass = `status-${String(task.Status).toLowerCase()}`;
          return `
                        <span class="goal-milestone-task-tag ${taskStatusClass}" onclick="event.stopPropagation(); app.openEditModal('${task.ID}')" title="Linked Task: ${escapeHtml(task.Title)} (${task.Status})">
                          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
                          <span>${escapeHtml(task.Title)}</span>
                          <span class="milestone-task-status-badge">${task.Status}</span>
                        </span>
                      `;
        }).join('')}
                  </div>
                ` : ''}
              </div>
            </div>
          `;
      }).join('')}
          ${miles.length > 4 ? `<div style="font-size:11px;color:var(--text-tertiary);padding:4px 8px;">+${miles.length - 4} more milestones</div>` : ''}
        </div>
      ` : '';


      card.innerHTML = `
        <div class="goal-card-accent" style="background:${color};"></div>
        <div class="goal-card-top">
          <span class="goal-cat-pill" style="background:${catBg};color:${catColor};">${cat}</span>
          ${isComplete ? '<span class="goal-completion-badge">🏆 Completed!</span>' : ''}
        </div>
        <div>
          <div class="goal-title">${escapeHtml(goal.title)}</div>
          ${goal.description ? `<div class="goal-desc" style="margin-top:6px;">${escapeHtml(goal.description)}</div>` : ''}
        </div>
        <div class="goal-progress-wrap">
          <div class="goal-progress-header">
            <span style="color:var(--text-secondary);font-weight:600;">
              ${miles.length > 0 ? `${mileDone}/${miles.length} milestones` : 'Progress'}
            </span>
            <span class="goal-progress-pct" style="color:${color};">${pct}%</span>
          </div>
          <div class="goal-progress-bar-bg">
            <div class="goal-progress-bar-fill" style="width:${pct}%;background:${color};"></div>
          </div>
        </div>
        ${milestonesHtml}
        <div class="goal-card-footer">
          ${deadlineHtml}
          <button class="goal-edit-btn" title="Edit goal" onclick="event.stopPropagation(); app.openGoalModal('${goal.id}')">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
            </svg>
          </button>
        </div>
      `;

      card.onclick = () => this.openGoalModal(goal.id);
      grid.appendChild(card);
    });
  }

  /**
   * Switch Navigation View
   */
};
