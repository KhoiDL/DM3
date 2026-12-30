import { PANTONE_PALETTE, INITIAL_SAMPLE_TASKS, getDateOffset } from '../../lib/constants.js';
import { escapeHtml, getDescPlainText, handleCleanPaste } from '../../lib/dom.js';
import { toggleChecklistInEditor, handleChecklistKeydown, indentChecklistInEditor, setRichEditorContent } from '../../lib/checklist.js';
import { insertTableInEditor, handleTableKeydown, hideTableToolbar } from '../../lib/tableEditor.js';
import { getCurrentAuthUser, openAuthModal, getUserPreferences, saveUserPreferences } from '../../services/auth.js';
import { gcalSync } from '../../services/gcalSync.js';

export const tasksMethods = {
  initDraftListeners() {
    if (this._draftListenersAttached) return;
    // taskDescription is a contenteditable div; it fires oninput inline — don't add here
    ['taskTitle', 'taskDueDate', 'taskStatus', 'taskPriority', 'taskLabel'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', () => this.saveFormDraft());
        if (el.tagName === 'SELECT') {
          el.addEventListener('change', () => this.saveFormDraft());
        }
      }
    });
    // also track recurring toggle change
    ['recurringEnabled', 'recurringCycle', 'recurringDay'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', () => this.saveFormDraft());
    });
    const taskForm = document.getElementById('taskForm');
    if (taskForm) {
      taskForm.addEventListener('input', () => this.refreshTaskEntryPreviews());
      taskForm.addEventListener('change', (e) => {
        this.refreshTaskEntryPreviews();
        const sidebarField = e.target?.closest?.('.task-modal-sidebar .entry-field.is-open');
        if (sidebarField && (e.target.tagName === 'SELECT' || e.target.type === 'date')) {
          sidebarField.classList.remove('is-open');
          this._syncTaskPillBackdrop();
        }
      });
      taskForm.addEventListener('click', (e) => {
        if (e.target?.closest?.('.task-modal-sidebar .entry-field[data-entry="label"] .tag-chip, .task-modal-sidebar .entry-field[data-entry="label"] .tag-suggestion-chip')) {
          setTimeout(() => {
            this.refreshTaskEntryPreviews();
            const labelField = document.querySelector('#taskModal .task-modal-sidebar .entry-field[data-entry="label"]');
            if (labelField) labelField.classList.remove('is-open');
            this._syncTaskPillBackdrop();
          }, 0);
        }
      });
      taskForm.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target?.matches?.('#taskAssignee, #taskLabel')) {
          e.preventDefault();
          this.refreshTaskEntryPreviews();
          e.target.closest('.entry-field')?.classList.remove('is-open');
          this._syncTaskPillBackdrop();
        }
      });
    }
    this._draftListenersAttached = true;
  },

  /* ═══════════════════════════════════════════════════════
     RECURRING TASK UI LOGIC
     ═══════════════════════════════════════════════════════ */

  initRecurringUI() {
    this._recurringCycle = 'weekly';
    this._recurringDay = 1;
  },

  handleRecurringToggle(checked) {
    const section = document.getElementById('recurringSection');
    const fields = document.getElementById('recurringFields');
    if (section) section.classList.toggle('enabled', checked);
    if (fields) fields.classList.toggle('visible', checked);
    if (checked) {
      this.renderRecurringDaySelector();
      this.updateRecurringPreview();
    }
    this.saveFormDraft();
  },

  selectCycle(cycle) {
    this._recurringCycle = cycle;
    document.getElementById('recurringCycle').value = cycle;
    // Update cycle button states
    document.querySelectorAll('.cycle-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cycle === cycle);
    });
    // Reset day to sensible default per cycle
    if (cycle === 'weekly' || cycle === 'biweekly') this._recurringDay = 1;
    else if (cycle === 'monthly' || cycle === 'quarterly') this._recurringDay = 1;
    else if (cycle === 'yearly') this._recurringDay = 1;
    else this._recurringDay = 0;
    this.renderRecurringDaySelector();
    this.updateRecurringPreview();
    this.saveFormDraft();
  },

  renderRecurringDaySelector() {
    const wrap = document.getElementById('recurringDayWrap');
    if (!wrap) return;
    const cycle = this._recurringCycle;

    if (cycle === 'daily') {
      wrap.innerHTML = '<div style="font-size:12px;color:var(--text-tertiary);">A new task will appear every day.</div>';
      return;
    }

    if (cycle === 'weekly' || cycle === 'biweekly') {
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const selected = this._recurringDay;
      wrap.innerHTML = `
        <div class="form-label" style="margin-bottom:6px;">On which day?</div>
        <div class="dow-buttons" id="dowBtns">
          ${days.map((d, i) => `
            <button type="button" class="dow-btn ${i === selected ? 'active' : ''}" data-dow="${i}"
              onclick="app.selectDow(${i})">${d}</button>
          `).join('')}
        </div>
      `;
      return;
    }

    if (cycle === 'monthly' || cycle === 'quarterly') {
      const selected = this._recurringDay || 1;
      wrap.innerHTML = `
        <div class="form-label" style="margin-bottom:6px;">Day of month (1–28)</div>
        <input type="number" min="1" max="28" value="${selected}" id="recurringDayOfMonth"
          class="form-input" style="max-width:120px;"
          oninput="app.setRecurringDay(parseInt(this.value)||1)">
      `;
      return;
    }

    if (cycle === 'yearly') {
      // Show month + day selector
      const selDay = this._recurringDay || 1;
      // Calculate month and day from day-of-year
      const d = new Date(new Date().getFullYear(), 0, selDay);
      const selMonth = d.getMonth();
      const selDom = d.getDate();
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      wrap.innerHTML = `
        <div class="form-label" style="margin-bottom:6px;">Every year on</div>
        <div style="display:flex;gap:8px;align-items:center;">
          <select class="form-select" id="yearlyMonth" onchange="app.updateYearlyDay()" style="max-width:110px;">
            ${months.map((m, i) => `<option value="${i}" ${i === selMonth ? 'selected' : ''}>${m}</option>`).join('')}
          </select>
          <input type="number" min="1" max="31" id="yearlyDom" value="${selDom}" class="form-input" style="max-width:80px;"
            oninput="app.updateYearlyDay()">
        </div>
      `;
      return;
    }
  },

  selectDow(dow) {
    this._recurringDay = dow;
    document.querySelectorAll('.dow-btn').forEach(btn => {
      btn.classList.toggle('active', parseInt(btn.dataset.dow) === dow);
    });
    this.updateRecurringPreview();
    this.saveFormDraft();
  },

  setRecurringDay(day) {
    this._recurringDay = day;
    this.updateRecurringPreview();
    this.saveFormDraft();
  },

  updateYearlyDay() {
    const monthEl = document.getElementById('yearlyMonth');
    const domEl = document.getElementById('yearlyDom');
    if (!monthEl || !domEl) return;
    const month = parseInt(monthEl.value);
    const dom = parseInt(domEl.value) || 1;
    // Convert to day-of-year
    const d = new Date(new Date().getFullYear(), month, dom);
    const start = new Date(new Date().getFullYear(), 0, 0);
    const dayOfYear = Math.floor((d - start) / (1000 * 60 * 60 * 24));
    this._recurringDay = dayOfYear;
    this.updateRecurringPreview();
    this.saveFormDraft();
  },

  updateRecurringPreview() {
    const previewEl = document.getElementById('recurringPreviewText');
    if (!previewEl) return;
    const cycle = this._recurringCycle;
    const day = this._recurringDay;
    const next = this._getNextRecurringDateJS(cycle, day);
    if (!next) { previewEl.textContent = 'Next occurrence: —'; return; }
    const dateStr = next.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    previewEl.textContent = `Next: ${dateStr}`;
  },

  _getNextRecurringDateJS(cycle, day) {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    if (cycle === 'daily') {
      const n = new Date(now); n.setDate(n.getDate() + 1); return n;
    }
    if (cycle === 'weekly' || cycle === 'biweekly') {
      const targetDOW = day % 7;
      const n = new Date(now); n.setDate(n.getDate() + 1);
      while (n.getDay() !== targetDOW) n.setDate(n.getDate() + 1);
      if (cycle === 'biweekly') n.setDate(n.getDate() + 7);
      return n;
    }
    if (cycle === 'monthly') {
      const dom = Math.max(1, Math.min(28, day));
      const n = new Date(now); n.setDate(1); n.setMonth(n.getMonth() + 1); n.setDate(dom);
      return n;
    }
    if (cycle === 'quarterly') {
      const dom = Math.max(1, Math.min(28, day));
      let m = now.getMonth() + 1;
      while (m % 3 !== 0) m++;
      return new Date(now.getFullYear(), m, dom);
    }
    if (cycle === 'yearly') {
      return new Date(now.getFullYear() + 1, 0, Math.max(1, Math.min(365, day)));
    }
    return null;
  },

  /**
   * Populate recurring UI from a task or draft object
   */

  populateRecurringUI(recurringEnabled, cycle, day) {
    const enabledEl = document.getElementById('recurringEnabled');
    if (enabledEl) enabledEl.checked = !!recurringEnabled;

    this._recurringCycle = cycle || 'weekly';
    this._recurringDay = parseInt(day, 10) || 1;

    // Sync cycle hidden field and buttons
    const cycleEl = document.getElementById('recurringCycle');
    if (cycleEl) cycleEl.value = this._recurringCycle;
    document.querySelectorAll('.cycle-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cycle === this._recurringCycle);
    });

    const section = document.getElementById('recurringSection');
    const fields = document.getElementById('recurringFields');
    if (section) section.classList.toggle('enabled', !!recurringEnabled);
    if (fields) fields.classList.toggle('visible', !!recurringEnabled);

    if (recurringEnabled) {
      this.renderRecurringDaySelector();
      this.updateRecurringPreview();
    }
  },

  /* ═══════════════════════════════════════════════════════
     IMAGE ATTACHMENT & DROPZONE MANAGEMENT
     ═══════════════════════════════════════════════════════ */

  initImageDropzoneAndPaste() {
    // Note: drag-drop on imgUploadZone is handled via inline ondrop/ondragenter/etc. in the HTML.
    // This function only registers the global paste listener below.

    // Global capture-phase paste listener when task modal is open
    if (!this._pasteListenerAttached) {
      const onPaste = (e) => {
        const modal = document.getElementById('taskModal');
        if (!modal || !modal.classList.contains('active')) return;

        const clipData = e.clipboardData || window.clipboardData;
        if (!clipData) return;

        // 1. Check clipData.files (e.g. copied files)
        const files = [...(clipData.files || [])].filter(f => f.type && f.type.startsWith('image/'));
        if (files.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          files.forEach(f => this.processAndAddImageFile(f));
          return;
        }

        // 2. Check clipData.items (e.g. Snipping tool, screenshots)
        const items = clipData.items || [];
        let imageFound = false;
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.type && item.type.startsWith('image/')) {
            const blob = item.getAsFile();
            if (blob) {
              imageFound = true;
              this.processAndAddImageFile(blob);
            }
          }
        }

        if (imageFound) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }

        // 3. Check HTML for <img> tags copied from web pages
        const htmlText = clipData.getData('text/html');
        if (htmlText && htmlText.includes('<img')) {
          const match = htmlText.match(/src=["'](data:image\/[^"']+)["']/i);
          if (match && match[1]) {
            e.preventDefault();
            e.stopPropagation();
            if (this.modalImages.length < 5) {
              this.modalImages.push(match[1]);
              this.renderModalImages();
              this.saveFormDraft();
              this.showToast('Image attached ✓');
            }
            return;
          }
        }

        // 4. Clean paste into Task Description & Acceptance Criteria (match app format)
        const active = document.activeElement;
        if (active && (active.id === 'taskDescription' || active.id === 'taskAcceptanceCriteria')) {
          handleCleanPaste(e, () => {
            this.saveFormDraft();
            this.refreshTaskEntryPreviews();
          });
        }
      };

      // Capture on window so focused textareas don't swallow image pastes
      window.addEventListener('paste', onPaste, true);
      this._pasteListenerAttached = true;
    }
  },

  handleImageFilesUpload(event) {
    const files = [...(event.target.files || [])].filter(f => f.type.startsWith('image/'));
    files.forEach(f => this.processAndAddImageFile(f));
    event.target.value = '';
  },

  processAndAddImageFile(file) {
    if (!file) return;
    if (this.modalImages.length >= 5) {
      this.showToast('Maximum 5 images per task reached');
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      this.compressImageDataURL(ev.target.result, 800, 0.70, (compressed) => {
        if (this.modalImages.length < 5) {
          this.modalImages.push(compressed);
          this.renderModalImages();
          this.saveFormDraft();
          this.showToast('Image attached ✓');
        }
      });
    };
    reader.readAsDataURL(file);
  },

  compressImageDataURL(dataURL, maxDim, quality, callback) {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) { height = Math.round(height * maxDim / width); width = maxDim; }
        else { width = Math.round(width * maxDim / height); height = maxDim; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      callback(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => {
      callback(dataURL);
    };
    img.src = dataURL;
  },

  renderModalImages() {
    const container = document.getElementById('modalImagesGrid');
    const countBadge = document.getElementById('modalImgCountBadge');
    const attachLabel = document.getElementById('imgAttachLabel');
    if (!container) return;
    container.innerHTML = '';

    // Update the compact attach button badge
    const n = this.modalImages.length;
    if (countBadge) {
      if (n > 0) {
        countBadge.textContent = n;
        countBadge.style.display = 'inline-block';
      } else {
        countBadge.style.display = 'none';
      }
    }
    if (attachLabel) {
      attachLabel.textContent = n >= 5 ? '5 / 5' : 'Add image';
    }

    this.modalImages.forEach((src, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'modal-img-thumb-wrap';
      // Drive URLs: append =s400 for a direct thumbnail (no sign-in needed)
      const displaySrc = src.includes('lh3.googleusercontent.com') ? src + '=s400' : src;
      const lightboxSrc = src.includes('lh3.googleusercontent.com') ? src + '=s1600' : src;
      wrap.innerHTML = `
        <img src="${displaySrc}" class="modal-img-thumb" alt="Attachment ${idx + 1}" onclick="app.openLightbox('${lightboxSrc}')"
          onerror="this.src='data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'100\' height=\'80\'><rect width=\'100%\' height=\'100%\' fill=\'%23f0f0f5\'/><text x=\'50%\' y=\'50%\' dominant-baseline=\'middle\' text-anchor=\'middle\' fill=\'%2386868B\' font-size=\'11\'>Loading...</text></svg>'">
        <button type="button" class="modal-img-delete-btn" title="Remove image" onclick="event.stopPropagation(); app.removeModalImage(${idx})">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>
      `;
      container.appendChild(wrap);
    });
  },

  removeModalImage(index) {
    this.modalImages.splice(index, 1);
    this.renderModalImages();
    this.saveFormDraft();
  },

  openLightbox(src) {
    const lb = document.getElementById('imgLightbox');
    const lbImg = document.getElementById('imgLightboxImg');
    if (lb && lbImg) {
      lbImg.src = src;
      lb.classList.add('active');
    }
  },

  buildColorSwatches() {
    const container = document.getElementById('colorSwatches');
    if (!container) return;
    container.innerHTML = '';

    PANTONE_PALETTE.forEach((color, idx) => {
      const swatch = document.createElement('div');
      swatch.className = `color-swatch ${idx === 0 ? 'selected' : ''}`;
      swatch.style.backgroundColor = color.hex;
      swatch.title = color.name;
      swatch.onclick = () => {
        document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
        swatch.classList.add('selected');
        document.getElementById('taskLabelColor').value = color.hex;
      };
      container.appendChild(swatch);
    });
  },

  /**
   * Select color swatch by hex
   */

  selectColorSwatch(hex) {
    const colorInput = document.getElementById('taskLabelColor');
    if (colorInput) colorInput.value = hex || '#0071e3';

    document.querySelectorAll('.color-swatch').forEach(s => {
      if (s.style.backgroundColor === hex || s.style.backgroundColor.toLowerCase() === hex.toLowerCase()) {
        s.classList.add('selected');
      } else {
        s.classList.remove('selected');
      }
    });
  },

  normalizeLoadedTasks(tasks) {
    if (!Array.isArray(tasks)) return [];
    return tasks.map(t => {
      if (!t.Images || !Array.isArray(t.Images)) {
        if (typeof t.Images === 'string' && t.Images.trim().startsWith('[')) {
          try { t.Images = JSON.parse(t.Images); } catch (e) { t.Images = []; }
        } else if (typeof t.Images === 'string' && (
          t.Images.trim().startsWith('data:image') ||
          t.Images.trim().startsWith('https://')
        )) {
          t.Images = [t.Images.trim()];
        } else {
          t.Images = [];
        }
      }
      // Ensure all entries are strings (filter out nulls)
      if (Array.isArray(t.Images)) {
        t.Images = t.Images.filter(s => typeof s === 'string' && s.length > 0);
      }
      // Legacy migration: extract images from description if html containing <img>
      if (t.Description && typeof t.Description === 'string' && t.Description.includes('<img')) {
        if (t.Images.length === 0) {
          t.Description.replace(/<img[^>]+src=["']([^"']+)["']/gi, (m, src) => {
            t.Images.push(src);
            return '';
          });
        }
        // Remove legacy <img> tags from description, keeping all rich HTML/formatting intact
        t.Description = t.Description.replace(/<img[^>]*>/gi, '').trim();
      }
      return t;
    });
  },

  /**
   * Fetch tasks from GAS backend or LocalStorage fallback
   */

  loadTasks() {
    if (this.isGasEnvironment) {
      google.script.run
        .withSuccessHandler(res => {
          if (res && res.success && Array.isArray(res.tasks)) {
            this.tasks = this.normalizeLoadedTasks(res.tasks);
            this.loadP2Projects();
            this.userEmail = res.userEmail || 'My Account';
            this.sheetName = res.sheetName || 'Tasks';
            this.saveLocalTasks();
          } else {
            this.tasks = this.getLocalTasks();
            this.userEmail = 'Local User';
            this.sheetName = 'LocalStorage';
          }
          this.checkAutoArchiveDoneTasks();
          this.updateUserProfileDisplay();
          this.renderAll();
        })
        .withFailureHandler(err => {
          console.warn('GAS fetch failed, falling back to local storage:', err);
          this.tasks = this.getLocalTasks();
          this.userEmail = 'Local User';
          this.sheetName = 'LocalStorage';
          this.checkAutoArchiveDoneTasks();
          this.updateUserProfileDisplay();
          this.renderAll();
        })
        .getTasks();
    } else {
      this.tasks = this.getLocalTasks();
      this.userEmail = 'Local User (Offline)';
      this.sheetName = 'LocalStorage';
      this.checkAutoArchiveDoneTasks();
      this.updateUserProfileDisplay();
      this.renderAll();
    }
  },

  /**
   * Automatically move Done tasks to Archived after 3 days
   */

  checkAutoArchiveDoneTasks() {
    const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    let changed = false;

    this.tasks.forEach(t => {
      if (t.Status === 'Done' && !t.IsArchived) {
        let doneTime = null;
        if (t.DoneAt) {
          doneTime = new Date(t.DoneAt).getTime();
        } else if (t.UpdatedAt) {
          doneTime = new Date(t.UpdatedAt).getTime();
        }
        if (doneTime && (now - doneTime) >= THREE_DAYS_MS) {
          t.IsArchived = true;
          changed = true;
          this.persistTaskArchive(t.ID);
        }
      }
    });

    if (changed) {
      this.saveLocalTasks();
    }
  },

  getLocalTasks() {
    const saved = localStorage.getItem('daily_management_tasks');
    if (saved) {
      try { return this.normalizeLoadedTasks(JSON.parse(saved)); } catch (e) { }
    }
    localStorage.setItem('daily_management_tasks', JSON.stringify(INITIAL_SAMPLE_TASKS));
    return INITIAL_SAMPLE_TASKS;
  },

  saveLocalTasks() {
    localStorage.setItem('daily_management_tasks', JSON.stringify(this.tasks));
  },

  /**
   * Active Tasks vs Archived Tasks
   */

  getActiveTasks() {
    return this.tasks.filter(t => !t.IsArchived);
  },

  getArchivedTasks() {
    return this.tasks.filter(t => !!t.IsArchived);
  },

  /**
   * Calculate Days Left badge details
   */

  updateProjectTagSuggestions() {
    const activeTasks = this.getActiveTasks();
    const labelMap = {};
    activeTasks.forEach(t => {
      if (t.Label && !labelMap[t.Label]) {
        labelMap[t.Label] = t.LabelColor || '#0071e3';
      }
    });

    // Update Datalist
    const datalist = document.getElementById('projectTagSuggestions');
    datalist.innerHTML = '';
    Object.keys(labelMap).forEach(lbl => {
      const opt = document.createElement('option');
      opt.value = lbl;
      datalist.appendChild(opt);
    });

    // Update Chips Container
    const container = document.getElementById('tagSuggestionsContainer');
    container.innerHTML = '';
    const labels = Object.keys(labelMap);

    if (labels.length > 0) {
      const labelPrefix = document.createElement('span');
      labelPrefix.style.fontSize = '11px';
      labelPrefix.style.color = 'var(--text-tertiary)';
      labelPrefix.textContent = 'Existing:';
      container.appendChild(labelPrefix);

      labels.forEach(lbl => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'tag-suggestion-chip';
        chip.innerHTML = `
          <span style="width: 7px; height: 7px; border-radius: 50%; background-color: ${labelMap[lbl]}; display: inline-block;"></span>
          <span>${escapeHtml(lbl)}</span>
        `;
        chip.onclick = () => {
          document.getElementById('taskLabel').value = lbl;
          this.selectColorSwatch(labelMap[lbl]);
          this.saveFormDraft();
          this.refreshTaskEntryPreviews();
          const labelField = document.querySelector('#taskModal .task-modal-sidebar .entry-field[data-entry="label"]');
          if (labelField) labelField.classList.remove('is-open');
        };
        container.appendChild(chip);
      });
    }
  },

  handleLabelInput(val) {
    const activeTasks = this.getActiveTasks();
    const matched = activeTasks.find(t => t.Label && t.Label.toLowerCase() === val.trim().toLowerCase());
    if (matched && matched.LabelColor) {
      this.selectColorSwatch(matched.LabelColor);
    }
  },

  toggleKanbanColumn(status) {
    let collapsed = [];
    try { collapsed = JSON.parse(localStorage.getItem('dm2_kanban_collapsed_cols') || '[]'); } catch (e) { }
    const idx = collapsed.indexOf(status);
    if (idx === -1) {
      collapsed.push(status);
    } else {
      collapsed.splice(idx, 1);
    }
    localStorage.setItem('dm2_kanban_collapsed_cols', JSON.stringify(collapsed));
    this.applyKanbanCollapsedState();
  },

  applyKanbanCollapsedState() {
    let collapsed = [];
    try { collapsed = JSON.parse(localStorage.getItem('dm2_kanban_collapsed_cols') || '[]'); } catch (e) { }
    document.querySelectorAll('.kanban-col[data-status]').forEach(col => {
      const st = col.getAttribute('data-status');
      const isCollapsed = collapsed.includes(st);
      col.classList.toggle('is-collapsed', isCollapsed);
      const btn = col.querySelector('.col-toggle-btn');
      if (btn) {
        btn.title = isCollapsed ? 'Show tasks' : 'Hide tasks';
        btn.innerHTML = isCollapsed
          ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`
          : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
      }
    });
  },

  renderKanban() {
    this.applyKanbanCollapsedState();
    const statuses = ['To do', 'Inprogress', 'Late', 'ReadytoDeploy', 'Done'];
    const containers = {
      'To do': document.getElementById('tasks-todo'),
      'Inprogress': document.getElementById('tasks-inprogress'),
      'Late': document.getElementById('tasks-late'),
      'ReadytoDeploy': document.getElementById('tasks-readytodeploy'),
      'Done': document.getElementById('tasks-done')
    };
    const counts = {
      'To do': document.getElementById('count-todo'),
      'Inprogress': document.getElementById('count-inprogress'),
      'Late': document.getElementById('count-late'),
      'ReadytoDeploy': document.getElementById('count-readytodeploy'),
      'Done': document.getElementById('count-done')
    };

    statuses.forEach(st => {
      containers[st].innerHTML = '';
      counts[st].textContent = '0';
    });

    const filtered = this.getFilteredTasks();

    statuses.forEach(st => {
      const tasksInStatus = filtered.filter(t => t.Status === st);
      counts[st].textContent = tasksInStatus.length;

      if (tasksInStatus.length === 0) {
        containers[st].innerHTML = '<div class="empty-state">No tasks in this stage</div>';
      } else {
        tasksInStatus.forEach(task => {
          containers[st].appendChild(this.createTaskCard(task, false));
        });
      }
    });
  },

  /**
   * VIEW 2: 4 QUARTERS MATRIX RENDERING
   */

  renderMatrix() {
    const quadrants = ['Q1', 'Q2', 'Q3', 'Q4'];
    const containers = {
      'Q1': document.getElementById('tasks-q1'),
      'Q2': document.getElementById('tasks-q2'),
      'Q3': document.getElementById('tasks-q3'),
      'Q4': document.getElementById('tasks-q4')
    };
    const counts = {
      'Q1': document.getElementById('count-q1'),
      'Q2': document.getElementById('count-q2'),
      'Q3': document.getElementById('count-q3'),
      'Q4': document.getElementById('count-q4')
    };

    quadrants.forEach(q => {
      containers[q].innerHTML = '';
      counts[q].textContent = '0';
    });

    const filtered = this.getFilteredTasks();

    quadrants.forEach(q => {
      const tasksInQ = filtered.filter(t => t.Priority === q);
      counts[q].textContent = tasksInQ.length;

      if (tasksInQ.length === 0) {
        containers[q].innerHTML = '<div class="empty-state">No tasks in quadrant</div>';
      } else {
        // Sort quadrant tasks so Done tasks go to the end of the list
        const sortedTasksInQ = [...tasksInQ].sort((a, b) => {
          const isADone = a.Status === 'Done';
          const isBDone = b.Status === 'Done';
          if (isADone && !isBDone) return 1;
          if (!isADone && isBDone) return -1;

          // Secondary sort by DueDate asc
          if (!a.DueDate && !b.DueDate) return 0;
          if (!a.DueDate) return 1;
          if (!b.DueDate) return -1;
          return a.DueDate.localeCompare(b.DueDate);
        });

        sortedTasksInQ.forEach(task => {
          containers[q].appendChild(this.createTaskCard(task, true));
        });
      }
    });
  },

  /**
   * VIEW 3: DYNAMIC PROJECTS RENDERING (Grouped by Label)
   * - Done tasks are placed at the end of the list
   * - Auto-scroll if > 7 tasks
   */

  renderProjects() {
    const container = document.getElementById('projects-container');
    container.innerHTML = '';

    const allTasks = this.getActiveTasks();
    const totalTasks = allTasks.length;
    const doneTasks = allTasks.filter(t => t.Status === 'Done').length;
    const inProgTasks = allTasks.filter(t => t.Status === 'Inprogress').length;
    const lateTasks = allTasks.filter(t => t.Status === 'Late' || (this.getDueCountdown(t.DueDate, t.Status).className === 'overdue')).length;

    // Update High Level Metrics
    const uniqueLabels = [...new Set(allTasks.map(t => t.Label).filter(Boolean))];
    document.getElementById('metric-total-projects').textContent = uniqueLabels.length;
    document.getElementById('metric-completion-rate').textContent = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) + '%' : '0%';
    document.getElementById('metric-in-progress').textContent = inProgTasks;
    document.getElementById('metric-late-count').textContent = lateTasks;

    const filtered = this.getFilteredTasks();
    const filteredLabels = [...new Set(filtered.map(t => t.Label).filter(Boolean))];

    if (filteredLabels.length === 0) {
      container.innerHTML = '<div class="empty-state" style="grid-column: 1/-1;">No matching projects found</div>';
      return;
    }

    filteredLabels.forEach(labelName => {
      const projectTasks = filtered.filter(t => t.Label === labelName);
      const pTotal = projectTasks.length;
      const pDone = projectTasks.filter(t => t.Status === 'Done').length;
      const pLate = projectTasks.filter(t => t.Status === 'Late').length;
      const pct = pTotal > 0 ? Math.round((pDone / pTotal) * 100) : 0;
      const labelColor = projectTasks[0]?.LabelColor || '#0071e3';

      // 1. Sort project tasks so Done tasks go to the end of the list
      const sortedProjectTasks = [...projectTasks].sort((a, b) => {
        const isADone = a.Status === 'Done';
        const isBDone = b.Status === 'Done';
        if (isADone && !isBDone) return 1;
        if (!isADone && isBDone) return -1;

        // Secondary sort by DueDate asc
        if (!a.DueDate && !b.DueDate) return 0;
        if (!a.DueDate) return 1;
        if (!b.DueDate) return -1;
        return a.DueDate.localeCompare(b.DueDate);
      });

      const card = document.createElement('div');
      card.className = 'project-card';
      card.innerHTML = `
        <div class="project-card-header">
          <span class="project-label-pill" style="background-color: ${labelColor};">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle></svg>
            ${escapeHtml(labelName)}
          </span>
          <span class="project-meta-counts">${pDone}/${pTotal} Done (${pct}%)</span>
        </div>

        <div>
          <div class="project-progress-bar-bg">
            <div class="project-progress-bar-fill" style="width: ${pct}%; background-color: ${labelColor};"></div>
          </div>
        </div>

        <div class="project-stats-row">
          <span>📋 ${pTotal - pDone} Remaining</span>
          ${pLate > 0 ? `<span style="color: var(--status-late); font-weight: 700;">⚠️ ${pLate} Late</span>` : `<span style="color: var(--status-readytodeploy);">✓ On Track</span>`}
        </div>

        <!-- Scrollable task list with Done tasks at the end -->
        <div class="project-task-list">
          ${sortedProjectTasks.map(t => {
        const countdown = this.getDueCountdown(t.DueDate, t.Status);
        const isDone = t.Status === 'Done';
        return `
              <div class="project-task-item ${isDone ? 'is-done' : ''}" onclick="app.openEditModal('${t.ID}')">
                <span style="font-size: 13px; font-weight: 500; text-decoration: ${isDone ? 'line-through' : 'none'}; color: ${isDone ? 'var(--text-tertiary)' : 'var(--text-primary)'};">${escapeHtml(t.Title)}</span>
                <span class="due-badge ${countdown.className}" style="font-size: 10px;">${countdown.text}</span>
              </div>
            `;
      }).join('')}
        </div>
      `;
      container.appendChild(card);
    });
  },

  /**
   * VIEW 4: LIST / TABLE RENDERING
   * 2. Sort by Due Date ascending (asc)
   */

  _todayQueueKey() {
    const uid = getCurrentAuthUser()?.id || 'local';
    return `dm2_today_queue_${uid}`;
  },

  _getLocalTodayYMD() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  _readRawTodayQueue() {
    const prefs = getUserPreferences();
    const remote = prefs?.todayQueue;
    if (remote && typeof remote === 'object' && Array.isArray(remote.taskIds)) {
      return { date: String(remote.date || ''), taskIds: remote.taskIds };
    }
    try {
      const raw = localStorage.getItem(this._todayQueueKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.taskIds)) {
          return { date: String(parsed.date || ''), taskIds: parsed.taskIds };
        }
      }
    } catch (e) {}
    return { date: this._getLocalTodayYMD(), taskIds: [] };
  },

  saveTodayQueue(taskIds) {
    const unique = [...new Set((taskIds || []).filter(Boolean))];
    const payload = { date: this._getLocalTodayYMD(), taskIds: unique };
    try {
      localStorage.setItem(this._todayQueueKey(), JSON.stringify(payload));
    } catch (e) {}
    saveUserPreferences({ todayQueue: payload });
    return payload;
  },

  getTodayTaskIds() {
    const today = this._getLocalTodayYMD();
    const q = this._readRawTodayQueue();
    if (q.date !== today) return [];
    return q.taskIds;
  },

  _scheduleTodayMidnightReset() {
    if (this._todayMidnightTimer) clearTimeout(this._todayMidnightTimer);
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 100);
    const delay = Math.max(1000, nextMidnight.getTime() - now.getTime());
    this._todayMidnightTimer = setTimeout(() => {
      this._todayMidnightTimer = null;
      this.reconcileTodayQueue(false);
      this.renderAll();
      this._scheduleTodayMidnightReset();
    }, delay);
    if (this._todayMidnightTimer && typeof this._todayMidnightTimer.unref === 'function') {
      this._todayMidnightTimer.unref();
    }
  },

  /**
   * - At 0:00 next day: not-done tasks automatically drop out of Today back to Pool.
   * - Any task in Today marked Done is immediately archived.
   */
  reconcileTodayQueue(silent = false) {
    this._scheduleTodayMidnightReset();
    const today = this._getLocalTodayYMD();
    const raw = this._readRawTodayQueue();
    const isNewDay = raw.date && raw.date !== today;

    // Do not wipe saved Today IDs before tasks have loaded from DB
    if (!this.tasks || this.tasks.length === 0) {
      if (isNewDay) {
        this.saveTodayQueue([]);
        return [];
      }
      return raw.taskIds;
    }

    let archivedCount = 0;
    let taskChanged = false;
    const kept = [];

    for (const id of raw.taskIds) {
      const t = (this.tasks || []).find(item => item.ID === id);
      if (!t || t.IsArchived) continue;
      if (t.Status === 'Done') {
        t.IsArchived = true;
        if (!t.DoneAt) t.DoneAt = new Date().toISOString();
        this.persistTaskArchive(t.ID);
        archivedCount++;
        taskChanged = true;
        continue;
      }
      if (!isNewDay) {
        kept.push(id);
      }
    }

    if (isNewDay || kept.length !== raw.taskIds.length || raw.date !== today) {
      this.saveTodayQueue(kept);
      if (!silent && isNewDay) {
        this.showToast('Today reset at 0:00 — unfinished tasks returned to All task');
      }
    }

    if (taskChanged) {
      this.saveLocalTasks();
      if (!silent && archivedCount > 0) {
        this.showToast(archivedCount === 1 ? 'Done task moved to Archived' : `${archivedCount} done tasks moved to Archived`);
      }
    }

    return kept;
  },

  toggleListTaskSelection(taskId, checked) {
    if (!this._selectedListTaskIds) this._selectedListTaskIds = new Set();
    if (checked) this._selectedListTaskIds.add(taskId);
    else this._selectedListTaskIds.delete(taskId);
    this.updateListBulkBar();
    const row = document.querySelector(`#table-tasks-body tr[data-task-id="${taskId}"], #today-tasks-list tr[data-task-id="${taskId}"]`);
    if (row) row.classList.toggle('is-selected', !!checked);
  },

  toggleSelectAllListPool(checked) {
    if (!this._selectedListTaskIds) this._selectedListTaskIds = new Set();
    const poolIds = this._lastVisiblePoolIds || [];
    if (checked) poolIds.forEach(id => this._selectedListTaskIds.add(id));
    else poolIds.forEach(id => this._selectedListTaskIds.delete(id));
    this.renderList();
  },

  clearListSelection() {
    if (this._selectedListTaskIds) this._selectedListTaskIds.clear();
    const selectAll = document.getElementById('listSelectAllCb');
    if (selectAll) selectAll.checked = false;
    this.renderList();
  },

  moveSelectedToToday() {
    if (!this._selectedListTaskIds || this._selectedListTaskIds.size === 0) return;
    const currentIds = this.reconcileTodayQueue(true);
    const merged = [...currentIds];
    let added = 0;

    this._selectedListTaskIds.forEach(id => {
      const task = (this.tasks || []).find(t => t.ID === id && !t.IsArchived);
      if (!task) return;
      if (task.Status === 'Done') {
        task.IsArchived = true;
        this.persistTaskArchive(task.ID);
        return;
      }
      if (!merged.includes(id)) {
        merged.push(id);
        added++;
      }
    });

    this.saveTodayQueue(merged);
    this._selectedListTaskIds.clear();
    this.renderAll();
    if (added > 0) {
      this.showToast(`Moved ${added} task${added > 1 ? 's' : ''} to Today`);
    }
  },

  moveSelectedToPool() {
    if (!this._selectedListTaskIds || this._selectedListTaskIds.size === 0) return;
    const currentIds = this.getTodayTaskIds();
    const nextIds = currentIds.filter(id => !this._selectedListTaskIds.has(id));
    const removed = currentIds.length - nextIds.length;
    if (removed > 0) {
      this.saveTodayQueue(nextIds);
      this.showToast(`Returned ${removed} task${removed > 1 ? 's' : ''} to All task`);
    }
    this._selectedListTaskIds.clear();
    this.renderAll();
  },

  removeTaskFromToday(taskId) {
    const currentIds = this.getTodayTaskIds().filter(id => id !== taskId);
    this.saveTodayQueue(currentIds);
    this.renderList();
    this.showToast('Returned task to All task');
  },

  markTodayTaskDone(taskId) {
    const task = (this.tasks || []).find(t => t.ID === taskId);
    if (!task) return;
    task.Status = 'Done';
    task.DoneAt = new Date().toISOString();
    task.IsArchived = true;
    this.persistTaskUpdate(task);
    this.persistTaskArchive(task.ID);
    this.saveTodayQueue(this.getTodayTaskIds().filter(id => id !== taskId));
    this.saveLocalTasks();
    this.renderAll();
    this.showToast('Task completed & moved to Archived');
  },

  updateListBulkBar() {
    const bar = document.getElementById('listBulkBar');
    const countEl = document.getElementById('listBulkCount');
    const btnMoveToday = document.getElementById('btnBulkMoveToday');
    const btnMovePool = document.getElementById('btnBulkMovePool');
    const selectAll = document.getElementById('listSelectAllCb');
    const selected = this._selectedListTaskIds ? [...this._selectedListTaskIds] : [];
    const poolIds = this._lastVisiblePoolIds || [];
    const todayIdSet = new Set(this.getTodayTaskIds());
    const visibleSelectedCount = poolIds.filter(id => selected.includes(id)).length;
    const hasPoolSelected = selected.some(id => !todayIdSet.has(id));
    const hasTodaySelected = selected.some(id => todayIdSet.has(id));

    if (bar) bar.style.display = selected.length > 0 ? 'inline-flex' : 'none';
    if (countEl) countEl.textContent = `${selected.length} selected`;
    if (btnMoveToday) btnMoveToday.style.display = hasPoolSelected ? 'inline-flex' : 'none';
    if (btnMovePool) btnMovePool.style.display = hasTodaySelected ? 'inline-flex' : 'none';
    if (selectAll) {
      selectAll.checked = poolIds.length > 0 && visibleSelectedCount === poolIds.length;
      selectAll.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < poolIds.length;
    }
  },

  renderList() {
    const tbody = document.getElementById('table-tasks-body');
    const todayContainer = document.getElementById('today-tasks-list');
    const todayCountEl = document.getElementById('todayCountBadge');
    const todayDateEl = document.getElementById('todayDateLabel');
    const poolCountEl = document.getElementById('poolCountBadge');
    if (!tbody) return;

    if (!this._selectedListTaskIds) this._selectedListTaskIds = new Set();

    const todayIds = this.reconcileTodayQueue(true);
    const todayIdSet = new Set(todayIds);
    const todayStr = this._getLocalTodayYMD();
    if (todayDateEl) todayDateEl.textContent = todayStr;

    const filtered = this.getFilteredTasks();

    // Sort so Done tasks go to the end of the list, with Due Date asc secondary sort
    const sortTasks = (arr) => [...arr].sort((a, b) => {
      const isADone = a.Status === 'Done';
      const isBDone = b.Status === 'Done';
      if (isADone && !isBDone) return 1;
      if (!isADone && isBDone) return -1;

      if (!a.DueDate && !b.DueDate) return 0;
      if (!a.DueDate) return 1;
      if (!b.DueDate) return -1;
      return a.DueDate.localeCompare(b.DueDate);
    });

    const buildTaskRow = (t) => {
      const countdown = this.getDueCountdown(t.DueDate, t.Status);
      const descText = t.Description ? getDescPlainText(t.Description).trim() : '';
      const imgCount = (t.Images && Array.isArray(t.Images)) ? t.Images.length : 0;
      const proj = t.ProjectId ? (this._p2Projects || []).find(p => p.ID === t.ProjectId) : null;
      const isChecked = this._selectedListTaskIds.has(t.ID);
      const tr = document.createElement('tr');
      tr.dataset.taskId = t.ID;
      if (isChecked) tr.classList.add('is-selected');
      tr.onclick = () => this.openEditModal(t.ID);
      tr.innerHTML = `
        <td class="list-cb-cell" onclick="event.stopPropagation();">
          <input type="checkbox" class="list-select-cb" ${isChecked ? 'checked' : ''}
            onchange="app.toggleListTaskSelection('${t.ID}', this.checked)">
        </td>
        <td>
          <div style="font-weight: 600; text-decoration: ${t.Status === 'Done' ? 'line-through' : 'none'}; display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
            <span>${escapeHtml(t.Title)}</span>
            <span class="label-tag label-tag-mini" style="background-color: ${t.LabelColor || '#0071e3'};">${escapeHtml(t.Label || 'General')}</span>
            ${t.Assignee && this.isAssignedToOther(t) ? `<span style="display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:99px;background:rgba(0,113,227,0.10);color:#0071e3;"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>${escapeHtml(t.Assignee)}</span>` : ''}
          </div>
          ${(descText || imgCount > 0) ? `
            <div style="font-size: 11px; color: var(--text-secondary); margin-top: 3px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              ${descText ? `<span style="max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(descText)}</span>` : ''}
              ${imgCount > 0 ? `<span class="task-card-img-pill" style="font-size: 10px; padding: 1px 6px;"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg> ${imgCount === 1 ? '1 Image' : `${imgCount} Images`}</span>` : ''}
            </div>
          ` : ''}
        </td>
        <td>
          ${proj ? `<span class="list-project-cell"><span class="list-project-dot" style="background:${proj.Color || '#0071e3'};"></span><span>${escapeHtml(proj.Name)}</span></span>` : ''}
        </td>
        <td>
          <span class="priority-badge-sm badge-${(t.Priority || 'q2').toLowerCase()}">${t.Priority || 'Q2'}</span>
        </td>
        <td>
          <span style="font-weight: 600; font-size: 12px; color: var(--status-${(t.Status || 'todo').toLowerCase()});">${t.Status || 'To do'}</span>
        </td>
        <td>${t.DueDate || '—'}</td>
        <td>
          <span class="due-badge ${countdown.className}">${countdown.text}</span>
        </td>
      `;
      return tr;
    };

    // 1. Render Today Group (respects same filters & hide-others toggle as All task)
    const todayTasks = filtered.filter(t => todayIdSet.has(t.ID));

    if (todayCountEl) todayCountEl.textContent = String(todayTasks.length);
    if (todayContainer) {
      todayContainer.innerHTML = '';
      if (todayTasks.length === 0) {
        todayContainer.innerHTML = '<tr><td colspan="7" class="today-empty">Select tasks in All task below and click <strong>Move to Today</strong>.</td></tr>';
      } else {
        const todayMy = todayTasks.filter(t => !this.isAssignedToOther(t));
        const todayOthers = todayTasks.filter(t => this.isAssignedToOther(t));

        if (todayOthers.length > 0) {
          if (todayMy.length > 0) {
            const h = document.createElement('tr');
            h.innerHTML = `<td colspan="7" style="background:var(--bg-subtle);font-size:11.5px;font-weight:700;color:var(--text-secondary);padding:8px 14px;">My Tasks (${todayMy.length})</td>`;
            todayContainer.appendChild(h);
            sortTasks(todayMy).forEach(t => todayContainer.appendChild(buildTaskRow(t)));
          }
          const groups = {};
          todayOthers.forEach(t => {
            const key = t.Assignee.trim();
            if (!groups[key]) groups[key] = [];
            groups[key].push(t);
          });
          Object.keys(groups).sort().forEach(person => {
            const h = document.createElement('tr');
            h.innerHTML = `<td colspan="7" style="background:rgba(0,113,227,0.06);font-size:11.5px;font-weight:700;color:#0071e3;padding:8px 14px;"><span style="display:inline-flex;align-items:center;gap:6px;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>${escapeHtml(person)} (${groups[person].length})</span></td>`;
            todayContainer.appendChild(h);
            sortTasks(groups[person]).forEach(t => todayContainer.appendChild(buildTaskRow(t)));
          });
        } else {
          sortTasks(todayTasks).forEach(t => todayContainer.appendChild(buildTaskRow(t)));
        }
      }
    }

    // 2. Render Task Pool (exclude tasks already in Today)
    const poolTasks = filtered.filter(t => !todayIdSet.has(t.ID));
    this._lastVisiblePoolIds = poolTasks.map(t => t.ID);
    if (poolCountEl) poolCountEl.textContent = String(poolTasks.length);

    // Prune stale selected IDs that are no longer active
    const activeAllSet = new Set(this.getActiveTasks().map(t => t.ID));
    [...this._selectedListTaskIds].forEach(id => {
      if (!activeAllSet.has(id)) this._selectedListTaskIds.delete(id);
    });

    tbody.innerHTML = '';

    if (poolTasks.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state">No matching tasks in All task</td></tr>';
      this.updateListBulkBar();
      return;
    }

    const appendTaskRow = (t) => tbody.appendChild(buildTaskRow(t));

    const myTasks = poolTasks.filter(t => !this.isAssignedToOther(t));
    const othersTasks = poolTasks.filter(t => this.isAssignedToOther(t));

    if (othersTasks.length > 0) {
      if (myTasks.length > 0) {
        const h = document.createElement('tr');
        h.innerHTML = `<td colspan="7" style="background:var(--bg-subtle);font-size:11.5px;font-weight:700;color:var(--text-secondary);padding:8px 14px;">My Tasks (${myTasks.length})</td>`;
        tbody.appendChild(h);
        sortTasks(myTasks).forEach(appendTaskRow);
      }
      const groups = {};
      othersTasks.forEach(t => {
        const key = t.Assignee.trim();
        if (!groups[key]) groups[key] = [];
        groups[key].push(t);
      });
      Object.keys(groups).sort().forEach(person => {
        const h = document.createElement('tr');
        h.innerHTML = `<td colspan="7" style="background:rgba(0,113,227,0.06);font-size:11.5px;font-weight:700;color:#0071e3;padding:8px 14px;"><span style="display:inline-flex;align-items:center;gap:6px;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>${escapeHtml(person)} (${groups[person].length})</span></td>`;
        tbody.appendChild(h);
        sortTasks(groups[person]).forEach(appendTaskRow);
      });
    } else {
      sortTasks(poolTasks).forEach(appendTaskRow);
    }

    this.updateListBulkBar();
  },

  /**
   * Create Draggable Task Card DOM
   */

  createTaskCard(task, isMatrixView = false) {
    const card = document.createElement('div');
    const priorityKey = (task.Priority || 'Q2').toLowerCase();

    let matrixClass = '';
    if (isMatrixView) {
      matrixClass = `task-card-matrix-${priorityKey}`;
    }

    card.className = `task-card ${matrixClass}`;
    card.draggable = true;
    card.id = `card-${task.ID}`;

    const countdown = this.getDueCountdown(task.DueDate, task.Status);
    const priorityClass = `badge-${priorityKey}`;

    const descText = task.Description ? getDescPlainText(task.Description).trim() : '';
    const imgCount = (task.Images && Array.isArray(task.Images)) ? task.Images.length : 0;

    let descHtml = '';
    if (descText || imgCount > 0) {
      descHtml = `
        <div class="task-card-desc">
          ${descText ? `<span>${escapeHtml(descText)}</span>` : ''}
          ${imgCount > 0 ? `<span class="task-card-img-pill"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg> ${imgCount === 1 ? '1 Image' : `${imgCount} Images`}</span>` : ''}
        </div>
      `;
    }

    card.innerHTML = `
      <div class="card-top-tags">
        <span class="label-tag" style="background-color: ${task.LabelColor || '#0071e3'};"><span>${escapeHtml(task.Label || 'General')}</span></span>
        <span class="priority-badge-sm ${priorityClass}">${task.Priority || 'Q2'}</span>
        ${task.RecurringEnabled ? `<span class="recurring-badge"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2v6m0 0l3-3m-3 3l-3-3"/><path d="M3 12a9 9 0 0 0 15.36 6.36"/><path d="M21 12a9 9 0 0 0-15.36-6.36"/></svg>${escapeHtml(task.RecurringCycle || '')}</span>` : ''}
      </div>
      <div class="task-card-title">${escapeHtml(task.Title)}</div>
      ${(() => {
        if (!task.ProjectId) return '';
        const proj = (this._p2Projects || []).find(p => p.ID === task.ProjectId);
        if (!proj) return '';
        return `<div class="task-project-dot" onclick="event.stopPropagation();app.switchView('p2projects');app.openP2Detail('${proj.ID}')" title="Open project"><span class="dot" style="background:${proj.Color};"></span><span>${escapeHtml(proj.Name)}</span></div>`;
      })()}
      ${task.Assignee && this.isAssignedToOther(task) ? `<div style="display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:600;color:#0071e3;background:rgba(0,113,227,0.10);border-radius:99px;padding:2px 8px;margin-top:4px;width:fit-content;"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>${escapeHtml(task.Assignee)}</div>` : ''}
      ${descHtml}
      <div class="card-bottom-info">
        <span class="due-badge ${countdown.className}">${countdown.text}</span>
        <select class="status-select-mini" onclick="event.stopPropagation()" onchange="app.handleQuickStatusChange('${task.ID}', this.value)">
          <option value="To do" ${task.Status === 'To do' ? 'selected' : ''}>To do</option>
          <option value="Inprogress" ${task.Status === 'Inprogress' ? 'selected' : ''}>Inprogress</option>
          <option value="Late" ${task.Status === 'Late' ? 'selected' : ''}>Late</option>
          <option value="ReadytoDeploy" ${task.Status === 'ReadytoDeploy' ? 'selected' : ''}>Monitor</option>
          <option value="Done" ${task.Status === 'Done' ? 'selected' : ''}>Done</option>
        </select>
      </div>
    `;

    // Click to edit
    card.onclick = () => this.openEditModal(task.ID);

    // HTML5 Drag Events
    card.ondragstart = (e) => {
      this.draggedTaskId = task.ID;
      card.classList.add('dragging');
      e.dataTransfer.setData('text/plain', task.ID);
      e.dataTransfer.effectAllowed = 'move';
    };

    card.ondragend = () => {
      this.draggedTaskId = null;
      card.classList.remove('dragging');
    };

    return card;
  },

  /**
   * Drag & Drop Handlers
   */

  handleDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const col = e.currentTarget;
    col.classList.add('drag-over');
  },

  handleDragLeave(e) {
    e.currentTarget.classList.remove('drag-over');
  },

  handleDropStatus(e, targetStatus) {
    e.preventDefault();
    e.currentTarget.classList.remove('drag-over');
    if (!this.draggedTaskId) return;

    const task = this.tasks.find(t => t.ID === this.draggedTaskId);
    if (task && task.Status !== targetStatus) {
      task.Status = targetStatus;
      if (targetStatus === 'Done') {
        task.DoneAt = new Date().toISOString();
      } else {
        task.DoneAt = '';
      }
      this.persistTaskUpdate(task);
      this.showToast(`Moved to "${targetStatus}"`);
      this.renderAll();
    }
  },

  handleDropPriority(e, targetPriority) {
    e.preventDefault();
    e.currentTarget.classList.remove('drag-over');
    if (!this.draggedTaskId) return;

    const task = this.tasks.find(t => t.ID === this.draggedTaskId);
    if (task && task.Priority !== targetPriority) {
      task.Priority = targetPriority;
      this.persistTaskUpdate(task);
      this.showToast(`Prioritized as ${targetPriority}`);
      this.renderAll();
    }
  },

  handleQuickStatusChange(taskId, newStatus) {
    const task = this.tasks.find(t => t.ID === taskId);
    if (task) {
      task.Status = newStatus;
      if (newStatus === 'Done') {
        task.DoneAt = new Date().toISOString();
      } else {
        task.DoneAt = '';
      }
      this.persistTaskUpdate(task);
      this.reconcileTodayQueue(false);
      this.showToast(`Status set to "${newStatus}"`);
      this.renderAll();
    }
  },

  /* ═══════════════════════════════════════════════════════════
     RICH TEXT EDITOR (RTE) METHODS
     ══════════════════════════════════════════════════════════= */

  /**
   * Execute a formatting command on the contenteditable editor.
   * Clicking toolbar buttons moves focus away, so we refocus first.
   */

  rteCmd(command, value = null) {
    return this.rteCmdOn('taskDescription', command, value);
  },

  rteCmdOn(editorId, command, value = null) {
    const editor = document.getElementById(editorId);
    if (!editor) return;
    editor.focus();
    if (command === 'indent' || command === 'outdent') {
      const handled = indentChecklistInEditor(editor, command === 'indent' ? 1 : -1);
      if (handled) {
        this.saveFormDraft();
        this.refreshTaskEntryPreviews();
        return;
      }
    }
    document.execCommand(command, false, value);
    if (editorId === 'taskDescription') this.rteUpdateToolbarState();
    this.saveFormDraft();
    this.refreshTaskEntryPreviews();
  },

  rteToggleChecklist(editorId = 'taskDescription') {
    const editor = document.getElementById(editorId);
    if (!editor) return;
    toggleChecklistInEditor(editor);
    this.saveFormDraft();
    this.refreshTaskEntryPreviews();
  },

  rteInsertTable(editorId = 'taskDescription') {
    const editor = document.getElementById(editorId);
    if (!editor) return;
    insertTableInEditor(editor, 3, 3, () => {
      this.saveFormDraft();
      this.refreshTaskEntryPreviews();
    });
  },

  /** Update active state on toolbar buttons based on current selection. */

  rteUpdateToolbarState() {
    const map = {
      'rteB': 'bold',
      'rteI': 'italic',
      'rteU': 'underline',
      'rteUL': 'insertUnorderedList',
      'rteOL': 'insertOrderedList',
    };
    Object.entries(map).forEach(([id, cmd]) => {
      const btn = document.getElementById(id);
      if (btn) btn.classList.toggle('active', document.queryCommandState(cmd));
    });
  },

  /**
   * Handle keydown inside the RTE editor:
   *  - Ctrl+B / I / U → format
   *  - Tab → indent list item; Shift+Tab → outdent
   */

  rteHandleKeydown(e, editorId = 'taskDescription') {
    const editor = document.getElementById(editorId);
    if (handleTableKeydown(e, editor, () => { this.saveFormDraft(); this.refreshTaskEntryPreviews(); })) {
      return;
    }
    if (handleChecklistKeydown(e, editor)) {
      this.saveFormDraft();
      this.refreshTaskEntryPreviews();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
      if (e.key === 'b' || e.key === 'B') { e.preventDefault(); this.rteCmdOn(editorId, 'bold'); return; }
      if (e.key === 'i' || e.key === 'I') { e.preventDefault(); this.rteCmdOn(editorId, 'italic'); return; }
      if (e.key === 'u' || e.key === 'U') { e.preventDefault(); this.rteCmdOn(editorId, 'underline'); return; }
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      this.rteCmdOn(editorId, e.shiftKey ? 'outdent' : 'indent');
    }
  },

  // ── Hyperlink prompt ────────────────────────────────────────

  rteOpenLinkPrompt() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      this._rteSavedRange = sel.getRangeAt(0).cloneRange();
    }

    const prompt = document.getElementById('rteLinkPrompt');
    const urlInput = document.getElementById('rteLinkUrl');
    const textInput = document.getElementById('rteLinkText');
    if (!prompt) return;

    // Pre-fill text from selection
    const selText = sel ? sel.toString() : '';
    textInput.value = selText;
    urlInput.value = '';

    // Position near the link button
    const btn = document.getElementById('rteLinkBtn');
    const rect = btn ? btn.getBoundingClientRect() : { left: 200, bottom: 200 };
    prompt.style.left = Math.min(rect.left, window.innerWidth - 310) + 'px';
    prompt.style.top = (rect.bottom + 6) + 'px';
    prompt.classList.add('open');
    urlInput.focus();
  },

  rteInsertLink() {
    const url = (document.getElementById('rteLinkUrl').value || '').trim();
    const text = (document.getElementById('rteLinkText').value || '').trim();
    if (!url) { this.rteCancelLink(); return; }

    const editor = document.getElementById('taskDescription');
    if (!editor) return;
    editor.focus();

    // Restore selection
    if (this._rteSavedRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(this._rteSavedRange);
    }

    const selText = window.getSelection().toString();
    const linkText = text || selText || url;

    if (selText) {
      document.execCommand('createLink', false, url);
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.textContent = linkText;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.execCommand('insertHTML', false, a.outerHTML);
    }

    this.rteCancelLink();
    this.saveFormDraft();
  },

  rteCancelLink() {
    const prompt = document.getElementById('rteLinkPrompt');
    if (prompt) prompt.classList.remove('open');
    this._rteSavedRange = null;
  },

  // ── Task link picker ────────────────────────────────────────

  rteToggleTaskPicker(e) {
    e.stopPropagation();
    const dropdown = document.getElementById('taskLinkPickerDropdown');
    if (!dropdown) return;

    const isOpen = dropdown.classList.contains('open');

    // Save current editor selection before focus leaves
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      this._rtePickerSavedRange = sel.getRangeAt(0).cloneRange();
    }

    if (isOpen) {
      dropdown.classList.remove('open');
      return;
    }

    // Position dropdown
    const btn = document.getElementById('rteTaskLinkBtn');
    const rect = btn ? btn.getBoundingClientRect() : { left: 0, bottom: 0 };
    dropdown.style.left = Math.min(rect.left, window.innerWidth - 280) + 'px';
    dropdown.style.top = (rect.bottom + 4) + 'px';

    // Populate with all tasks
    this.rteFilterTaskPicker('');
    dropdown.classList.add('open');

    // Focus search
    setTimeout(() => {
      const s = document.getElementById('taskLinkSearch');
      if (s) { s.value = ''; s.focus(); }
    }, 50);
  },

  rteFilterTaskPicker(query) {
    const list = document.getElementById('taskLinkOptionsList');
    if (!list) return;
    const q = (query || '').toLowerCase();
    const currentId = document.getElementById('taskId') ? document.getElementById('taskId').value : '';
    const candidates = this.tasks.filter(t =>
      !t.IsArchived &&
      t.ID !== currentId &&
      (!q || t.Title.toLowerCase().includes(q))
    ).slice(0, 20);

    list.innerHTML = '';
    if (candidates.length === 0) {
      list.innerHTML = '<div style="padding:10px 14px; font-size:12px; color:var(--text-tertiary);">No tasks found</div>';
      return;
    }
    candidates.forEach(t => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'task-link-option';
      btn.innerHTML = `
        <span class="tlo-label" style="background:${t.LabelColor || '#0071e3'};color:#fff;">${escapeHtml(t.Label || '')}</span>
        <span class="tlo-title">${escapeHtml(t.Title)}</span>
        <span style="font-size:10px;color:var(--text-tertiary);flex-shrink:0;">${t.Priority || ''}</span>
      `;
      btn.onclick = (e) => { e.stopPropagation(); this.rteInsertTaskLink(t); };
      list.appendChild(btn);
    });
  },

  rteInsertTaskLink(task) {
    const editor = document.getElementById('taskDescription');
    if (!editor) return;
    editor.focus();

    // Restore saved selection
    if (this._rtePickerSavedRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(this._rtePickerSavedRange);
      this._rtePickerSavedRange = null;
    }

    const chip = `<a href="#task-${task.ID}" class="task-chip" data-task-id="${task.ID}" onclick="event.preventDefault(); app.openEditModal('${task.ID}')">${escapeHtml(task.Title)}</a>&#8203;`;
    document.execCommand('insertHTML', false, chip);

    // Close picker
    const dropdown = document.getElementById('taskLinkPickerDropdown');
    if (dropdown) dropdown.classList.remove('open');

    this.saveFormDraft();
  },

  rteToggleNotePicker(e) {
    e.stopPropagation();
    const dropdown = document.getElementById('taskNoteLinkPickerDropdown');
    const other = document.getElementById('taskLinkPickerDropdown');
    if (other) other.classList.remove('open');
    if (!dropdown) return;

    const isOpen = dropdown.classList.contains('open');
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      this._rtePickerSavedRange = sel.getRangeAt(0).cloneRange();
    }
    if (isOpen) {
      dropdown.classList.remove('open');
      return;
    }

    const btn = e.currentTarget;
    const rect = btn.getBoundingClientRect();
    dropdown.style.left = Math.min(rect.left, window.innerWidth - 280) + 'px';
    dropdown.style.top = (rect.bottom + 6) + 'px';

    this.rteFilterNotePicker('');
    dropdown.classList.add('open');
    setTimeout(() => {
      const s = document.getElementById('taskNoteLinkSearch');
      if (s) { s.value = ''; s.focus(); }
    }, 50);
  },

  rteFilterNotePicker(query) {
    const list = document.getElementById('taskNoteLinkOptionsList');
    if (!list) return;
    const q = (query || '').toLowerCase();
    const candidates = (this.notes || []).filter(n =>
      !n.IsArchived && (!q || (n.Title || '').toLowerCase().includes(q))
    ).slice(0, 20);

    list.innerHTML = '';
    if (candidates.length === 0) {
      list.innerHTML = '<div style="padding:10px 14px; font-size:12px; color:var(--text-tertiary);">No notes found</div>';
      return;
    }
    candidates.forEach(n => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'task-link-option';
      btn.innerHTML = `<span class="tlo-title">${escapeHtml(n.Title || 'Untitled')}</span>`;
      btn.onclick = (ev) => { ev.stopPropagation(); this.rteInsertNoteLink(n); };
      list.appendChild(btn);
    });
  },

  rteInsertNoteLink(note) {
    const editor = document.getElementById('taskDescription');
    if (!editor) return;
    editor.focus();

    if (this._rtePickerSavedRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(this._rtePickerSavedRange);
      this._rtePickerSavedRange = null;
    }

    const chip = `<a href="#note-${note.ID}" class="note-chip" data-note-id="${note.ID}" onclick="event.preventDefault(); app.switchView('notes'); app.openNote('${note.ID}')">${escapeHtml(note.Title || 'Untitled')}</a>&#8203;`;
    document.execCommand('insertHTML', false, chip);

    const dropdown = document.getElementById('taskNoteLinkPickerDropdown');
    if (dropdown) dropdown.classList.remove('open');

    this.saveFormDraft();
  },

  /* ═══════════════════════════════════════════════════════════
     YEARLY GOALS VIEW (Backed by "Yearlygoal" Google Sheet)
     ═══════════════════════════════════════════════════════════ */

  saveFormDraft() {
    const taskId = document.getElementById('taskId') ? document.getElementById('taskId').value : '';
    const titleEl = document.getElementById('taskTitle');
    const descEl = document.getElementById('taskDescription');
    const acEl = document.getElementById('taskAcceptanceCriteria');
    const dueEl = document.getElementById('taskDueDate');
    const statusEl = document.getElementById('taskStatus');
    const priorityEl = document.getElementById('taskPriority');
    const labelEl = document.getElementById('taskLabel');
    const colorEl = document.getElementById('taskLabelColor');
    const recurringEnabledEl = document.getElementById('recurringEnabled');

    if (!titleEl) return;

    const descValue = descEl ? (descEl.innerHTML || '') : '';

    const draft = {
      taskId: taskId || '',
      title: titleEl.value,
      description: descValue,
      acceptanceCriteria: acEl ? (acEl.innerHTML || '') : '',
      dueDate: dueEl ? dueEl.value : '',
      status: statusEl ? statusEl.value : 'To do',
      priority: priorityEl ? priorityEl.value : 'Q2',
      label: labelEl ? labelEl.value : '',
      labelColor: colorEl ? colorEl.value : '#0071e3',
      images: this.modalImages || [],
      recurringEnabled: recurringEnabledEl ? recurringEnabledEl.checked : false,
      recurringCycle: this._recurringCycle || 'weekly',
      recurringDay: this._recurringDay || 1,
      ts: Date.now()
    };

    this._memoryDraft = draft;
    const str = JSON.stringify(draft);
    try { sessionStorage.setItem(this.DRAFT_KEY, str); } catch (e) { }
    try { localStorage.setItem(this.DRAFT_KEY, str); } catch (e) { }
  },

  clearFormDraft() {
    this._memoryDraft = null;
    try { sessionStorage.removeItem(this.DRAFT_KEY); } catch (e) { }
    try { localStorage.removeItem(this.DRAFT_KEY); } catch (e) { }
  },

  loadFormDraft() {
    if (this._memoryDraft) return this._memoryDraft;
    try {
      const raw = sessionStorage.getItem(this.DRAFT_KEY) || localStorage.getItem(this.DRAFT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      this._memoryDraft = parsed;
      return parsed;
    } catch (e) { return null; }
  },

  openCreateModal() {
    document.getElementById('modalTitle').textContent = 'New Task';
    document.getElementById('taskId').value = '';

    // --- Attempt to restore a saved draft ---
    const draft = this.loadFormDraft();
    // Only restore if draft was for a new task or had unsaved text
    const isNewTaskDraft = draft && !draft.taskId;
    const hasDraftContent = isNewTaskDraft && (
      (draft.title && draft.title.trim()) ||
      (draft.description && draft.description.trim()) ||
      (draft.label && draft.label.trim()) ||
      (Array.isArray(draft.images) && draft.images.length > 0)
    );

    let draftRestored = false;

    if (hasDraftContent) {
      document.getElementById('taskTitle').value = draft.title || '';
      // taskDescription is contenteditable — set innerHTML
      const dEl = document.getElementById('taskDescription');
      if (dEl) dEl.innerHTML = draft.description || '';
      document.getElementById('taskDueDate').value = draft.dueDate || getDateOffset(1);
      document.getElementById('taskStatus').value = draft.status || 'To do';
      document.getElementById('taskPriority').value = draft.priority || 'Q2';
      document.getElementById('taskLabel').value = draft.label || '';
      this.selectColorSwatch(draft.labelColor || '#0071e3');
      this.modalImages = Array.isArray(draft.images) ? [...draft.images] : [];
      this.populateRecurringUI(draft.recurringEnabled, draft.recurringCycle, draft.recurringDay);
      draftRestored = true;
    } else {
      document.getElementById('taskTitle').value = '';
      const dEl = document.getElementById('taskDescription');
      if (dEl) dEl.innerHTML = '';
      document.getElementById('taskDueDate').value = getDateOffset(1);
      document.getElementById('taskStatus').value = 'To do';
      document.getElementById('taskPriority').value = 'Q2';
      document.getElementById('taskLabel').value = '';
      this.selectColorSwatch('#0071e3');
      this.modalImages = [];
      this.populateRecurringUI(false, 'weekly', 1);
    }

    this.renderModalImages();

    // Show or hide the draft-restored badge
    const badge = document.getElementById('draftRestoredBadge');
    if (badge) badge.style.display = draftRestored ? 'inline-flex' : 'none';

    const existingLabels = [...new Set(this.getActiveTasks().map(t => t.Label).filter(Boolean))];
    if (existingLabels.length > 0) {
      document.getElementById('taskLabel').placeholder = `e.g. ${existingLabels[0]}, ${existingLabels[1] || 'New Project'}`;
    } else {
      document.getElementById('taskLabel').placeholder = 'e.g. Design System, Strategy, DevOps';
    }

    document.getElementById('btnDeleteTask').style.display = 'none';
    this.updateProjectTagSuggestions();
    if (window.gcalSync) window.gcalSync.updateTaskModalUI(null);
    // Reset project/parent/deps fields for new task
    this._populateTaskModalProjectFields(null);
    this.resetTaskModalEntries();
    document.getElementById('taskModal').classList.add('active');
    setTimeout(() => {
      const titleEl = document.getElementById('taskTitle');
      if (titleEl) {
        titleEl.focus();
        titleEl.select?.();
      }
    }, 30);
  },

  openEditModal(taskId) {
    const task = this.tasks.find(t => t.ID === taskId);
    if (!task) return;

    // Check if there is an unsaved draft specifically for this task ID that is newer than DB data
    const draft = this.loadFormDraft();
    const taskUpdatedMs = task.UpdatedAt ? new Date(task.UpdatedAt).getTime() : 0;
    const isDraftStale = !!(draft && draft.taskId === taskId && taskUpdatedMs && (draft.ts || 0) <= taskUpdatedMs);
    if (isDraftStale) {
      this.clearFormDraft();
    }
    const hasTaskDraft = !!(draft && draft.taskId === taskId && !isDraftStale);

    document.getElementById('modalTitle').textContent = 'Task Details';
    document.getElementById('taskId').value = task.ID;

    if (hasTaskDraft) {
      document.getElementById('taskTitle').value = draft.title !== undefined ? draft.title : (task.Title || '');
      const dEl = document.getElementById('taskDescription');
      if (dEl) dEl.innerHTML = (draft.description !== undefined ? draft.description : (task.Description || ''));
      document.getElementById('taskDueDate').value = draft.dueDate || task.DueDate || '';
      document.getElementById('taskStatus').value = draft.status || task.Status || 'To do';
      document.getElementById('taskPriority').value = draft.priority || task.Priority || 'Q2';
      document.getElementById('taskLabel').value = draft.label || task.Label || 'General';
      this.selectColorSwatch(draft.labelColor || task.LabelColor || '#0071e3');
      this.modalImages = Array.isArray(draft.images) ? [...draft.images] : (Array.isArray(task.Images) ? [...task.Images] : []);
      this.populateRecurringUI(
        draft.recurringEnabled !== undefined ? draft.recurringEnabled : task.RecurringEnabled,
        draft.recurringCycle || task.RecurringCycle,
        draft.recurringDay !== undefined ? draft.recurringDay : task.RecurringDay
      );
    } else {
      document.getElementById('taskTitle').value = task.Title || '';
      const dEl2 = document.getElementById('taskDescription');
      if (dEl2) dEl2.innerHTML = task.Description || '';
      document.getElementById('taskDueDate').value = task.DueDate || '';
      document.getElementById('taskStatus').value = task.Status || 'To do';
      document.getElementById('taskPriority').value = task.Priority || 'Q2';
      document.getElementById('taskLabel').value = task.Label || 'General';
      this.selectColorSwatch(task.LabelColor || '#0071e3');
      this.modalImages = Array.isArray(task.Images) ? [...task.Images] : [];
      this.populateRecurringUI(task.RecurringEnabled, task.RecurringCycle, task.RecurringDay);
    }

    const badge = document.getElementById('draftRestoredBadge');
    if (badge) badge.style.display = hasTaskDraft ? 'inline-flex' : 'none';

    document.getElementById('btnDeleteTask').style.display = 'inline-flex';
    this.renderModalImages();
    this.updateProjectTagSuggestions();
    if (window.gcalSync) window.gcalSync.updateTaskModalUI(task.ID);
    // Populate project/parent/depends fields
    this._populateTaskModalProjectFields(task);
    if (hasTaskDraft && draft.acceptanceCriteria !== undefined) {
      const acEl = document.getElementById('taskAcceptanceCriteria');
      if (acEl) setRichEditorContent(acEl, draft.acceptanceCriteria, escapeHtml);
    }
    this.resetTaskModalEntries();
    document.getElementById('taskModal').classList.add('active');
  },

  _hasTaskEntryValue(entryKey) {
    switch (entryKey) {
      case 'title':
        return !!(document.getElementById('taskTitle')?.value || '').trim();
      case 'description': {
        const plain = getDescPlainText(document.getElementById('taskDescription')?.innerHTML || '');
        const imgs = Array.isArray(this.modalImages) ? this.modalImages.length : 0;
        return !!(plain || imgs > 0);
      }
      case 'acceptance':
        return !!getDescPlainText(document.getElementById('taskAcceptanceCriteria')?.innerHTML || '');
      case 'deps':
        return Array.isArray(window._currentDepsSelection) && window._currentDepsSelection.length > 0;
      case 'recurring':
        return !!document.getElementById('recurringEnabled')?.checked;
      case 'dueDate':
        return !!(document.getElementById('taskDueDate')?.value || '').trim();
      case 'startDate':
        return !!(document.getElementById('taskStartDate')?.value || '').trim();
      case 'assignee':
        return !!(document.getElementById('taskAssignee')?.value || '').trim();
      case 'priority':
        return !!(document.getElementById('taskPriority')?.value || '').trim();
      case 'label':
        return !!(document.getElementById('taskLabel')?.value || '').trim();
      case 'project':
        return !!(document.getElementById('taskProjectId')?.value || '').trim();
      case 'parent':
        return !!(document.getElementById('taskParentId')?.value || '').trim();
      default:
        return false;
    }
  },

  toggleTaskEntry(entryKey, forceOpen = null) {
    const field = document.querySelector(`#taskModal .entry-field[data-entry="${entryKey}"]`);
    if (!field) return;
    const willOpen = forceOpen !== null ? !!forceOpen : !field.classList.contains('is-open');
    if (willOpen) {
      const isSidebarEntry = !!field.closest('.task-modal-sidebar');
      document.querySelectorAll('#taskModal .entry-field.is-open').forEach(other => {
        const otherKey = other.dataset.entry;
        if (!otherKey || otherKey === entryKey || otherKey === 'description') return;
        const otherIsSidebar = !!other.closest('.task-modal-sidebar');
        if (isSidebarEntry && otherIsSidebar) {
          other.classList.remove('is-open');
        } else if (!this._hasTaskEntryValue(otherKey)) {
          other.classList.remove('is-open');
        }
      });
    }
    field.classList.toggle('is-open', willOpen);
    this._syncTaskPillBackdrop();
    if (willOpen) {
      const candidates = [...field.querySelectorAll('.entry-box input:not([type="hidden"]):not([type="file"]), .entry-box select, .entry-box textarea, .entry-box [contenteditable="true"]')];
      const target = candidates.find(el => !el.closest('.task-link-picker-dropdown') && el.offsetParent !== null) || candidates[0];
      if (target) {
        if (typeof target.focus === 'function') target.focus();
        if (target.isContentEditable && typeof window.getSelection === 'function' && typeof document.createRange === 'function') {
          try {
            const range = document.createRange();
            range.selectNodeContents(target);
            range.collapse(false);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
          } catch (e) {}
        }
        const isPicker = target.tagName === 'SELECT' || (target.tagName === 'INPUT' && target.type === 'date');
        if (isPicker && typeof target.showPicker === 'function') {
          try { target.showPicker(); } catch (e) {}
        }
      }
    }
  },

  _syncTaskPillBackdrop() {
    const modal = document.getElementById('taskModal');
    if (!modal) return;
    const hasOpenPill = !!modal.querySelector('.task-modal-sidebar .entry-field.is-open');
    modal.classList.toggle('has-pill-open', hasOpenPill);
  },

  closeTaskPillSubModal() {
    document.querySelectorAll('#taskModal .task-modal-sidebar .entry-field.is-open').forEach(el => {
      el.classList.remove('is-open');
    });
    this._syncTaskPillBackdrop();
    this.refreshTaskEntryPreviews();
  },

  resetTaskModalEntries() {
    document.querySelectorAll('#taskModal .entry-field.is-open').forEach(el => {
      el.classList.remove('is-open');
    });
    this._syncTaskPillBackdrop();
    const descField = document.querySelector('#taskModal .entry-field[data-entry="description"]');
    if (descField) descField.classList.add('is-open');
    const menu = document.getElementById('taskStatusMenu');
    if (menu) menu.classList.remove('open');
    this.updateTaskStatusUI();
    this.refreshTaskEntryPreviews();
  },

  toggleTaskStatusMenu(e) {
    if (e) e.stopPropagation();
    const menu = document.getElementById('taskStatusMenu');
    if (!menu) return;
    menu.classList.toggle('open');
  },

  selectTaskStatus(status) {
    const sel = document.getElementById('taskStatus');
    if (sel) sel.value = status;
    const menu = document.getElementById('taskStatusMenu');
    if (menu) menu.classList.remove('open');
    this.updateTaskStatusUI();
    this.saveFormDraft();
  },

  updateTaskStatusUI() {
    const status = document.getElementById('taskStatus')?.value || 'To do';
    const metaMap = {
      'To do': { label: 'To do', color: 'var(--status-todo)' },
      'Inprogress': { label: 'Inprogress', color: 'var(--status-inprogress)' },
      'Late': { label: 'Late', color: 'var(--status-late)' },
      'ReadytoDeploy': { label: 'Monitor', color: 'var(--status-readytodeploy)' },
      'Done': { label: 'Done', color: '#15803D' },
    };
    const info = metaMap[status] || metaMap['To do'];
    const rowEl = document.querySelector('#taskModal .task-status-bar-row');
    if (rowEl) rowEl.setAttribute('data-status', status);
    const btnStrip = document.getElementById('taskStatusBtnStrip');
    if (btnStrip) btnStrip.style.background = info.color;
    const btnDot = document.getElementById('taskStatusBtnDot');
    if (btnDot) btnDot.style.background = '#fff';
    const btnText = document.getElementById('taskStatusBtnText');
    if (btnText) btnText.textContent = info.label;

    document.querySelectorAll('#taskStatusMenu .task-status-option').forEach(opt => {
      opt.classList.toggle('active', opt.dataset.status === status);
    });
  },

  refreshTaskEntryPreviews() {
    const setPreview = (id, text, emptyFallback) => {
      const el = document.getElementById(id);
      if (!el) return;
      const clean = (text || '').trim();
      el.textContent = clean || emptyFallback;
      el.classList.toggle('is-empty', !clean);
    };

    const title = document.getElementById('taskTitle')?.value || '';
    setPreview('preview-taskTitle', title, 'Untitled task');

    const descHtml = document.getElementById('taskDescription')?.innerHTML || '';
    const descPlain = getDescPlainText(descHtml);
    const imgCount = Array.isArray(this.modalImages) ? this.modalImages.length : 0;
    const descPreview = descPlain || (imgCount > 0 ? `${imgCount} image${imgCount > 1 ? 's' : ''} attached` : '');
    setPreview('preview-taskDescription', descPreview, 'Add description...');

    setPreview('preview-taskDueDate', document.getElementById('taskDueDate')?.value || '', 'Due date');
    setPreview('preview-taskStartDate', document.getElementById('taskStartDate')?.value || '', 'Start date');
    setPreview('preview-taskAssignee', document.getElementById('taskAssignee')?.value || '', 'Assignee');

    const prio = document.getElementById('taskPriority')?.value || 'Q2';
    setPreview('preview-taskPriority', prio, 'Priority');

    const lbl = document.getElementById('taskLabel')?.value || '';
    setPreview('preview-taskLabel', lbl, 'Label');

    const projSel = document.getElementById('taskProjectId');
    const projText = (projSel && projSel.value) ? (projSel.options[projSel.selectedIndex]?.textContent || '') : '';
    setPreview('preview-taskProjectId', projText, 'Project');

    const parentSel = document.getElementById('taskParentId');
    const parentText = (parentSel && parentSel.value) ? (parentSel.options[parentSel.selectedIndex]?.textContent || '') : '';
    setPreview('preview-taskParentId', parentText, 'Sub task of');

    const ac = getDescPlainText(document.getElementById('taskAcceptanceCriteria')?.innerHTML || '');
    setPreview('preview-taskAcceptanceCriteria', ac, 'Add criteria...');

    const depsCount = Array.isArray(window._currentDepsSelection) ? window._currentDepsSelection.length : 0;
    setPreview('preview-taskDeps', depsCount > 0 ? `${depsCount} task${depsCount > 1 ? 's' : ''}` : '', 'Depend on');

    const recEnabled = !!document.getElementById('recurringEnabled')?.checked;
    const recCycle = document.getElementById('recurringCycle')?.value || 'weekly';
    setPreview('preview-taskRecurring', recEnabled ? (recCycle.charAt(0).toUpperCase() + recCycle.slice(1)) : '', 'Off');
  },

  closeModal(clearDraft = false) {
    const taskId = document.getElementById('taskId')?.value || '';
    if (!clearDraft) {
      // Only auto-save drafts on close for unsaved new tasks; existing tasks
      // save drafts on actual input events so closing without edits never caches stale DB data.
      if (!taskId) this.saveFormDraft();
    } else {
      this.clearFormDraft();
    }
    hideTableToolbar();
    document.getElementById('taskModal').classList.remove('active');
    // Hide the draft badge
    const badge = document.getElementById('draftRestoredBadge');
    if (badge) badge.style.display = 'none';
  },

  handleModalBackdropClick(e) {
    const modal = document.getElementById('taskModal');
    if (e.target === modal && this._taskModalPointerDownOnBackdrop) {
      this._taskModalPointerDownOnBackdrop = false;
      this.closeModal(false);
    }
  },

  _collectTaskFormData(id, existing, isArchived = false) {
    const status = document.getElementById('taskStatus').value;
    let doneAt = '';
    if (status === 'Done') {
      doneAt = (existing && existing.DoneAt) ? existing.DoneAt : new Date().toISOString();
    }
    const recurringEnabledEl = document.getElementById('recurringEnabled');
    const recurringEnabled = recurringEnabledEl ? recurringEnabledEl.checked : false;
    const rawTitle = document.getElementById('taskTitle').value.trim();

    return {
      ID: id || 'task_' + Math.random().toString(36).substr(2, 9),
      Title: rawTitle || (existing ? existing.Title : '') || 'Untitled Task',
      // taskDescription is contenteditable — read innerHTML (stores rich HTML)
      Description: (document.getElementById('taskDescription').innerHTML || '').trim(),
      DueDate: document.getElementById('taskDueDate').value,
      Status: status,
      Priority: document.getElementById('taskPriority').value,
      Label: document.getElementById('taskLabel').value.trim() || 'General',
      LabelColor: document.getElementById('taskLabelColor').value || '#0071e3',
      IsArchived: isArchived,
      DoneAt: doneAt,
      Images: this.modalImages || [],
      RecurringEnabled: recurringEnabled,
      RecurringCycle: recurringEnabled ? (this._recurringCycle || 'weekly') : '',
      RecurringDay: recurringEnabled ? (this._recurringDay || 1) : '',
      RecurringLastCreated: existing ? (existing.RecurringLastCreated || '') : '',
      ProjectId: (document.getElementById('taskProjectId')?.value) || (existing ? existing.ProjectId : null) || null,
      ParentTaskId: (document.getElementById('taskParentId')?.value) || null,
      DependsOn: (window._currentDepsSelection || (existing ? existing.DependsOn : null)) || [],
      Assignee: (document.getElementById('taskAssignee')?.value || '').trim(),
      SortOrder: existing ? (existing.SortOrder ?? null) : null,
      StartDate: document.getElementById('taskStartDate')?.value || '',
      AcceptanceCriteria: (document.getElementById('taskAcceptanceCriteria')?.innerHTML || '').trim(),
      IsMilestone: existing ? !!existing.IsMilestone : false,
      BaselineStart: existing ? (existing.BaselineStart || '') : '',
      BaselineDue: existing ? (existing.BaselineDue || '') : ''
    };
  },

  handleSaveTask(e) {
    e.preventDefault();
    if (typeof getCurrentAuthUser() !== 'undefined' && !getCurrentAuthUser()) {
      this.showToast('Please sign in to save tasks', 'warning');
      if (typeof openAuthModal === 'function') openAuthModal();
      return;
    }
    const titleInput = document.getElementById('taskTitle');
    if (titleInput && !titleInput.value.trim()) {
      titleInput.focus();
      this.showToast('Please enter a Task Name', 'warning');
      return;
    }
    if (!this.validateTaskDates()) {
      this.toggleTaskEntry('startDate', true);
      this.showToast('Start date cannot be after Due date', 'warning');
      return;
    }
    const id = document.getElementById('taskId').value;
    const existing = id ? this.tasks.find(t => t.ID === id) : null;
    const taskData = this._collectTaskFormData(id, existing, false);

    const shouldSyncGcal = !!(document.getElementById('taskSyncGcal')?.checked);

    if (id) {
      const index = this.tasks.findIndex(t => t.ID === id);
      if (index !== -1) {
        this.tasks[index] = { ...this.tasks[index], ...taskData };
        this.persistTaskUpdate(this.tasks[index]);
        this.showToast('Task updated');
      }
    } else {
      taskData.CreatedAt = new Date().toISOString();
      this.tasks.unshift(taskData);
      this.persistTaskCreate(taskData);
      this.showToast('New task created');
    }

    if (shouldSyncGcal && taskData.Status !== 'Done' && window.gcalSync && window.gcalSync.isConnected()) {
      window.gcalSync.syncTaskToCalendar(taskData, { interactive: true });
    }

    this.reconcileTodayQueue(false);
    this.closeModal(true); // clear draft after successful save
    this.renderAll();
  },

  /**
   * ARCHIVE (SOFT-DELETE) TASK
   */

  handleArchiveTask() {
    const id = document.getElementById('taskId').value;
    if (!id) return;

    const index = this.tasks.findIndex(t => t.ID === id);
    if (index !== -1) {
      const updated = this._collectTaskFormData(id, this.tasks[index], true);
      this.tasks[index] = { ...this.tasks[index], ...updated, IsArchived: true };
      this.persistTaskUpdate(this.tasks[index]);
      this.showToast('Saved & moved to Archive');
      this.closeModal(true);
      this.renderAll();
    }
  },

  /**
   * ARCHIVED TASKS MODAL & ACTIONS
   */

  openArchiveModal() {
    const container = document.getElementById('archivedListContainer');
    const archivedTasks = this.getArchivedTasks();
    container.innerHTML = '';

    if (archivedTasks.length === 0) {
      container.innerHTML = '<div class="empty-state">No archived tasks</div>';
      document.getElementById('btnRestoreAll').style.display = 'none';
    } else {
      document.getElementById('btnRestoreAll').style.display = 'inline-flex';
      archivedTasks.forEach(task => {
        const item = document.createElement('div');
        item.className = 'archived-item';
        item.innerHTML = `
          <div class="archived-item-info">
            <div style="font-weight: 600; font-size: 13.5px; color: var(--text-primary);">${escapeHtml(task.Title)}</div>
            <div style="display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--text-secondary);">
              <span class="label-tag" style="background-color: ${task.LabelColor || '#0071e3'}; font-size: 10px; padding: 1px 6px;">${escapeHtml(task.Label || 'General')}</span>
              <span>Priority: ${task.Priority || 'Q2'}</span>
              <span>Due: ${task.DueDate || '—'}</span>
              ${task.Status === 'Done' ? '<span style="color: var(--status-readytodeploy); font-weight:600;">(Completed)</span>' : ''}
            </div>
          </div>
          <div class="archived-actions">
            <button type="button" class="btn-restore" onclick="app.handleRestoreSingle('${task.ID}')">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path></svg>
              Restore
            </button>
            <button type="button" class="btn-delete-perm" title="Delete permanently" onclick="app.handleDeletePermanent('${task.ID}')">
              Delete Forever
            </button>
          </div>
        `;
        container.appendChild(item);
      });
    }

    document.getElementById('archiveModal').classList.add('active');
  },

  closeArchiveModal() {
    document.getElementById('archiveModal').classList.remove('active');
  },

  handleArchiveModalBackdropClick(e) {
    if (e.target === document.getElementById('archiveModal')) {
      this.closeArchiveModal();
    }
  },

  handleRestoreSingle(taskId) {
    const task = this.tasks.find(t => t.ID === taskId);
    if (task) {
      task.IsArchived = false;
      this.persistTaskRestore(taskId);
      this.showToast(`Restored "${task.Title}"`);
      this.openArchiveModal();
      this.renderAll();
    }
  },

  handleRestoreAllArchived() {
    const archived = this.getArchivedTasks();
    if (archived.length === 0) return;

    archived.forEach(t => {
      t.IsArchived = false;
      this.persistTaskRestore(t.ID);
    });

    this.showToast('All tasks restored');
    this.closeArchiveModal();
    this.renderAll();
  },

  handleDeletePermanent(taskId) {
    if (confirm('Permanently delete this task? This action cannot be undone.')) {
      this.tasks = this.tasks.filter(t => t.ID !== taskId);
      this.persistTaskDelete(taskId);
      this.showToast('Task permanently deleted');
      this.openArchiveModal();
      this.renderAll();
    }
  },

  /**
   * PROFILE MODAL HANDLERS
   */

  persistTaskCreate(task) {
    this.saveLocalTasks();
    if (this.isGasEnvironment) {
      google.script.run
        .withSuccessHandler(res => {
          if (res && res.success && res.task && Array.isArray(res.task.Images)) {
            // Replace the local task's images with Drive URLs returned by GAS
            const idx = this.tasks.findIndex(t => t.ID === res.task.ID);
            if (idx !== -1) {
              this.tasks[idx].Images = res.task.Images;
              this.saveLocalTasks();
              this.renderAll();
            }
          }
        })
        .withFailureHandler(err => { console.error('GAS save failed:', err); if (this.showToast) this.showToast('Save failed: ' + (err.message || err), 'error'); })
        .saveTask(task);
    }
  },

  persistTaskUpdate(task) {
    this.saveLocalTasks();
    if (task && (task.Status === 'Done' || task.IsArchived) && window.gcalSync && window.gcalSync.isConnected()) {
      window.gcalSync.deleteTaskFromCalendar(task.ID, { interactive: true });
    }
    if (this.isGasEnvironment) {
      google.script.run
        .withSuccessHandler(res => {
          if (res && res.success && res.task && Array.isArray(res.task.Images)) {
            // Replace the local task's images with Drive URLs returned by GAS
            const idx = this.tasks.findIndex(t => t.ID === res.task.ID);
            if (idx !== -1) {
              this.tasks[idx].Images = res.task.Images;
              this.saveLocalTasks();
              this.renderAll();
            }
          }
        })
        .withFailureHandler(err => { console.error('GAS update failed:', err); if (this.showToast) this.showToast('Update failed: ' + (err.message || err), 'error'); })
        .updateTask(task);
    }
  },

  persistTaskArchive(taskId) {
    this.saveLocalTasks();
    if (window.gcalSync && window.gcalSync.isConnected()) {
      window.gcalSync.deleteTaskFromCalendar(taskId, { interactive: true });
    }
    if (this.isGasEnvironment) {
      google.script.run
        .withFailureHandler(err => { console.error('GAS archive failed:', err); if (this.showToast) this.showToast('Archive failed: ' + (err.message || err), 'error'); })
        .archiveTask(taskId);
    }
  },

  persistTaskRestore(taskId) {
    this.saveLocalTasks();
    if (this.isGasEnvironment) {
      google.script.run
        .withFailureHandler(err => { console.error('GAS restore failed:', err); if (this.showToast) this.showToast('Restore failed: ' + (err.message || err), 'error'); })
        .restoreTask(taskId);
    }
  },

  persistTaskDelete(taskId) {
    this.saveLocalTasks();
    if (window.gcalSync && window.gcalSync.isConnected()) {
      window.gcalSync.deleteTaskFromCalendar(taskId, { interactive: true });
    }
    if (this.isGasEnvironment) {
      google.script.run
        .withFailureHandler(err => { console.error('GAS delete failed:', err); if (this.showToast) this.showToast('Delete failed: ' + (err.message || err), 'error'); })
        .deleteTask(taskId);
    }
  }

  /* ═══════════════════════════════════════════════════════════
     NOTES VIEW (Apple Notes split layout)
     ═══════════════════════════════════════════════════════════ */
};
