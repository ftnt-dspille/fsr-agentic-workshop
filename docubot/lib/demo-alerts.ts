// The demo alerts tools/lab_setup.py seeds (its DEMO_ALERTS, by exact name). They have plain names, so a lookup goes by the
// exact name and never by a tag prefix. Keep this list in step with lab_setup.py.
import { queryRows } from 'docubot/products/fortisoar';

export const DEMO_ALERT_NAMES = [
  'Suspicious PowerShell download cradle on FIN-WRKSTN-07',
  'Impossible-travel sign-in for j.okafor',
  'Beaconing from web-server-01',
  'Outbound beacon to known C2 range from 10-net host',
  'Mass file rename burst on the finance share',
  'Credential-stuffing spray against the VPN portal',
];

/** The demo alerts' rows, read by exact name (one query per name). */
export const demoAlertRows = (fields: string[]): any[] =>
  DEMO_ALERT_NAMES.flatMap((name) => queryRows('alerts', [{ field: 'name', operator: 'eq', value: name }], { fields }))
    .filter((r) => DEMO_ALERT_NAMES.includes(String(r.name)));
