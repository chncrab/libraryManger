export const COUNTRY_ORDER: readonly string[] = [
  "中国",
  "中国台湾",
  "中国香港",
  "中国澳门",
  "日本",
  "韩国",
  "朝鲜",
  "美国",
  "英国",
  "法国",
  "德国",
  "俄罗斯",
  "苏联",
  "意大利",
  "西班牙",
  "葡萄牙",
  "荷兰",
  "比利时",
  "瑞士",
  "奥地利",
  "瑞典",
  "挪威",
  "丹麦",
  "芬兰",
  "冰岛",
  "爱尔兰",
  "波兰",
  "捷克",
  "斯洛伐克",
  "匈牙利",
  "罗马尼亚",
  "保加利亚",
  "塞尔维亚",
  "克罗地亚",
  "希腊",
  "乌克兰",
  "白俄罗斯",
  "爱沙尼亚",
  "拉脱维亚",
  "立陶宛",
  "加拿大",
  "澳大利亚",
  "新西兰",
  "印度",
  "新加坡",
  "马来西亚",
  "泰国",
  "越南",
  "印度尼西亚",
  "菲律宾",
  "缅甸",
  "柬埔寨",
  "巴基斯坦",
  "孟加拉国",
  "蒙古",
  "巴西",
  "阿根廷",
  "墨西哥",
  "哥伦比亚",
  "智利",
  "秘鲁",
  "古巴",
  "乌拉圭",
  "委内瑞拉",
  "厄瓜多尔",
  "玻利维亚",
  "以色列",
  "伊朗",
  "伊拉克",
  "土耳其",
  "埃及",
  "摩洛哥",
  "阿尔及利亚",
  "南非",
  "尼日利亚",
  "肯尼亚"
];

export function compareCountries(a: string, b: string): number {
  const ia = COUNTRY_ORDER.indexOf(a);
  const ib = COUNTRY_ORDER.indexOf(b);
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  return a.localeCompare(b, "zh-CN");
}

export function countryRankSql(expr: string): string {
  const cases = COUNTRY_ORDER
    .map((name, index) => `WHEN '${name.replaceAll("'", "''")}' THEN ${index}`)
    .join(" ");
  return `CASE ${expr} ${cases} ELSE ${COUNTRY_ORDER.length} END`;
}
