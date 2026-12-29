// 日期一律用台北時間（UTC+8，沒有日光節約），不看瀏覽器所在的時區。
// 「日」用 YYYY-MM-DD 字串表示，可以直接比大小；「時刻」用帶 +08:00 的 ISO 字串表示。

/** Demo 的「現在」。固定不動，所有假資料的時間都以它為準；每做一個動作，流程的時鐘往前走一分鐘。 */
export const DEMO_NOW = '2026-12-28T09:30:00+08:00';
export const TODAY = DEMO_NOW.slice(0, 10);

const DAY_MS = 86_400_000;
const TAIPEI_MS = 8 * 3_600_000;

function utc(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** 0 是星期日。 */
export const weekday = (day: string): number => new Date(utc(day)).getUTCDay();
export const addDays = (day: string, n: number): string => new Date(utc(day) + n * DAY_MS).toISOString().slice(0, 10);

/** 把「日」加上時間，變成時刻。 */
export const at = (day: string, time: string): string => `${day}T${time}:00+08:00`;
export const addMinutes = (stamp: string, n: number): string => `${new Date(Date.parse(stamp) + n * 60_000 + TAIPEI_MS).toISOString().slice(0, 19)}+08:00`;

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** 時刻寫成 2026-12-28 09:30。 */
export const fmtStamp = (stamp: string): string => stamp.slice(0, 16).replace('T', ' ');
/** 時刻寫成 12-28 09:30，用在同一年的清單。 */
export const fmtShort = (stamp: string): string => fmtStamp(stamp).slice(5);
/** 2026-12-28（一） */
export const fmtDate = (day: string): string => `${day}（${WEEKDAYS[weekday(day)]}）`;
