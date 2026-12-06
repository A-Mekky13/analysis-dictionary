// Whether source rows can be shown here: the helper is running and set up for DWH. The button stays hidden otherwise.
import { helperUrl, noStore } from '@/lib/source-rows-server';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const answer = await fetch(helperUrl('/health'), { signal: AbortSignal.timeout(2500), cache: 'no-store' });
    const body = (await answer.json()) as { ok?: boolean };
    return Response.json({ available: answer.ok && body.ok === true }, { headers: noStore });
  } catch {
    return Response.json({ available: false }, { headers: noStore });
  }
}
