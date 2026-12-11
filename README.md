# Monway Web

Monway shows how much is safe to spend before the next payday. This standalone Astro app keeps one ledger in the browser and runs the money calculations in TypeScript.

## Run locally

Use Node.js 22.23.4 or newer and npm. Astro serves the app at the local URL it prints.

```sh
npm ci
npm run dev
```

Run the checks and build the static routes.

```sh
npm run check
npm test
npm run build
npm run preview
```

Serve `dist/` from a static HTTPS host with directory indexes. Keep the deployed origin stable because browser storage is scoped to that origin and browser profile.

## Back up or move a ledger

Open **Settings → Export backup** and keep the JSON file somewhere private. On another browser profile or origin, open **Settings → Restore backup**, choose the file, and confirm. Restoring over an existing ledger replaces it. Export the current ledger first if you need to keep both copies.

## Update the holiday calendar

Update the verified Indonesian public holidays and coverage years in [holidays.ts](src/lib/holidays.ts). Add a payday fixture when an updated date changes a cycle boundary, then run the domain tests. The app flags adjusted cycles that extend beyond the bundled years.

## Browser verification

- At phone and desktop widths, open Home, Plan, Accounts, and Settings directly from the production preview. Check calendar text and markers, wallet cards, bottom navigation, and keyboard access to Quick Add.
- Create a ledger with GoPay. Preview `kopi 25rb pake GoPay`, confirm it, and reload. Check the account debit and Home activity. Pay a bill reserved before payday using an included account and check that safe to spend stays the same.
- Open two tabs on the same origin and save distinct expenses. Reload and check that both are present. Open Settings and export the ledger, then restore the file in a fresh profile. Check that a bad backup leaves the saved ledger intact.
- Inspect the network during the flow. All requests should be for local app assets. Check that a storage failure appears as an error and leaves form values available for retry.


## Split Bill and receipt scanning

Open **Home → Split bill** to enter a receipt and allocate items. The manual flow works with Astro alone. To serve the built site and its scan endpoint locally, run:

```sh
npm run build
npx wrangler dev --local --var SCAN_ENABLED:false
```

The production Worker serves Astro assets and handles `POST /api/receipts/scan`. The endpoint needs the Workers AI binding `AI` and rate-limit binding `SCAN_LIMIT`. Scanning sends the selected image after confirmation. Ledger entries, participant names and repayments stay in IndexedDB. Set `SCAN_ENABLED` to `false` to disable inference while keeping manual entry available.

After signing into Wrangler, deploy a separate test Worker with `npx wrangler deploy --name monway-web-preview`. Test with a non-sensitive receipt, then deploy the same build to the configured production Worker with `npx wrangler deploy`. Use a stable production origin. To move a local ledger there, export and restore its JSON backup. A release rollback must preserve v2 ledger support.

Open **Home → All activity** for transaction details or **Home → Inbox** to review pasted expenses. **Open insights** leads to cycle reviews, payday planning, affordability checks, goals and Ask Monway. Direct links such as `/quick-add/` and `/inbox/` can also be bookmarked on a phone.
