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
