// Open a playbook's designer through its collection's own page, by the collection's uuid. The collections tree on the
// playbooks page is virtualized on a box with many collections (the kit's openPlaybook clicks the tree and can miss), so
// the chapter's steps that open a known playbook use this route instead: the same collection page createPlaybook uses.
import type { Page } from '@playwright/test';
import { ensurePlaybookCollection, openPlaybookDesigner } from 'docubot/products/fortisoar';

export async function openPlaybookInCollection(page: Page, collection: string, playbook: string): Promise<void> {
  const iri = await ensurePlaybookCollection(page, collection);
  const collectionUuid = iri.split('/').pop() ?? '';
  await openPlaybookDesigner(page, { collection, playbook, collectionUuid });
}
