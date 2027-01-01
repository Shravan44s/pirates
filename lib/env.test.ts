import { describe, expect, it } from 'vitest';
import { csp } from './csp';
import { skipsRules } from './env';
import { safeReturnPath } from './return-path';

const jwt = (role: string) => `x.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.y`;

describe('settings and headers', () => {
  it('refuses keys that skip the database rules', () => {
    expect(skipsRules('sb_secret_abc')).toBe(true);
    expect(skipsRules(jwt('service_role'))).toBe(true);
    expect(skipsRules('x.!!!.y')).toBe(true);
    expect(skipsRules('sb_publishable_abc')).toBe(false);
    expect(skipsRules(jwt('anon'))).toBe(false);
  });

  it('only returns to fixed pages after a login', () => {
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', '/play/../x', null, '', '/PLAY'])
      expect(safeReturnPath(bad)).toBe('/play');
    expect(safeReturnPath('/')).toBe('/');
    expect(safeReturnPath('/account')).toBe('/account');
  });

  it('allows what the game needs and nothing more', () => {
    const p = csp({ nonce: 'abc', dev: false, https: true, supabaseUrl: 'https://proj.supabase.co' });
    expect(p).toContain(`script-src 'self' 'nonce-abc' 'strict-dynamic' 'wasm-unsafe-eval';`);
    expect(p).not.toContain(" 'unsafe-eval'");
    expect(p).toContain('connect-src \'self\' blob: data: https://proj.supabase.co wss://proj.supabase.co;');
    expect(p).toContain("worker-src 'self' blob:");
    expect(p).toContain("frame-ancestors 'none'");
    expect(p).toContain('upgrade-insecure-requests');
    expect(p).not.toMatch(/\*|ws:(?!\/)/);
    const dev = csp({ nonce: 'abc', dev: true, https: false });
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).not.toContain('upgrade-insecure-requests');
    expect(dev).not.toContain('supabase');
  });
});
