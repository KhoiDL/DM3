# Supabase Database & Storage

This directory tracks database migrations and setup notes for the Supabase project used by `src/services/dataAdapter.js` and `src/lib/storage.js`.

## Tables Used by the App
- `tasks` — tasks, Kanban/Matrix fields, recurring settings, project/parent/dependency links, and Gantt baseline dates
- `projects` — P2 projects, milestones, and baseline timestamps
- `yearly_goals` — yearly goals and milestone progress
- `notes` — rich-text notes, folders, bookmarks, and cross-links

## Storage Buckets
- `task-attachments` — uploaded task images (`<user_id>/<task_id>_...`)
- `note-attachments` — uploaded inline note images (`<user_id>/<note_id>_...`)

## Tracking Migrations with Supabase CLI
If you want to pull your live schema into `supabase/migrations/`:

```bash
npx supabase init
npx supabase link --project-ref <your-project-ref>
npx supabase db pull
```
