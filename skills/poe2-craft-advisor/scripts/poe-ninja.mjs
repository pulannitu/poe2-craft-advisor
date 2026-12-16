import { catalog, resolveItem } from './item-catalog.mjs';
import { requireValue } from './runtime.mjs';

/** 校验交易所正数报价或汇率，拒绝字符串、无穷值及零。 */
function positive(n) {
  return Number.isFinite(n) && n > 0;
}

/** 按分类校验交易所响应，返回目录内可用单价及缺失原因，不保存整个市场。 */
function parseFeed(text, category) {
  const { core, items, lines } = JSON.parse(text);
  requireValue(core?.primary === 'divine' && Array.isArray(items) && Array.isArray(lines), '交易所结构或主币种不符');
  const rate = core.rates?.exalted;
  const prices = {};
  const issues = {};
  // 两张表不保证行序相同，逐项校验唯一标识、分类和名称，避免同名串价。
  for (const entry of catalog.filter(x => x.category === category)) {
    const meta = items.filter(x => x?.id === entry.id);
    const quotes = lines.filter(x => x?.id === entry.id);
    if (meta.length !== 1 || meta[0].name !== entry.names.us || meta[0].category !== category ||
        quotes.length !== 1 || !positive(quotes[0].primaryValue)) {
      issues[entry.id] = '缺少唯一匹配的物品或有效单价';
      continue;
    }
    prices[entry.id] = quotes[0].primaryValue;
  }
  requireValue(Object.keys(prices).length, '该分类没有可核验的报价');
  return { prices, issues, rate: positive(rate) ? rate : null };
}

/** 规范化一行输入，按已核实名录查找报价键，返回原始名称及待确认原因。 */
function prepare(line) {
  requireValue(Number.isSafeInteger(line?.quantity) && line.quantity > 0, '材料数量须为正安全整数');
  const { entry, ...issue } = resolveItem(line.item);
  const base = { item: line.item, quantity: line.quantity, names: entry?.names };
  if (!entry) return { ...base, ...issue };
  if (!entry.category) return { ...base, error: '装备底材没有交易所材料报价' };
  return { ...base, id: entry.id, category: entry.category };
}

/** 按入参行和已校验分类返回逐行证据，保留可确认的 D 单价。 */
function priceLine(line, feeds) {
  if (!line.category) return { ...line, status: 'missing' };
  const { data, ...source } = feeds.get(line.category);
  const unit = data?.prices[line.id];
  const amount = unit * line.quantity;
  // 缺失项目不能计为零，整份报价仍可给出已知部分。
  if (!positive(amount)) return {
    ...line, ...source, status: 'missing', error: data?.issues[line.id] ?? source.error ?? '金额越界',
  };
  const rate = data.rate;
  const converted = amount * rate;
  return {
    ...line, ...source, rate, unitDivine: unit, divine: amount,
    exalted: positive(converted) ? converted : null,
  };
}

/** 对外展示时才收敛浮点误差，传入数值，返回十二位有效数字。 */
function display(n) {
  return Number(n.toPrecision(12));
}

/** 用材料清单、规范联盟及受控读取器查询交易所，返回价格明细和可核实总额。 */
export async function quote(items, league, read) {
  requireValue(Array.isArray(items) && items.length > 0 && items.length <= 50, '材料清单需有 1 至 50 行');
  const rows = items.map(prepare);
  const categories = [...new Set(rows.map(row => row.category).filter(Boolean))];
  const feeds = new Map();
  // 每分类一次请求，最多并行三类。限流后下一批只允许使用既有缓存。
  for (let i = 0; i < categories.length; i += 3) {
    await Promise.all(categories.slice(i, i + 3).map(async category => {
      const url = 'https://poe.ninja/poe2/api/economy/exchange/current/overview?league=' +
        encodeURIComponent(league) + '&type=' + category;
      feeds.set(category, await read(url, text => parseFeed(text, category)));
    }));
  }

  // 原始 D 金额累加后再换算，汇率冲突时不把不同时点的 E 报价加在一起。
  const lines = rows.map(row => priceLine(row, feeds));
  const known = lines.filter(line => positive(line.divine));
  const missing = lines.filter(line => line.status === 'missing');
  const rates = new Set(known.map(line => line.rate));
  const rate = rates.size === 1 ? known[0].rate : null;
  const sum = known.reduce((acc, line) => acc + line.divine, 0);
  const converted = sum * rate;
  const subtotal = positive(sum) ? { divine: display(sum), exalted: positive(converted) ? display(converted) : null } : null;
  const warning = known.length && !positive(converted) ? '汇率缺失、不一致或金额越界，仅参考可核实的原币金额' : undefined;
  return {
    league, source: 'poe.ninja', estimated: true, rate, warning, missing,
    historical: known.some(line => line.status === 'historical'),
    lines: lines.map(line => line.divine ? { ...line, divine: display(line.divine),
      exalted: line.exalted === null ? null : display(line.exalted) } : line),
    subtotal, total: missing.length || warning ? null : subtotal,
  };
}
