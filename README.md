# Monway Web

Monway shows how much is safe to spend before the next payday. This standalone Astro app keeps one ledger in the browser and runs the money calculations in TypeScript.

## Run locally

Use Node.js 22.23.4 or newer and npm. Astro serves the app at the local URL it prints.

```sh
npm ci
npm run dev
```

Run the checks and build the four static routes.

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

