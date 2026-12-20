import { supabase } from '../lib/supabase.js';
import { getCurrentAuthUser } from './auth.js';

const GOOGLE_CLIENT_ID = import.meta.env?.VITE_GOOGLE_CLIENT_ID || '';
const SCOPES = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email';

const GCAL_EVENT_COLORS = [
  { id: '1', r: 121, g: 134, b: 203 }, // Lavender
  { id: '2', r: 51, g: 182, b: 121 }, // Sage
  { id: '3', r: 142, g: 36, b: 170 }, // Grape
  { id: '4', r: 230, g: 124, b: 115 }, // Flamingo
  { id: '5', r: 246, g: 191, b: 38 }, // Banana
  { id: '6', r: 244, g: 81, b: 30 }, // Tangerine
  { id: '7', r: 3, g: 155, b: 229 }, // Peacock
  { id: '8', r: 97, g: 97, b: 97 }, // Graphite
  { id: '9', r: 63, g: 81, b: 181 }, // Blueberry
  { id: '10', r: 11, g: 128, b: 67 }, // Basil
  { id: '11', r: 213, g: 0, b: 0 }, // Tomato
];

function createGcalSync() {
  let _accessToken = null;
  let _tokenExpiresAt = 0;
  let _state = { enabled: false, email: '', autoSync: true };

  function _uid() {
    const user = getCurrentAuthUser();
    return user ? user.id : null;
  }

  function _stateKey(uid) { return `dm2_gcal_state_${uid}`; }
  function _tokenKey(uid) { return `dm2_gcal_token_${uid}`; }
  function _eventsKey(uid) { return `dm2_gcal_events_${uid}`; }

  function getClientId() {
    return (GOOGLE_CLIENT_ID && !GOOGLE_CLIENT_ID.startsWith('__')) ? GOOGLE_CLIENT_ID.trim() : '';
  }

  function _saveLocalState() {
    const uid = _uid();
    if (uid) localStorage.setItem(_stateKey(uid), JSON.stringify(_state));
  }

  function _saveToken(token, expiresInSec = 3500) {
    const uid = _uid();
    _accessToken = token;
    _tokenExpiresAt = Date.now() + (expiresInSec - 60) * 1000;
    if (uid && token) {
      localStorage.setItem(_tokenKey(uid), JSON.stringify({
        token,
        expiresAt: _tokenExpiresAt,
      }));
    }
  }

  function _loadCachedToken() {
    const uid = _uid();
    if (!uid) return null;
    try {
      const cached = JSON.parse(localStorage.getItem(_tokenKey(uid)) || 'null');
      if (cached && cached.token && cached.expiresAt && Date.now() < cached.expiresAt) {
        _accessToken = cached.token;
        _tokenExpiresAt = cached.expiresAt;
        return _accessToken;
      }
    } catch (e) { }
    return null;
  }

  async function _saveRemoteState() {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      await supabase.auth.updateUser({
        data: {
          gcal_enabled: _state.enabled,
          gcal_email: _state.email || '',
          gcal_auto_sync: _state.autoSync,
        },
      });
    } catch (err) {
      console.warn('Could not persist gcal metadata to Supabase:', err);
    }
  }

  async function loadForCurrentUser(session = null) {
    const uid = _uid();
    if (!uid) {
      _state = { enabled: false, email: '', autoSync: true };
      renderProfileUI();
      return;
    }

    const meta = getCurrentAuthUser()?.user_metadata || {};
    let local = {};
    try { local = JSON.parse(localStorage.getItem(_stateKey(uid)) || '{}'); } catch (e) { }
    _state = {
      enabled: meta.gcal_enabled !== undefined ? !!meta.gcal_enabled : !!local.enabled,
      email: meta.gcal_email || local.email || '',
      autoSync: meta.gcal_auto_sync !== undefined ? !!meta.gcal_auto_sync : (local.autoSync !== undefined ? !!local.autoSync : true),
    };

    if (!getClientId() && session && session.provider_token) {
      _saveToken(session.provider_token, 3500);
      const wasPending = localStorage.getItem('dm2_gcal_pending_connect') === '1';
      if (wasPending || _state.enabled) {
        localStorage.removeItem('dm2_gcal_pending_connect');
        _state.enabled = true;
        if (!_state.email) {
          try {
            const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
              headers: { Authorization: `Bearer ${session.provider_token}` },
            });
            if (infoRes.ok) {
              const info = await infoRes.json();
              if (info.email) _state.email = info.email;
            }
          } catch (e) { }
        }
        _saveLocalState();
        await _saveRemoteState();
        if (wasPending && window.app) {
          window.app.showToast(`Google Calendar connected${_state.email ? ': ' + _state.email : ''}`);
        }
      }
    } else {
      _loadCachedToken();
    }

    _saveLocalState();
    renderProfileUI();
  }

  function resetSession() {
    _accessToken = null;
    _tokenExpiresAt = 0;
    _state = { enabled: false, email: '', autoSync: true };
    renderProfileUI();
  }

  function isConnected() {
    return !!(_uid() && _state.enabled);
  }

  function getEventMap() {
    const uid = _uid();
    if (!uid) return {};
    try { return JSON.parse(localStorage.getItem(_eventsKey(uid)) || '{}'); } catch (e) { return {}; }
  }

  function saveEventRef(taskId, eventId, htmlLink) {
    const uid = _uid();
    if (!uid || !taskId) return;
    const map = getEventMap();
    map[taskId] = { eventId, htmlLink };
    localStorage.setItem(_eventsKey(uid), JSON.stringify(map));
  }

  function removeEventRef(taskId) {
    const uid = _uid();
    if (!uid || !taskId) return;
    const map = getEventMap();
    if (map[taskId]) {
      delete map[taskId];
      localStorage.setItem(_eventsKey(uid), JSON.stringify(map));
    }
  }

  function renderProfileUI() {
    const toggle = document.getElementById('gcalConnectToggle');
    const badge = document.getElementById('gcalStatusBadge');
    const details = document.getElementById('gcalConnectedDetails');
    const autoSyncEl = document.getElementById('gcalAutoSyncToggle');

    const connected = isConnected();
    if (toggle) toggle.checked = connected;
    if (autoSyncEl) autoSyncEl.checked = _state.autoSync;
    if (details) details.style.display = connected ? 'block' : 'none';

    if (badge) {
      if (connected) {
        badge.textContent = _state.email ? `✓ Connected (${_state.email})` : '✓ Connected';
        badge.style.color = 'var(--status-readytodeploy)';
      } else {
        badge.textContent = 'Not connected';
        badge.style.color = 'var(--text-secondary)';
      }
    }
  }

  function updateTaskModalUI(taskId) {
    const cb = document.getElementById('taskSyncGcal');
    const statusEl = document.getElementById('taskGcalStatusText');
    if (!cb || !statusEl) return;

    const connected = isConnected();
    const existing = taskId ? getEventMap()[taskId] : null;

    if (!connected) {
      cb.checked = false;
      cb.onclick = (ev) => {
        ev.preventDefault();
        cb.checked = false;
        if (window.app) {
          window.app.showToast('Enable Google Calendar in Profile first', 'warning');
          window.app.openProfileModal();
        }
      };
      statusEl.innerHTML = `<a href="#" onclick="event.preventDefault(); if(window.app) window.app.openProfileModal();" style="color:var(--pantone-classic-blue);text-decoration:none;font-weight:500;">Connect in Profile</a>`;
      return;
    }

    cb.onclick = null;
    if (existing && existing.eventId) {
      cb.checked = _state.autoSync;
      statusEl.innerHTML = existing.htmlLink
        ? `<a href="${existing.htmlLink}" target="_blank" rel="noopener" style="color:var(--status-readytodeploy);text-decoration:none;font-weight:600;">✓ Synced · View</a>`
        : `<span style="color:var(--status-readytodeploy);font-weight:600;">✓ Synced</span>`;
    } else {
      cb.checked = _state.autoSync;
      statusEl.textContent = _state.email ? `Calendar: ${_state.email}` : 'Ready to sync';
    }
  }

  function requestTokenViaGIS(promptMode = '') {
    return new Promise((resolve, reject) => {
      const clientId = getClientId();
      if (!clientId) {
        reject(new Error('NO_GIS_CLIENT_ID'));
        return;
      }
      if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
        reject(new Error('Google Identity Services script not loaded yet. Please try again.'));
        return;
      }
      const cfg = {
        client_id: clientId,
        scope: SCOPES,
        callback: (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || resp.error));
            return;
          }
          _saveToken(resp.access_token, Number(resp.expires_in) || 3500);
          resolve(_accessToken);
        },
        error_callback: (err) => {
          reject(new Error(err?.message || 'Google sign-in popup was closed or blocked.'));
        },
      };
      if (_state.email) cfg.hint = _state.email;
      const client = window.google.accounts.oauth2.initTokenClient(cfg);
      client.requestAccessToken({ prompt: promptMode });
    });
  }

  async function startSupabaseGoogleOAuth() {
    if (!supabase) throw new Error('Supabase client not initialized');
    localStorage.setItem('dm2_gcal_pending_connect', '1');
    const oauthOptions = {
      scopes: SCOPES,
      redirectTo: window.location.origin,
      queryParams: { access_type: 'offline', prompt: 'consent' },
    };

    if (typeof supabase.auth.linkIdentity === 'function') {
      const { error: linkErr } = await supabase.auth.linkIdentity({
        provider: 'google',
        options: oauthOptions,
      });
      if (!linkErr) return;
      if (!String(linkErr.message || '').toLowerCase().includes('linking')) {
        if (String(linkErr.message || '').toLowerCase().includes('not enabled')) {
          localStorage.removeItem('dm2_gcal_pending_connect');
          throw linkErr;
        }
      }
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: oauthOptions,
    });
    if (error) {
      localStorage.removeItem('dm2_gcal_pending_connect');
      throw error;
    }
  }

  async function ensureAccessToken(interactive = true) {
    if (_accessToken && Date.now() < _tokenExpiresAt) return _accessToken;
    if (_loadCachedToken()) return _accessToken;

    if (getClientId()) {
      try {
        return await requestTokenViaGIS('');
      } catch (silentErr) {
        if (!interactive) return null;
        return await requestTokenViaGIS(_state.email ? '' : 'select_account');
      }
    }

    if (interactive) {
      await startSupabaseGoogleOAuth();
    }
    return null;
  }

  async function handleToggleConnect(checked) {
    if (checked) {
      await connect(false);
    } else {
      await disconnect();
    }
  }

  async function handleAutoSyncChange(checked) {
    _state.autoSync = !!checked;
    _saveLocalState();
    await _saveRemoteState();
  }

  async function connect(forcePrompt = false) {
    if (!_uid()) {
      if (window.app) window.app.showToast('Please sign in first', 'warning');
      renderProfileUI();
      return false;
    }
    try {
      if (getClientId()) {
        const promptMode = forcePrompt ? 'select_account consent' : (_state.email ? '' : 'select_account');
        const token = await requestTokenViaGIS(promptMode);
        let email = _state.email;
        try {
          const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (infoRes.ok) {
            const info = await infoRes.json();
            if (info.email) email = info.email;
          }
        } catch (e) { }

        _state.enabled = true;
        _state.email = email || '';
        _saveLocalState();
        await _saveRemoteState();
        renderProfileUI();
        if (window.app) window.app.showToast(`Google Calendar connected${email ? ': ' + email : ''}`);
        return true;
      }
      await startSupabaseGoogleOAuth();
      return true;
    } catch (err) {
      console.error('Google Calendar connect error:', err);
      _state.enabled = false;
      _saveLocalState();
      renderProfileUI();
      const msg = String(err?.message || err);
      if (msg.toLowerCase().includes('not enabled')) {
        if (window.app) window.app.showToast('Admin setup needed: enable Google Provider in Supabase Auth or set VITE_GOOGLE_CLIENT_ID in .env', 'error');
      } else {
        if (window.app) window.app.showToast('Google Calendar connect failed: ' + msg, 'error');
      }
      return false;
    }
  }

  async function disconnect() {
    const uid = _uid();
    if (_accessToken && window.google?.accounts?.oauth2?.revoke) {
      try { window.google.accounts.oauth2.revoke(_accessToken); } catch (e) { }
    }
    _accessToken = null;
    _tokenExpiresAt = 0;
    if (uid) localStorage.removeItem(_tokenKey(uid));
    _state.enabled = false;
    _saveLocalState();
    await _saveRemoteState();
    renderProfileUI();
    if (window.app) window.app.showToast('Google Calendar disconnected');
  }

  function _stripHtml(html) {
    if (!html) return '';
    const normalized = String(html)
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/\s*(p|div|li|h[1-6]|tr)\s*>/gi, '\n');
    const div = document.createElement('div');
    div.innerHTML = normalized;
    return (div.textContent || div.innerText || '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function _mapHexToGoogleColorId(hex) {
    if (!hex || typeof hex !== 'string') return undefined;
    let h = hex.trim().replace(/^#/, '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return undefined;
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    let bestId = '7';
    let bestDist = Infinity;
    for (const c of GCAL_EVENT_COLORS) {
      const dist = (r - c.r) ** 2 + (g - c.g) ** 2 + (b - c.b) ** 2;
      if (dist < bestDist) {
        bestDist = dist;
        bestId = c.id;
      }
    }
    return bestId;
  }

  function _nextDay(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + 1));
    return dt.toISOString().slice(0, 10);
  }

  async function _sendCalendarRequest(url, method, token, body = null) {
    const opts = {
      method,
      headers: { Authorization: `Bearer ${token}` },
    };
    if (body !== null) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts);
  }

  async function _fetchWithAuthRetry(url, method, body, interactive) {
    let token = await ensureAccessToken(interactive);
    if (!token) return { res: null, noToken: true };
    let res = await _sendCalendarRequest(url, method, token, body);
    if (res.status === 401) {
      const uid = _uid();
      _accessToken = null;
      _tokenExpiresAt = 0;
      if (uid) localStorage.removeItem(_tokenKey(uid));
      if (interactive && getClientId()) {
        try {
          token = await requestTokenViaGIS('');
        } catch (silentErr) {
          token = await requestTokenViaGIS('select_account');
        }
        res = await _sendCalendarRequest(url, method, token, body);
      }
    }
    return { res, noToken: false };
  }

  async function syncTaskToCalendar(taskData, { interactive = true } = {}) {
    if (!isConnected() || !taskData) return null;
    if (taskData.Status === 'Done' || taskData.IsArchived) {
      return deleteTaskFromCalendar(taskData.ID, { interactive });
    }
    try {
      const startDate = (taskData.DueDate && /^\d{4}-\d{2}-\d{2}$/.test(taskData.DueDate))
        ? taskData.DueDate
        : new Date().toISOString().slice(0, 10);

      const plainDesc = _stripHtml(taskData.Description);
      const colorId = _mapHexToGoogleColorId(taskData.LabelColor);
      const eventBody = {
        summary: `[${taskData.Label || 'General'}] ${taskData.Title || 'Untitled Task'}`,
        description: plainDesc,
        start: { date: startDate },
        end: { date: _nextDay(startDate) },
      };
      if (colorId) eventBody.colorId = colorId;

      const existing = getEventMap()[taskData.ID];
      let res;
      if (existing?.eventId) {
        const out = await _fetchWithAuthRetry(
          `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(existing.eventId)}`,
          'PATCH',
          eventBody,
          interactive
        );
        if (out.noToken) {
          if (window.app) window.app.showToast('Google Calendar session expired — please reconnect in Profile', 'warning');
          return null;
        }
        res = out.res;
        if (res && (res.status === 404 || res.status === 410)) {
          res = null;
        }
      }

      if (!res) {
        const out = await _fetchWithAuthRetry(
          'https://www.googleapis.com/calendar/v3/calendars/primary/events',
          'POST',
          eventBody,
          interactive
        );
        if (out.noToken) {
          if (window.app) window.app.showToast('Google Calendar session expired — please reconnect in Profile', 'warning');
          return null;
        }
        res = out.res;
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson?.error?.message || `HTTP ${res.status}`);
      }

      const created = await res.json();
      saveEventRef(taskData.ID, created.id, created.htmlLink || '');
      const calEmail = created.organizer?.email || _state.email || '';
      console.info('Google Calendar event synced:', {
        id: created.id,
        startDate,
        calendar: calEmail,
        colorId,
        htmlLink: created.htmlLink,
      });
      if (window.app) {
        window.app.showToast(
          `${existing?.eventId ? 'Updated in' : 'Added to'} Google Calendar (${startDate}${calEmail ? ' · ' + calEmail : ''})`,
          'info',
          created.htmlLink ? { actionUrl: created.htmlLink, actionLabel: 'Open ↗' } : null
        );
      }
      return created;
    } catch (err) {
      console.error('Google Calendar sync failed:', err);
      if (window.app) window.app.showToast('Google Calendar sync failed: ' + (err.message || err), 'error');
      return null;
    }
  }

  async function deleteTaskFromCalendar(taskId, { interactive = true } = {}) {
    if (!isConnected() || !taskId) return false;
    const existing = getEventMap()[taskId];
    if (!existing?.eventId) return false;
    try {
      const out = await _fetchWithAuthRetry(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(existing.eventId)}`,
        'DELETE',
        null,
        interactive
      );
      if (out.noToken) {
        if (window.app) window.app.showToast('Google Calendar session expired — please reconnect in Profile', 'warning');
        return false;
      }
      const res = out.res;
      if (res && (res.ok || res.status === 204 || res.status === 404 || res.status === 410)) {
        removeEventRef(taskId);
        if (window.app) window.app.showToast('Removed from Google Calendar');
        return true;
      }
      const errJson = res ? await res.json().catch(() => ({})) : {};
      throw new Error(errJson?.error?.message || `HTTP ${res?.status}`);
    } catch (err) {
      console.error('Google Calendar delete failed:', err);
      if (window.app) window.app.showToast('Google Calendar delete failed: ' + (err.message || err), 'error');
      return false;
    }
  }

  return {
    loadForCurrentUser,
    resetSession,
    isConnected,
    renderProfileUI,
    updateTaskModalUI,
    handleToggleConnect,
    handleAutoSyncChange,
    connect,
    disconnect,
    syncTaskToCalendar,
    deleteTaskFromCalendar,
  };
}

export const gcalSync = createGcalSync();
