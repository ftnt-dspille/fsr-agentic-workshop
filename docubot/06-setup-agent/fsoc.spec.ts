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
//     --tsconfig=<kit>/tsconfig.json <repo>/docubot/06-setup-agent/fsoc.spec.ts
import { chapter } from 'docubot';
import { gateFortisoc } from '../lib/fortisoc-gate';
import { fortisoc, fortisoarPolicy, fsrPages } from 'docubot/products/fortisoc';

/** The key name the FortiSOC tab tells the student to type. */
const KEY_NAME = 'agentlab';

/** A full page load: an Edit or Upload panel survives ui-router navigation and would photobomb the next shot. */
const freshApp = async (page: import('@playwright/test').Page): Promise<void> => {
  await page.goto(new URL(page.url()).origin + '/', { waitUntil: 'domcontentloaded' });
};

export default chapter('06-setup-agent', {
  devices: ['fsoc'],
  policy: fortisoarPolicy,
  steps: gateFortisoc({
    // Chapter 6, Create a Login, FortiSOC tab: the agent's own API key, filled the way the page says. Discarded.
    'fsa06-30-fsoc-api-key': async (ctx) => {
      const fsoc = await ctx.open(fortisoc, 'fsoc');
      await freshApp(fsoc.page);
      const form = await fsrPages.threatIntel.openNewApiKey(fsoc.page);
      await form.name.fill(KEY_NAME);
      await fsrPages.threatIntel.selectGridRow(fsoc.page, 'SOC Team');
      await fsrPages.threatIntel.selectGridRow(fsoc.page, 'Full Admin');
      await fsoc.shot('fsa06-30-fsoc-api-key');
      await form.discard();
    },

  }),
});
