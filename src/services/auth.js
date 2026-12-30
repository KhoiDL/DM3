import { supabase } from '../lib/supabase.js';
import { startAuthDashboardAnim, stopAuthDashboardAnim } from './authDashboardAnim.js';
import { startRealtimeSync, stopRealtimeSync, broadcastSync } from './realtimeSync.js';

let currentAuthUser = null;
let currentAuthEmail = null;
let authMode = 'signin'; // 'signin' | 'signup'

window.__applySyncedUser = (user) => {
  if (user) {
    currentAuthUser = user;
    currentAuthEmail = user.email || currentAuthEmail;
  }
};

export function getCurrentAuthUser() {
  return currentAuthUser;
}

export function getCurrentAuthEmail() {
  return currentAuthEmail;
}

export function getUserPreferences() {
  return currentAuthUser?.user_metadata || {};
}

export async function saveUserPreferences(patch) {
  if (!supabase || !currentAuthUser) return;
  currentAuthUser.user_metadata = {
    ...(currentAuthUser.user_metadata || {}),
    ...patch,
  };
  try {
    const { data, error } = await supabase.auth.updateUser({ data: patch });
    if (error) {
      console.error('Failed to save user preferences to DB:', error);
    } else if (data?.user) {
      currentAuthUser = data.user;
      broadcastSync('prefs');
    }
  } catch (err) {
    console.error('Exception saving user preferences:', err);
  }
}

export function switchAuthTab(mode) {
  authMode = mode;
  const tabIn = document.getElementById('authTabSignIn');
  const tabUp = document.getElementById('authTabSignUp');
  const title = document.getElementById('authModalTitle');
  const submitBtn = document.getElementById('authSubmitBtn');
  const alertEl = document.getElementById('authAlert');
  if (alertEl) alertEl.style.display = 'none';

  if (mode === 'signup') {
    if (tabIn) tabIn.classList.remove('active');
    if (tabUp) tabUp.classList.add('active');
    if (title) title.textContent = 'Create Account';
    if (submitBtn) submitBtn.textContent = 'Sign Up';
  } else {
    if (tabUp) tabUp.classList.remove('active');
    if (tabIn) tabIn.classList.add('active');
    if (title) title.textContent = 'Daily Management';
    if (submitBtn) submitBtn.textContent = 'Sign In';
  }
}

export function showAuthAlert(msg, isError = true) {
  const el = document.getElementById('authAlert');
  if (!el) return;
  el.style.display = 'block';
  el.style.background = isError ? 'rgba(230, 57, 70, 0.1)' : 'rgba(0, 155, 119, 0.1)';
  el.style.color = isError ? 'var(--status-late)' : 'var(--status-readytodeploy)';
  el.style.border = isError ? '1px solid rgba(230, 57, 70, 0.25)' : '1px solid rgba(0, 155, 119, 0.25)';
  el.textContent = msg;
}

export async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!supabase) {
    showAuthAlert('Supabase client is not configured. Check your .env variables.');
    return;
  }
  const email = document.getElementById('authEmailInput').value.trim();
  const password = document.getElementById('authPasswordInput').value;
  const submitBtn = document.getElementById('authSubmitBtn');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Processing...';

  try {
    if (authMode === 'signup') {
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) throw error;
      if (data?.session) {
        currentAuthUser = data.user;
        currentAuthEmail = data.user.email;
        closeAuthModal();
        updateAuthUI();
        if (window.app) window.app.loadTasks();
      } else {
        showAuthAlert('Account created! Please check your email to confirm registration or sign in.', false);
      }
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      currentAuthUser = data.user;
      currentAuthEmail = data.user.email;
      closeAuthModal();
      updateAuthUI();
      if (window.app) {
        if (window.app.applyUserPrefs) window.app.applyUserPrefs(true);
        window.app.loadTasks();
        window.app.loadP2Projects();
        window.app.loadGoals();
        window.app.loadNotes();
      }
      startRealtimeSync(data.user.id);
    }
  } catch (err) {
    showAuthAlert(err.message || 'Authentication failed. Please check credentials.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = authMode === 'signup' ? 'Sign Up' : 'Sign In';
  }
}

export async function handleSupabaseSignOut() {
  if (window.gcalSync) window.gcalSync.resetSession();
  stopRealtimeSync();
  if (supabase) await supabase.auth.signOut();
  currentAuthUser = null;
  currentAuthEmail = null;
  if (window.app) {
    window.app.tasks = [];
    window.app.goals = [];
    window.app.notes = [];
    window.app._p2Projects = [];
    window.app._currentP2ProjectId = null;
    window.app._p2CollapsedNodes = new Set();
    window.app._p2AutoArchiving = new Set();
    if (window.app.closeP2Detail) window.app.closeP2Detail();
    window.app.renderAll();
    window.app.renderGoals();
    window.app.renderNotes();
  }
  const profileModal = document.getElementById('profileModal');
  if (profileModal) profileModal.classList.remove('active');
  updateAuthUI();
  openAuthModal();
}

export function openAuthModal() {
  document.body.classList.add('auth-locked');
  const m = document.getElementById('authModal');
  if (m) m.style.display = 'flex';
  startAuthDashboardAnim();
}

export function closeAuthModal() {
  // Visitors must remain on the landing page until successfully signed in
  if (!currentAuthUser) {
    openAuthModal();
    return;
  }
  stopAuthDashboardAnim();
  document.body.classList.remove('auth-locked');
  const m = document.getElementById('authModal');
  if (m) m.style.display = 'none';
}

export function handleProfilePillClick() {
  if (window.app && window.app.closeMobileSidebar) {
    window.app.closeMobileSidebar();
  }
  if (currentAuthUser) {
    if (window.app && window.app.openProfileModal) {
      window.app.openProfileModal();
    } else {
      const m = document.getElementById('profileModal');
      if (m) m.classList.add('active');
    }
  } else {
    openAuthModal();
  }
}

export function updateAuthUI() {
  const initialEl = document.getElementById('userAvatarInitial');
  const emailHeaderEl = document.getElementById('headerUserEmail');
  const modalEmailEl = document.getElementById('modalUserEmail');
  const modalIdEl = document.getElementById('modalUserId');

  if (currentAuthUser && currentAuthEmail) {
    const initial = currentAuthEmail.charAt(0).toUpperCase();
    if (initialEl) initialEl.textContent = initial;
    if (emailHeaderEl) emailHeaderEl.textContent = currentAuthEmail;
    if (modalEmailEl) modalEmailEl.textContent = currentAuthEmail;
    if (modalIdEl) modalIdEl.textContent = currentAuthUser.id;
    if (window.app) window.app.userEmail = currentAuthEmail;
  } else {
    if (initialEl) initialEl.textContent = '?';
    if (emailHeaderEl) emailHeaderEl.textContent = 'Sign In';
    if (modalEmailEl) modalEmailEl.textContent = 'Not Signed In';
    if (modalIdEl) modalIdEl.textContent = 'None';
    if (window.app) window.app.userEmail = 'Not Signed In';
  }
}

export async function initAuthSession() {
  if (!supabase) {
    openAuthModal();
    updateAuthUI();
    return;
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (session && session.user) {
    currentAuthUser = session.user;
    currentAuthEmail = session.user.email;
    closeAuthModal();
    updateAuthUI();
    if (window.gcalSync) window.gcalSync.loadForCurrentUser(session);
    if (window.app) {
      if (window.app.applyUserPrefs) window.app.applyUserPrefs(true);
      window.app.loadTasks();
      window.app.loadP2Projects();
      window.app.loadGoals();
      window.app.loadNotes();
    }
    startRealtimeSync(session.user.id);
  } else {
    openAuthModal();
    updateAuthUI();
  }

  supabase.auth.onAuthStateChange((_event, nextSession) => {
    if (nextSession && nextSession.user) {
      const isNew = !currentAuthUser || currentAuthUser.id !== nextSession.user.id;
      currentAuthUser = nextSession.user;
      currentAuthEmail = nextSession.user.email;
      closeAuthModal();
      updateAuthUI();
      if (window.gcalSync && (isNew || nextSession.provider_token)) {
        if (isNew) window.gcalSync.resetSession();
        window.gcalSync.loadForCurrentUser(nextSession);
      }
      if (isNew && window.app) {
        window.app._p2Projects = [];
        window.app._currentP2ProjectId = null;
        window.app._p2CollapsedNodes = new Set();
        if (window.app.closeP2Detail) window.app.closeP2Detail();
        window.app.loadTasks();
        window.app.loadP2Projects();
        window.app.loadGoals();
        window.app.loadNotes();
      }
      startRealtimeSync(nextSession.user.id);
    } else {
      currentAuthUser = null;
      currentAuthEmail = null;
      stopRealtimeSync();
      if (window.gcalSync) window.gcalSync.resetSession();
      if (window.app) {
        window.app.tasks = [];
        window.app.goals = [];
        window.app.notes = [];
        window.app._p2Projects = [];
        window.app._currentP2ProjectId = null;
        window.app._p2CollapsedNodes = new Set();
        if (window.app.closeP2Detail) window.app.closeP2Detail();
        window.app.renderAll();
      }
      updateAuthUI();
      openAuthModal();
    }
  });
}
