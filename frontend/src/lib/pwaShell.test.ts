import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const publicDir = path.resolve(__dirname, '../../public');

describe('PWA shell', () => {
  it('declares a standalone app that starts on the match centre', () => {
    const manifest = JSON.parse(readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8'));
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual([
      '192x192',
      '512x512',
    ]);
  });

  it('keeps API traffic untouched and falls back to the cached home page', () => {
    const worker = readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
    expect(worker).toContain('url.origin !== self.location.origin');
    expect(worker).toContain("caches.match('/')");
    expect(worker).toContain("request.method !== 'GET'");
  });
});
