# Filter Tracker

A mobile-first web app that estimates when home air purifier, HVAC and water filters need replacing. Plain HTML, CSS and JavaScript: no build step, dependencies, accounts, API keys or network calls. Data lives in the browser's `localStorage`, with JSON export and import.

## Host it

Serve the folder from any static host. On GitHub Pages: **Settings → Pages → Deploy from a branch**, pick the branch and `/ (root)`. Free GitHub accounts need a public repository for this.

On iPhone, open the page in Safari, choose **Share → Add to Home Screen**, and use it from there. The home screen app has its own storage, separate from Safari, so import data after installing.

**Do not commit exported backups.** They describe your home. `.gitignore` blocks `*setup*.json` and `*backup*.json`.

## How estimates work

Each filter has two limits, and the first one reached sets the due date:

- **Calendar:** never longer than N months.
- **Usage:** water stages count gallons against the rated gallons. Air and HVAC filters add up a daily load multiplier against the rated life.

Air load = runtime and fan speed × pets × cooking × fireplace × season (× logged smoke events). HVAC uses blower hours per month plus fan circulation. An overdue water stage adds wear to the stages after it. A recent reading of the unit's own filter light overrides the estimate. "Why this date?" shows the full working for every filter.

Settings are stored with the date they took effect, so changing fan speed today doesn't rewrite last month.

Rated lives and CADR come from manufacturer or retailer pages. The multipliers are estimates, not published figures.

## Files

- `engine.js`: all calculations, no DOM
- `app.js`, `styles.css`, `index.html`: interface
- `sw.js`: offline support
- `tests/`: run `node --test tests/engine.test.js`
