// Server-only: where the rows helper listens. It runs beside the site on the same machine, so the browser
// never talks to it (or to DWH) directly. Set ANALYSIS_DICTIONARY_ROWS_URL when it listens elsewhere.
export const helperUrl = (path: string) =>
  `${(process.env.ANALYSIS_DICTIONARY_ROWS_URL || 'http://127.0.0.1:5199').replace(/\/+$/, '')}${path}`;

export const noStore = { 'Cache-Control': 'no-store' };

export const problem = (status: number, code: string, message: string) =>
  Response.json({ code, message }, { status, headers: noStore });

export const RUN_ID = /^[A-Za-z0-9-]{8,64}$/;
