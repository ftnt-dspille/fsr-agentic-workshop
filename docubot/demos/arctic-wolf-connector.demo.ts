// arctic-wolf-connector: a voiceless captioned demo of the Arctic Wolf connector that FortiAgent built from one plain sentence,
// on a FortiSOC tenant. Every ticket and alert is MOCK demo data from the Ticket API mock. The person's key is entered in the masked password field.
//   make demo DEMO=<this file> LINT=1      check
//   make demo DEMO=<this file>             record and assemble
//   make demo DEMO=<this file> ONLY=<id>   retake one step
// FortiAgent built and installed the connector from one sentence; this demo is the person's part: credentials in the page, health, ingestion.
import { demo } from '../../../docubot/src/core/demo';
import { fortisoc } from '../../../docubot/src/products/fortisoc/product';
import * as aw from '../../../docubot/src/products/fortisoc/aurora';

export default demo('arctic-wolf-connector', {
  product: 'FortiSOC',
  device: { driver: fortisoc, name: 'fsoc' },
  viewport: { width: 1440, height: 900 },
  output: { gif: 'steps' },
  targetS: [45, 80],
  policy: { ocrAllow: [/[0-9a-f]{4,12}-[0-9a-f]{3,4}/i] },
  intro: { title: 'Arctic Wolf for FortiSOC', subtitle: 'A connector FortiAgent built from one sentence. Demo data from a mock Ticket API.' },
  outro: { title: 'Arctic Wolf connector', subtitle: 'All tickets and alerts shown are mock demo data. Recorded live by docubot.' },
  steps: {
    'connector-card': {
      caption: 'The Arctic Wolf connector is installed on FortiSOC',
      run: ({ s }) => aw.openAuroraConnector(s),
      until: { text: 'Publisher' },
      claims: ['Arctic Wolf', 'Publisher'],
    },
    'fill-configuration': {
      transition: 'live',
      caption: 'You add the configuration yourself: the key goes in a masked field',
      arrange: ({ s }) => aw.openAuroraConnector(s),
      run: async ({ s }) => {
        await s.ui.contentHub.openConnectorTab('Configurations');
        await s.ui.contentHub.addConfiguration({
          name: aw.AURORA_CONFIG,
          agent: aw.AURORA_AGENT,
          privateTeam: false,
          save: false,
          fields: { Region: 'Custom URL', 'Base URL': 'http://10.254.1.51:8794', 'Organization UUID': '00000000-0000-4000-8000-000000000001', 'Personal API Key (PAK)': 'demo-personal-api-key', 'Verify SSL': false },
        });
      },
      until: { text: 'Personal API Key' },
      claims: ['Organization UUID', 'Personal API Key'],
    },
    'save-configuration': {
      caption: 'Saving runs a Health Check, and it reports Available',
      from: { text: 'Personal API Key' },
      arrange: async ({ s }) => {
        await aw.openAuroraConnector(s);
        await s.ui.contentHub.openConnectorTab('Configurations');
        await s.ui.contentHub.addConfiguration({
          name: aw.AURORA_CONFIG, agent: aw.AURORA_AGENT, privateTeam: false, save: false,
          fields: { Region: 'Custom URL', 'Base URL': 'http://10.254.1.51:8794', 'Organization UUID': '00000000-0000-4000-8000-000000000001', 'Personal API Key (PAK)': 'demo-personal-api-key', 'Verify SSL': false },
        });
      },
      run: async ({ s }) => { await s.ui.contentHub.saveOpenConfiguration(); },
      until: { text: /HEALTH CHECK STATUS/i },
      claims: ['Available'],
    },
    'health-check': {
      caption: 'Health Check reports Available for the configuration',
      run: async ({ s }) => { await aw.openAuroraConfiguration(s); await aw.checkAuroraHealth(s); },
      until: { text: 'Available' },
      claims: ['Available'],
    },
    'ingestion-wizard': {
      caption: 'Configure Arctic Wolf Alert Ingestion opens the Data Ingestion wizard',
      run: ({ s }) => aw.openIngestionWizard(s),
      until: { text: "Let's start by fetching some data" },
      claims: ['Arctic Wolf'],
    },
    'fetch-sample': {
      caption: 'Fetch Data pulls a sample ticket from Arctic Wolf to map',
      from: { text: "Let's start by fetching some data" },
      arrange: ({ s }) => aw.openIngestionWizard(s),
      run: async ({ s }) => { await s.ui.dataIngestion.advanceFromStart(); await aw.fetchSample(s); },
      until: { text: /Save Mapping/i },
      claims: [/Save Mapping/i],
    },
    'save-and-schedule': {
      caption: 'The wizard moves on to Scheduling, where you choose whether to schedule the ingestion',
      from: { text: /Save Mapping/i },
      arrange: async ({ s }) => { await aw.openIngestionWizard(s); await s.ui.dataIngestion.advanceFromStart(); await aw.fetchSample(s); },
      run: async ({ s }) => { await s.ui.dataIngestion.advanceToScheduling(); await s.ui.dataIngestion.enableSchedule(); },
      until: { text: 'Schedule' },
      claims: ['Schedule'],
    },
    'alerts': {
      caption: 'The alert list shows alerts with their severity, including the Arctic Wolf alerts',
      run: ({ s }) => aw.openAlertList(s),
      until: { text: 'Data staging detected on a workstation' },
      claims: ['Data staging detected', 'Critical'],
    },
    'alert-record': {
      caption: 'Opening an alert shows its title and detection date',
      arrange: ({ s }) => aw.openAlertList(s),
      run: ({ s }) => aw.openAuroraAlert(s, 'Data staging detected on a workstation'),
      until: { text: 'Detection Date' },
      claims: [/Data staging detected/, 'Detection Date'],
    },
  },
});
