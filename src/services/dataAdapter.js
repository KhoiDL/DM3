import { supabase } from '../lib/supabase.js';
import { processTaskImages, processNoteBodyImages } from '../lib/storage.js';
import { getCurrentAuthUser, getCurrentAuthEmail } from './auth.js';
import { broadcastSync } from './realtimeSync.js';

function mapToConstraintStatus(status) {
  if (status === 'Done') return 'Done';
  if (status === 'To do' || status === 'Pending') return 'Pending';
  return 'Inprogress';
}

export class SupabaseGasRunner {
  constructor() {
    this._successHandler = null;
    this._failureHandler = null;
  }

  withSuccessHandler(fn) {
    this._successHandler = fn;
    return this;
  }

  withFailureHandler(fn) {
    this._failureHandler = fn;
    return this;
  }

  _resolve(val) {
    if (this._successHandler) {
      setTimeout(() => this._successHandler(val), 0);
    }
  }

  _reject(err) {
    console.error('SupabaseGasRunner error:', err);
    if (this._failureHandler) {
      setTimeout(() => this._failureHandler(err), 0);
    }
  }

  // ─── TASKS ───
  async getTasks() {
    const user = getCurrentAuthUser();
    const email = getCurrentAuthEmail();
    if (!supabase || !user) {
      this._resolve({
        success: true,
        tasks: [],
        userEmail: 'Not Signed In',
        sheetName: 'Tasks',
      });
      return;
    }

    try {
      await this.processRecurringTasks();

      const { data, error } = await supabase
        .from('tasks')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (error) throw error;

      const tasks = (data || []).map((row) => ({
        ID: row.id,
        Title: row.title || '',
        Description: row.description || '',
        DueDate: row.due_date || '',
        Label: row.label || 'General',
        LabelColor: row.label_color || '#0F4C81',
        Priority: row.priority || 'Q2',
        Status: row.status === 'Pending' ? 'To do' : (row.status || 'To do'),
        CreatedAt: row.created_at || new Date().toISOString(),
        UpdatedAt: row.updated_at || new Date().toISOString(),
        IsArchived: !!row.is_archived,
        DoneAt: row.done_at || '',
        Images: Array.isArray(row.images)
          ? row.images
          : (typeof row.images === 'string' ? JSON.parse(row.images || '[]') : []),
        RecurringEnabled: !!row.recurring_enabled,
        RecurringCycle: row.recurring_cycle || '',
        RecurringDay: row.recurring_day || '',
        RecurringLastCreated: row.recurring_last_created || '',
        ProjectId: row.project_id || null,
        ParentTaskId: row.parent_task_id || null,
        DependsOn: Array.isArray(row.depends_on) ? row.depends_on : [],
        Assignee: row.assignee || '',
        SortOrder: (row.sort_order !== null && row.sort_order !== undefined) ? Number(row.sort_order) : null,
        StartDate: row.start_date || '',
        AcceptanceCriteria: row.acceptance_criteria || '',
        IsMilestone: !!row.is_milestone,
        BaselineStart: row.baseline_start || '',
        BaselineDue: row.baseline_due || '',
      }));

      this._resolve({
        success: true,
        tasks,
        userEmail: email,
        sheetName: 'Tasks_' + (email || 'user').split('@')[0],
      });
    } catch (err) {
      this._reject(err);
    }
  }

  async saveTask(taskData) {
    const user = getCurrentAuthUser();
    const email = getCurrentAuthEmail();
    if (!supabase || !user) {
      this._reject(new Error('You must be signed in to save tasks.'));
      return;
    }

    try {
      const id = taskData.ID || 'task_' + Math.random().toString(36).slice(2, 10);
      const now = new Date().toISOString();
      const doneAt = (taskData.Status === 'Done') ? (taskData.DoneAt || now) : null;
      const images = await processTaskImages(taskData.Images || [], id);

      const payload = {
        id,
        user_id: user.id,
        user_email: email,
        title: taskData.Title || 'Untitled Task',
        description: taskData.Description || '',
        due_date: taskData.DueDate || null,
        label: taskData.Label || 'General',
        label_color: taskData.LabelColor || '#0F4C81',
        priority: taskData.Priority || 'Q2',
        status: taskData.Status || 'To do',
        created_at: taskData.CreatedAt || now,
        updated_at: now,
        is_archived: !!taskData.IsArchived,
        done_at: doneAt,
        images,
        recurring_enabled: !!taskData.RecurringEnabled,
        recurring_cycle: taskData.RecurringCycle || null,
        recurring_day: taskData.RecurringDay ? String(taskData.RecurringDay) : null,
        recurring_last_created: taskData.RecurringLastCreated || null,
        project_id: taskData.ProjectId || null,
        parent_task_id: taskData.ParentTaskId || null,
        depends_on: Array.isArray(taskData.DependsOn) ? taskData.DependsOn : [],
        assignee: (taskData.Assignee || '').trim(),
        sort_order: (taskData.SortOrder !== null && taskData.SortOrder !== undefined) ? Number(taskData.SortOrder) : null,
        start_date: taskData.StartDate || null,
        acceptance_criteria: taskData.AcceptanceCriteria || '',
        is_milestone: !!taskData.IsMilestone,
      };
      if (taskData.BaselineStart) payload.baseline_start = taskData.BaselineStart;
      if (taskData.BaselineDue) payload.baseline_due = taskData.BaselineDue;

      let { error } = await supabase.from('tasks').upsert(payload, { onConflict: 'id' });
      if (error && (error.message || '').includes('tasks_status_check')) {
        const retryPayload = { ...payload, status: mapToConstraintStatus(taskData.Status) };
        ({ error } = await supabase.from('tasks').upsert(retryPayload, { onConflict: 'id' }));
      }
      if (error) throw error;

      taskData.ID = id;
      taskData.Images = images;
      taskData.UpdatedAt = now;
      taskData.DoneAt = doneAt || '';
      broadcastSync('tasks');
      this._resolve({ success: true, task: taskData });
    } catch (err) {
      this._reject(err);
    }
  }

  async updateTask(taskData) {
    return this.saveTask(taskData);
  }

  async archiveTask(taskId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error } = await supabase
        .from('tasks')
        .update({ is_archived: true, updated_at: new Date().toISOString() })
        .eq('id', taskId)
        .eq('user_id', user.id);
      if (error) throw error;
      broadcastSync('tasks');
      this._resolve({ success: true, archivedId: taskId });
    } catch (err) {
      this._reject(err);
    }
  }

  async restoreTask(taskId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error } = await supabase
        .from('tasks')
        .update({ is_archived: false, updated_at: new Date().toISOString() })
        .eq('id', taskId)
        .eq('user_id', user.id);
      if (error) throw error;
      broadcastSync('tasks');
      this._resolve({ success: true, restoredId: taskId });
    } catch (err) {
      this._reject(err);
    }
  }

  async deleteTask(taskId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error } = await supabase
        .from('tasks')
        .delete()
        .eq('id', taskId)
        .eq('user_id', user.id);
      if (error) throw error;
      broadcastSync('tasks');
      this._resolve({ success: true, deletedId: taskId });
    } catch (err) {
      this._reject(err);
    }
  }

  // ─── PROJECTS ───
  async getProjects() {
    const user = getCurrentAuthUser();
    if (!supabase || !user) {
      this._resolve({ success: true, projects: [] });
      return;
    }
    try {
      const { data, error } = await supabase
        .from('projects')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      const projects = (data || []).map((r) => ({
        ID: r.id,
        Name: r.name || '',
        Description: r.description || '',
        Color: r.color || '#0071e3',
        Status: r.status || 'Not started',
        DueDate: r.due_date || '',
        IsArchived: !!r.is_archived,
        Milestones: Array.isArray(r.milestones) ? r.milestones : [],
        BaselineSavedAt: r.baseline_saved_at || '',
        CreatedAt: r.created_at || new Date().toISOString(),
        UpdatedAt: r.updated_at || new Date().toISOString(),
      }));
      this._resolve({ success: true, projects });
    } catch (err) {
      this._reject(err);
    }
  }

  async saveProject(data) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) {
      this._reject(new Error('Not signed in'));
      return;
    }
    try {
      const id = data.ID || undefined;
      const payload = {
        user_id: user.id,
        name: data.Name || 'Untitled Project',
        description: data.Description || '',
        color: data.Color || '#0071e3',
        status: data.Status || 'Not started',
        due_date: data.DueDate || null,
        is_archived: !!data.IsArchived,
        milestones: Array.isArray(data.Milestones) ? data.Milestones : [],
        updated_at: new Date().toISOString(),
      };
      if (id) payload.id = id;
      const { data: saved, error } = await supabase
        .from('projects')
        .upsert(payload, { onConflict: 'id' })
        .select()
        .single();
      if (error) throw error;
      broadcastSync('projects');
      this._resolve({ success: true, project: { ...data, ID: saved.id } });
    } catch (err) {
      this._reject(err);
    }
  }

  async archiveProject(projectId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error } = await supabase
        .from('projects')
        .update({ is_archived: true, updated_at: new Date().toISOString() })
        .eq('id', projectId)
        .eq('user_id', user.id);
      if (error) throw error;
      this._resolve({ success: true });
    } catch (err) {
      this._reject(err);
    }
  }

  async deleteProject(projectId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error } = await supabase
        .from('projects')
        .delete()
        .eq('id', projectId)
        .eq('user_id', user.id);
      if (error) throw error;
      this._resolve({ success: true });
    } catch (err) {
      this._reject(err);
    }
  }

  async saveProjectBaseline(projectId, updates, savedAt) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error: pErr } = await supabase
        .from('projects')
        .update({ baseline_saved_at: savedAt, updated_at: new Date().toISOString() })
        .eq('id', projectId)
        .eq('user_id', user.id);
      if (pErr) throw pErr;
      for (const u of updates) {
        const { error: tErr } = await supabase
          .from('tasks')
          .update({ baseline_start: u.baseline_start, baseline_due: u.baseline_due })
          .eq('id', u.id)
          .eq('user_id', user.id);
        if (tErr) throw tErr;
      }
      this._resolve({ success: true });
    } catch (err) {
      this._reject(err);
    }
  }

  async clearProjectBaseline(projectId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error: pErr } = await supabase
        .from('projects')
        .update({ baseline_saved_at: null, updated_at: new Date().toISOString() })
        .eq('id', projectId)
        .eq('user_id', user.id);
      if (pErr) throw pErr;
      const { error: tErr } = await supabase
        .from('tasks')
        .update({ baseline_start: null, baseline_due: null })
        .eq('project_id', projectId)
        .eq('user_id', user.id);
      if (tErr) throw tErr;
      this._resolve({ success: true });
    } catch (err) {
      this._reject(err);
    }
  }

  async batchUpdateTasks(tasks) {
    try {
      for (const t of tasks) {
        await this.updateTask(t);
      }
      this._resolve({ success: true });
    } catch (err) {
      this._reject(err);
    }
  }

  async processRecurringTasks() {
    const user = getCurrentAuthUser();
    const email = getCurrentAuthEmail();
    if (!supabase || !user) return;
    try {
      const todayStr = new Date().toISOString().substring(0, 10);
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const { data: recTasks, error } = await supabase
        .from('tasks')
        .select('*')
        .eq('user_id', user.id)
        .eq('recurring_enabled', true)
        .eq('is_archived', false);

      if (error || !recTasks || recTasks.length === 0) return;

      for (const t of recTasks) {
        const cycle = String(t.recurring_cycle || '').trim().toLowerCase();
        const recDay = parseInt(t.recurring_day || '1', 10);
        const lastCreated = t.recurring_last_created ? String(t.recurring_last_created).substring(0, 10) : '';

        let shouldSpawn = false;
        if (cycle === 'daily') {
          shouldSpawn = lastCreated !== todayStr;
        } else if (cycle === 'weekly') {
          const targetDOW = recDay % 7;
          shouldSpawn = today.getDay() === targetDOW && lastCreated !== todayStr;
        } else if (cycle === 'biweekly') {
          const targetDOW = recDay % 7;
          if (today.getDay() === targetDOW && lastCreated !== todayStr) {
            if (!lastCreated) shouldSpawn = true;
            else {
              const lastDate = new Date(lastCreated + 'T00:00:00');
              const diff = Math.round((today - lastDate) / (1000 * 60 * 60 * 24));
              shouldSpawn = diff >= 14;
            }
          }
        } else if (cycle === 'monthly') {
          const targetDOM = Math.max(1, Math.min(28, recDay));
          shouldSpawn = today.getDate() === targetDOM && lastCreated !== todayStr;
        } else if (cycle === 'quarterly') {
          const targetDOM = Math.max(1, Math.min(28, recDay));
          const isQStart = [0, 3, 6, 9].includes(today.getMonth());
          shouldSpawn = isQStart && today.getDate() === targetDOM && lastCreated !== todayStr;
        } else if (cycle === 'yearly') {
          const start = new Date(today.getFullYear(), 0, 0);
          const diff = today - start;
          const dayOfYear = Math.floor(diff / (1000 * 60 * 60 * 24));
          shouldSpawn = dayOfYear === recDay && lastCreated !== todayStr;
        }

        if (shouldSpawn) {
          const newTaskId = 'task_' + Math.random().toString(36).slice(2, 10);
          const now = new Date().toISOString();
          await supabase.from('tasks').insert({
            id: newTaskId,
            user_id: user.id,
            user_email: email,
            title: t.title,
            description: t.description,
            due_date: todayStr,
            label: t.label,
            label_color: t.label_color,
            priority: t.priority,
            status: 'To do',
            created_at: now,
            updated_at: now,
            is_archived: false,
            images: t.images || [],
            recurring_enabled: false,
          });
          await supabase
            .from('tasks')
            .update({
              recurring_last_created: todayStr,
              updated_at: now,
            })
            .eq('id', t.id)
            .eq('user_id', user.id);
        }
      }
    } catch (e) {
      console.warn('Auto recurring process exception:', e);
    }
  }

  // ─── GOALS ───
  async getGoals() {
    const user = getCurrentAuthUser();
    const email = getCurrentAuthEmail();
    if (!supabase || !user) {
      this._resolve({ success: true, goals: [] });
      return;
    }

    try {
      const { data, error } = await supabase
        .from('yearly_goals')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (error) throw error;

      const goals = (data || []).map((row) => ({
        id: row.id,
        title: row.title || '',
        description: row.description || '',
        category: row.category || 'Career',
        color: row.color || '#0071e3',
        year: row.year || new Date().getFullYear(),
        deadline: row.deadline || '',
        progress: row.progress || 0,
        milestones: Array.isArray(row.milestones) ? row.milestones : [],
        createdAt: row.created_at || '',
        updatedAt: row.updated_at || '',
        userEmail: email,
      }));

      this._resolve({ success: true, goals });
    } catch (err) {
      this._reject(err);
    }
  }

  async saveGoal(goalData) {
    const user = getCurrentAuthUser();
    const email = getCurrentAuthEmail();
    if (!supabase || !user) {
      this._reject(new Error('You must be signed in to save goals.'));
      return;
    }

    try {
      const id = goalData.id || 'goal_' + Math.random().toString(36).slice(2, 10);
      const now = new Date().toISOString();

      const payload = {
        id,
        user_id: user.id,
        user_email: email,
        title: goalData.title || '',
        description: goalData.description || '',
        category: goalData.category || 'Career',
        color: goalData.color || '#0071e3',
        year: Number(goalData.year) || new Date().getFullYear(),
        deadline: goalData.deadline || null,
        progress: Number(goalData.progress) || 0,
        milestones: Array.isArray(goalData.milestones) ? goalData.milestones : [],
        created_at: goalData.createdAt || now,
        updated_at: now,
      };

      const { error } = await supabase.from('yearly_goals').upsert(payload);
      if (error) throw error;

      goalData.id = id;
      goalData.updatedAt = now;
      broadcastSync('goals');
      this._resolve({ success: true, goal: goalData });
    } catch (err) {
      this._reject(err);
    }
  }

  async deleteGoal(goalId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error } = await supabase
        .from('yearly_goals')
        .delete()
        .eq('id', goalId)
        .eq('user_id', user.id);
      if (error) throw error;
      this._resolve({ success: true, deletedId: goalId });
    } catch (err) {
      this._reject(err);
    }
  }

  // ─── NOTES ───
  async getNotes() {
    const user = getCurrentAuthUser();
    const email = getCurrentAuthEmail();
    if (!supabase || !user) {
      this._resolve({
        success: true,
        notes: [],
        userEmail: 'Not Signed In',
        sheetName: 'Notes',
      });
      return;
    }

    try {
      const { data, error } = await supabase
        .from('notes')
        .select('*')
        .eq('user_id', user.id)
        .order('updated_at', { ascending: false });
      if (error) throw error;

      const notes = (data || []).map((row) => ({
        ID: row.id,
        Title: row.title || 'New Note',
        Body: row.body || '',
        Folder: row.folder || 'Notes',
        IsPinned: !!row.is_pinned,
        IsBookmark: !!row.is_bookmark,
        Bookmarks: Array.isArray(row.bookmarks) ? row.bookmarks : [],
        LinkedNoteIds: Array.isArray(row.linked_note_ids) ? row.linked_note_ids : [],
        LinkedTaskIds: Array.isArray(row.linked_task_ids) ? row.linked_task_ids : [],
        Color: row.color || '#FFF9E6',
        IsArchived: !!row.is_archived,
        CreatedAt: row.created_at || '',
        UpdatedAt: row.updated_at || '',
      }));

      this._resolve({
        success: true,
        notes,
        userEmail: email,
        sheetName: 'Notes',
      });
    } catch (err) {
      this._reject(err);
    }
  }

  async saveNote(noteData) {
    const user = getCurrentAuthUser();
    const email = getCurrentAuthEmail();
    if (!supabase || !user) {
      this._reject(new Error('You must be signed in to save notes.'));
      return;
    }

    try {
      const id = noteData.ID || 'note_' + Math.random().toString(36).slice(2, 10);
      const now = new Date().toISOString();
      const processedBody = await processNoteBodyImages(noteData.Body || '', id);

      const payload = {
        id,
        user_id: user.id,
        user_email: email,
        title: noteData.Title || 'New Note',
        body: processedBody,
        folder: noteData.Folder || 'Notes',
        is_pinned: !!noteData.IsPinned,
        is_bookmark: !!noteData.IsBookmark,
        bookmarks: Array.isArray(noteData.Bookmarks) ? noteData.Bookmarks : [],
        linked_note_ids: Array.isArray(noteData.LinkedNoteIds) ? noteData.LinkedNoteIds : [],
        linked_task_ids: Array.isArray(noteData.LinkedTaskIds) ? noteData.LinkedTaskIds : [],
        color: noteData.Color || '#FFF9E6',
        is_archived: !!noteData.IsArchived,
        created_at: noteData.CreatedAt || now,
        updated_at: now,
      };

      const { error } = await supabase.from('notes').upsert(payload);
      if (error) throw error;

      noteData.ID = id;
      noteData.Body = processedBody;
      noteData.UpdatedAt = now;
      broadcastSync('notes');
      this._resolve({ success: true, note: noteData });
    } catch (err) {
      this._reject(err);
    }
  }

  async archiveNote(noteId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error } = await supabase
        .from('notes')
        .update({ is_archived: true, updated_at: new Date().toISOString() })
        .eq('id', noteId)
        .eq('user_id', user.id);
      if (error) throw error;
      broadcastSync('notes');
      this._resolve({ success: true, archivedId: noteId });
    } catch (err) {
      this._reject(err);
    }
  }

  async restoreNote(noteId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error } = await supabase
        .from('notes')
        .update({ is_archived: false, updated_at: new Date().toISOString() })
        .eq('id', noteId)
        .eq('user_id', user.id);
      if (error) throw error;
      broadcastSync('notes');
      this._resolve({ success: true, restoredId: noteId });
    } catch (err) {
      this._reject(err);
    }
  }

  async deleteNote(noteId) {
    const user = getCurrentAuthUser();
    if (!supabase || !user) return;
    try {
      const { error } = await supabase
        .from('notes')
        .delete()
        .eq('id', noteId)
        .eq('user_id', user.id);
      if (error) throw error;
      broadcastSync('notes');
      this._resolve({ success: true, deletedId: noteId });
    } catch (err) {
      this._reject(err);
    }
  }
}

/**
 * Installs `window.google.script.run` while preserving `window.google.accounts` (GIS).
 */
export function installGasBridge() {
  window.google = window.google || {};
  window.google.script = {
    run: new Proxy({}, {
      get(_target, prop) {
        const runner = new SupabaseGasRunner();
        if (typeof runner[prop] === 'function') {
          return runner[prop].bind(runner);
        }
        return (...args) => {
          if (prop === 'withSuccessHandler') return runner.withSuccessHandler(args[0]);
          if (prop === 'withFailureHandler') return runner.withFailureHandler(args[0]);
          console.warn('Unknown GAS method called:', prop);
        };
      },
    }),
  };
}
