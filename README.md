# SAKHI-Voice Assistant

Voice-first business intelligence for women-led micro-enterprises. SAKHI uses Flask, SQLite, Sarvam Chat Completions, browser speech APIs and Chart.js. Financial answers and dashboard metrics are calculated from records stored in the database; no demo business records are generated.

## Run locally (Windows)

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python app.py
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000). A new database starts empty. SAKHI automatically removes the former built-in demo fixture from an existing database when its complete demo transaction signature is present; unrelated records are left in place.

## Connect data sources

OAuth authorization takes place on the provider and callbacks stay on the backend. Access and refresh tokens are encrypted before being stored in SQLite. Client secrets and tokens are never returned to the browser. Do not commit credentials to source control.

Set these server environment variables before starting the app:

```powershell
$env:SAKHI_SECRET_KEY = "<long random Flask session secret>"
$env:SAKHI_TOKEN_ENCRYPTION_KEY = "<Fernet key>"
$env:SAKHI_PUBLIC_URL = "http://127.0.0.1:5000"
$env:ZOHO_CLIENT_ID = "<Zoho server-based OAuth client ID>"
$env:ZOHO_CLIENT_SECRET = "<Zoho OAuth client secret>"
$env:ZOHO_BOOKS_ORGANIZATION_ID = "<Zoho Books organization ID>"
$env:ZOHO_POS_ORGANIZATION_ID = "<Zoho POS organization ID, if required>"
```

Generate a Fernet key with:

```powershell
.\.venv\Scripts\python.exe -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Register these exact redirect URLs with each OAuth application:

- `http://127.0.0.1:5000/oauth/zoho_pos/callback`
- `http://127.0.0.1:5000/oauth/zoho_books/callback`

Use the matching HTTPS URLs in production, set `SAKHI_PUBLIC_URL` to the public origin, and set `SAKHI_COOKIE_SECURE=true`. Zoho POS and Books share the server-side Zoho OAuth client. The default Zoho scopes are read-only; if your Zoho developer console uses different POS scope names, set `ZOHO_POS_SCOPES` and/or `ZOHO_BOOKS_SCOPES`. Set `ZOHO_ACCOUNTS_URL` and `ZOHO_API_BASE` for your Zoho data center. Zoho POS API version and collection paths can be set with `ZOHO_POS_API_VERSION`, `ZOHO_POS_ITEMS_PATH`, and `ZOHO_POS_INVOICES_PATH`.

After adding the credentials and redirect URLs, restart SAKHI. In the app, choose **Connect your account** on the dashboard, then use **Connect** for Zoho POS and/or Zoho Books in Settings. Authorize SAKHI on Zoho's page, return to Settings, and select **Sync now** to import records.

Zoho POS sync imports item prices and stock, invoices and invoice line sales. Zoho Books sync imports expenses and bills as expenses, while vendor payments and original provider records are stored separately to avoid counting bill payments twice. Sync again to update existing records rather than creating duplicate transactions.

## Business data and features

- Dashboard, analytics, inventory, expenses, demand rankings and reports read from the SQLite business records.
- Sales require an explicitly recorded product and quantity; inventory deductions use that confirmed quantity. Transaction history supports deletion, which also removes deleted records from business totals.
- Missing product cost is represented as unknown and excluded from stock valuation.
- Bills, expenses, payments, invoices and imported raw records retain their source/provider identifiers.
- Voice queries for sales, expenses, profit, demand, invoices, payments and stock are answered from database records. Voice-created transactions remain drafts until explicitly confirmed.
- The SAKHI assistant uses the server-side `SARVAM_API_KEY` from `.env` or the environment. It combines intent detection with `sarvam-105b-conversations`, current SQLite records, 90-day product demand, monthly trends, customer preferences and recent conversation turns. General business guidance remains available without saved products or sales records. Pricing questions calculate gross profit per unit and gross margin from saved or user-provided cost and selling prices; follow-up quantity questions reuse the user's stated prices. Record figures are checked only for record-based answers; general advice and marketing recommendations are not replaced by a numeric fallback. Purchase suggestions use recorded stock and demand and avoid guessed order quantities. Run `python test_sarvam.py` for live record, follow-up, purchase-recommendation, general-guidance and multilingual checks against synthetic data in a temporary database.
- When there are no business records, SAKHI displays: **“No real business data available. Connect your account.”**
- Customer profiles, store listings, community posts/comments and preferences remain editable and persist in SQLite. Deleting a customer profile also removes its linked transactions from history and aggregates.
- Choose English, Kannada, Hindi, Tamil, Telugu or Malayalam from the signed-in workspace language selector. The selected language is stored per user in SQLite and restored after logout and login; centralized JSON catalogs are served by Flask.
- Export transaction reports to CSV or PDF and generate a QR code for the public `/store` catalogue.
- Change the database path with `SAKHI_DB` and the server port with `PORT`.

## Tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests
```
