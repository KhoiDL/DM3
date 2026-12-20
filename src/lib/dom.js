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
