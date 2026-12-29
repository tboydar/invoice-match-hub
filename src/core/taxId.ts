// 統一編號的檢查規則：八位數各自乘上 1,2,1,2,1,2,4,1，把乘積的各位數字相加，
// 總和能被 5 整除才是有效號碼；第七位是 7 時，總和加 1 能被 5 整除也算有效。
// （民國 112 年 4 月起放寬為除以 5；更早的規則是除以 10，範圍更小。）
//
// 這個 Demo 用它來確認相反的事：站上每一個統編都「不合規則」，所以不可能是真實公司的號碼。

const WEIGHTS = [1, 2, 1, 2, 1, 2, 4, 1];

export function isValidTaxId(id: string): boolean {
  if (!/^\d{8}$/.test(id)) return false;
  const sum = WEIGHTS.reduce((acc, w, i) => {
    const product = Number(id[i]) * w;
    return acc + Math.floor(product / 10) + (product % 10);
  }, 0);
  return sum % 5 === 0 || (id[6] === '7' && (sum + 1) % 5 === 0);
}
