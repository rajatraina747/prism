import { describe, it, expect } from 'vitest';
import * as Sentry from '@sentry/react';
import { crashReportOptions, scrubText } from '../crash-reporting';

// Regression (REVIEW 2026-09-26 L1): a crash report must not carry a
// download's name, wherever on disk it lives.
describe('scrubText', () => {
  it('removes URLs and paths on every kind of drive, spaces included', () => {
    for (const path of [
      '/Users/me/Downloads/Secret Title.mkv',
      '/Volumes/Media/Films/Secret Title.mkv',
      'D:\\Films\\Secret Title.mkv',
      '\\\\nas\\share\\Secret Title.mkv',
      '/mnt/nas/Secret Title.mkv',
      '~/Downloads/Secret Title.mkv',
    ]) {
      const s = scrubText(`could not open ${path}`);
      expect(s, path).not.toMatch(/Secret|Title/);
      expect(s).toContain('[path]');
    }
    expect(scrubText('fetch https://youtube.com/watch?v=abc failed')).toBe('fetch [url] failed');
  });

  it('leaves ordinary messages alone', () => {
    expect(scrubText('TypeError: x is undefined')).toBe('TypeError: x is undefined');
  });
});

// Runs the real SDK and reads what it would send, so that an upgrade that
// starts collecting something new fails here.
describe('a crash report', () => {
  it('is the error alone, and nothing is sent until there is one', async () => {
    const sent: string[] = [];
    document.cookie = 'secret-cookie=1';
    window.history.replaceState(null, '', '/library?secret-query=1');
    Sentry.init({
      ...crashReportOptions('https://key@o1.ingest.sentry.io/1', '1.2.3'),
      transport: () => ({
        send: async (envelope) => { sent.push(JSON.stringify(envelope)); return {}; },
        flush: async () => true,
      }),
    });
    await Sentry.flush(100);
    expect(sent).toEqual([]);

    Sentry.captureException(Object.assign(new Error('could not open /Users/me/Secret Title.mkv'), { cause: new Error('from https://secret.example/watch') }));
    // How a failed Rust command that nobody caught arrives.
    Sentry.captureException({ code: 'network', summary: 'Secret Title failed', detail: 'https://secret.example/watch' });
    await Sentry.flush(100);
    await Sentry.close();

    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('could not open [path]');
    expect(sent[0]).toContain('prism@1.2.3');
    for (const report of sent) {
      expect(report).not.toMatch(/secret/i);
      expect(report).not.toMatch(/timezone|"user"|"request"|"extra"/);
    }
  });
});
