/** Unfinished features stay hidden unless a browser opts in with `?labs=1`; `?labs=0` opts out.
 *  The choice is remembered, since the app rewrites its URL as you move around. */
export const LABS_KEY = 'analysis-dictionary:labs';

export const resolveLabs = (search: string, stored: string | null): { enabled: boolean; store?: '1' | null } => {
  const requested = new URLSearchParams(search).get('labs');
  if (requested === '1') return { enabled: true, store: '1' };
  if (requested === '0') return { enabled: false, store: null };
  return { enabled: stored === '1' };
};

export const readLabs = () => {
  try {
    const { enabled, store } = resolveLabs(location.search, localStorage.getItem(LABS_KEY));
    if (store === '1') localStorage.setItem(LABS_KEY, store);
    else if (store === null) localStorage.removeItem(LABS_KEY);
    return enabled;
  } catch {
    // Storage can be blocked; the URL switch still works for this page.
    return new URLSearchParams(location.search).get('labs') === '1';
  }
};
