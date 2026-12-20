# Daily Management App

Personal productivity workspace featuring **Kanban**, **Eisenhower Matrix**, **Projects (Mindmap & Gantt Chart)**, **All Tasks**, **Yearly Goals**, **Notes**, and **Google Calendar** sync, backed by **Supabase**.

## Project Structure

```text
DM2_Gantt_Config/
├── index.html          # HTML shell & DOM containers (mounts /src/main.js)
├── package.json        # Dependencies (@supabase/supabase-js, vite) & scripts
├── vite.config.js      # Vite dev & build configuration
├── vercel.json         # Vercel SPA routing & build configuration
├── .env.example        # Required environment variables template
├── docs/               # User documentation
├── supabase/           # Supabase schema/migration tracking & notes
├── tests/
│   ├── unit/           # Fast Node smoke/unit tests
│   └── e2e/            # End-to-end browser tests
└── src/
    ├── main.js         # Entry point: imports CSS cascade & boots app
    ├── styles/         # Modular CSS (tokens, layout, views, projects-gantt, goals, notes, modals, mobile)
    ├── lib/            # Supabase client, storage uploads, DOM helpers, constants
    ├── services/       # Auth session, Google Calendar sync, Supabase data adapter
    └── app/            # DailyApp controller, global events, & domain features (tasks, projectsP2, goals, notes)
```

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your credentials:
   ```env
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-anon-key-here
   VITE_GOOGLE_CLIENT_ID=your-google-oauth-client-id.apps.googleusercontent.com
   ```
3. Start the dev server:
   ```bash
   npm run dev
   ```

## Scripts

- `npm run dev` — Start Vite dev server on port 3000
- `npm run build` — Build production bundle to `dist/`
- `npm run preview` — Preview production build locally
- `npm test` — Run unit/smoke tests in `tests/unit/`

## Deployment (Vercel)

- **Root Directory:** `.` (repository root)
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Environment Variables:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_CLIENT_ID`
