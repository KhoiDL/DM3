import { supabase } from './supabase.js';
import { getCurrentAuthUser } from '../services/auth.js';

/**
 * Upload base64 image string to Supabase Storage isolated by user ID.
 */
export async function uploadBase64ToStorage(base64Data, bucketName, prefix = 'img') {
  if (!supabase || !base64Data || typeof base64Data !== 'string' || !base64Data.startsWith('data:image')) {
    return base64Data;
  }
  try {
    const parts = base64Data.split(',');
    if (parts.length < 2) return base64Data;
    const mimeMatch = parts[0].match(/data:([^;]+);base64/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(parts[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) u8arr[n] = bstr.charCodeAt(n);
    const ext = mime.includes('png') ? 'png' : 'jpg';
    const userId = getCurrentAuthUser()?.id || 'public';
    const filename = `${userId}/${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
    const blob = new Blob([u8arr], { type: mime });

    const { error } = await supabase.storage.from(bucketName).upload(filename, blob, {
      contentType: mime,
      upsert: true,
    });
    if (error) {
      console.warn('Storage upload error:', error);
      return base64Data;
    }
    const { data: { publicUrl } } = supabase.storage.from(bucketName).getPublicUrl(filename);
    return publicUrl;
  } catch (err) {
    console.warn('Upload exception:', err);
    return base64Data;
  }
}

export async function processTaskImages(images, taskId) {
  if (!Array.isArray(images) || images.length === 0) return [];
  const res = [];
  for (const img of images) {
    if (typeof img === 'string' && img.startsWith('data:image')) {
      const url = await uploadBase64ToStorage(img, 'task-attachments', taskId);
      res.push(url);
    } else {
      res.push(img);
    }
  }
  return res;
}

export async function processNoteBodyImages(html, noteId) {
  if (!html || typeof html !== 'string') return html || '';
  const regex = /src=(["'])(data:image\/[^;]+;base64,[^"']+)\1/gi;
  let match;
  let resultHtml = html;
  while ((match = regex.exec(html)) !== null) {
    const quote = match[1];
    const dataUrl = match[2];
    const publicUrl = await uploadBase64ToStorage(dataUrl, 'note-attachments', noteId);
    resultHtml = resultHtml.replace(`src=${quote}${dataUrl}${quote}`, `src=${quote}${publicUrl}${quote}`);
  }
  return resultHtml;
}
