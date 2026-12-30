export function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Extracts pure, clean plain text from rich HTML Description.
 * Removes <img> elements, tags, and collapses extra whitespace.
 */
export function getDescPlainText(html) {
  if (!html) return '';
  if (typeof html !== 'string') return String(html);
  if (!html.includes('<') && !html.includes('>')) {
    return html.trim();
  }
  try {
    const temp = document.createElement('div');
    temp.innerHTML = html;
    const imgs = temp.querySelectorAll('img, script, style');
    imgs.forEach((el) => el.remove());
    return (temp.textContent || temp.innerText || '').replace(/\s+/g, ' ').trim();
  } catch (e) {
    return html
      .replace(/<img[^>]*>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
}

/**
 * Counts the number of <img> tags inside Description.
 */
export function countDescImages(html) {
  if (!html || typeof html !== 'string') return 0;
  const matches = html.match(/<img\b[^>]*>/gi);
  return matches ? matches.length : 0;
}

/**
 * Strips foreign inline colors, backgrounds, and font styles on paste
 * so text always matches the destination app theme (light & dark mode).
 */
export function handleCleanPaste(e, onAfter) {
  const clip = e.clipboardData || window.clipboardData;
  if (!clip) return false;
  const html = clip.getData('text/html') || '';
  const plain = clip.getData('text/plain') || '';
  if (!plain && !html) return false;

  // Preserve table structure when pasting from Sheets/Excel, but strip foreign colors/fonts
  if (/<table\b/i.test(html)) {
    e.preventDefault();
    e.stopPropagation();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, style, meta, link').forEach((el) => el.remove());
    doc.querySelectorAll('*').forEach((el) => {
      el.removeAttribute('class');
      el.removeAttribute('color');
      el.removeAttribute('bgcolor');
      el.removeAttribute('face');
      el.removeAttribute('size');
      if (el.style) {
        el.style.color = '';
        el.style.background = '';
        el.style.backgroundColor = '';
        el.style.fontFamily = '';
        el.style.fontSize = '';
      }
      if (!el.getAttribute('style')) el.removeAttribute('style');
    });
    const table = doc.querySelector('table');
    if (table) {
      document.execCommand('insertHTML', false, table.outerHTML);
      if (onAfter) onAfter();
      return true;
    }
  }

  // Auto-hyperlink pasted URLs across all rich-text editors
  const trimmedPlain = (plain || '').trim();
  if (/^https?:\/\/[^\s<>"]+$/i.test(trimmedPlain)) {
    e.preventDefault();
    e.stopPropagation();
    const sel = window.getSelection();
    const selText = sel ? sel.toString().trim() : '';
    const a = document.createElement('a');
    a.href = trimmedPlain;
    a.textContent = selText || trimmedPlain;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.execCommand('insertHTML', false, a.outerHTML + '&#8203;');
    if (onAfter) onAfter();
    return true;
  }

  // Normal text: paste as plain text matching destination format
  if (plain) {
    e.preventDefault();
    e.stopPropagation();
    document.execCommand('insertText', false, plain);
    if (onAfter) onAfter();
    return true;
  }
  return false;
}
