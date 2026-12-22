// Stops a query that is still running, when its window closes.
import { helperUrl, RUN_ID } from '@/lib/source-rows-server';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const run = new URL(request.url).searchParams.get('run') ?? '';
  if (!RUN_ID.test(run)) return new Response(null, { status: 400 });
  try {
    await fetch(helperUrl(`/cancel?${new URLSearchParams({ run })}`), { method: 'POST' });
  } catch {
    // Nothing is running if the helper is not.
  }
  return new Response(null, { status: 204 });
}
