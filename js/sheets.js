// Reads a Google Sheet for the gear and books pages. Needs js/config.js
// loaded first.

// How long a page waits for its sheet before it says the list didn't load
const SHEET_TIMEOUT_MS = 10000;

// The rows of a sheet. Fails when Google refuses the request and when no
// answer has come in time, so a page is never left saying "Loading" for good.
async function fetchSheet(spreadsheetId) {
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/Sheet1?key=${SITE_CONFIG.googleSheetsApiKey}`;
    const waiting = new AbortController();
    const timer = setTimeout(() => waiting.abort(), SHEET_TIMEOUT_MS);
    try {
        const response = await fetch(url, { signal: waiting.signal });
        const data = await response.json();
        // Sheets API errors (bad key, quota) come back as JSON with no values
        if (!response.ok || data.error) {
            throw new Error(data.error?.message || `HTTP ${response.status}`);
        }
        return data.values;
    } finally {
        clearTimeout(timer);
    }
}
