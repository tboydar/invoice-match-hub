import { buildInitialState, STATE_VERSION } from '../mock';
import { type Result, roleCan } from './flow';
import { type Perm, ROLES } from './rbac';
import type { AppState, Prefs, RoleId } from './types';

// 單一資料來源。所有變更都走 store.update()：改資料 → 存 localStorage → 通知畫面。
// 重新整理後資料還在；按「還原 Demo 資料」則用同一個種子重建。

export const STORAGE_PREFIX = 'invoice-match:';
const STATE_KEY = `${STORAGE_PREFIX}state:v1`;
const PREFS_KEY = `${STORAGE_PREFIX}prefs:v1`;

export type ChangeKind = 'state' | 'prefs' | 'reset';
type Listener = (kind: ChangeKind) => void;

function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 無痕模式或容量已滿時 localStorage 會丟例外：這時資料只留在記憶體，Demo 仍可操作。
  }
}

function loadState(): AppState {
  const stored = load<AppState>(STATE_KEY);
  if (stored && stored.version === STATE_VERSION) return stored;
  const fresh = buildInitialState();
  save(STATE_KEY, fresh);
  return fresh;
}

/** 第一次來的人是應付會計：主要流程從頭到尾都由這個角色操作。 */
export const DEFAULT_ROLE: RoleId = 'ap';

let state = loadState();
let prefs: Prefs = { role: ROLES.find((r) => r === load<Partial<Prefs>>(PREFS_KEY)?.role) ?? DEFAULT_ROLE };
/** 每還原一次就加 1。等模型回覆的期間資料被還原，回來的結果就不能再寫進去。 */
let epoch = 0;

const listeners = new Set<Listener>();
const afterMutate = new Set<(draft: AppState) => void>();
const emit = (kind: ChangeKind) => {
  for (const fn of [...listeners]) fn(kind);
};

export const store = {
  get state(): AppState {
    return state;
  },
  get prefs(): Prefs {
    return prefs;
  },
  get epoch(): number {
    return epoch;
  },
  /** 修改資料的唯一入口。 */
  update(mutate: (draft: AppState) => void): void {
    mutate(state);
    for (const fn of afterMutate) fn(state);
    save(STATE_KEY, state);
    emit('state');
  },
  /** 執行流程的一個動作。失敗時資料不變，回傳原因給畫面顯示。 */
  run(action: (draft: AppState) => Result): Result {
    let result: Result = { ok: true };
    const before = structuredClone(state);
    result = action(state);
    if (!result.ok) {
      state = before;
      return result;
    }
    store.update(() => {});
    return result;
  },
  setPrefs(patch: Partial<Prefs>): void {
    prefs = { ...prefs, ...patch };
    save(PREFS_KEY, prefs);
    emit('prefs');
  },
  /** 回到初始資料（目前角色保留）。 */
  reset(): void {
    state = buildInitialState();
    epoch += 1;
    save(STATE_KEY, state);
    emit('reset');
  },
  /** 每次修改之後、存檔與通知之前，再檢查一次資料。劇本用它判斷這一步做完了沒有。 */
  afterMutate(fn: (draft: AppState) => void): void {
    afterMutate.add(fn);
  },
  subscribe(fn: Listener): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** 目前角色有沒有這個權限。 */
export const can = (perm: Perm): boolean => roleCan(state, prefs.role, perm);
