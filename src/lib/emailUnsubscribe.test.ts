import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import source from '../../supabase/functions/daily-summary/index.ts?raw';
import * as dates from '../../supabase/functions/daily-summary/reportDate';
import * as english from '../../supabase/functions/daily-summary/english';
import * as unsub from '../../supabase/functions/daily-summary/unsubscribe';

const exports: Record<string, unknown> = {};
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new Function('exports', 'require', 'Deno', js)(exports,
  (name: string) => name === './reportDate.ts' ? dates : name === './english.ts' ? english
    : name === './unsubscribe.ts' ? unsub : {
      createClient() { throw new Error('Network access is forbidden in render tests'); },
    }, { serve() { /* render-only */ } });
type Built = { subject: string; html: string };
const buildEmail = exports.buildEmail as (...a: unknown[]) => Built;
const buildNudgeEmail = exports.buildNudgeEmail as (...a: unknown[]) => Built;

const TOKEN = '3f2b8c1e-0d4a-4b7e-9c61-2a5d8e7f9b10';

describe('unsubscribe link and headers', () => {
  it('links to the confirm page in the app, not straight to the function', () => {
    expect(unsub.unsubscribePageUrl('https://example.test/app', TOKEN))
      .toBe(`https://example.test/app/unsubscribe.html?t=${TOKEN}`);
  });

  it('adds RFC 8058 one-click headers pointing at the Edge Function', () => {
    const h = unsub.unsubscribeHeaders('https://proj.supabase.co/', TOKEN);
    expect(h['List-Unsubscribe']).toBe(`<https://proj.supabase.co/functions/v1/unsubscribe?t=${TOKEN}>`);
    expect(h['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('puts the footer inside the body', () => {
    const out = unsub.addFooter('<html><body><p>x</p></body></html>', '<div>F</div>');
    expect(out).toBe('<html><body><p>x</p><div>F</div>\n</body></html>');
    expect(unsub.unsubscribeFooter('https://u.test/x')).toContain('href="https://u.test/x"');
  });

  it('skips unsubscribed accounts and sends the footer + headers with every email', () => {
    const skip = source.indexOf('if (!prefs || !prefs.daily_email) continue;');
    expect(skip).toBeGreaterThan(0);
    expect(skip).toBeLessThan(source.indexOf('api.resend.com'));
    expect(source.match(/addFooter\((nudge\.)?html, footer\), headers/g)?.length).toBe(2);
  });

  it('pages through every account', () => {
    expect(source).toContain('listUsers({ page, perPage: 1000 })');
  });
});

describe('email wording follows the learner gender', () => {
  it('summary subject', () => {
    const f = buildEmail('נועה', [], [{ items_answered: 3 }], [], null, null, [], '2026-11-24', null, 'f');
    const m = buildEmail('יואב', [], [{ items_answered: 3 }], [], null, null, [], '2026-11-24', null, 'm');
    expect(f.subject).toContain('נועה תרגלה');
    expect(m.subject).toContain('יואב תרגל ');
  });

  it('nudge subject and body', () => {
    const m = buildNudgeEmail('יואב', 8, '2026-11-16', 'm');
    expect(m.subject).toContain('יואב לא תרגל 8');
    expect(m.html).toContain('הוא שולט');
    expect(m.html).toContain('החוברות שלו');
    expect(m.html).not.toContain('שלה');
    const f = buildNudgeEmail('נועה', 8, '2026-11-16');
    expect(f.subject).toContain('נועה לא תרגלה 8');
    expect(f.html).toContain('היא שולטת');
  });

  it('links go to the configured app address', () => {
    const n = buildNudgeEmail('נועה', 8, '2026-11-16', 'f', 'https://new.example/');
    expect(n.html).toContain('href="https://new.example/"');
  });
});
