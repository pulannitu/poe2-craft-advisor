import { normalize, resolveItem, slug } from './item-catalog.mjs';
import { requireValue } from './runtime.mjs';

/** 取受限物品字段的纯文本，去掉标签与不可执行的样式信息，保留普通符号。 */
function plain(fragment) {
  // 只对单个字段解码一次，拒绝将脚本、模板或隐藏内容当作描述。
  requireValue(!/<(?:script|style|template|iframe)\b/i.test(fragment), '物品字段结构异常');
  const entities = { amp: '&', quot: '"', apos: "'", '#39': "'", '#x27': "'", lt: '<', gt: '>', nbsp: ' ' };
  return fragment.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '')
    .replace(/&(amp|quot|apos|#39|#x27|lt|gt|nbsp);/g, (_, code) => entities[code])
    .replace(/\s+/g, ' ').trim();
}

/** 根据页面正文、语言和目标物品核对身份，返回物品卡片内可确认的字段。 */
function parsePage(html, lang, entry) {
  // 物品标识与英文名须同时一致，不能用标题、搜索结果或同页其他物品代替。
  const ids = [...html.matchAll(/<div class="value">(Metadata\/Items\/[\w/-]+)<\/div>/g)];
  const metadata = ids[0]?.[1];
  requireValue(ids.length === 1 && (!entry.metadata || metadata === entry.metadata), '物品标识缺失或冲突');
  const bases = [...html.matchAll(/<div class="name">BaseType\b[^]{0,512}?<\/div>\s*<div class="value">([^<]+)<\/div>/g)]
    .map(match => plain(match[1]));
  requireValue(bases[0] && normalize(slug(bases[0])) === normalize(entry.slug) &&
    (entry.metadata || normalize(bases[0]) === normalize(entry.names.us)), '英文物品名不匹配');
  const name = lang === 'us' ? bases[0] : bases[1];
  requireValue(name && (lang === 'us' || /[\u3400-\u9fff]/.test(name)), '页面缺少对应语言译名');
  requireValue(!entry.names[lang] || normalize(name) === normalize(entry.names[lang]), '页面名称与物品目录冲突');

  // 截取第一张物品卡，避免将关联物品、同名词缀表和广告混入效果。
  const start = html.indexOf('<div class="itemHeader');
  const end = html.indexOf('<div class="itemboximage"', start);
  requireValue(start >= 0 && end > start && end - start < 100000, '无法确认物品卡片范围');
  const card = html.slice(start, end);
  const title = card.match(/<span class="lc">([^<]+)<\/span>/);
  requireValue(title && plain(title[1]) === name, '物品卡片名称与字段不符');
  const effects = [];
  const restrictions = [];
  let usage = null;
  for (const match of card.matchAll(/<div class="(explicitMod|implicitMod|requirements|property|default fst-italic)">([^]*?)<\/div>/g)) {
    const text = plain(match[2]);
    if (!text) continue;
    if (match[1] === 'default fst-italic') usage = text;
    else if (match[1] === 'property' || match[1] === 'requirements') restrictions.push(text);
    else effects.push(text);
  }
  return { metadata, name, effects: effects.length ? effects : null, restrictions, usage };
}

/** 根据物品输入与受控读取器核对三个地区页面，返回分语言证据和缺失原因。 */
export async function reference(item, read) {
  const { entry, ...issue } = resolveItem(item, true);
  if (!entry) return { status: 'missing', ...issue };
  const pages = {};
  // 三个地区各请求一次，任一来源不可用时保留其他独立核实的结果。
  await Promise.all(['us', 'cn', 'tw'].map(async lang => {
    const url = 'https://poe2db.tw/' + lang + '/' + entry.slug;
    const { data, ...source } = await read(url, html => parsePage(html, lang, entry));
    pages[lang] = { ...source, ...data };
  }));
  // 目录外物品还需要比较各站标识，冲突时不偏信某一语言。
  const ids = new Set(Object.values(pages).map(p => p.metadata).filter(Boolean));
  if (ids.size > 1) return { status: 'missing', error: '不同语言页面物品标识冲突' };
  return {
    status: !ids.size ? 'missing' : Object.values(pages).every(p => p.name) ? 'matched' : 'partial',
    metadata: ids.values().next().value ?? null, pages,
    note: '当前网页资料，仅供名称与说明核对，不作为指定补丁的概率依据',
  };
}
