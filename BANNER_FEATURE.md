# Banner Auto-Fetch Feature

## Overview
This feature allows servers without banners to automatically fetch banners from popular Minecraft server list websites and APIs that have the same IP address. Users can preview and confirm before using.

## How It Works

### 1. **Automatic Banner Sharing** (Local)
When a server is displayed, if it doesn't have a banner, the system checks if any other servers on **your** site with the same IP have a banner. If found, it uses that banner automatically.

**Location:** `findBannerFromDuplicates()` function in `server.js`

### 2. **External Banner Fetching** (UI + Multi-Source APIs)
Server owners can now fetch banners from multiple Minecraft server list sources:

**API Sources (Most Reliable):**
- **minecraftservers.gg** - Dedicated API endpoint, fast & reliable
- **anyserver.pro** - JSON API with thumbnail support

**HTML Scraping Sources (Fallback):**
- **minecraft.buzz** - Modern server list with clean markup
- **minecraftservers.org** - Popular listing site
- **minecraftserverlist.com** - Community-driven listings
- **minecraft-server-list.com** - Alternative listing source
- **planetminecraft.com** - Large community site (limited scraping)

**UI:** Dashboard shows a 🔍 "Fetch" button next to banner upload controls

**Endpoint:** `POST /api/my/servers/:id/fetch-banner`

**Rate Limit:** 3 requests per hour per server

**API Response:**
```json
{
  "ok": true,
  "banner": "https://example.com/banners/server-123.gif"
}
```

## User Experience

### For Server Owners (Step-by-step)
1. Go to your server dashboard and open **Edit Server**
2. Scroll to the **Banner** section
3. Click the 🔍 **Fetch** button to search external sites
4. The button shows "Searching minecraftservers.gg, AnyServer, and other lists..." while loading
5. If found, a preview appears with:
   - **✓ Use this banner** (green) — Accepts and sets the banner
   - **✕ Reject** (red) — Dismisses the preview
6. Click **✓** to use it, then **Save changes** at the bottom

## Technical Details

### Backend - Multiple Sources with Logging

#### API Sources (Fastest & Most Reliable)
1. **minecraftservers.gg API**
   - Direct JSON endpoint with 100+ servers per request
   - Searches by exact IP address match
   - Returns `image` field with banner URL
   - Falls back to 500 server limit for popular banners if no IP match
   
2. **anyserver.pro API**
   - JSON endpoint listing servers
   - Returns `thumbnail` field with banner filename
   - Builds full CDN URL automatically
   - Similar fallback strategy

#### HTML Scraping (Intelligent Fallback)
- **Multiple URL Patterns:** Each site searched with multiple query variations
- **Regex Parsers:** Multiple banner detection patterns (in priority order):
  - Specific server banner classes/attributes
  - Server-specific image filenames (`server-banner`, `server-icon`)
  - OpenGraph images tagged with "server" or "banner"
  - Twitter Card images for servers
  - Relative paths to image CDNs
- **Logo Filtering:** Automatically skips:
  - Site logos and templates (`template/images`, `logo` paths)
  - Favicons and gravatars
  - minecraftserverlist.com banner redirects (these go to homepage)
  - SVG files and tracking pixels
  - Analytics and ad images
- **Timeout:** 5 seconds per site fetch (non-blocking, async)

### Image Validation (Improved)
- **Dual Method:** Tries HEAD requests first, falls back to GET with Range header
- **Content-Type Validation:** Checks for `image/*` MIME type (lenient mode)
- **Extension Check:** Validates file ends with `.png`, `.jpg`, `.gif`, or `.webp`
- **Size Filtering:** 100 bytes - 20MB range (lenient to avoid false rejections)
- **Parallel Validation:** Tests up to 15 candidates simultaneously
- **Detailed Logging:** Each validation step logged for debugging

### Error Handling
- Silently continues if a site is blocked or unreachable
- Returns 400 error only if no banners found on ANY source
- Graceful degradation between API and HTML fallback
- Comprehensive console logging for debugging (search for `[Banner]` prefix)

### Frontend
- **Button State:** "Fetch" button disables while searching, shows loading text
- **Preview Display:** Fade-in preview with accept/reject buttons
- **User Actions:** Accept/Reject handlers update banner state without auto-save
- **Integration:** Works seamlessly with existing "Upload" and "Paste URL" options
- **Visual Feedback:** Toast notifications with helpful hints
- **Error Messages:** "Banner not found on external lists" - suggests manual upload or paste URL

## Limitations

- Some server list sites may block automated requests (HTTP 403/404)
- Search relies on exact server IP matching
- Dynamic content (JavaScript-loaded) may not be scraped
- Rate limited to prevent abuse (3 fetches/hour per server)
- Large sites like PlanetMinecraft use heavy JavaScript (limited scraping)
- minecraftserverlist.com banner URLs redirect to homepage (filtered out)

## Configuration

No additional configuration needed. The feature works out of the box and uses public APIs/websites. Enable detailed logging by searching for `[Banner]` console output.

## Security Notes

- Only fetches and validates images; never executes scripts
- Uses standard Mozilla User-Agent header for compatibility
- Rate-limited to 3 fetches/hour per server to prevent abuse
- Preview shown before use — user must explicitly accept
- Never auto-saves; requires manual confirmation via UI
- Does not store/cache external URLs permanently
- Skips tracking pixels and known analytics images
- Validates image sizes and types to prevent abuse
- HEAD/GET Range requests only for validation (no full download)
- Validates all URLs are properly formed before fetching

## Debugging

When a fetch doesn't find a banner, check server logs for `[Banner]` messages:
```
[Banner] Fetching for IP: 1.2.3.4
[Banner] Got HTML from minecraft.buzz (51153 bytes)
[Banner] Found: https://example.com/banner.png
[Banner] Testing 15 candidates
[Banner] Valid: https://example.com/banner.png
[Banner] SUCCESS: https://example.com/banner.png
```

Common issues:
- **HTTP 403/404:** Site is blocking the request (try another site)
- **No candidates collected:** Server not listed on external sites yet
- **Logo/favicon found instead:** Site markup doesn't have server-specific banner attributes

