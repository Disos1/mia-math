import { describe, it, expect } from 'vitest';
import { isToken, parseUnsubscribe } from '../../supabase/functions/unsubscribe/request';
import source from '../../supabase/functions/unsubscribe/index.ts?raw';

const T = '3f2b8c1e-0d4a-4b7e-9c61-2a5d8e7f9b10';
const URL_ = 'https://proj.supabase.co/functions/v1/unsubscribe';

describe('unsubscribe request parsing', () => {
  it('accepts the RFC 8058 one-click POST (token in the URL, form body)', () => {
    expect(parseUnsubscribe(`${URL_}?t=${T}`, 'application/x-www-form-urlencoded', 'List-Unsubscribe=One-Click'))
      .toEqual({ token: T, action: 'unsubscribe' });
  });

  it('accepts the confirm page JSON, including undo', () => {
    expect(parseUnsubscribe(URL_, 'application/json', JSON.stringify({ t: T })))
      .toEqual({ token: T, action: 'unsubscribe' });
    expect(parseUnsubscribe(URL_, 'application/json', JSON.stringify({ t: T, action: 'resubscribe' })))
      .toEqual({ token: T, action: 'resubscribe' });
  });

  it('rejects missing, malformed or injected tokens and unknown actions', () => {
    expect(parseUnsubscribe(URL_, null, '')).toBeNull();
    expect(parseUnsubscribe(`${URL_}?t=abc`, null, '')).toBeNull();
    expect(parseUnsubscribe(`${URL_}?t=${T}'--`, null, '')).toBeNull();
    expect(parseUnsubscribe(URL_, 'application/json', '{not json')).toBeNull();
    expect(parseUnsubscribe(URL_, 'application/json', JSON.stringify({ t: T, action: 'delete' }))).toBeNull();
    expect(isToken(undefined)).toBe(false);
  });

  it('never changes anything on GET', () => {
    const post = source.indexOf("if (req.method !== 'POST')");
    expect(post).toBeGreaterThan(0);
    expect(post).toBeLessThan(source.indexOf(".from('notification_prefs')"));
  });
});
