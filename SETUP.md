# Eric's Web Hub — upgraded publishing platform

This package replaces the original simple landing page with a public content hub and a private publishing dashboard.

## What is included

- Public homepage with Projects, Articles, Resources and Media sections.
- Search and filters for published content.
- Detail view for project/article entries.
- Image previews, browser video/audio players and document download links.
- Private admin login.
- Create, edit, publish/unpublish and delete entries.
- Upload individual photos, videos, audio and common documents.
- Bulk-upload a complete folder using the browser folder picker; upload preserves nested relative paths and creates a library entry for each file.
- Edit your public About/Bio section from the dashboard: upload a profile photo, write a biography, list qualifications and attach certificate files.
- Drafts remain private; only published entries are visible publicly.
- Supabase Row Level Security (RLS) policies and a public-read/private-write media bucket.
- Existing Google Search Console verification tag and GitHub Pages canonical URL retained.

## Important: backend connection is required

A static GitHub Pages site cannot safely store uploads or protect an admin dashboard by itself. This version uses Supabase for authentication, database records and file storage.

Supabase Free currently includes 1 GB storage and a 50 MB maximum per file. The Free plan also has bandwidth limits and projects can pause after a week of inactivity. Check current limits before uploading large media collections:
- https://supabase.com/pricing
- https://supabase.com/docs/guides/storage/uploads/file-limits

The frontend has no secret/service-role key. Do not put a secret key in the browser.

## Setup checklist

### 1. Create a Supabase project

1. Open https://supabase.com/dashboard
2. Create a new project called `erics-web-hub`.
3. Choose a strong database password and keep it private.
4. Wait for the project to finish provisioning.

### 2. Create the database and storage rules

1. Open your project in Supabase.
2. Go to **SQL Editor**.
3. Choose **New query**.
4. Open `supabase-setup.sql` from this ZIP, copy all its contents and paste them into SQL Editor.
5. Run the script. It creates the tables, security policies and `hub-media` storage bucket. If you already ran an earlier version of the setup SQL, run this updated script again; it adds the `hub_profile` table and its policies without deleting your existing entries.

### 3. Create your private admin account

1. In Supabase, open **Authentication → Users**.
2. Choose **Add user** / **Create new user**.
3. Enter your email and a strong password. Disable public sign-ups if the setting is available.
4. Create the user and copy its **User UID**.
5. Open **SQL Editor** and run this command, replacing the placeholder with the exact UID:

```sql
insert into public.hub_admins (user_id)
values ('PASTE-YOUR-USER-UUID-HERE');
```

Only accounts in `hub_admins` can publish or manage content. Never share your password or UID publicly.

### 4. Connect the website to Supabase

1. In Supabase, open **Project Settings → API** (sometimes labelled **API Keys**).
2. Copy the **Project URL**.
3. Copy the **publishable key** (or legacy `anon` public key).
4. Open `assets/js/config.js` in the website folder.
5. Replace `YOUR_SUPABASE_PROJECT_URL` and `YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY` with the two values.
6. Do not use a `service_role`, `secret`, or private key.

Example format only:

```js
window.HUB_CONFIG = {
  SUPABASE_URL: "https://your-project-ref.supabase.co",
  SUPABASE_ANON_KEY: "your-public-publishable-key",
  STORAGE_BUCKET: "hub-media"
};
```

### 5. Publish to GitHub Pages

Upload the **contents** of this package to the root of your existing repository `ericdealshub/eric-searchable-site`, replacing the old `index.html` and `style.css` and adding the new files/folders. Keep the folder structure exactly as provided.

Commit the changes. GitHub Pages should publish the updated site at:

https://ericdealshub.github.io/eric-searchable-site/

### 6. Test

- Open the public website and confirm it loads.
- Open `https://ericdealshub.github.io/eric-searchable-site/admin.html`.
- Sign in using the Supabase admin account.
- Publish a small test project and one small image.
- Open the public homepage in a separate tab and confirm the published content appears.
- Test a draft: it should appear in the admin list but not publicly.
- In the dashboard, find **Profile & qualifications**. Add your display name, short bio, profile photo, qualifications (one per line), and optional certificate files. Save, then check the public About section.

## Bulk folder uploads

In the admin dashboard, use **Upload a complete folder**:

1. Tap **Select folder** and choose the folder on your device.
2. The dashboard displays the number of files and total size.
3. Choose whether the files should be published immediately or saved as drafts.
4. Tap **Upload folder contents** and keep the page open until it finishes.
5. Every file becomes its own library item. Its relative subfolder path is retained in Storage and noted in the entry details/tags. Image, video and audio files appear in Media; other files appear in Resources.

The browser folder picker does not include empty directories. Folder selection support varies by browser and Android file manager. If your phone does not offer folder selection, try Chrome's latest version or upload files individually. Uploads are processed one at a time; a failed file is reported and does not stop the remaining files.

## Profile and qualifications

The dashboard's **Profile & qualifications** panel controls the public About section:
- Profile photo: upload one image; a placeholder appears until you add one.
- Display name and biography: editable text fields.
- Qualifications: enter each qualification on its own line.
- Certificate files: optionally attach multiple image/PDF/DOC/DOCX files. These become public links on your About section, so upload only certificates you are comfortable sharing publicly. Hide personal ID numbers, dates of birth, home addresses and other sensitive details before uploading.

## Contact links

The public site includes:
- Telephone: `0752532359`
- WhatsApp: `https://wa.me/256752532359`
- TikTok: `https://www.tiktok.com/@erickakooza`
- YouTube: `https://www.youtube.com/@eric_deals_hub_ug`

## Supported uploads and limits

- Images: JPG, PNG, GIF, WebP, SVG (SVG uploads depend on browser/storage MIME type).
- Video: common browser-supported formats such as MP4 and WebM.
- Audio: common browser-supported formats such as MP3, WAV and OGG.
- Documents: PDF, DOC/DOCX, PPT/PPTX, XLS/XLSX, TXT, CSV and ZIP.
- Supabase Free currently limits individual uploads to 50 MB. The admin form rejects larger files before upload.
- Public media files are readable by anyone because they are published on the public website. Do not upload private, copyrighted or sensitive files unless you have permission.

## Notes and current limitations

- This is a static-site dashboard backed by Supabase; it does not require a separate server.
- Public visitors can read only published records. Authenticated users not in `hub_admins` cannot publish, edit or delete.
- Deleting an entry removes its database record. The uploaded file remains in Storage, so remove unused files from the `hub-media` bucket in Supabase Storage when appropriate.
- Editing an entry and selecting a new file replaces the file reference but does not automatically delete the old stored file.
- The first deployment still requires you to create the Supabase project and enter its public connection values. I cannot create accounts or access your private Supabase credentials on your behalf.
- GitHub Pages is static hosting; do not put passwords, database passwords, or service-role keys in the repository.

## SEO

The existing Google verification meta tag is preserved. The sitemap and robots.txt remain configured for the existing GitHub Pages URL. After deploying, inspect the homepage in Google Search Console and request indexing if needed.


## Eric's Media Corner — private personal cloud library

A separate private file manager is available at `media.html`. It reuses the existing Supabase administrator sign-in but does not change the public Projects, Articles, Resources, Media, profile or publishing dashboard.

### Storage and cost

The private library uses a separate private Cloudflare R2 bucket for the actual file bytes and the existing Supabase project for private file metadata and authentication. The free R2 allowance includes 10 GB-month of Standard storage, 1 million Class A operations and 10 million Class B operations monthly, with no internet egress charge. The new-customer Standard storage rate from 1 January 2027 is US$0.0185/GB-month; therefore 100 GB is approximately US$1.67/month for storage alone, before applicable taxes or other usage. The implementation is initially configured to stop uploads at 10 GiB to avoid intentionally exceeding the free storage allowance. A true 100 GB library cannot be guaranteed at UGX 0.

R2 supports multipart uploads up to 4.995 TiB per object, so files above 6 GB are technically supported by the storage backend. Multipart uploads use 32 MiB parts, retry failed parts and store resume state in the browser.

### Activation

1. Run `media-corner-setup.sql` in the existing Supabase SQL Editor.
2. Follow `cloudflare/README.md` to create the private R2 bucket, configure Worker secrets and deploy the Worker.
3. Set `MEDIA_API_URL` in `assets/js/config.js` to the deployed Worker URL.
4. Open `https://ericdealshub.github.io/eric-searchable-site/media.html` and sign in with the existing administrator account.

Keep the R2 bucket private. Never add a public bucket domain, Supabase service-role key or R2 secret to frontend code. The existing `hub-media` bucket remains public for already-published public content; it is separate from the private Media Corner bucket.

### Current implementation boundaries

Folder upload preserves folder paths in the private metadata table. Rename and move update the stored folder/name metadata without copying large objects. Temporary download links expire after 10 minutes. To resume an interrupted upload, reselect the same file on the same browser/device. The browser must remain open during an active transfer. A real multi-gigabyte upload, interruption recovery, streaming and access-control test must be performed after deployment; GitHub repository access alone cannot verify Cloudflare resources or private account settings.
