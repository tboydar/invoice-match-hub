import { raw, type Safe } from './dom';

// 一套線性圖示：24×24，全部用 currentColor。不使用 emoji。

const PATHS: Record<string, string> = {
  reset: '<path d="M4.500 12a7.500 7.500 0 1 0 2.400-5.500"/><path d="M4 4v4h4"/>',
  play: '<path d="M7 5l11 7-11 7z"/>',
  next: '<path d="M5 5l9 7-9 7zM18 5v14"/>',
  stop: '<rect x="6" y="6" width="12" height="12"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  edit: '<path d="M5 19h4L19.500 8.500l-4-4L5 15z"/>',
  human: '<circle cx="12" cy="8" r="3.800"/><path d="M4.500 20c.800-4.200 3.700-6.200 7.500-6.200s6.700 2 7.500 6.200"/>',
  code: '<path d="M8.500 7L3.500 12l5 5M15.500 7l5 5-5 5"/>',
  'sim-post': '<rect x="3.500" y="5" width="17" height="11.500"/><path d="M8 20h8M7 9h6M7 12.500h3"/>',
  'sim-read': '<path d="M6 3.500h9l3.500 3.500v13.500H6z"/><path d="M9 11h6.500M9 14.500h6.500"/>',
  ai: '<path d="M6 3.500h9l3.500 3.500v13.500H6z"/><path d="M12.200 9.500l1 2.800 2.800 1-2.800 1-1 2.800-1-2.800-2.800-1 2.800-1z"/>',
};

/** 識別標誌，和 favicon 同一個圖形：三聯單，三張紙錯開疊在一起。 */
export const logo = (): Safe =>
  raw(
    '<svg class="logo" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="3" fill="currentColor"/><path d="M12.500 9.500V5.500h13v15h-4M9.500 13V9.500h12v15h-3.500M6.500 13h11.500v13.500H6.500zM9.500 17.500h5.500M9.500 21.500h5.500" fill="none" stroke="#fff" stroke-width="1.700" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  );

export function icon(name: string, size = 18): Safe {
  return raw(
    `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] ?? ''}</svg>`,
  );
}

/** 狀態的形狀：正常是圓、注意是三角、有問題是方塊、還沒開始是空心圓。顏色之外多一個線索，色盲也分得出來。 */
const SHAPES = {
  ok: '<circle cx="6" cy="6" r="4.200" fill="currentColor"/>',
  warn: '<path d="M6 1.300l5.200 9.400H.800z" fill="currentColor"/>',
  crit: '<rect x="1.600" y="1.600" width="8.800" height="8.800" fill="currentColor"/>',
  idle: '<circle cx="6" cy="6" r="3.800" fill="none" stroke="currentColor" stroke-width="1.500"/>',
} as const;
export type Tone = keyof typeof SHAPES;

export function shape(tone: Tone, size = 11): Safe {
  return raw(`<svg class="mark-shape" width="${size}" height="${size}" viewBox="0 0 12 12" aria-hidden="true">${SHAPES[tone]}</svg>`);
}
