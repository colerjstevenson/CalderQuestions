# Calder Questions

A private question-and-answer library, built with React, TypeScript, Vite, Cloudflare Workers Static Assets, and Supabase.

## Local development

1. Install Node.js 24 or newer, Docker Desktop, and the Supabase CLI.
2. Copy `.env.example` to `.env.local` and set the local Supabase URL and publishable key from `supabase status`.
3. Start the local Supabase stack in one terminal:

   ```powershell
   supabase start
   ```

4. Apply migrations with `supabase db reset`, then add a private test user in the local Supabase Studio at `http://localhost:54323`.
5. Start the app:

   ```powershell
   npm ci
   npm run dev
   ```

The local Supabase configuration disables public sign-up. Create the private user administratively; the app only sends sign-in links to existing accounts. Local email links can be inspected in the Supabase mail UI at `http://localhost:54324`.

## Checks and deployment

```powershell
npm run typecheck
npm run lint
npm test
npm run build
```

Set the production Supabase URL and publishable key in the Cloudflare deployment environment, then add the production callback URL (`https://<your-domain>/auth/callback`) to Supabase's allowed redirect URLs. Keep sign-up disabled in the hosted Supabase project's Auth settings and provision the account administratively.

Deploy the static app with `npm run deploy`. No Supabase secret/service-role key belongs in this project or in browser environment variables.

## Environment variables

| Variable | Purpose |
|---|---|
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Browser-safe Supabase publishable key (legacy anon keys are accepted by Supabase) |

Never put private keys, backup credentials, extracted messages, or attachment files in `.env` files tracked by source control.
