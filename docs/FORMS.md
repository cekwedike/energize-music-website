# Forms (Brevo)

Three forms, one Brevo account, **one API key**.

| Form | Where | Endpoint | What Brevo does |
|---|---|---|---|
| Be the first to know | Home page, bottom | `POST /api/subscribe` | Adds the email to your list (Contacts API) |
| Contact | `/contact` | `POST /api/contact` | Emails the message to the team (Transactional Email API), Reply-To is the sender. Optionally saves the sender as a contact. |
| Energizers | `/energizers` | `GET` and `POST /api/energizers` | Creates or updates the person's contact with their community details, then they make their Energizer card. See [Energizers](#energizers) below. |

The endpoints are Vercel functions in `apps/web/api/`. The API key lives only in Vercel's environment variables and never reaches the browser.

## Energizers

The community sign-up and update form. Each answer is saved on the person's Brevo contact; nothing goes through a spreadsheet.

**How duplicates are avoided**

1. Existing members get a personal link, `https://www.energize-music.com/energizers?t={{ contact.EM_UPDATE_CODE }}`. The code finds their exact contact, even if they change their email or phone. Their email and phone show partly hidden on the page.
2. Without a link, an email that is already in the **Energizers list** changes nothing, because anyone could type someone else's email. The owner of that inbox is emailed their personal link ("Confirm your Energizer details") and makes the changes from there. No duplicate is created; Brevo never holds two contacts with the same email.
3. A phone, WhatsApp number or email that already belongs to a *different* contact is never merged automatically (anyone could type someone else's number). It is left off, and the contact gets `EM_POSSIBLE_DUPLICATE` with the other contact's id. Filter on that attribute now and then and merge in Brevo.
4. If Brevo rejects a submission, the full details are emailed to `CONTACT_TO_EMAIL` so nothing is lost.

**Set up (one time)**

1. Create the contact attributes, the **Energize Music Website** folder and its three lists, **Energize: Energizers**, **Energize: Be the first to know** and **Energize: Website enquiries** (preview first, then apply). The Brevo account is shared with other websites, so every Energize field starts with `EM_` and every Energize list starts with `Energize:`:
   ```bash
   BREVO_API_KEY=xkeysib-... node scripts/brevo-energizers-setup.mjs
   BREVO_API_KEY=xkeysib-... node scripts/brevo-energizers-setup.mjs --apply
   ```
   It prints the three list ids to set in Vercel (`BREVO_ENERGIZERS_LIST_ID`, `BREVO_NEWSLETTER_LIST_ID`, `BREVO_CONTACT_LIST_ID`).
2. Import your existing community into **Energize: Energizers** (Contacts, Import), then give them their update codes. The script only touches the list you name, never the rest of the account:
   ```bash
   BREVO_API_KEY=xkeysib-... node scripts/brevo-energizers-codes.mjs --list <Energizers list id>
   BREVO_API_KEY=xkeysib-... node scripts/brevo-energizers-codes.mjs --list <Energizers list id> --apply
   ```
   Contacts whose `ext_id` is already used for something else are skipped and listed, never overwritten.
3. Send the "Update your details" campaign with the button linking to `https://www.energize-music.com/energizers?t={{ contact.EM_UPDATE_CODE }}`.
4. Optional: set `WELFARE_TO_EMAIL` to the care team's inboxes, comma separated (for example `care@energize-music.com, ada@example.com`). Welfare notes are emailed there privately and are never stored on the contact (without it they go to `CONTACT_TO_EMAIL`). Brevo keeps a copy of sent emails in its transactional logs for a limited time.

**Attributes written:** `FIRSTNAME`, `LASTNAME`, `SMS`, `WHATSAPP`, `EM_CITY`, `EM_COUNTRY`, `EM_COUNTRY_CODE`, `EM_BIRTHDAY_DAY`, `EM_BIRTHDAY_MONTH`, `EM_SINCE`, `EM_CREW`, `EM_CREW_KEY`, `EM_CHANNELS` (one or more of whatsapp, email, sms, call, comma separated), `EM_FOUND_VIA`, `EM_REFERRED_BY`, `EM_UPDATE_CODE`, `EM_POSSIBLE_DUPLICATE`, `EM_NEWS_OPT_IN`, `EM_CONSENT_AT`, `EM_UPDATED_AT`. People who tick "Send me news" are also added to `BREVO_NEWSLETTER_LIST_ID`.

**Referrals:** every card carries `energize-music.com/join/<member no>`, which redirects to `/energizers?ref=<member no>` (vercel.json). New sign-ups store it as `EM_REFERRED_BY`.

**The card** is drawn in the browser; photos never leave the device. Face finding and the cut-out use MediaPipe, self-hosted: the engine is copied from `node_modules` to `public/vendor/mediapipe/wasm` by `apps/web/scripts/copy-mediapipe.mjs` before dev and build (it is gitignored), and the two small models are committed in `public/vendor/mediapipe/models`.

**Community managers**

Every time someone new to our records joins, `COMMUNITY_TO_EMAIL` (comma separated; falls back to `WELFARE_TO_EMAIL`) gets a "New Energizer" email with their details, one-tap WhatsApp, call and email buttons, their socials, any private note (when the welfare and community inboxes are the same), and a **Mark as added to the community** button.

- New contacts start with `EM_COMMUNITY_STATUS` = `new`. The button sets it to `added` (and `EM_COMMUNITY_ADDED_AT`). To see who still needs a welcome: Brevo, Contacts, filter `EM_COMMUNITY_STATUS` is `new`.
- People who pick "I'm already an Energizer" but were not in Brevo get a different headline ("is on our records now"), so managers can check they're in the group rather than welcome them as new.
- The button link is signed with `ENERGIZERS_ADMIN_SECRET` (any long random string, 32+ characters) and expires after 60 days. It opens a confirm page first, because email security scanners open links on their own. Without the secret, the email tells managers to set the status in Brevo instead.

**Socials (optional):** people tap an icon and type a username; the full link is stored on `EM_INSTAGRAM`, `EM_TIKTOK`, `EM_X`, `EM_YOUTUBE` and `EM_FACEBOOK`.

## 1. Set up Brevo (one time)

1. **API key.** Brevo → profile menu → **SMTP & API** → **API Keys** → **Generate a new API key**. Name it `energize-music-website`. Copy it now; Brevo shows it once.
2. **Sender.** Brevo → **Senders, Domains & Dedicated IPs**.
   - Best: **Domains** → add `energize-music.com` and add the DKIM / DMARC records Brevo gives you at your DNS host (Hostinger). This stops contact emails landing in spam.
   - Then **Senders** → add `website@energize-music.com` (or any address on that domain).
3. **Lists.** Brevo → **Contacts** → **Lists** → create:
   - `Be the first to know`: note its **ID** (the number in the list row / URL).
   - `Website enquiries` (optional): note its ID.
4. **Double opt-in (optional, recommended).** Brevo → **Templates** → create a template from the "Double opt-in" type and activate it. Note the **template ID**. Create a simple "Thanks, you're confirmed" page URL to send people to (the home page works: `https://www.energize-music.com/#first-to-know`).

## 2. Add the environment variables in Vercel

Vercel → project → **Settings** → **Environment Variables**. Tick **Production** and **Preview** for each.

| Name | Required | Example |
|---|---|---|
| `BREVO_API_KEY` | Yes | `xkeysib-...` |
| `BREVO_NEWSLETTER_LIST_ID` | Yes | `3` |
| `BREVO_SENDER_EMAIL` | Yes (contact form) | `website@energize-music.com` (must be a verified Brevo sender) |
| `CONTACT_TO_EMAIL` | Yes (contact form) | `hello@energize-music.com` (comma-separate several inboxes) |
| `BREVO_SENDER_NAME` | No | `Energize Music Website` |
| `BREVO_CONTACT_LIST_ID` | No | `4` (also saves contact form senders to this list) |
| `BREVO_DOI_TEMPLATE_ID` | No | `12` (turns on double opt-in for the email list) |
| `BREVO_DOI_REDIRECT_URL` | With DOI | `https://www.energize-music.com/#first-to-know` |
| `FORMS_ALLOWED_ORIGINS` | No | Only if another domain posts to these endpoints, e.g. `https://www.energize-music.com` when the site is on Hostinger and the API on Vercel |

Then **Deployments** → latest → **Redeploy**. Functions read env vars at runtime, so no code change is needed.

## 3. Test

1. Open the deployed site, enter your own email in **Be the first to know**. It should say "You're on the list." and appear in the Brevo list (or you get a confirmation email if double opt-in is on).
2. Send a message from `/contact`. It should arrive in `CONTACT_TO_EMAIL`; hitting Reply answers the sender.
3. If a form says "This form is not set up yet", a required variable is missing. Vercel → **Logs** shows which one (`[forms] Missing environment variable ...`).
4. If it says "Something went wrong on our side", Brevo rejected the call. The log line shows Brevo's reason (usually an unverified sender or a wrong list ID).

## Hosting the static site somewhere other than Vercel

`astro dev` and Hostinger only serve static files, so `/api` does not exist there.

- Keep the API on Vercel, set `PUBLIC_FORMS_API_BASE=https://<your-vercel-domain>` for the static build, and set `FORMS_ALLOWED_ORIGINS` on Vercel to the static site's origin.
- Local testing of the API: `npx vercel dev` from `apps/web` (with the env vars in `apps/web/.env`).

## Analytics and ads (optional)

Set any of these (Vercel env, then redeploy). Each tag only loads when its ID is present, after the page is idle.

| Name | What |
|---|---|
| `PUBLIC_GOOGLE_SITE_VERIFICATION` | Google Search Console "HTML tag" content value |
| `PUBLIC_BING_SITE_VERIFICATION` | Bing Webmaster Tools `msvalidate.01` value |
| `PUBLIC_GA4_ID` | Google Analytics 4, `G-XXXXXXX` |
| `PUBLIC_GOOGLE_ADS_ID` | Google Ads tag, `AW-XXXXXXXXX` |
| `PUBLIC_GOOGLE_ADS_SIGNUP_LABEL` | Conversion label for email sign-ups |
| `PUBLIC_GOOGLE_ADS_LEAD_LABEL` | Conversion label for contact messages |
| `PUBLIC_META_PIXEL_ID` | Meta (Instagram / Facebook) Pixel |

Successful form submissions send GA4 `sign_up` / `generate_lead`, the matching Google Ads conversions, and Meta `CompleteRegistration` / `Lead`.
