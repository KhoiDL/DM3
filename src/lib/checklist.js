/**
 * Shared circular-checkbox (checklist) helpers for contenteditable editors
 * (#taskDescription, #taskAcceptanceCriteria, #noteBodyEditor).
 */

const BLOCK_SELECTOR = 'div, p, li, h1, h2, h3, h4, h5, h6';
const MAX_INDENT = 8;
const INDENT_STEP_PX = 24;

function getIndentLevel(el) {
  const n = parseInt(el?.dataset?.indent || '0', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_INDENT, n) : 0;
}

function setIndentLevel(el, level) {
  const clamped = Math.max(0, Math.min(MAX_INDENT, level));
  if (clamped > 0) {
    el.dataset.indent = String(clamped);
    el.style.marginLeft = `${clamped * INDENT_STEP_PX}px`;
  } else {
    delete el.dataset.indent;
    el.style.marginLeft = '';
  }
}

function createCheckBoxNode() {
  const box = document.createElement('span');
  box.className = 'dm-check-box';
  box.setAttribute('contenteditable', 'false');
  box.setAttribute('role', 'checkbox');
  box.setAttribute('aria-checked', 'false');
  return box;
}

function createCheckItemNode(textHtml = '', indentLevel = 0) {
  const item = document.createElement('div');
  item.className = 'dm-check-item';
  item.dataset.checked = 'false';
  setIndentLevel(item, indentLevel);

  const box = createCheckBoxNode();
  item.appendChild(box);

  if (textHtml && textHtml !== '<br>') {
    const temp = document.createElement('span');
    temp.innerHTML = textHtml;
    while (temp.firstChild) item.appendChild(temp.firstChild);
  } else {
    item.appendChild(document.createElement('br'));
  }
  return item;
}

function unwrapCheckItem(item) {
  const plain = document.createElement('div');
  const indent = getIndentLevel(item);
  if (indent > 0) setIndentLevel(plain, indent);
  item.childNodes.forEach((node) => {
    if (node.nodeType === 1 && node.classList?.contains('dm-check-box')) return;
    plain.appendChild(node.cloneNode(true));
  });
  const text = (plain.textContent || '').replace(/\u00A0/g, ' ').trim();
  if (!text && !plain.querySelector('br, img, a')) {
    plain.innerHTML = '<br>';
  }
  return plain;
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

function isCaretAtStartOfItem(range, item) {
  if (!range.collapsed) return false;
  const box = item.querySelector(':scope > .dm-check-box');
  if (range.startContainer === item) {
    const boxIndex = box ? Array.prototype.indexOf.call(item.childNodes, box) : -1;
    return range.startOffset <= boxIndex + 1;
  }
  // Check if everything before the caret inside `item` (excluding the checkbox) is empty
  const pre = document.createRange();
  if (box) pre.setStartAfter(box);
  else pre.setStart(item, 0);
  pre.setEnd(range.startContainer, range.startOffset);
  return pre.toString().replace(/\u00A0/g, '').length === 0;
}

/**
 * Wraps bare direct text nodes / inline runs + <br> inside `editor` into <div> blocks
 * so multi-line selections always operate cleanly on line blocks.
 */
function normalizeDirectLines(editor, range) {
  const directNodes = [...editor.childNodes];
  const hasBareContent = directNodes.some((n) => {
    if (n.nodeType === 3) return n.textContent.replace(/\u00A0/g, '').trim().length > 0;
    if (n.nodeType === 1) {
      const tag = n.tagName;
      return tag === 'BR' || tag === 'SPAN' || tag === 'B' || tag === 'I' || tag === 'U' || tag === 'A' || tag === 'STRONG' || tag === 'EM';
    }
    return false;
  });
  if (!hasBareContent) return null;

  let firstSelected = null;
  let lastSelected = null;

  // Group contiguous inline nodes separated by <br> into <div> blocks
  let i = 0;
  while (i < directNodes.length) {
    const n = directNodes[i];
    const isBlock = n.nodeType === 1 && /^(DIV|P|UL|OL|BLOCKQUOTE|H[1-6])$/.test(n.tagName);
    if (isBlock) {
      if (range && range.intersectsNode(n)) {
        if (!firstSelected) firstSelected = n;
        lastSelected = n;
      }
      i++;
      continue;
    }

    // Collect an inline run up to the next block element or <br>
    const run = [];
    let touched = false;
    while (i < directNodes.length) {
      const cur = directNodes[i];
      if (cur.nodeType === 1 && /^(DIV|P|UL|OL|BLOCKQUOTE|H[1-6])$/.test(cur.tagName)) break;
      if (range && range.intersectsNode(cur)) touched = true;
      if (cur.nodeType === 1 && cur.tagName === 'BR') {
        run.push(cur);
        i++;
        break;
      }
      run.push(cur);
      i++;
    }

    if (!run.length) continue;
    const onlyBr = run.length === 1 && run[0].nodeType === 1 && run[0].tagName === 'BR';
    if (!touched) continue;

    const lineDiv = document.createElement('div');
    const anchor = run[0];
    editor.insertBefore(lineDiv, anchor);
    run.forEach((node) => {
      if (node.nodeType === 1 && node.tagName === 'BR' && !onlyBr) {
        node.remove();
      } else {
        lineDiv.appendChild(node);
      }
    });
    if (!lineDiv.childNodes.length) lineDiv.appendChild(document.createElement('br'));
    if (!firstSelected) firstSelected = lineDiv;
    lastSelected = lineDiv;
  }

  return firstSelected ? { firstSelected, lastSelected } : null;
}

/**
 * Returns the ordered list of leaf line blocks intersecting `range` inside `editor`.
 */
function getSelectedLineBlocks(editor, range) {
  if (!range) return [];
  const all = [...editor.querySelectorAll(BLOCK_SELECTOR)].filter((el) => {
    if (el === editor) return false;
    // Skip container blocks that hold child blocks (only take leaf line blocks)
    if (el.querySelector(':scope > div, :scope > p, :scope > li, :scope > ul, :scope > ol')) return false;
    try {
      return range.intersectsNode(el);
    } catch (e) {
      return false;
    }
  });
  return all;
}

/**
 * Replaces a <li> with a block element while cleanly keeping any sibling <li> items in lists.
 */
function replaceListItemWithBlock(li, replacement) {
  const list = li.parentElement;
  if (!list || (list.tagName !== 'UL' && list.tagName !== 'OL')) {
    li.replaceWith(replacement);
    return replacement;
  }

  const prevItems = [];
  const nextItems = [];
  let seen = false;
  for (const child of [...list.children]) {
    if (child === li) {
      seen = true;
      continue;
    }
    if (!seen) prevItems.push(child);
    else nextItems.push(child);
  }

  const frag = document.createDocumentFragment();
  if (prevItems.length) {
    const beforeList = document.createElement(list.tagName.toLowerCase());
    prevItems.forEach((el) => beforeList.appendChild(el));
    frag.appendChild(beforeList);
  }
  frag.appendChild(replacement);
  if (nextItems.length) {
    const afterList = document.createElement(list.tagName.toLowerCase());
    nextItems.forEach((el) => afterList.appendChild(el));
    frag.appendChild(afterList);
  }
  list.replaceWith(frag);
  return replacement;
}

function selectBlocks(blocks) {
  if (!blocks || !blocks.length) return;
  const sel = window.getSelection();
  if (!sel) return;
  if (blocks.length === 1) {
    placeCaretInsideItem(blocks[0], true);
    return;
  }
  const range = document.createRange();
  range.setStart(blocks[0], 0);
  range.setEnd(blocks[blocks.length - 1], blocks[blocks.length - 1].childNodes.length);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Toggles/inserts circular checkbox items at the current caret or multi-line selection.
 */
export function toggleChecklistInEditor(editor) {
  if (!editor) return;
  editor.focus();

  const sel = window.getSelection();
  let range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
  if (range && !editor.contains(range.commonAncestorContainer)) range = null;

  // Normalize bare direct text nodes / <br> lines touched by the selection
  if (range) {
    const norm = normalizeDirectLines(editor, range);
    if (norm) {
      range = document.createRange();
      range.setStartBefore(norm.firstSelected);
      range.setEndAfter(norm.lastSelected);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  const blocks = range ? getSelectedLineBlocks(editor, range) : [];

  if (blocks.length > 0) {
    const allAreChecks = blocks.every((b) => b.classList?.contains('dm-check-item'));
    const resultBlocks = [];

    if (allAreChecks) {
      blocks.forEach((item) => {
        const plain = unwrapCheckItem(item);
        item.replaceWith(plain);
        resultBlocks.push(plain);
      });
    } else {
      blocks.forEach((b) => {
        if (b.classList?.contains('dm-check-item')) {
          resultBlocks.push(b);
          return;
        }
        const textHtml = b.innerHTML === '<br>' ? '' : b.innerHTML;
        const item = createCheckItemNode(textHtml, getIndentLevel(b));
        if (b.tagName === 'LI') {
          replaceListItemWithBlock(b, item);
        } else {
          b.replaceWith(item);
        }
        resultBlocks.push(item);
      });
    }

    selectBlocks(resultBlocks);
    return;
  }

  // Fallback: empty editor or caret outside any block
  const selectedText = range ? range.toString().trim() : '';
  const item = createCheckItemNode(selectedText, 0);
  if (range && editor.contains(range.commonAncestorContainer)) {
    range.deleteContents();
    range.insertNode(item);
  } else {
    editor.appendChild(item);
  }
  placeCaretInsideItem(item, !selectedText);
}

/**
 * Handles Indent (+1) and Outdent (-1) for checklist items without calling
 * document.execCommand('indent'/'outdent'), which wraps items in <blockquote>.
 * Returns true if any checklist item was handled.
 */
export function indentChecklistInEditor(editor, direction = 1) {
  if (!editor) return false;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const range = sel.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer)) return false;

  const blocks = getSelectedLineBlocks(editor, range);
  const checkItems = blocks.filter((b) => b.classList?.contains('dm-check-item'));

  // Also handle collapsed caret directly inside a .dm-check-item
  if (!checkItems.length) {
    const anchorEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const direct = anchorEl && editor.contains(anchorEl) ? anchorEl.closest('.dm-check-item') : null;
    if (direct) checkItems.push(direct);
  }

  if (!checkItems.length) return false;

  checkItems.forEach((item) => {
    setIndentLevel(item, getIndentLevel(item) + direction);
  });

  // Also indent any non-checklist blocks selected alongside checklist items
  if (blocks.length > checkItems.length) {
    blocks.forEach((b) => {
      if (!b.classList?.contains('dm-check-item')) {
        setIndentLevel(b, getIndentLevel(b) + direction);
      }
    });
  }

  return true;
}

/**
 * Handles Enter (continue/exit checklist keeping indent level) and
 * Backspace (outdent first if indented, otherwise unwrap checklist item).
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
    const indent = getIndentLevel(item);
    if (!text) {
      if (indent > 0) {
        // Empty indented item: outdent one level first
        setIndentLevel(item, indent - 1);
        placeCaretInsideItem(item, false);
      } else {
        // Exit checklist mode on empty top-level item
        const plain = document.createElement('div');
        plain.innerHTML = '<br>';
        item.replaceWith(plain);
        const r = document.createRange();
        r.setStart(plain, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    } else {
      const nextItem = createCheckItemNode('', indent);
      item.after(nextItem);
      placeCaretInsideItem(nextItem, false);
    }
    return true;
  }

  if (e.key === 'Backspace' && range.collapsed) {
    const text = getItemTextContent(item);
    if (!text || isCaretAtStartOfItem(range, item)) {
      e.preventDefault();
      const indent = getIndentLevel(item);
      if (indent > 0) {
        setIndentLevel(item, indent - 1);
        placeCaretInsideItem(item, false);
      } else {
        const plain = unwrapCheckItem(item);
        item.replaceWith(plain);
        const r = document.createRange();
        r.setStart(plain, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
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
