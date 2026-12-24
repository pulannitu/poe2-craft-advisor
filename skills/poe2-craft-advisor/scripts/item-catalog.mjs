import { requireValue } from './runtime.mjs';

// 简中、繁中分别取自编年史同一 Metadata 页面。末尾俗称仅用于检索，不作正式译名。
const rows = [
  // 同一档位按装备类别使用不同材料，名称与交易键均按三语页面独立核对。
  ['Scarlet Hide', '猩红之皮', '鮮紅皮革', 'ConquerorsReforgeArmourLow', 'Forgemarks', 'scarlet-hide', '鲜红皮革'],
  ['Incurable Hide', '无愈之皮', '無救皮革', 'ConquerorsReforgeArmour', 'Forgemarks', 'incurable-hide', '无救皮革'],
  ['Undying Hide', '不朽之皮', '不死皮革', 'ConquerorsReforgeArmourHigh', 'Forgemarks', 'undying-hide'],
  ['Vermilion Gold', '赤红之金', '朱紅金錠', 'ConquerorsReforgeJewelleryLow', 'Forgemarks', 'vermilion-gold', '朱红金锭'],
  ['Auric Gold', '纯黄之金', '燦燿金錠', 'ConquerorsReforgeJewellery', 'Forgemarks', 'auric-gold', '灿耀金锭'],
  ['Eternal Gold', '永恒之金', '永恆金錠', 'ConquerorsReforgeJewelleryHigh', 'Forgemarks', 'eternal-gold', '永恒金锭'],
  ['Withered Wand', '凋零法杖', '凋零法杖', 'Weapons/OneHandWeapons/Wands/FourWand1', '', ''],
  ['Greater Essence of Sorcery', '强效魔法精华', '高階巫術精髓', 'CurrencyGreaterEssenceCaster', 'Essences', 'greater-essence-of-sorcery', '高阶法术精华', '高阶巫术精髓'],
  ['Exalted Orb', '崇高石', '崇高石', 'CurrencyAddModToRare', 'Currency', 'exalted', '普通崇高石'],
  ['Greater Exalted Orb', '高级崇高石', '高階崇高石', 'CurrencyAddModToRare2', 'Currency', 'greater-exalted-orb', '高阶崇高石'],
  ['Perfect Exalted Orb', '完美崇高石', '完美崇高石', 'CurrencyAddModToRare3', 'Currency', 'perfect-exalted-orb'],
  ['Omen of Dextral Exaltation', '右旋崇高预兆', '右旋提升之兆', 'OmenOnExaltAddSuffixes', 'Ritual', 'omen-of-dextral-exaltation', '右旋提升', '右旋提升预兆'],
  ['Crimson Iron', '赤红之铁', '腥紅鐵錠', 'ConquerorsReforgeWeaponLow', 'Forgemarks', 'crimson-iron', '腥红铁锭', '铁锭'],
  ['Sanguine Iron', '血色之铁', '緋紅鐵錠', 'ConquerorsReforgeWeapon', 'Forgemarks', 'sanguine-iron', '绯红铁锭', '铁锭'],
  ['Sovereign Iron', '君王之铁', '君王鐵錠', 'ConquerorsReforgeWeaponHigh', 'Forgemarks', 'sovereign-iron', '君王铁锭', '铁锭'],
  ['Ancient Jawbone', '远古颚骨', '古老的顎骨', 'AbyssalBenchTicketWeaponHigh', 'Abyss', 'ancient-jawbone', '古老的颚骨'],
  ['Omen of the Sovereign', '至高预兆', '領主之兆', 'OmenOnAbyssGuarenteeLichTypeMod1', 'Ritual', 'omen-of-the-sovereign', '领主之兆'],
  ['Omen of Abyssal Echoes', '深渊回响预兆', '深淵迴響之兆', 'OmenOnAbyssRerollOptions', 'Ritual', 'omen-of-abyssal-echoes', '深渊回响之兆'],
  ['Omen of Light', '光明预兆', '光明之兆', 'OmenOnAnnulRemoveAbyssMod', 'Ritual', 'omen-of-light', '光明之兆'],
  ['Orb of Annulment', '剥离石', '無效石', 'CurrencyRemoveMod', 'Currency', 'annul', '无效石'],
  ["Artificer's Orb", '巧匠石', '巧匠石', 'CurrencyAddEquipmentSocket', 'Currency', 'artificers', '工匠石'],
  ["Hedgewitch Assandra's Rune of Wisdom", '女巫阿桑德拉的智慧符文', '流浪女巫艾珊德菈的智慧符文', 'SoulCores/RuneSpecial5', 'Runes', 'hedgewitch-assandras-rune-of-wisdom', '智慧符文', '+1 法术智慧符文'],
];

/** 根据物品原名返回统一检索键，不做可能改变地区用名的自动翻译。 */
export function normalize(name) {
  return name.normalize('NFKC').replace(/[’‘]/g, "'").trim().replace(/[\s_]+/g, ' ').toLowerCase();
}

/** 根据英文名生成编年史单段路径，移除物品所有格中的撇号。 */
export function slug(name) {
  return name.replaceAll("'", '').replace(/ +/g, '_');
}

// 分开保存网页身份、交易所标识和玩家常用别名，避免把同名字符串直接当作报价键。
export const catalog = rows.map(([us, cn, tw, code, category, id, ...aliases]) => ({
  names: { cn, tw, us }, category, id, slug: slug(us),
  metadata: 'Metadata/Items/' + (code.includes('/') ? code : 'Currency/' + code),
  keys: [cn, tw, us, id, slug(us), ...aliases].map(normalize),
}));

/** 按输入名称返回唯一物品或待确认候选，只有资料查询允许尝试未收录的英文页面。 */
export function resolveItem(raw, allowPage = false) {
  // 拒绝路径和任意地址，避免将用户内容作为站点路径或查询串发送。
  requireValue(typeof raw === 'string' && raw.length <= 100 && !/[\r\n]/.test(raw), '需要单行有效物品名称');
  const name = normalize(raw).trim();
  requireValue(/^[\p{L}\p{N} +'\-]+$/u.test(name), '物品名包含非法字符');
  const matches = catalog.filter(entry => entry.keys.includes(name));
  if (matches.length === 1) return { entry: matches[0] };
  if (matches.length) return { error: '名称有歧义，请指定完整名称', candidates: matches.map(x => x.names) };
  // 未收录页面必须再验证返回的英文名和物品标识，不推断交易所分类。
  if (allowPage && /^[a-z][a-z '\-]*$/i.test(name)) {
    const us = raw.normalize('NFKC').replace(/[’‘]/g, "'").trim().replace(/[\s_]+/g, ' ');
    return { entry: { slug: slug(us), names: { us }, metadata: null, category: '', id: '' } };
  }
  return { error: '未收录，请核对完整英文名', candidates: [] };
}
