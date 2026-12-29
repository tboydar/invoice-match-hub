import { resetMatrix, roleCan, setPermission, whyNot } from '../core/flow';
import { CONFLICTS, NEEDS, PERM_GROUPS, PERM_NAME, type Perm, ROLE_NAME, ROLES } from '../core/rbac';
import { can, store } from '../core/store';
import type { RoleId } from '../core/types';
import { html, offAll, on, type Safe, setHtml, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import type { PageHandle } from '../ui/shell';
import { attr, logItem, pageHead, panel } from '../ui/widgets';

// 權限：誰能看什麼、做什麼。改了立刻生效並留紀錄；互相衝突的兩項不能給同一個角色。

export function mount(root: HTMLElement): PageHandle {
  /** 最近一次被擋下來的那一格，原因寫在矩陣上方。 */
  let blocked = '';

  function cell(role: RoleId, perm: Perm, editable: boolean): Safe {
    const has = roleCan(store.state, role, perm);
    const why = whyNot(store.state, role, perm, !has);
    return html`<td class="cell-perm ${why ? 'is-held' : ''}"><label title="${why ?? ''}"><input type="checkbox" data-perm="${perm}" data-target="${role}" data-fk="p:${role}:${perm}" aria-label="${ROLE_NAME[role]}：${PERM_NAME[perm]}${why ? `（${why}）` : ''}" ${attr('checked', has)} ${attr('disabled', !editable)}></label></td>`;
  }

  function render(): void {
    const { state, prefs } = store;
    const editable = can('rbac.edit');
    const history = state.log.filter((e) => ['授予權限', '收回權限', '還原預設權限'].includes(e.action));
    setHtml(
      root,
      html`<div class="page">${pageHead(
        '權限',
        `${ROLES.length} 個角色。${editable ? '勾選之後立刻生效，並留下紀錄。' : '只有流程管理員可以改。'}`,
        editable ? html`<button type="button" class="btn" id="rbac-reset">${icon('reset', 14)}還原預設權限</button>` : '',
      )}
      ${blocked ? html`<p class="callout is-warn" role="alert" id="rbac-blocked">${blocked}</p>` : ''}
      <section class="panel"><div class="table-wrap" tabindex="0" role="region" aria-label="權限矩陣"><table class="table matrix"><thead><tr><th scope="col">權限</th>${ROLES.map((r) => html`<th scope="col" class="${r === prefs.role ? 'is-me' : ''}">${ROLE_NAME[r]}</th>`)}</tr></thead>
        ${PERM_GROUPS.map((g) => html`<tbody><tr class="group"><th scope="rowgroup" colspan="${ROLES.length + 1}">${g.name}</th></tr>${g.perms.map((p) => html`<tr><th scope="row">${PERM_NAME[p]}</th>${ROLES.map((r) => cell(r, p, editable))}</tr>`)}</tbody>`)}
      </table></div><p class="panel-foot muted">底色較深的格子現在不能改，按下去會說明原因。</p></section>
      ${panel('conflicts', '不能給同一個角色的組合', `${CONFLICTS.length} 組`, html`<dl class="defs">${CONFLICTS.map(({ pair: [a, b], why }) => html`<div><dt>${PERM_NAME[a]} ／ ${PERM_NAME[b]}</dt><dd>${why}</dd></div>`)}</dl>`)}
      ${panel('needs', '有先後的權限', '後面那一項要先有前面那一項', html`<dl class="defs">${(Object.entries(NEEDS) as [Perm, Perm][]).map(([p, need]) => html`<div><dt>${PERM_NAME[p]}</dt><dd>要先有「${PERM_NAME[need]}」</dd></div>`)}</dl>`)}
      ${panel('rbac-log', '修改紀錄', `${history.length} 筆`, history.length ? html`<ol class="log">${history.map((e) => logItem(e, true))}</ol>` : html`<p class="panel-body muted">還沒有人改過。</p>`)}
      </div>`,
    );
  }

  const offs = [
    on(root, 'change', '[data-perm]', (_e, el) => {
      const box = el as HTMLInputElement;
      const perm = box.dataset.perm as Perm;
      const target = box.dataset.target as RoleId;
      blocked = '';
      const result = store.run((d) => setPermission(d, store.prefs.role, target, perm, box.checked));
      if (result.ok) {
        toast(`${ROLE_NAME[target]}：${box.checked ? '已給' : '已收回'}「${PERM_NAME[perm]}」`);
        return;
      }
      blocked = `${ROLE_NAME[target]}的「${PERM_NAME[perm]}」沒有改：${result.why}`;
      render();
    }),
    on(root, 'click', '#rbac-reset', () => {
      blocked = '';
      const result = store.run((d) => resetMatrix(d, store.prefs.role));
      toast(result.ok ? '已還原預設權限' : result.why);
    }),
    store.subscribe((kind) => kind === 'state' && render()),
  ];
  render();
  return { destroy: () => offAll(offs) };
}
