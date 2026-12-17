# Eric's Media Corner — Cloudflare R2 Worker

This Worker is the private storage gateway for the separate Media Corner page. The R2 bucket must remain private: do not enable public access or attach a public bucket domain.

## One-time Cloudflare setup

You can do this from a phone using the Cloudflare dashboard; Wrangler is optional. In Cloudflare, create a Standard R2 bucket named `erics-media-corner`, then open **Workers & Pages → Create → Worker → Edit code**. Paste the contents of `worker.js`, save and deploy. In the Worker settings, add an R2 bucket binding named `MEDIA_BUCKET` pointing to `erics-media-corner`; add the variable `SUPABASE_URL` with your existing project URL; add `SUPABASE_ANON_KEY` and `DOWNLOAD_SECRET` as encrypted secrets. Set `SITE_ORIGIN` to `https://ericdealshub.github.io`, `MAX_STORAGE_BYTES` to `10000000000`, and `UPLOAD_PART_BYTES` to `33554432`. Then copy the deployed `workers.dev` URL into `assets/js/config.js` as `MEDIA_API_URL`.

The command-line instructions below are an alternative deployment route.

1. Sign in to Cloudflare and open **R2 Object Storage**.
2. Create a Standard bucket named `erics-media-corner` (exact spelling).
3. Enable the Workers & Pages service if prompted.
4. From the repository root, install Wrangler in a terminal environment:
   `npm install -g wrangler`
5. Authenticate Wrangler:
   `wrangler login`
6. Add the Supabase project URL as a Worker variable. Update `SUPABASE_URL` in `wrangler.toml` if your project changes.
7. Add the two secrets (never commit these values):
   ```sh
   wrangler secret put SUPABASE_ANON_KEY --config cloudflare/wrangler.toml
   wrangler secret put DOWNLOAD_SECRET --config cloudflare/wrangler.toml
   ```
   Use the Supabase publishable key (or legacy anon public key) for the first secret. For DOWNLOAD_SECRET, use a long random secret (at least 32 random bytes).
8. Deploy:
   ```sh
   wrangler deploy --config cloudflare/wrangler.toml
   ```
9. Copy the deployed Worker URL (usually `https://erics-media-corner.<account>.workers.dev`).
10. Put that URL in `assets/js/config.js` as `MEDIA_API_URL`, without a trailing slash, then commit the configuration update.

If your Cloudflare account requires a payment method to activate R2 billing, do not enable a paid plan or proceed unless you accept the account's billing terms. The app is configured to stop uploads at 10 GB, but Cloudflare usage and billing should still be monitored.

## Supabase setup

Run `media-corner-setup.sql` in the SQL Editor of the existing Supabase project. This creates a separate metadata table with row-level security. It does not alter the existing public content table, public storage bucket, profile, or authentication setup.

## Security model

- Users must sign in through the existing Supabase Auth project.
- The Worker validates the Supabase access token and checks membership in `hub_admins` on every storage API request.
- R2 bucket access is private and available only through this Worker.
- Object keys are scoped to the authenticated Supabase user ID.
- Download links are HMAC-signed and expire after 24 hours.
- File metadata is protected by Supabase RLS and only an approved administrator can read or modify their own rows.
- Never put a Supabase service-role key or R2 access secret in browser code or GitHub.

## Upload design and limits

- Multipart uploads use 32 MiB parts. Parts are uploaded sequentially and retried up to three times.
- Upload IDs and completed-part ETags are saved in browser local storage. If a transfer is interrupted, reselect the same file (same name, size and last-modified time) to resume it.
- R2's platform maximum is 4.995 TiB, but this implementation uses 32 MiB parts and a 10,000-part limit, so its configured per-object ceiling is approximately 312.5 GiB. Files above 6 GB are supported by the multipart design; the separate 10 GB per-user quota is the practical limit for this free-only setup.
- The configured per-user storage ceiling is 10 GB to stay within the R2 free storage allowance. It is a safety ceiling, not a promise that every other Cloudflare operation or account service will always remain free.
- R2 free allowance: 10 GB-month Standard storage, 1 million Class A operations, 10 million Class B operations and no internet egress fee. Above the free storage allowance, Standard storage is charged per GB-month. A 100 GB library is not free.
- Folder names and hierarchy are stored in the private Supabase metadata table; the underlying R2 object key is opaque and never publicly exposed.

## Testing before personal use

1. Run the SQL script.
2. Deploy the Worker and set `MEDIA_API_URL`.
3. Sign into `media.html` with the existing admin account.
4. Upload a small image, audio file, video and document.
5. Upload a folder with nested subfolders and verify the displayed paths.
6. Interrupt a large upload, reselect the same file and verify it resumes.
7. Verify a non-admin account cannot access the page's data or Worker API.
8. Verify a copied download link stops working after 24 hours.
9. Confirm the R2 bucket has no public domain and public access remains disabled.

The GitHub Pages frontend and this Worker cannot be fully live-tested from the repository connector. Deployment, secrets, SQL execution and real large-file tests must be completed in the Cloudflare/Supabase accounts.
