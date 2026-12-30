/**
 * Hover-to-pill enhancer for external hyperlinks inside rich-text editors
 * (Task Description, Acceptance Criteria, and Notes).
 */
let hoverTimer = null;
let hideTimer = null;
let activeLink = null;
let popoverEl = null;
let initialized = false;

function formatPillLabel(href) {
  try {
    const u = new URL(href);
    const host = u.hostname.replace(/^www\./i, '');
    const path = (u.pathname || '').replace(/\/+$/, '');
    if (!path || path === '/') return host;
    const shortPath = path.length > 22 ? path.slice(0, 20) + '…' : path;
    return `${host}${shortPath}`;
  } catch (e) {
    return href.length > 34 ? href.slice(0, 32) + '…' : href;
  }
}

function getOrCreatePopover(app) {
  if (popoverEl) return popoverEl;
  const el = document.createElement('div');
  el.id = 'dmLinkPillPopover';
  el.className = 'dm-link-pill-popover';
  el.innerHTML = `
    <button type="button" class="dm-link-pill-action">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3" y="7" width="18" height="10" rx="5"></rect>
        <path d="M8 12h8"></path>
      </svg>
      <span>Convert to pill</span>
    </button>
  `;
  el.addEventListener('mouseenter', () => {
    clearTimeout(hideTimer);
  });
  el.addEventListener('mouseleave', () => {
    scheduleHide();
  });
  el.querySelector('.dm-link-pill-action').addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!activeLink) return;
    convertLinkToPill(activeLink, app);
    hidePopover();
  });
  document.body.appendChild(el);
  popoverEl = el;
  return el;
}

function convertLinkToPill(a, app) {
  const href = a.getAttribute('href') || a.href || '';
  if (!href) return;
  const currentText = (a.textContent || '').trim();
  const isRawUrl = !currentText || /^https?:\/\//i.test(currentText);
  const label = isRawUrl ? formatPillLabel(href) : currentText;

  a.classList.add('dm-link-pill');
  a.setAttribute('href', href);
  a.setAttribute('target', '_blank');
  a.setAttribute('rel', 'noopener noreferrer');
  a.setAttribute('title', href);
  a.setAttribute('contenteditable', 'false');
  a.textContent = label;

  const editor = a.closest('#noteBodyEditor, #taskDescription, #taskAcceptanceCriteria');
  if (editor && app) {
    if (editor.id === 'noteBodyEditor' && app.onNoteEditorChange) {
      app.onNoteEditorChange();
    } else {
      if (app.saveFormDraft) app.saveFormDraft();
      if (app.refreshTaskEntryPreviews) app.refreshTaskEntryPreviews();
    }
  }
}

function showPopover(a, app) {
  const pop = getOrCreatePopover(app);
  const rect = a.getBoundingClientRect();
  pop.classList.add('open');
  const popW = pop.offsetWidth || 148;
  const popH = pop.offsetHeight || 34;
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - popW - 8);
  const top = rect.top > popH + 12 ? (rect.top - popH - 6) : (rect.bottom + 6);
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

function hidePopover() {
  clearTimeout(hoverTimer);
  clearTimeout(hideTimer);
  activeLink = null;
  if (popoverEl) popoverEl.classList.remove('open');
}

function scheduleHide() {
  clearTimeout(hoverTimer);
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    hidePopover();
  }, 220);
}

export function initLinkPillHover(app) {
  if (initialized) return;
  initialized = true;

  document.addEventListener('mouseover', (e) => {
    const a = e.target?.closest?.('.rte-editor a, .notes-body a');
    if (!a) return;
    if (a.classList.contains('task-chip') || a.classList.contains('note-chip') || a.classList.contains('dm-link-pill')) return;
    const href = a.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(href)) return;

    if (activeLink === a && popoverEl?.classList.contains('open')) {
      clearTimeout(hideTimer);
      return;
    }

    clearTimeout(hideTimer);
    clearTimeout(hoverTimer);
    activeLink = a;
    hoverTimer = setTimeout(() => {
      if (activeLink === a && document.body.contains(a)) {
        showPopover(a, app);
      }
    }, 600);
  });

  document.addEventListener('mouseout', (e) => {
    if (!activeLink) return;
    const rel = e.relatedTarget;
    if (rel && (activeLink.contains(rel) || popoverEl?.contains(rel))) return;
    scheduleHide();
  });

  document.addEventListener('scroll', hidePopover, true);
}
