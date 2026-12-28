# SolarCerv

Dashboard for a Sungrow home solar system.

Tabs: **Home** (what is happening now), **Day** (12 AM to 12 AM, next to earlier days), **History** (year, month, day, next to the period before), **Savings** (saved so far, payback), **Records** (best solar day, highest home use, lowest grid use) and **Settings** (rates, system, theme, connection, report import).

## Home figures

- Reading time, "today" and nights are always Asia/Manila time.
- Power on each line is worked out, because Sungrow only gives six totals: solar goes to the home, then the battery, then the grid. Under 20 W is idle.
- Movement stops and a warning shows when the newest reading is over 15 minutes old.
- Saved today = (home use - bought) x rate, from Sungrow's own daily totals, not from single readings.
- Davao Light bill: without solar = home use x rate; with solar = kWh bought x rate, for each calendar month since the first full day with solar. The full-month estimate is the average of the last full days (30 at most) x 30.4.
- Payback = total saved / system cost, counted from the first full day with solar. A date shows only after 30 full days, from the average day so far. Credit for power sent back counts only with net metering on.
- Alerts, on the page and as phone notifications: battery at or below the limit; no reading for 30 minutes; solar well below recent days; the grid budget.
- Solar alert: from noon, solar is compared with the same half hours (8 AM to 4 PM) of up to 7 days before. It shows under 60% of usual. Times when a full battery makes the inverter hold the panels back are left out, because that is normal. It needs 3 earlier days and about 2 hours to compare.
- `sw.js` keeps a copy of the app files (never figures), so SolarCerv opens and says what to do when the helper or the internet is off. A new file in `index.html` must be added there too; a test checks this.
- Battery tonight = capacity x (battery % - limit), divided by the average load of recent full nights. Before 6 PM it starts from the usual 6 PM level of the last 7 days.
- Readings where power in and out are far apart are listed in `%LOCALAPPDATA%\SolarCerv\mismatches.log`.

## Rates, bills and budget

- The Savings tab holds one shared "book": the real Davao Light bills and a monthly grid budget (`js/bills.js`, screens in `js/billbook.js`). It is kept encrypted in the online version, and the home computer reads it from there.
- A bill's rate counts for its own days and stays until the next bill. Days before the first bill use the rate in Settings. Every peso figure uses the rate of its own day.
- A bill is compared with SolarCerv's kWh only when all of its days have figures. The second reading date belongs to the next bill.
- Budget: what this month cost so far, plus the average of the last full days for each day left. It warns from the 5th of the month, when the month looks more than 5% over, and again when it is over.
- `js/summary.js` draws one month on a picture to share, and puts every day, month, bill and reading in one Excel file (Settings, Download everything). Both are made on the device.

## Solar forecast

- The card on Home is drawn by `js/forecast.js`.
- `js/sky.js` turns the weather forecast into kWh: it compares past sunlight with what the panels made in the same hours, leaving out hours when a full battery held them back. It needs 3 days to start, and 5 full days of use before it says anything about the battery.
- The server asks [Open-Meteo](https://open-meteo.com/) (free, no key) every 3 hours at most, only while someone is looking or for the evening notification. The page itself never contacts it.
- `PLACE` in Vercel is "latitude,longitude" with one decimal at most, about 11 km, so the house is not told. Without it there is no forecast.

## Live data

Double-click **Start SolarCerv.cmd** (needs Node.js) and choose **Connect iSolarCloud**. Keep its window open.

- Sign-in uses OAuth 2.0: on the Sungrow developer portal set it to Yes and add the redirect address `http://localhost:8765/oauth/callback`. SolarCerv then never sees the iSolarCloud password. A password sign-in is there for apps with OAuth set to No.
- Updates about every 5 minutes, which is as often as Sungrow does.
- Past days are fetched automatically, with 5-minute detail for the last 90 days.
- If access expires, Home shows a Reconnect button. It needs only your approval on Sungrow's page.
- Hours when this computer was off are fetched when SolarCerv starts again, also for today. Only the missing stretches are asked for, once an hour at most.
- Read-only: `helper/isolarcloud.js` only allows a fixed list of data-reading calls, never ones that change inverter or battery settings.
- The sign-in and figures are stored in `%LOCALAPPDATA%\SolarCerv`, not in this folder. The page only answers this computer.

## Online version

The same page on Vercel, for phones and for when the home computer is off. Every push to `main` puts a new version online.

- Live figures show only after signing in with one family password, checked on the server (`online/site.js`). A device stays signed in for 90 days. After 8 wrong tries an address must wait 15 minutes. Without a password set, the site shows no live figures at all.
- It looks after the access to Sungrow and renews it a few times a day. Each renewal replaces the old pass, so the home computer then borrows the pass from there instead of renewing it. The pass is kept encrypted in a private Vercel Blob store, together with the past days.
- Sungrow is asked at most every 5 minutes, and only while somebody signed in is looking.
- If access expires: open SolarCerv on the home computer and press Reconnect. The new pass goes online by itself.
- Change the family password: double-click **Change family password.cmd**. Everybody then has to sign in again.

Secrets live only in Vercel environment variables: `SUNGROW_APPKEY`, `SUNGROW_SECRET`, `SESSION_SECRET`, `PAIR_KEY` (also in `online.json` on the home computer), `FAMILY_PASSWORD`, `GEMINI_API_KEY`, `PLACE`, and `HOME_SETTINGS`, for example `{"since":"2026-01-31","cost":300000,"bill":9000,"capacity":10,"rate":13.48}`. The home computer reads the same settings from `home.json` in its data folder. None of this belongs in this repository, which is public.

## Phone notifications

Turned on per device in Settings, in the online version. On an iPhone SolarCerv must first be added to the home screen.

- `api/watch.mjs` runs every 15 minutes (the most Vercel's free plan allows, up to 15 minutes late) and asks Sungrow for one reading, only while some device has notifications on. Solar, the budget, the monthly summary (on the 1st) and tomorrow's sun are judged in the runs of `api/keep.mjs` (about 2:20 and 8:20, day and night), which knows the past days.
- `online/notify.js` decides what is due. Each event is told once per device: battery at that device's limit once a night, readings that stop for 45 minutes, readings that are back, access that ran out.
- `online/push.js` encrypts each message for one device, so the delivery service (Google, Apple, Mozilla, Microsoft) cannot read it. The keys come from `SESSION_SECRET`. The list of devices is kept encrypted in the Blob store; a new family password empties it.
- Storage reads are limited each month on the free plan, and going over blocks the store for 30 days. So encrypted copies of the small files wait in Vercel's Runtime Cache, and a normal check reads no storage.

## Sol, the chat

The pixel sun in the corner. He is drawn in `js/sprite.js`, with no picture files, and wears a nightcap from 6 PM to 6 AM.

- The buttons are answered on the device by `js/facts.js`, with the same functions as the screens. They cost nothing and need no AI.
- Typed questions go to `online/sol.js`. The figures are worked out there first and given to the AI model with the question; for other periods the model can ask for a sum (`add_up`). It has no way to change anything.
- What Google gets: the question, the last 8 messages, the energy and peso figures, the rate, the budget, the solar forecast, the battery size and the low-battery limit. Not the system cost, the bill before solar, the plant name, the power company, accounts, keys or password. SolarCerv does not store the talk.
- On the free plan Google may use what it gets to improve its products, and people there may read it. Its terms say not to send personal or confidential things, and that the service is for people of 18 and over.
- The model is Google Gemini on its free plan (`gemini-3.5-flash-lite`, with `gemini-3.1-flash-lite` behind it for when it is used up, busy or slow). The key is the Secret `GEMINI_API_KEY` in Vercel. Keep billing off in that Google project and it cannot cost anything: past the free limit Google refuses, and Sol says so. Without the key typed questions say they are not switched on. Set `SOL_MODEL` to use another model.
- At most 150 typed questions a day. The home computer passes typed questions to the online version.

## Report files

Opening `index.html` directly also works, without live data.

Imports `.xlsx`, `.xls` and `.csv`. Data is kept in this browser only (IndexedDB) and never uploaded.

| Report | What it adds |
|---|---|
| Overall | yearly totals |
| Yearly | monthly totals |
| Monthly, Weekly | daily totals |
| Daily | power graphs, night load, battery times |

- Davao Light cost = kWh bought x price per kWh (13.48 by default, change it in Settings).
- Records and comparisons use full days only: not today, and not before the first full day with solar. Months and years are compared per day.
- "Usual" on the Day tab is the average of up to 7 full days before the one shown, from Sungrow's own daily totals.
- Night figures are in History when a day is open. Night = 6 PM to 6 AM the next morning, so it needs the daily report for both dates.
- Battery time = first drop to 20% between noon and the next noon.

Code: `helper/` fetches from Sungrow, `js/source.js` is the only place the page gets live figures from, `js/core.js` reads files and does the period sums, `js/flow.js` does the live sums, `js/picture.js` and `js/charts.js` draw, `js/alerts.js` decides what needs attention, `js/home.js`, `js/day.js`, `js/savings.js`, `js/records.js` and `js/settings.js` are those tabs, `js/facts.js`, `js/sprite.js` and `js/sol.js` are Sol, `icons/` and `manifest.webmanifest` are for adding it to a home screen, `js/app.js` is the rest. `helper/collector.js` decides what to fetch and is used by the helper and the online version, `api/` and `online/` are the online version. Tests: `node --test`.
