// Styles imported in exact cascade order
import './styles/tokens.css';
import './styles/layout.css';
import './styles/projects-gantt.css';
import './styles/views.css';
import './styles/modals.css';
import './styles/goals.css';
import './styles/notes.css';
import './styles/mobile.css';

import {
  switchAuthTab,
  handleAuthSubmit,
  handleSupabaseSignOut,
  openAuthModal,
  closeAuthModal,
  handleProfilePillClick,
  initAuthSession,
} from './services/auth.js';
import { gcalSync } from './services/gcalSync.js';
import { installGasBridge } from './services/dataAdapter.js';
import { DailyApp } from './app/DailyApp.js';
import { registerGlobalEvents } from './app/events.js';

// Install data bridge & global handlers referenced by static HTML attributes
installGasBridge();
window.gcalSync = gcalSync;
window.switchAuthTab = switchAuthTab;
window.handleAuthSubmit = handleAuthSubmit;
window.handleSupabaseSignOut = handleSupabaseSignOut;
window.openAuthModal = openAuthModal;
window.closeAuthModal = closeAuthModal;
window.handleProfilePillClick = handleProfilePillClick;

function bootstrap() {
  const app = new DailyApp();
  window.app = app;
  registerGlobalEvents(app);
  initAuthSession();
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
