# BlockRank — Minecraft Server List

A Minecraft-themed server list with voting, Votifier rewards, reviews, live status, player charts, and owner and admin dashboards.
It needs no dependencies, only Node.js 18 or newer.

## Run

```bash
npm start            # http://localhost:3000
PORT=8080 npm start  # different port
```

1. Go to **/register** and create an account. **The first account becomes the admin (OP).**
2. Open **Dashboard → + Add server**.
3. Other people can register and list their own servers. Admins manage everything.

## Features

**For players**
- Ranked list ordered by votes this month, with paid **Gold** (1–3) and **Sponsored** (1–5) sections at the top.
- Filters for game mode (27 categories), edition (Java/Bedrock), version, country and online-only. Search, 6 sort orders and pagination.
- Server pages show the banner, server icon, the MOTD in its real Minecraft colours, copy buttons for Java and Bedrock addresses, a YouTube trailer, and website, Discord and store links.
- A player-count chart for the last 7 days (hover for exact numbers), plus uptime %, peak players, top voters this month and recent votes.
- Voting: one vote per IP and per username every 24 hours, protected by a captcha.
- Reviews rated with 1–5 hearts, and a way to report a server.

**For server owners**
- Add, edit and delete servers: name, address, ports, edition, version, location, up to 5 game modes, banner (upload or URL), description and links.
- **Votifier / NuVotifier rewards**: supports v2 tokens and v1 RSA public keys, with a *Test vote* button and the last delivery error shown in the dashboard.
- A status banner widget (`/widget/<id>.svg`) to embed on your website, plus a vote link.
- A plugin API using a per-server secret key:
  - `GET /api/v1/vote?key=KEY&username=Steve` returns whether that player voted in the last 24 hours.
  - `GET /api/v1/server?key=KEY` returns rank, votes, rating, uptime and players.

**For admins**
- Approve servers (turn on "require approval" in Site settings) and reset votes.
- Manage users: make admin, ban (hides their servers), delete (also removes their servers, votes and reviews).
- Handle the report queue, moderate reviews, and change the site name.

## Paid promotions

Everything is bought with **wallet credit**. Users top up with **Stripe** (cards), **Tebex**, or a **manual** payment (PayPal or bank transfer) that an admin approves. Admins can also add or remove credit by hand by clicking a user's balance in **Admin → Users**.

| Product | How it's sold | Where it shows |
|---|---|---|
| **Gold slots #1–3** | Auction each month (or week). The 3 highest bids win, and losing bids are refunded automatically. A bid in the final 10 minutes extends the auction. | Very top of the list, with a gold frame and shimmer |
| **Sponsored slots #1–5** | Fixed price per slot per week. If a slot is taken, the booking starts when it frees up. | Under the gold servers |
| **Top banner ad** (728×90) | Fixed price per week, with admin approval (optional) | Above the list on the home page |
| **Sidebar ad** (300×250) | Fixed price per week, with admin approval (optional) | Home page sidebar and every server page |

- **Owners:** **Dashboard → ★ Promote** handles bidding, booking and buying ads, and shows status and ad views/clicks. **Dashboard → Wallet** handles top-ups and history.
- **Public:** **/advertise** shows the live auction board, slot availability and prices.
- **Admins:** **Admin → Sales & ads** covers:
  - **Gold auction controls:** every bid with its bidder. You can **close the auction now**, **change the closing time**, **remove a single bid** (refunded), or **cancel and refund everyone**, which starts a fresh auction. There's also a history of past auctions with winners and refunds.
  - **Free promotions:** give any listed server a **gold slot** (#1–3) or a **sponsored slot** (#1–5) for a number of days, starting now or after the current booking. Double-booking is blocked, and gold positions you give away are skipped by the auction for that period.
  - Revenue, the ad review queue (rejecting an ad refunds it in full), and cancelling or revoking any purchase with a refund for the unused time.
- **New member gold highlight:** in an account's **first 30 days**, the owner can buy a **gold highlight** for **one** of their servers (one per account, ever). The server keeps its normal rank, but its card glows gold with a ★ Highlighted badge for 30 days. Default price is $5.00. Owners see the offer on **Promote** (with a countdown of days left), as a nudge on **My servers**, and on the Advertise page. Admins can change the price, highlight length and new-account window, or switch the offer off, in **Sales & ads → Prices & rules**. Admins can also cancel a highlight with a prorated refund, which lets that account buy again if it's still new.
- **Refunds are automatic:** when an auction closes, by schedule or by an admin, every bid that doesn't win is refunded in full to the bidder's wallet. That includes bids on servers that were banned, hidden or deleted before the close. Refunds appear in the bidder's wallet history. All prices and rules, including currency, auction period, close time, starting bid, increment, slot and ad prices, and max weeks, are set there.
- Deleting a server refunds its open bids and any unused slot time automatically.

## Admin panel (`/admin`)

Only admins can open it. There's an "Admin" link in the header and in the dashboard.

- **Overview:** sales, top-ups received, unspent credit, votes, users and servers online. It also has a "needs your attention" list (pending servers, payments, ads and reports), 30-day charts (sales, top-ups, votes, new users, each with a table view), top servers, recent payments and newest users.
- **Manage:**
  - **Users:** search the list, then click **Manage** for a full profile. From the profile you can:
    - edit their username, email and role, or ban them
    - reset their password, or log them out of all devices
    - **add credit, remove credit, or set their balance exactly**, with a note. The admin's name is recorded in their wallet history.
    - see their servers, promotions, payments, reviews and reports, and delete the account
  - **Servers:** edit any server. Admins get an **Admin controls** panel at the top of the editor to transfer ownership, approve or hide the server, set the all-time vote total, reset peak players or reset all votes.
  - **Reports and reviews.**
- **Money:**
  - **Payments:** every top-up from every provider, filterable. You can approve or decline manual requests, re-check pending card or Tebex payments, and approve payments that were held for review.
  - **Transactions:** every wallet movement, searchable.
  - **Sales & ads:** ad review, gold and sponsor bookings, and prices.
- **Settings:** **Payment settings** and **Site settings**.

## Payment settings

Everything is configured in **Admin → Payment settings**, so there are no environment variables to set. Keys are stored on the server and only ever shown masked (e.g. `sk_live_…abcd`). Leave a key field blank to keep the saved one. Each provider has a **Test connection** button. Settings also cover the public site URL, minimum and maximum top-up, and the quick amounts shown in the wallet.

### Stripe
1. Paste your secret key from https://dashboard.stripe.com/apikeys. Use `sk_test_…` first, with test cards.
2. In Stripe → Developers → Webhooks, add the webhook URL shown in the settings for the event `checkout.session.completed`, then paste its signing secret.
   Credit is also added when the buyer returns to the site, so the webhook is a safety net. `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` environment variables still work as a fallback.

### Tebex
1. Ask Tebex to enable the **Checkout API** for your account. Custom-priced items like wallet credit need their approval.
2. Your **Tebex account currency must match the site currency** (Admin → Sales & ads). A payment in a different currency, or for less than expected, is **held for review** in Admin → Payments instead of being credited.
3. Enter your **Project ID** and **Private key** from creator.tebex.io → Developers → API keys.
4. In Developers → Webhooks → Endpoints, add the webhook URL shown in the settings. Subscribe to `payment.completed`, `payment.refunded` and `payment.dispute.opened`, paste the **webhook secret**, then click **Validate** in Tebex.
5. Leave "Only accept webhooks from Tebex's IP addresses" on. Behind a proxy, start the site with `TRUST_PROXY=1` so it sees the real IP.

When a payment is refunded or charged back, the credit is taken back automatically. That can leave the user's balance negative, which blocks new purchases.

### Manual (PayPal, bank transfer, …)
Write the instructions users should follow, e.g. "Send PayPal to payments@example.com with your username in the note". After paying, users submit a reference. You approve it in **Admin → Payments** once the money has arrived.

## Captcha

The built-in math captcha works out of the box. To use Cloudflare Turnstile instead:

```bash
TURNSTILE_SITE_KEY=... TURNSTILE_SECRET=... npm start
```

## Deploying

- Behind nginx or Cloudflare, start with `TRUST_PROXY=1` so vote limits see each visitor's real IP. Don't set it when the app is exposed directly.
- Back up `data/` (database: accounts, servers, votes, reviews, stats, wallets, purchases) and `uploads/` (banners and ad images).
- Status pings run every 3 minutes. Java pings use the Server List Ping protocol with SRV support, and Bedrock pings use RakNet over UDP. The server running this site must be able to reach game servers on their ports.

## Customising

- **Light and dark themes:** the site follows the visitor's system setting until they choose a theme with the sun/moon button in the header.
- **Site name:** change it in **Admin → Site settings**.
- **Look:** a modern layout with a Minecraft skin. In dark mode the home page has a night sky with a pixel moon, and light mode has a day sky with blocky clouds and a sun. Both sit above a grass-and-dirt strip, with splash text, beveled buttons, an XP-bar player meter, emerald vote icons and heart ratings.
- **Colours and textures:** the skin is the "MINECRAFT SKIN" block at the end of `public/styles.css`. Colour tokens are there for each theme. Delete that block to go back to the plain modern look.
- **Block textures:** grass, dirt, stone, deepslate and bedrock are generated in code (original art). Edit and re-run `node tools/gen-textures.js` to change them.
- **Pixel icons:** the emerald, heart and grass block are drawn from character maps in `PIXEL_ART` in `public/common.js`.
- **Game modes, versions and countries:** listed in `lib/constants.js`.
- **Icons:** inline SVGs in `public/common.js` (`ICON_PATHS`). Write `<i data-icon="name"></i>` anywhere to use one.
- **Fonts:** [Jersey 10](https://fonts.google.com/specimen/Jersey+10) for headings, [Tiny5](https://fonts.google.com/specimen/Tiny5) for labels and buttons, and [Inter](https://rsms.me/inter/) for body text. All three are under the SIL Open Font License and self-hosted.
- **Data location:** set `DATA_DIR=/path/to/data` to keep the database and uploads outside the app folder. This is handy for backups and Docker volumes.

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
