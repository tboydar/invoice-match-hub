import { expect, test } from 'bun:test';
import { newerVersion } from '../../src/core/stale';

const page = (version: string) => `<!doctype html><head><meta name="app-version" content="${version}"></head>`;

test('網站上的版本和開著的這一版不同，才算有新版', () => {
  expect(newerVersion(page('v20261230.2'), 'v20261230.1')).toBe('v20261230.2');
  expect(newerVersion(page('v20261230.1'), 'v20261230.1')).toBeNull();
  // 拿回來的不是這個網站的頁面（例如旅館網路的登入頁）
  expect(newerVersion('<h1>請先登入網路</h1>', 'v20261230.1')).toBeNull();
});
