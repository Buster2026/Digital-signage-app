# LumaScreen

LumaScreen is a cloud-backed digital signage dashboard and browser player. The dashboard is an installable web app; TVs and other screens use the `/player` browser link. Supabase Auth handles account creation and sign-in, while Supabase stores uploaded media, playlists, and paired-screen state, so closing the dashboard does not stop a published screen.

## What is included

- Dashboard for a content library, editable playlists, reusable templates, and a room-grouped screen directory.
- YouTube and Google Slides links, direct image/video/audio links, and image/video/audio uploads. Image uploads include draggable crop, zoom, and 16:9, 4:3, square, and portrait presets.
- A TV/browser pairing flow using a temporary eight-character code.
- A legacy JavaScript fallback for TV browsers as old as Chromium 38, Safari 10.1, and Firefox 45.
- Playlist publishing, screen move/unpair actions, player fullscreen control, and per-screen play/pause/previous/next/blackout controls.
- Screen cards preview the current playlist item and sync its identity and playback state every five seconds. Pausing a Google Slides deck stops its autoplay; resuming reloads the deck.
- Phone-friendly screen cards, labeled bottom navigation, and touch-sized playback controls.
- Create and remove custom templates; pair and move screens into existing or newly created rooms.
- Installable PWA dashboard/player, with a cached app shell and best-effort caching of public images and uploaded media.
- Account-backed workspaces with separate screens and content, a workspace switcher, and email-bound invitation links for teammates.
- Local demo mode for exploring the dashboard without cloud credentials. Its pairing code works between tabs in the same browser; pairing actual TVs or other devices requires the cloud setup below.

## Requirements

- Node.js 22 or newer and npm.
- A Supabase project with Supabase Auth enabled.
- A GitHub repository connected to Vercel (or another static web host with SPA rewrites).
- A TV or player device with a browser that supports TLS 1.2 and the media formats you plan to play. Older TV browsers and media codecs vary by model.

## Run locally

```sh
npm install
cp .env.example .env.local
```

Set the Supabase URL and public anon key in `.env.local` to enable cloud mode. Without both, the app opens in local demo mode. Never put a Supabase `service_role` key in a `VITE_` variable or in browser code.

```sh
npm run dev
```

## Set up Supabase

1. Create a Supabase project and open its SQL Editor.
2. Run these migrations in order:
   - [`supabase/migrations/20261208000000_initial.sql`](./supabase/migrations/20261208000000_initial.sql)
   - [`supabase/migrations/20261208010000_locations_and_templates.sql`](./supabase/migrations/20261208010000_locations_and_templates.sql)
   - [`supabase/migrations/20261208020000_clerk_auth.sql`](./supabase/migrations/20261208020000_clerk_auth.sql)
   - [`supabase/migrations/20261219000000_supabase_auth.sql`](./supabase/migrations/20261219000000_supabase_auth.sql)
   - [`supabase/migrations/20261220000000_screen_playback_controls.sql`](./supabase/migrations/20261220000000_screen_playback_controls.sql)
   - [`supabase/migrations/20261220100000_workspaces_and_invites.sql`](./supabase/migrations/20261220100000_workspaces_and_invites.sql)
   - [`supabase/migrations/20261220110000_screen_previews_and_blackout.sql`](./supabase/migrations/20261220110000_screen_previews_and_blackout.sql)
3. Install and authenticate the Supabase CLI, then link this folder to the project:

   ```sh
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   ```

4. In **Authentication → Sign In / Providers**, enable email/password sign-in and allow new users to sign up. Keep email confirmation enabled. In **Authentication → URL Configuration**, set the Site URL to your production app URL and allow redirect patterns for your production app and `http://localhost:5173/**`; invitation links must survive the email-confirmation redirect. Supabase's default email service only sends to project team members and is limited to 2 messages per hour; configure custom SMTP before opening email-confirmed sign-up to the public.
5. Deploy the Edge Functions. `pair-request` and `device-content` are called by TV browsers and validate their pairing codes or device tokens. `device-content` also syncs the current item and receives playback state, including blackout. `approve-device` forwards the Supabase Auth token and selected workspace to a protected RPC; that RPC is only executable by authenticated workspace members and performs the pairing update.

   ```sh
   npx supabase functions deploy pair-request --no-verify-jwt
   npx supabase functions deploy approve-device --no-verify-jwt
   npx supabase functions deploy device-content --no-verify-jwt
   ```

6. Put the project's **Project URL** and **anon/public key** in `.env.local`. After the cutover, remove the old Clerk provider under **Authentication → Third-Party Auth**:

   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLIC_ANON_KEY
   ```

The historical Clerk migration converts owner IDs to text. The Supabase Auth migration keeps those values intact and scopes new data to the signed-in Supabase user ID. Clerk accounts are not automatically transferred, and existing Clerk-owned rows remain stored under their old IDs until explicitly mapped. The public `signage-media` bucket is viewable by paired screens, while uploads and mutations are restricted to members of the owning workspace.

The workspaces migration creates a default studio for existing Supabase accounts and attaches their existing media, playlists, templates, and paired screens without moving the records. New accounts also receive a default workspace. Use the workspace selector in the dashboard to create and switch studios. Owners and admins can create an invitation link from **Manage workspace**; send it to the invited account holder, who must sign in with that exact email address. Links expire after seven days and can be revoked while pending. Workspace data persists across sessions in Supabase; demo mode remains local to the current browser.

The screen preview and blackout migration adds the currently displayed media reference and blackout playback state. Deploy the updated `device-content` Edge Function after applying the migrations so browser players can report their current item and receive blackout changes.

## Deploy from GitHub

1. Push this repository to GitHub and import it into Vercel. The Vercel project uses the repository root and the default Vite build command (`npm run build`) and output directory (`dist`); [`vercel.json`](./vercel.json) provides SPA routing for `/player`.
2. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as Vercel environment variables for Preview and Production, then redeploy. Remove the old `VITE_CLERK_PUBLISHABLE_KEY` variable.
3. Set the Supabase Auth Site URL to your Vercel production URL and allow redirect patterns for `https://YOUR_APP_DOMAIN/**` and `http://localhost:5173/**`, so workspace invitation links continue through email confirmation.
4. Open the production URL on the Mac and sign in. In Chrome, choose **Install LumaScreen** from the browser menu; in Safari, use **File → Add to Dock**.
5. On each TV, open `https://YOUR_APP_DOMAIN/player`. The TV displays a pairing code; on your computer or phone, choose **Pair a screen** in LumaScreen, enter the code, and give the screen a name.
6. Add content, create a playlist, and choose that playlist from the screen's **Publish playlist** menu.

The dashboard and player are served from the hosted site; they do not depend on the Mac remaining open. A player keeps its most recently synced playlist in browser storage and can play cached content during a network interruption, but third-party YouTube/Slides embeds, un-cached video, and cloud updates require connectivity. Browser autoplay rules may require a one-time interaction to enable audio. Content owners must allow the screen browser to access linked/embedded media.

## Checks

```sh
npm run lint
npm run build
```

GitHub Actions runs both checks on pushes and pull requests.
