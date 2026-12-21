/**
 * Shared circular-checkbox (checklist) helpers for contenteditable editors
 * (#taskDescription, #taskAcceptanceCriteria, #noteBodyEditor).
 */

function createCheckItemNode(textHtml = '') {
  const item = document.createElement('div');
  item.className = 'dm-check-item';
  item.dataset.checked = 'false';

  const box = document.createElement('span');
  box.className = 'dm-check-box';
  box.setAttribute('contenteditable', 'false');
  box.setAttribute('role', 'checkbox');
  box.setAttribute('aria-checked', 'false');

  item.appendChild(box);
  if (textHtml) {
    const span = document.createElement('span');
    span.innerHTML = textHtml;
    while (span.firstChild) item.appendChild(span.firstChild);
  } else {
    item.appendChild(document.createTextNode('\u00A0'));
  }
  return item;
}

function getItemTextContent(item) {
  let text = '';
  item.childNodes.forEach((node) => {
    if (node.nodeType === 1 && node.classList?.contains('dm-check-box')) return;
    text += node.textContent || '';
  });
  return text.replace(/\u00A0/g, ' ').trim();
}

function placeCaretInsideItem(item, atEnd = true) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  const box = item.querySelector(':scope > .dm-check-box');
  if (!box) {
    range.selectNodeContents(item);
    range.collapse(!atEnd);
  } else if (atEnd) {
    range.selectNodeContents(item);
    range.collapse(false);
  } else {
    range.setStartAfter(box);
    range.collapse(true);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Toggles/inserts a circular checkbox item at the current caret/selection inside `editor`.
 */
export function toggleChecklistInEditor(editor) {
  if (!editor) return;
  editor.focus();

  const sel = window.getSelection();
  const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
  const anchorEl = range
    ? (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)
    : null;
  const existingItem = anchorEl && editor.contains(anchorEl) ? anchorEl.closest('.dm-check-item') : null;

  if (existingItem) {
    // Convert existing checklist item back to a plain paragraph/div
    const plain = document.createElement('div');
    existingItem.childNodes.forEach((node) => {
      if (node.nodeType === 1 && node.classList?.contains('dm-check-box')) return;
      plain.appendChild(node.cloneNode(true));
    });
    if (!plain.textContent.trim() && !plain.querySelector('br')) {
      plain.innerHTML = '<br>';
    }
    existingItem.replaceWith(plain);
    const r = document.createRange();
    r.selectNodeContents(plain);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
    return;
  }

  // If selection is inside a non-root block (e.g. <div> or <p> or <li>), convert that line
  const block = anchorEl && editor.contains(anchorEl) ? anchorEl.closest('div, p, li') : null;
  if (block && block !== editor && editor.contains(block)) {
    const textHtml = block.innerHTML === '<br>' ? '' : block.innerHTML;
    const item = createCheckItemNode(textHtml);
    if (block.tagName === 'LI' && block.parentElement) {
      block.parentElement.after(item);
      block.remove();
    } else {
      block.replaceWith(item);
    }
    placeCaretInsideItem(item, true);
    return;
  }

  // Otherwise insert a new checklist item at caret or end
  const selectedText = range ? range.toString().trim() : '';
  const item = createCheckItemNode(selectedText);
  if (range && editor.contains(range.commonAncestorContainer)) {
    range.deleteContents();
    range.insertNode(item);
  } else {
    editor.appendChild(item);
  }
  placeCaretInsideItem(item, !selectedText);
}

/**
 * Handles Enter (continue/exit checklist) and Backspace (unwrap empty checklist item).
 * Returns true if the event was handled.
 */
export function handleChecklistKeydown(e, editor) {
  if (!editor) return false;
  if (e.key !== 'Enter' && e.key !== 'Backspace') return false;

  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const range = sel.getRangeAt(0);
  const anchorEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const item = anchorEl && editor.contains(anchorEl) ? anchorEl.closest('.dm-check-item') : null;
  if (!item) return false;

  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const text = getItemTextContent(item);
    if (!text) {
      // Exit checklist mode on empty item
      const plain = document.createElement('div');
      plain.innerHTML = '<br>';
      item.replaceWith(plain);
      const r = document.createRange();
      r.setStart(plain, 0);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    } else {
      const nextItem = createCheckItemNode('');
      item.after(nextItem);
      placeCaretInsideItem(nextItem, false);
    }
    return true;
  }

  if (e.key === 'Backspace' && range.collapsed) {
    const text = getItemTextContent(item);
    const box = item.querySelector(':scope > .dm-check-box');
    const atStart = range.startOffset === 0 || (range.startContainer === item && range.startOffset <= (box ? 1 : 0));
    if (!text || atStart) {
      e.preventDefault();
      const plain = document.createElement('div');
      item.childNodes.forEach((node) => {
        if (node.nodeType === 1 && node.classList?.contains('dm-check-box')) return;
        plain.appendChild(node.cloneNode(true));
      });
      if (!plain.textContent.replace(/\u00A0/g, '').trim()) plain.innerHTML = '<br>';
      item.replaceWith(plain);
      const r = document.createRange();
      r.setStart(plain, 0);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    }
  }

  return false;
}

/**
 * Formats plain-text or HTML string safely for loading into a contenteditable editor.
 */
export function setRichEditorContent(el, value, escapeHtmlFn) {
  if (!el) return;
  const raw = value || '';
  if (!raw) {
    el.innerHTML = '';
    return;
  }
  if (/<[a-z][\s\S]*>/i.test(raw)) {
    el.innerHTML = raw;
  } else {
    el.innerHTML = escapeHtmlFn(raw).replace(/\r?\n/g, '<br>');
  }
}
