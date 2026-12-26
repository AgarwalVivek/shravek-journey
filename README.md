# Shravek Journey

A beautiful couple & family journey website — milestones, travel adventures, baby moments, and photo memories all in one place.

## How to Customize

Edit `js/data.js` to add your own:
- **Timeline milestones** — dating, engagement, wedding, baby, etc.
- **Travel adventures** — destinations with dates and descriptions
- **Baby journey** — pregnancy/baby milestones
- **Pregnancy story** — a dedicated month-by-month photo and video journey
- **Friends & colleagues** — a dedicated gallery at `/colleagues`
- **Gallery** — replace emoji placeholders with actual image paths

The pregnancy story is available at `pregnancy.html`. Its optimized Azure media
manifest is generated in `js/pregnancy-media.js`.

To add or replace a chapter while preserving each folder's natural filename
order:

```powershell
.\sync-pregnancy-folder.ps1 `
  -SourcePath 'D:\pregnancy-journey\welcome-home-baby-202608' `
  -Chapter 'welcome-home' `
  -AltPrefix 'Welcome home memory'
```

Pass multiple source folders as an array when one chapter spans more than one
folder. The folders are processed in the order provided.

The script optimizes and uploads supported images/videos, prefixes blob names
with their sequence, and records each original filename and order in the media
manifest. Sort the source folder by **Name** to preview the website sequence.

## Adding Photos

1. Place images in the `images/` folder
2. Update `js/data.js` gallery entries:
   ```js
   { image: 'images/photo1.jpg', caption: 'Our Wedding' }
   ```

## Deployment

This is a static site — deploy to Azure Static Web Apps, GitHub Pages, or any static host.

### Four-Month Birthday

The private album is at `/4-month-birthday` (also accessible through
`/album.html?album=4-month-birthday`). It uses the existing family
`SITE_ACCESS_USERNAME`, `SITE_ACCESS_PASSWORD` and `SITE_ACCESS_SECRET`, not the
separate Baby Shower credentials.
It has a birthday-specific full-photo hero, portrait keepsake, memory counters,
and photo/film filters. Private photo records may mark `hero` and `portrait`
images independently of gallery order. Otherwise the hero uses the first album
photograph and the framed portrait uses the next, without public image URLs.

In **Admin > Photos > Four-Month Birthday (Private)**, select multiple JPEG,
PNG, WebP or GIF images (up to 30 MB each) and MP4, MOV or WebM videos (up to
128 MB each), optionally enter a shared caption, and upload. Each batch is
uploaded in natural filename order; later batches
appear after earlier ones. Successfully saved files are skipped if a partial
batch is retried. The private gallery also supports permanently deleting photos.

The API uses `STORAGE_CONNECTION_STRING` to create the private
`private-birthday-photos` container on first upload. The storage credentials must
allow container creation, reads, writes and deletes; the storage account's Blob
CORS settings must permit `PUT` from the site's origin, as for existing hero
uploads. Do not enable public access on this container. The API refuses to use
it if public access is enabled. Do not upload these images to the public
`photos` container or use the generic Add Photo / Bulk Photo Manager.

Birthday metadata is kept separately from public photo records. Both the
metadata and image endpoints require family login or admin authorization;
media responses are proxied through the API with `private, no-store` caching.
Video playback supports authenticated byte ranges, bounded to 8 MB per range
request, so clips can start playing and seek without loading the complete file.
Direct blob URLs cannot be read anonymously; upload links grant only temporary
write/create access. An interrupted upload may leave an unlisted private blob.
This feature requires the Azure API and storage, not a static-only host.

Run the API regression tests with `cd api; npm test`. Deploy both the site and
API changes before uploading birthday photos.

### Avika's First Christmas

`/first-christmas` (`firstchristmas.html`) is a separate, unlisted page: it is
not linked from the site and anyone with the link can view it without logging
in. Visitors can open each photo full screen, download it as a full-quality
JPEG, or download every photo as one ZIP.

To publish or replace the photos from one or more folders (processed in the
order given, each in natural filename order):

```powershell
.\sync-first-christmas.ps1 -SourcePath 'C:\path\to\camera-photos', 'C:\path\to\whatsapp-photos'
```

When only appending new photos after the existing ones, add `-SkipExisting` to
upload just the new files (the ZIP and photo list are always refreshed).

The script strips camera/GPS metadata, creates thumbnail, viewing and download
sizes, uploads them and the ZIP under `first-christmas-2026/` in the public
`photos` container, and regenerates `js/firstchristmas-media.js`.

### Family Access

The galleries at `/babyphotoshoot` and `/colleagues` (including their `.html`
URLs) are public and do not require a password. All other journey pages retain
the access gate in `js/site-access.js`. The Baby Shower pages use their own
`BABY_SHOWER_ACCESS_USERNAME` and `BABY_SHOWER_ACCESS_PASSWORD`; the remaining
private pages use `SITE_ACCESS_USERNAME` and `SITE_ACCESS_PASSWORD`.
`SITE_ACCESS_SECRET` signs the separate seven-day HttpOnly login cookies.
Baby Shower sharing sends the normal page URL and its username/password rather
than creating a signed, single-use URL. Admins can send the prepared invitation
by email or open it directly in WhatsApp.

## Tech Stack

- Vanilla HTML / CSS / JavaScript
- Google Fonts (Cormorant Garamond + Jost)
- No build step required
