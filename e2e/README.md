# Browser smoke tests

After `npm ci`, run `npx playwright install chromium` once, then run `make e2e`.
On a Linux machine missing Chromium system libraries, use
`npx playwright install --with-deps chromium` instead.

`make e2e` builds the Pages site and Playwright starts and stops its local server.
Screenshots are written under `build/e2e/` in a directory per scenario. They are
for QA review, not committed pixel baselines. Playwright clears this directory
on the next run; save any screenshots you want to keep elsewhere.
