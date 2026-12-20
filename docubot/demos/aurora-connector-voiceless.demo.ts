// aurora-connector-voiceless: a voiceless captioned demo of the Arctic Wolf Aurora connector (built by FortiAgent) on a
// FortiSOC MAIN tenant. Every alert is MOCK demo data from a mock Aurora API. Read-only on the tenant during the record.
//   make demo DEMO=<this file> LINT=1      check
//   make demo DEMO=<this file>             record and assemble
//   make demo DEMO=<this file> ONLY=<id>   retake one step
// The mock alert is injected and the ingestion triggered before the record (off camera); see the report.
import { demo } from '../../../docubot/src/core/demo';
import { fortisoc } from '../../../docubot/src/products/fortisoc/product';
import * as aurora from '../../../docubot/src/products/fortisoc/aurora';

export default demo('aurora-connector-voiceless', {
  product: 'FortiSOC',
  device: { driver: fortisoc, name: 'fsoc' },
  viewport: { width: 1440, height: 900 },
  output: { gif: 'steps' },
  targetS: [40, 75],
  // The alert description shows a hex fragment of a mock alert id: ids are not sensitive here.
  policy: { ocrAllow: [/[0-9a-f]{4,12}-[0-9a-f]{3,4}/i] },
  intro: { title: 'Arctic Wolf Aurora for FortiSOC', subtitle: 'A connector FortiAgent built. Demo data from a mock Aurora API.' },
  outro: { title: 'Arctic Wolf Aurora connector', subtitle: 'All alerts shown are mock demo data. Recorded live by docubot.' },
  steps: {
    'connector-card': {
      caption: 'The Aurora connector is installed on FortiSOC from its package',
      run: ({ s }) => aurora.openAuroraConnector(s),
      until: { text: 'Publisher' },
      claims: ['Arctic Wolf Aurora Endpoint Defense', 'Publisher'],
    },
    'configuration': {
      transition: 'live',
      caption: 'Its configuration picks a Region, here Custom URL, and keeps the secret masked',
      run: async ({ s }) => { await aurora.openAuroraConfiguration(s); await aurora.scrollAuroraConfigurationTo(s, 'Verify SSL'); },
      until: { text: 'Verify SSL' },
      claims: ['Custom URL', 'Application Secret', 'Verify SSL'],
    },
    'health-check': {
      caption: 'Health Check reports Available for the configuration',
      run: async ({ s }) => { await aurora.openAuroraConfiguration(s); await aurora.checkAuroraHealth(s); },
      until: { text: 'Available' },
      claims: ['Available'],
    },
    'actions': {
      caption: 'The connector ships its actions, from alert groups to updating a detection',
      run: async ({ s }) => { await aurora.openAuroraActions(s); await aurora.scrollAuroraActionTo(s, 'UPDATE DETECTION'); },
      until: { text: 'UPDATE DETECTION' },
      claims: [/alert groups/i, 'GET ALERT', 'UPDATE DETECTION'],
    },
    'alerts': {
      caption: 'The alert list shows the mock Aurora alerts the connector ingested',
      run: ({ s }) => aurora.openAlertList(s),
      until: { text: 'Arctic Wolf Aurora' },
      claims: ['Arctic Wolf Aurora', 'Open'],
    },
    'alert-record': {
      caption: 'Opening an alert shows its source, host and detection date, all mock data',
      arrange: ({ s }) => aurora.openAlertList(s),
      run: ({ s }) => aurora.openAuroraAlert(s, 'Demo: suspicious PowerShell on finance workstation (mock)'),
      until: { text: 'Detection Date' },
      claims: [/suspicious PowerShell/, 'Detection Date'],
    },
    'alert-description': {
      transition: 'live',
      caption: 'The alert description carries what the connector mapped from the Aurora alert',
      from: { text: 'Detection Date' },
      arrange: ({ s }) => aurora.openAuroraAlert(s, 'Demo: suspicious PowerShell on finance workstation (mock)'),
      run: ({ s }) => aurora.scrollAuroraAlertTo(s, 'Description'),
      until: { text: 'Description' },
      claims: ['Description'],
    },
  },
});
