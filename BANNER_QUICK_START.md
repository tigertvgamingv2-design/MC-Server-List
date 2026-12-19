# 🎨 Banner Auto-Fetch Feature - Quick Start Guide

## Overview

The **Banner Auto-Fetch** feature allows server owners to automatically search for and use banners from external Minecraft server list websites.

**Status:** ✅ **Production Ready**

## Quick Start (30 seconds)

1. **Go to Dashboard** → `http://localhost:3000`
2. **Click on a server** you want to edit
3. **Scroll to "Banner" section**
4. **Click "🔍 Fetch"** button
5. **If a banner is found:**
   - Preview appears
   - Click "✓ Use this banner"
   - Click "Save changes" at bottom
6. **If no banner found:**
   - Upload manually, or
   - Paste a banner URL from your server host

That's it! 🎉

## How It Works

### Three Ways to Add a Banner

| Method | How | Best For |
|--------|-----|----------|
| **Fetch** 🔍 | Auto-search external sites | Quick & easy if on minecraftservers.gg or anyserver.pro |
| **Upload** 📤 | Select image from your computer | Custom banners you created |
| **Paste URL** 📎 | Provide direct image link | Hosting externally on your server |

### Where Banners Can Be Found

✅ **Most Likely to Find:**
- minecraftservers.gg (if you have it listed there with banner)
- anyserver.pro (if you have it listed there with banner)

❓ **Sometimes Available:**
- minecraftservers.org (may have redirects)
- Other community listing sites

❌ **Usually NOT Available:**
- Most sites block automated scraping
- Many don't store server banners

## Features

### Smart Filtering
- Automatically skips logos and site icons
- Avoids tracking pixels and analytics
- Only accepts real banner images

### Image Validation
- Checks file type (PNG, JPG, GIF, WEBP)
- Validates size (100 bytes - 20 MB)
- Ensures valid image URL

### User Control
- Always shows preview before accepting
- Never auto-saves (you control when to save)
- Easy reject button if you don't like it

### Rate Limited
- 3 fetches per hour per server
- Prevents abuse and excessive API calls
- Shared across all users

## Best Practices

### ✅ Recommended Workflow

1. **Get your banner URL first**
   - Check your hosting provider's website
   - Look for a banner/logo URL
   - Or use a banner hosting service

2. **Use Fetch to try auto-finding**
   - If you're listed on minecraftservers.gg or anyserver.pro
   - And have a banner uploaded there
   - Fetch might find it automatically

3. **If Fetch doesn't work**
   - Use "Paste URL" if you have one from your host
   - Use "Upload" to upload a custom banner
   - Both are equally fast and easy

### 📐 Banner Specifications

- **Recommended Size:** 468 × 60 pixels
- **Formats:** PNG, JPG, GIF, WEBP
- **Max Size:** 2 MB
- **Aspect Ratio:** Wide (usually landscape)

### 🎨 How to Create a Banner

1. Use online tool: [Canva](https://www.canva.com) or [Pixlr](https://pixlr.com)
2. Create 468×60 pixel design
3. Add your server name, features, etc.
4. Save as PNG/JPG/GIF
5. Upload via dashboard

## Troubleshooting

| Problem | Solution |
|---------|----------|
| "Banner not found" | Your server may not be on minecraftservers.gg or anyserver.pro yet, or they don't have its banner. Try uploading manually. |
| Fetch button is slow (5+ seconds) | Normal - it's searching multiple sources. This is a one-time operation. |
| Wrong banner appeared | Some sites may have generic banners. Click "✕ Reject" and try upload/paste instead. |
| "Button is disabled" | You've used 3 fetches in the last hour. Wait 1 hour and try again. |
| Upload not working | Check file format (PNG/JPG/GIF/WEBP) and size (under 2 MB). |

## Technical Details

### Data Sources Used
- **minecraftservers.gg API** - Most reliable
- **anyserver.pro API** - Fallback option
- **minecraftservers.org** - HTML scraping
- **minecraftserverlist.com** - HTML scraping
- **minecraft-server-list.com** - HTML scraping

### Filtering Applied
Automatically skips:
- Site logos (`logo`, `template`, `social` keywords)
- Server status icons (`/icon/` paths)
- Tracking/analytics images
- SVG files
- Broken URLs (HTTP redirects)

### Validation
- Content-Type check (must be `image/*`)
- File extension validation
- Size limits (100 bytes - 20 MB)
- HEAD request (no full download)

### Performance
- Async (non-blocking)
- Parallel searches
- Typical: 2-5 seconds
- Doesn't freeze server

### Logging
Search server console for `[Banner]` to see detailed logs:
```
[Banner] Fetching for IP: 1.2.3.4
[Banner] Found on minecraftservers.gg: https://...
[Banner] Testing 15 candidates
[Banner] SUCCESS: https://...
```

## Security

✅ **Safe & Secure**
- Only fetches images
- Validates all URLs
- No script execution
- Rate limited
- Preview before use
- Never auto-saves

## Examples

### Example 1: Successful Fetch
```
1. Click "🔍 Fetch"
2. System searches external sites
3. ✅ Finds banner from minecraftservers.gg
4. Preview shows: (banner image)
5. Click "✓ Use this banner"
6. Click "Save changes"
7. ✅ Banner is now live!
```

### Example 2: No Banner Found
```
1. Click "🔍 Fetch"
2. System searches all sources
3. ❌ No banner found
4. Message: "Your server may not be on external lists yet..."
5. Click "Upload image" or "Paste URL"
6. Add banner manually
7. Click "Save changes"
```

### Example 3: Upload Instead
```
1. Create a banner image (468×60 pixels)
2. Click "Upload image"
3. Select the file from your computer
4. Preview shows your banner
5. Click "Save changes"
6. ✅ Banner is now live!
```

## FAQ

**Q: Why can't the fetch find my banner?**
A: Most server list sites don't host banners. If you have your server listed on minecraftservers.gg or anyserver.pro with a banner, the fetch might find it. Otherwise, upload or paste the URL.

**Q: Where do I get a banner URL to paste?**
A: 
- Check your server hosting provider's control panel
- Look for a "banner" or "logo" URL
- Or use a free image hosting site like imgur.com
- Ask your server host's support team for the banner URL

**Q: Can I use any image size?**
A: Technically yes (468×60 is recommended), but most will look distorted. Best results with images that are roughly 8:1 aspect ratio (like 480×60 or 468×60).

**Q: How long does Fetch take?**
A: Usually 2-5 seconds. It searches multiple sources in parallel.

**Q: Can I fetch multiple times?**
A: Yes, up to 3 times per hour per server. After that, you must wait an hour.

**Q: What formats are supported?**
A: PNG, JPG, GIF, and WEBP. PNG is recommended for quality.

**Q: Can I remove a banner?**
A: Yes! Click the "Remove" button to delete it.

## Need Help?

**Check the documentation:**
- [BANNER_FEATURE.md](./BANNER_FEATURE.md) - Detailed feature documentation
- [BANNER_STATUS.md](./BANNER_STATUS.md) - Current status and testing results
- [TECHNICAL_CHANGES.md](./TECHNICAL_CHANGES.md) - Technical implementation details

**Still stuck?** Ask your administrator or check server logs for `[Banner]` messages.

---

**Version:** 1.0  
**Status:** ✅ Production Ready  
**Last Updated:** 2024
