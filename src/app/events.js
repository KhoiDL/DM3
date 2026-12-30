import { showTableToolbar, hideTableToolbar, handleTableCopy } from '../lib/tableEditor.js';
import { initLinkPillHover } from '../lib/linkEnhancer.js';
import { initCommandPalette, closeCommandPalette } from '../lib/commandPalette.js';

/**
 * Registers global keyboard shortcuts, outside-click dropdown closures,
 * rich-text internal link navigation, and unload flush handlers.
 */
export function registerGlobalEvents(app) {
  initLinkPillHover(app);
  initCommandPalette(app);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'n' || e.key === 'N') && app && app.currentView === 'notes') {
      e.preventDefault();
      app.createNote();
      return;
    }

    if (e.key === 'Escape') {
      closeCommandPalette();
      const picker = document.getElementById('taskLinkPickerDropdown');
      const prompt = document.getElementById('rteLinkPrompt');
      const notePrompt = document.getElementById('noteLinkPrompt');
      const noteTaskPicker = document.getElementById('noteTaskPickerDropdown');
      const noteNotePicker = document.getElementById('noteNotePickerDropdown');
      const noteColorMenu = document.getElementById('noteColorMenu');
      const noteFolderMenu = document.getElementById('noteFolderMenu');
      if (noteFolderMenu && noteFolderMenu.classList.contains('open')) { if (app && app.closeNoteFolderMenu) app.closeNoteFolderMenu(); return; }
      const tableToolbar = document.getElementById('dmTableToolbar');
      if (tableToolbar && tableToolbar.classList.contains('open')) { hideTableToolbar(); return; }
      if (picker && picker.classList.contains('open')) { picker.classList.remove('open'); return; }
      if (prompt && prompt.classList.contains('open')) { if (app && app.rteCancelLink) app.rteCancelLink(); return; }
      if (notePrompt && notePrompt.classList.contains('open')) { if (app && app.noteCancelLink) app.noteCancelLink(); return; }
      if (noteTaskPicker && noteTaskPicker.classList.contains('open')) { noteTaskPicker.classList.remove('open'); return; }
      if (noteNotePicker && noteNotePicker.classList.contains('open')) { noteNotePicker.classList.remove('open'); return; }
      if (noteColorMenu && noteColorMenu.classList.contains('open')) { noteColorMenu.classList.remove('open'); return; }

      const statusMenu = document.getElementById('taskStatusMenu');
      if (statusMenu && statusMenu.classList.contains('open')) { statusMenu.classList.remove('open'); return; }

      const taskModal = document.getElementById('taskModal');
      if (taskModal && taskModal.classList.contains('active')) {
        if (app && app.closeModal) {
          app.closeModal(false);
        } else {
          taskModal.classList.remove('active');
        }
      }

      ['archiveModal', 'profileModal', 'goalModal'].forEach((id) => {
        const modal = document.getElementById(id);
        if (modal && modal.classList.contains('active')) {
          modal.classList.remove('active');
        }
      });
    }
  });

  // Track where pointer pressed so dragging text out of Task modal doesn't trigger backdrop close
  document.addEventListener('pointerdown', (e) => {
    const taskModal = document.getElementById('taskModal');
    if (taskModal && app) {
      app._taskModalPointerDownOnBackdrop = (e.target === taskModal);
    }
  }, true);

  document.addEventListener('click', (e) => {
    const statusMenu = document.getElementById('taskStatusMenu');
    const statusWrap = document.getElementById('taskStatusDropdownWrap');
    if (statusMenu && statusMenu.classList.contains('open') && statusWrap && !statusWrap.contains(e.target)) {
      statusMenu.classList.remove('open');
    }

    // Auto-close open right-column task entry pills when clicking outside them
    const openPills = document.querySelectorAll('#taskModal .task-modal-sidebar .entry-field.is-open');
    if (openPills.length > 0) {
      let closedAny = false;
      openPills.forEach((field) => {
        if (!field.contains(e.target)) {
          field.classList.remove('is-open');
          closedAny = true;
        }
      });
      if (closedAny && app) {
        if (app._syncTaskPillBackdrop) app._syncTaskPillBackdrop();
        if (app.refreshTaskEntryPreviews) app.refreshTaskEntryPreviews();
      }
    }

    const taskNoteDd = document.getElementById('taskNoteLinkPickerDropdown');
    if (taskNoteDd && taskNoteDd.classList.contains('open') && !e.target.closest('#noteLinkPickerWrap')) {
      taskNoteDd.classList.remove('open');
    }

    const mPicker = document.getElementById('milestoneTaskPicker');
    if (mPicker && mPicker.style.display !== 'none' && !mPicker.contains(e.target) && !e.target.closest('.btn-milestone-link-task')) {
      mPicker.style.display = 'none';
    }

    const picker = document.getElementById('taskLinkPickerDropdown');
    const pickerWrap = document.getElementById('taskLinkPickerWrap');
    const prompt = document.getElementById('rteLinkPrompt');
    const linkBtn = document.getElementById('rteLinkBtn');
    if (picker && picker.classList.contains('open') && pickerWrap && !pickerWrap.contains(e.target)) {
      picker.classList.remove('open');
    }
    if (prompt && prompt.classList.contains('open') && linkBtn && !linkBtn.contains(e.target) && !prompt.contains(e.target)) {
      if (app && app.rteCancelLink) app.rteCancelLink();
    }

    const noteTaskPicker = document.getElementById('noteTaskPickerDropdown');
    const noteNotePicker = document.getElementById('noteNotePickerDropdown');
    const notePrompt = document.getElementById('noteLinkPrompt');
    if (noteTaskPicker && noteTaskPicker.classList.contains('open') && !noteTaskPicker.contains(e.target)) {
      noteTaskPicker.classList.remove('open');
    }
    if (noteNotePicker && noteNotePicker.classList.contains('open') && !noteNotePicker.contains(e.target)) {
      noteNotePicker.classList.remove('open');
    }
    const noteColorMenu = document.getElementById('noteColorMenu');
    const noteColorBtn = document.getElementById('noteColorBtn');
    const noteFolderMenu = document.getElementById('noteFolderMenu');
    if (noteFolderMenu && noteFolderMenu.classList.contains('open') && !noteFolderMenu.contains(e.target) && !e.target.closest('.notes-folder-more-btn')) {
      if (app && app.closeNoteFolderMenu) app.closeNoteFolderMenu();
    }
    if (noteColorMenu && noteColorMenu.classList.contains('open') && (!noteColorBtn || !noteColorBtn.contains(e.target)) && !noteColorMenu.contains(e.target)) {
      noteColorMenu.classList.remove('open');
    }

    const noteLinkBtn = document.getElementById('noteLinkBtn');
    if (notePrompt && notePrompt.classList.contains('open') && (!noteLinkBtn || !noteLinkBtn.contains(e.target)) && !notePrompt.contains(e.target)) {
      if (app && app.noteCancelLink) app.noteCancelLink();
    }

    // Handle circular checklist toggle across Task Description, Acceptance Criteria & Notes
    const checkBox = e.target.closest('.dm-check-box');
    if (checkBox) {
      const item = checkBox.closest('.dm-check-item');
      if (item) {
        e.preventDefault();
        e.stopPropagation();
        const nextChecked = item.dataset.checked !== 'true';
        item.dataset.checked = nextChecked ? 'true' : 'false';
        checkBox.setAttribute('aria-checked', item.dataset.checked);
        if (item.closest('#noteBodyEditor') && app && app.onNoteEditorChange) {
          app.onNoteEditorChange();
        } else if (item.closest('#taskDescription, #taskAcceptanceCriteria') && app) {
          if (app.saveFormDraft) app.saveFormDraft();
          if (app.refreshTaskEntryPreviews) app.refreshTaskEntryPreviews();
        }
        return;
      }
    }

    // Handle table focus / floating table toolbar across Task & Note editors
    const tableToolbar = document.getElementById('dmTableToolbar');
    const clickedCell = e.target.closest('td, th');
    const cellEditor = clickedCell ? clickedCell.closest('#taskDescription, #taskAcceptanceCriteria, #noteBodyEditor') : null;
    if (clickedCell && cellEditor) {
      const onChange = () => {
        if (cellEditor.id === 'noteBodyEditor') {
          if (app && app.onNoteEditorChange) app.onNoteEditorChange();
        } else if (app) {
          if (app.saveFormDraft) app.saveFormDraft();
          if (app.refreshTaskEntryPreviews) app.refreshTaskEntryPreviews();
        }
      };
      showTableToolbar(clickedCell, cellEditor, onChange);
    } else if (tableToolbar && tableToolbar.classList.contains('open') && !tableToolbar.contains(e.target)) {
      hideTableToolbar();
    }

    // Handle internal task/note links inside contenteditable task description
    const editor = document.getElementById('taskDescription');
    if (editor && editor.contains(e.target)) {
      const anchor = e.target.closest('a');
      if (anchor) {
        e.preventDefault();
        const hrefAttr = anchor.getAttribute('href') || '';
        const taskId = anchor.dataset.taskId || (hrefAttr.startsWith('#task-') ? hrefAttr.replace('#task-', '') : null);
        const noteId = anchor.dataset.noteId || (hrefAttr.startsWith('#note-') ? hrefAttr.replace('#note-', '') : null);
        if (taskId && app && app.openEditModal) {
          app.openEditModal(taskId);
        } else if (noteId && app && app.switchView) {
          app.switchView('notes');
          app.openNote(noteId);
        } else if (hrefAttr && !hrefAttr.startsWith('#')) {
          window.open(anchor.href || hrefAttr, '_blank', 'noopener,noreferrer');
        }
      }
    }

    // Handle internal task/note links inside contenteditable note body
    const noteBody = document.getElementById('noteBodyEditor');
    if (noteBody && noteBody.contains(e.target)) {
      const anchor = e.target.closest('a');
      if (anchor) {
        e.preventDefault();
        const hrefAttr = anchor.getAttribute('href') || '';
        const taskId = anchor.dataset.taskId || (hrefAttr.startsWith('#task-') ? hrefAttr.replace('#task-', '') : null);
        const noteId = anchor.dataset.noteId || (hrefAttr.startsWith('#note-') ? hrefAttr.replace('#note-', '') : null);
        if (taskId && app && app.openEditModal) {
          app.openEditModal(taskId);
        } else if (noteId && app && app.openNote) {
          app.openNote(noteId);
        } else if (hrefAttr && !hrefAttr.startsWith('#')) {
          window.open(anchor.href || hrefAttr, '_blank', 'noopener,noreferrer');
        }
      }
    }
  });

  document.addEventListener('copy', (e) => {
    const target = e.target?.nodeType === 1 ? e.target : e.target?.parentElement;
    const editor = target?.closest('#taskDescription, #taskAcceptanceCriteria, #noteBodyEditor');
    if (editor) handleTableCopy(e, editor);
  });

  window.addEventListener('beforeunload', () => {
    if (app && app.flushNoteSave) app.flushNoteSave();
  });
}
