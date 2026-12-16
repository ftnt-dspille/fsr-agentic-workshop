// The FortiSOC steps (chapters 6 and 9) need a signed-in tenant tab in the kept-open sign-in window. Without one the
// product's own login throws, and the step FAILS. The FortiSOC steps are skipped by decision when no tenant is signed
// in, so a run without that window reports them as skipped (skipStep) rather than failed. Signed in, they run as before.
import { skipStep, type StepCtx } from 'docubot';

/** The sign-in window's remote-debugging port (the kit's FortiSOC keeper). A local browser port, not a box. */
const KEEPER_LIST = 'http://127.0.0.1:9333/json/list';
const NOT_SIGNED_IN = 'FortiSOC skipped: no signed-in tenant tab in the sign-in window (sign in once with `make forticloud-signin`, '
  + 'then leave the tenant tab open to run this step)';

/** Null when a FortiSOC tenant tab is open in the sign-in window, else the reason to skip. */
export async function fortisocSkipReason(): Promise<string | null> {
  let tabs: Array<{ type?: string; url?: string }>;
  try {
    const res = await fetch(KEEPER_LIST, { signal: AbortSignal.timeout(2_000) });
    if (!res.ok) return NOT_SIGNED_IN;
    tabs = (await res.json()) as Array<{ type?: string; url?: string }>;
  } catch {
    return NOT_SIGNED_IN;
  }
  const tenant = tabs.some((t) => t.type === 'page' && /forticloud\.com/i.test(t.url ?? '') && !/\/login|signin|iam/i.test(t.url ?? ''));
  return tenant ? null : NOT_SIGNED_IN;
}

/** Wrap each FortiSOC step: skipped cleanly (skipStep) unless the tenant is signed in. */
export function gateFortisoc<T extends Record<string, (ctx: StepCtx) => Promise<unknown>>>(steps: T): T {
  const out: Record<string, (ctx: StepCtx) => Promise<unknown>> = {};
  for (const [id, run] of Object.entries(steps)) {
    out[id] = async (ctx: StepCtx) => {
      const reason = await fortisocSkipReason();
      if (reason) { skipStep(id, reason); return; }
      return run(ctx);
    };
  }
  return out as T;
}
