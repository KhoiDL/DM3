import { supabase } from '../lib/supabase.js';

let activeChannel = null;
let activeUserId = null;
let debounceTimers = {};
let focusListenersAttached = false;

function scheduleReload(key, fn, delay = 180) {
  clearTimeout(debounceTimers[key]);
  debounceTimers[key] = setTimeout(() => {
    try { fn(); } catch (e) { console.warn(`Realtime reload failed (${key}):`, e); }
  }, delay);
}

function reloadScope(scope) {
  const app = window.app;
  if (!app) return;
  if (scope === 'tasks' || scope === 'all') {
    scheduleReload('tasks', () => app.loadTasks && app.loadTasks());
  }
  if (scope === 'projects' || scope === 'all') {
    scheduleReload('projects', () => app.loadP2Projects && app.loadP2Projects());
  }
  if (scope === 'goals' || scope === 'all') {
    scheduleReload('goals', () => app.loadGoals && app.loadGoals());
  }
  if (scope === 'notes' || scope === 'all') {
    scheduleReload('notes', () => app.loadNotes && app.loadNotes());
  }
  if (scope === 'prefs' || scope === 'all') {
    scheduleReload('prefs', async () => {
      if (!supabase) return;
      const { data } = await supabase.auth.getUser();
      if (data?.user && window.__applySyncedUser) {
        window.__applySyncedUser(data.user);
      }
      if (app.applyUserPrefs) app.applyUserPrefs(false);
      if (app.renderAll) app.renderAll();
      if (app.renderNotes) app.renderNotes();
    }, 120);
  }
}

export function broadcastSync(scope = 'all') {
  if (!activeChannel) return;
  try {
    activeChannel.send({
      type: 'broadcast',
      event: 'dm2_sync',
      payload: { scope, ts: Date.now() },
    });
  } catch (e) {}
}

export function startRealtimeSync(userId) {
  if (!supabase || !userId) return;
  if (activeUserId === userId && activeChannel) return;
  stopRealtimeSync();
  activeUserId = userId;

  const channel = supabase
    .channel(`dm2-sync-${userId}`, {
      config: { broadcast: { self: false } },
    })
    // Instant cross-device broadcast (works even without DB replication enabled)
    .on('broadcast', { event: 'dm2_sync' }, ({ payload }) => {
      reloadScope(payload?.scope || 'all');
    })
    // Direct Postgres CDC changes (for multi-tab / external edits when enabled)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `user_id=eq.${userId}` }, () => {
      reloadScope('tasks');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'projects', filter: `user_id=eq.${userId}` }, () => {
      reloadScope('projects');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'yearly_goals', filter: `user_id=eq.${userId}` }, () => {
      reloadScope('goals');
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'notes', filter: `user_id=eq.${userId}` }, () => {
      reloadScope('notes');
    });

  channel.subscribe();
  activeChannel = channel;

  if (!focusListenersAttached) {
    focusListenersAttached = true;
    const onWake = () => {
      if (document.visibilityState === 'visible' && activeUserId) {
        reloadScope('all');
      }
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
  }
}

export function stopRealtimeSync() {
  Object.keys(debounceTimers).forEach((k) => clearTimeout(debounceTimers[k]));
  debounceTimers = {};
  if (activeChannel && supabase) {
    try { supabase.removeChannel(activeChannel); } catch (e) {}
  }
  activeChannel = null;
  activeUserId = null;
}
