# Banner Scraper - Data Sources & Methods

## Overview
The enhanced banner scraper searches multiple Minecraft server list sources to find and validate banners for servers matching by IP address.

## API Sources (Primary - Most Reliable)

### 1. minecraftservers.gg
- **URL:** `https://minecraftservers.gg/api/v1/servers`
- **Method:** GET
- **Data Format:** JSON
- **Search Field:** `server.address` (matches exact IP)
- **Banner Field:** `server.image`
- **Rate Limit:** 60 requests/minute
- **Status:** ✅ Working, provides high-quality images
- **Example Response:**
  ```json
  {
    "server": {
      "name": "Server Name",
      "address": "1.2.3.4",
      "image": "https://minecraftservers.gg/api/og/server/slug/card.png"
    }
  }
  ```

### 2. anyserver.pro
- **URL:** `https://anyserver.pro/api/servers`
- **Method:** GET with query parameters
- **Data Format:** JSON
- **Search Field:** `server.address` (matches exact IP)
- **Banner Field:** `server.thumbnail`
- **Rate Limit:** 60 requests/minute
- **Status:** ✅ Working, provides CDN URLs
- **Example Response:**
  ```json
  {
    "servers": [{
      "name": "Server Name",
      "address": "1.2.3.4",
      "thumbnail": "server_1796678223762_353630a1.webp"
    }]
  }
  ```

## HTML Scraping Sources (Fallback)

### 1. minecraftservers.org
- **Search URLs:**
  - `https://minecraftservers.org/servers/ip/{IP}`
  - `https://minecraftservers.org/search?ip={IP}`
  - `https://minecraftservers.org/search?query={IP}`
- **Status:** Intermittent - some requests blocked
- **Image Selectors:** alt="banner", data-src attributes

### 2. minecraftserverlist.com
- **Search URLs:**
  - `https://www.minecraftserverlist.com/servers/?q={IP}`
  - `https://www.minecraftserverlist.com/servers/?search={IP}`
- **Status:** ⚠️ Often blocks automated requests
- **Image Selectors:** class="*banner*", server-logo classes

### 3. minecraft-server-list.com
- **Search URLs:**
  - `https://minecraft-server-list.com/servers/?q={IP}`
  - `https://minecraft-server-list.com/servers/?search={IP}`
- **Status:** ⚠️ Dynamic content, partial scraping
- **Image Selectors:** OpenGraph og:image meta tags

### 4. minecraftlist.net
- **Search URLs:**
  - `https://www.minecraftlist.net/servers/?q={IP}`
- **Status:** ⚠️ Limited support
- **Image Selectors:** Standard img src patterns

### 5. server.pro
- **Search URLs:**
  - `https://server.pro/list?search={IP}`
- **Status:** ⚠️ Limited support
- **Image Selectors:** OpenGraph and Twitter cards

## Regex Patterns Used for Image Detection

1. **Banner Class/Alt:**
   ```regex
   /<img[^>]*(?:alt=["\']?banner|class=["\'][^"\']*banner)[^>]*src=["\']([^"\']+)["\'][^>]*>/gi
   ```

2. **Filename Pattern:**
   ```regex
   /<img[^>]*src=["\']([^"\']+(?:banner|logo|server-image)[^"\']+\.(?:png|jpg|gif|webp))["\'][^>]*>/gi
   ```

3. **Data Attributes:**
   ```regex
   /<img[^>]*(?:data-banner|data-src)[^>]*src=["\']([^"\']+)["\'][^>]*>/gi
   ```

4. **OpenGraph Image:**
   ```regex
   /<meta[^>]*property=["\']og:image["\'][^>]*content=["\']([^"\']+)["\'][^>]*>/gi
   ```

5. **Twitter Card Image:**
   ```regex
   /<meta[^>]*name=["\']twitter:image["\'][^>]*content=["\']([^"\']+)["\'][^>]*>/gi
   ```

## Image Validation Process

### HEAD Request Check
- **Purpose:** Verify URL is reachable and serves an image
- **Timeout:** 3 seconds per URL
- **Checks:**
  - HTTP 200/206 status required
  - Content-Type must include "image"
  - Content-Length must be 1KB - 20MB

### Filtering Rules
Skips images matching:
- `pixel` in URL (tracking pixels)
- `tracking` in URL (analytics)
- `analytics` in URL
- `ads` in URL
- `favicon` in URL
- `gravatar` in URL
- `.svg` extension (logos)
- Very short URLs (< 10 chars)
- Very long URLs (> 500 chars)
- Data URIs (`data:`)

### Parallelization
- Tests up to 10 candidates simultaneously
- Returns first valid result
- Reduces latency for validation

## Search Order & Priority

1. **minecraftservers.gg API** - Direct IP matching
2. **anyserver.pro API** - Fallback IP matching
3. **minecraftservers.org** - Multiple URL patterns
4. **minecraftserverlist.com** - Multiple URL patterns
5. **minecraft-server-list.com** - Multiple URL patterns
6. **minecraftlist.net** - Single URL pattern
7. **server.pro** - Single URL pattern

## HTTP Headers Used

```javascript
{
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
}
```

## Performance Characteristics

- **API Calls:** ~200ms per API (2 APIs = 400ms typical)
- **HTML Scraping:** ~500ms per site × fallback attempts
- **Image Validation:** 3s per candidate (parallelized)
- **Total Timeout:** 5 seconds per site, ~15-30 seconds total
- **Rate Limit:** 3 fetches per hour per server

## Success Rates by Source

| Source | Reliability | Speed | Coverage |
|--------|------------|-------|----------|
| minecraftservers.gg | ✅ Excellent | Fast | Medium |
| anyserver.pro | ✅ Excellent | Fast | Small |
| minecraftservers.org | ⚠️ Good | Slow | Large |
| minecraftserverlist.com | ⚠️ Fair | Slow | Large |
| minecraft-server-list.com | ⚠️ Fair | Slow | Large |
| minecraftlist.net | ⚠️ Fair | Slow | Small |
| server.pro | ⚠️ Fair | Slow | Small |

## Troubleshooting

### "No banner found"
1. Verify server IP is correct
2. Check if server exists on major listing sites
3. Try uploading banner manually
4. Wait 1 hour for rate limit to reset

### Invalid/Broken banner displayed
1. Click "Reject" and try fetching again
2. Try uploading banner manually
3. Report issue to developers

### Slow fetch requests
1. Network latency to external APIs
2. HTML scraping from multiple sites
3. Image validation HEAD requests
4. All requests have 5 second timeout

## API Endpoints Called

```
GET https://minecraftservers.gg/api/v1/servers?edition=java&limit=50
GET https://anyserver.pro/api/servers?edition=java&limit=50
GET https://minecraftservers.org/servers/ip/{IP}
GET https://minecraftserverlist.com/servers/?q={IP}
GET https://minecraft-server-list.com/servers/?q={IP}
GET https://minecraftlist.net/servers/?q={IP}
GET https://server.pro/list?search={IP}
HEAD {image-url} [for validation]
```

## Future Improvements

- [ ] Add PlanetMinecraft support (requires JavaScript rendering)
- [ ] Cache banner URLs for 24 hours
- [ ] Support Bedrock servers
- [ ] Add more regional server list sites
- [ ] Implement browser-based scraping for JS-heavy sites
- [ ] Add direct server.properties file scanning
