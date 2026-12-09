// FortiSOC pictures for the Part 2 FortiSOC tab and notes (chapters 6 and 9), taken on a FortiSOC tenant.
//
// A FortiSOC tenant is the FortiSOAR UI hosted by FortiCloud, entered through FortiCloud IAM, never with a typed
// password. Before a run, sign in once in the kept-open window and leave the tenant tab open:
//   make forticloud-signin T=<this repo> DEVICE=fsoc      (in the docubot kit; skip if the window is open)
//   then in that window: FortiCloud sign-in -> https://fortisoc.forticloud.com/ -> Login -> Select an account -> Enter
// The fsoc device (product fortisoc) attaches to that window over CDP and drives the tab with the FortiSOAR helpers.
//
// Read-only: the New API Key form is filled and DISCARDED (never saved), the Content Hub is searched, and the
// Upload Connector panel is opened with no file chosen. Nothing is created, so there is no scratch.
//
// Run one spec through Playwright (never `docubot run`):
//   DOCUBOT_TARGET=<repo> node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//     --tsconfig=<kit>/tsconfig.json <repo>/docubot/09-connectors/fsoc.spec.ts
import { chapter } from 'docubot';
import { gateFortisoc } from '../lib/fortisoc-gate';
import { fortisoc, fortisoarPolicy, fsrPages } from 'docubot/products/fortisoc';

/** A full page load: an Edit or Upload panel survives ui-router navigation and would photobomb the next shot. */
const freshApp = async (page: import('@playwright/test').Page): Promise<void> => {
  await page.goto(new URL(page.url()).origin + '/', { waitUntil: 'domcontentloaded' });
};

export default chapter('09-connectors', {
  devices: ['fsoc'],
  policy: fortisoarPolicy,
  steps: gateFortisoc({
    // Chapter 9, Install from the Content Hub, FortiSOC note: the student installs in the UI. Discover, searched.
    'fsa09-30-fsoc-hub-search': async (ctx) => {
      const fsoc = await ctx.open(fortisoc, 'fsoc');
      await freshApp(fsoc.page);
      await fsrPages.contentHub.openDiscover(fsoc.page);
      const search = fsoc.page.locator('#marketplace-search');
      await search.fill('whois');
      await search.press('Enter');
      await fsoc.page.getByText('Whois RDAP').filter({ visible: true }).first().waitFor({ timeout: 30_000 });
      await fsoc.shot('fsa09-30-fsoc-hub-search');
    },


    // Chapter 9, Build a connector, FortiSOC note: the student uploads the agent's .tgz. The panel, no file chosen.
    'fsa09-31-fsoc-upload': async (ctx) => {
      const fsoc = await ctx.open(fortisoc, 'fsoc');
      await freshApp(fsoc.page);
      await fsrPages.contentHub.openUploadConnector(fsoc.page);
      await fsoc.shot('fsa09-31-fsoc-upload');
      await freshApp(fsoc.page);
    },
  }),
});
