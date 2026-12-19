# LumaScreen

LumaScreen is a cloud-backed digital signage dashboard and browser player. The Mac dashboard is an installable web app; TVs and other screens use the `/player` browser link. Clerk authenticates dashboard users, while Supabase stores uploaded media, playlists, and paired-screen state, so closing the dashboard does not stop a published screen.

## What is included

- Dashboard for a content library, editable playlists, reusable templates, and a location-grouped screen directory.
- YouTube and Google Slides links, direct image/video/audio links, and image/video/audio uploads. Image uploads include draggable crop, zoom, and 16:9, 4:3, square, and portrait presets.
- A TV/browser pairing flow using a temporary eight-character code.
- Playlist publishing, screen move/unpair actions, player fullscreen control, heartbeats, and playlist refreshes every 20 seconds.
- Create and remove custom templates; pair and move screens into existing or newly created locations.
- Installable PWA dashboard/player, with a cached app shell and best-effort caching of public images and uploaded media.
- Local demo mode for exploring the dashboard without cloud credentials. Its pairing code works between tabs in the same browser; pairing actual TVs or other devices requires the cloud setup below.

## Requirements

- Node.js 22 or newer and npm.
- A Clerk application and a Supabase project connected through Clerk's third-party authentication integration.
- A GitHub repository connected to Vercel (or another static web host with SPA rewrites).
- A TV or player device with a modern browser.

## Run locally

```sh
npm install
cp .env.example .env.local
```

Set the Supabase URL, public anon key, and Clerk publishable key in `.env.local` to enable cloud mode. Without all three, the app opens in local demo mode. Never put a Supabase `service_role` key or Clerk secret key in a `VITE_` variable or in browser code.

```sh
npm run dev
```

## Set up Supabase

1. Create a Supabase project and open its SQL Editor.
2. Run these migrations in order:
   - [`supabase/migrations/20261208000000_initial.sql`](./supabase/migrations/20261208000000_initial.sql)
   - [`supabase/migrations/20261208010000_locations_and_templates.sql`](./supabase/migrations/20261208010000_locations_and_templates.sql)
   - [`supabase/migrations/20261208020000_clerk_auth.sql`](./supabase/migrations/20261208020000_clerk_auth.sql)
3. Install and authenticate the Supabase CLI, then link this folder to the project:

   ```sh
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   ```

4. In the Clerk Dashboard, activate the Supabase integration and copy the Clerk domain. In Supabase, add Clerk under **Authentication → Sign In / Providers → Third-Party Auth** using that domain. Use Clerk's Supabase setup flow so authenticated session tokens include the `authenticated` role claim. The database policies use the Clerk `sub` claim as the owner ID.
5. Deploy the Edge Functions. `pair-request` and `device-content` are called by unauthenticated TV browsers and validate their pairing codes or device tokens. `approve-device` has gateway JWT verification disabled because it forwards the Clerk token to a protected Supabase RPC; that RPC is only executable by authenticated users and performs the pairing update.

   ```sh
   npx supabase functions deploy pair-request --no-verify-jwt
   npx supabase functions deploy approve-device --no-verify-jwt
   npx supabase functions deploy device-content --no-verify-jwt
   ```

6. In Clerk, add your local and production app domains to the allowed origins/redirect URLs, then put the project's **Project URL**, **anon/public key**, and Clerk **publishable key** in `.env.local`:

   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLIC_ANON_KEY
   VITE_CLERK_PUBLISHABLE_KEY=pk_test_YOUR_CLERK_PUBLISHABLE_KEY
   ```

The migrations convert owner IDs to Clerk's text user IDs and update database/storage policies to compare against the verified Clerk `sub` claim. Existing Supabase Auth UUID-owned rows are not mapped to Clerk accounts and will be inaccessible under Clerk sign-in; back up any data you want to retain before migrating. The public `signage-media` bucket is viewable by paired screens, while uploads and mutations remain owner-scoped.

## Deploy from GitHub

1. Push this repository to GitHub and import it into Vercel. The Vercel project uses the repository root and the default Vite build command (`npm run build`) and output directory (`dist`); [`vercel.json`](./vercel.json) provides SPA routing for `/player`.
2. Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_CLERK_PUBLISHABLE_KEY` as Vercel environment variables for Preview and Production, then redeploy.
3. Add the deployed domain to Clerk's allowed origins and redirect URLs.
4. Open the production URL on the Mac and sign in. In Chrome, choose **Install LumaScreen** from the browser menu; in Safari, use **File → Add to Dock**.
5. On each TV, open `https://YOUR_APP_DOMAIN/player`. In the dashboard choose **Pair a screen**, enter the code shown on the TV, and give the screen a name.
6. Add content, create a playlist, and choose that playlist from the screen's **Publish playlist** menu.

The dashboard and player are served from the hosted site; they do not depend on the Mac remaining open. A player keeps its most recently synced playlist in browser storage and can play cached content during a network interruption, but third-party YouTube/Slides embeds, un-cached video, and cloud updates require connectivity. Browser autoplay rules may require a one-time interaction to enable audio. Content owners must allow the screen browser to access linked/embedded media.

## Checks

```sh
npm run lint
npm run build
```

GitHub Actions runs both checks on pushes and pull requests.
