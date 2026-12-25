export type SettingsTab = "general" | "appearance" | "display" | "storage" | "backup" | "ai" | "about";

export interface SettingsGroupDef {
  id: "pref" | "data" | "sys";
  label: string;
  items: SettingsTab[];
}

export interface SettingsTabMeta {
  id: SettingsTab;
  title: string;
  desc: string;
}

export const SETTINGS_GROUPS: SettingsGroupDef[] = [
  { id: "pref", label: "偏好与显示", items: ["general", "appearance", "display"] },
  { id: "data", label: "书库与数据", items: ["storage", "backup"] },
  { id: "sys", label: "智能与系统", items: ["ai", "about"] }
];

export const SETTINGS_TABS: Record<SettingsTab, SettingsTabMeta> = {
  general: { id: "general", title: "常规与交互", desc: "启动默认落点、右键快速筛选与安全确认" },
  appearance: { id: "appearance", title: "外观与配色", desc: "主题色板、按钮质感、标签与评分配色及外置皮肤包" },
  display: { id: "display", title: "书柜与显示", desc: "书柜卡片要素、占位封面样式、取色氛围与界面密度" },
  storage: { id: "storage", title: "书库与存储", desc: "当前书库路径、统计概览、缓存与数据结构入口" },
  backup: { id: "backup", title: "备份与同步", desc: "自动快照、历史恢复与 Markdown 书评目录同步" },
  ai: { id: "ai", title: "AI 书目补全", desc: "模型接口、维基与豆瓣检索限流及 Skill 提示词" },
  about: { id: "about", title: "快捷键与关于", desc: "版本与更新、全局快捷键表及诊断信息" }
};

export interface SettingsSearchItem {
  tab: SettingsTab;
  rowId: string;
  subTab?: "palette" | "packs";
  title: string;
  desc: string;
  keywords: string;
  onlyLocal?: boolean;
  onlyNas?: boolean;
  needManage?: boolean;
}

export const SETTINGS_SEARCH_ITEMS: SettingsSearchItem[] = [
  { tab: "general", rowId: "startup", title: "启动默认页面", desc: "个人阅读首页 / 全部 / 首个书架 / 记住上次位置", keywords: "启动 首页 默认 视图 上次" },
  { tab: "general", rowId: "context-filter", title: "右键快速筛选", desc: "表格模式与书柜模式的右键筛选字段设置", keywords: "右键 筛选 表格 书柜 菜单" },
  { tab: "general", rowId: "confirm-delete", title: "删除书目前二次确认", desc: "删除单本或批量移入回收站前弹窗确认", keywords: "删除 确认 误删 安全 回收站" },
  { tab: "general", rowId: "reset-layout", title: "重置缩放比例与列宽", desc: "清理本机保存的视图缩放、列宽与侧栏宽度记忆", keywords: "复位 重置 缩放 列宽 侧栏 布局" },
  { tab: "appearance", rowId: "theme-mode", subTab: "palette", title: "深浅主题与色板预设", desc: "切换深色/浅色模式及各套内置与外置配色方案", keywords: "深色 浅色 主题 颜色 皮肤 暖纸 曜石" },
  { tab: "appearance", rowId: "button-style", subTab: "palette", title: "控件与按钮样式", desc: "同步当前主题配色，作用于顶栏、工具栏与弹窗", keywords: "按钮 控件 风格 质感" },
  { tab: "appearance", rowId: "tag-scheme", subTab: "palette", title: "分类与拥有标签配色", desc: "雅致柔印 / 莫兰迪矿石 / 极简彩点 / 藏书左竖条", keywords: "标签 分类 拥有 配色 莫兰迪" },
  { tab: "appearance", rowId: "rating-scheme", subTab: "palette", title: "四档评分配色", desc: "详情圆环表盘与书评库四档标签（烂作 / 良作 / 佳作 / 神作）", keywords: "评分 四档 烂作 良作 佳作 神作 C6" },
  { tab: "appearance", rowId: "skin-packs", subTab: "packs", title: "外置皮肤包管理", desc: "拖拽 .zip 或文件夹安装皮肤包、导出模板与卸载", keywords: "皮肤包 zip 扩展 模板 安装 卸载" },
  { tab: "display", rowId: "shelf-display", title: "书柜卡片展示要素", desc: "极简 / 标准 / 丰富 / 自定义，控制评分、卷号、作者与书名行数", keywords: "书柜 卡片 预设 卷号 书名 作者" },
  { tab: "display", rowId: "cover-placeholder", title: "自动占位封面样式", desc: "纯文字 / 日式文库 / 经典精装 / 现代简约", keywords: "封面 占位 文库 精装 简约" },
  { tab: "display", rowId: "cover-tint", title: "详情侧栏跟随封面取色", desc: "关闭 / 轻微 / 标准 沉浸取色氛围", keywords: "取色 详情 侧栏 封面 氛围" },
  { tab: "display", rowId: "density-motion", title: "界面密度与过渡动效", desc: "紧凑 / 标准 / 舒适 密度与减弱界面动画开关", keywords: "密度 紧凑 舒适 动效 动画 流畅" },
  { tab: "storage", rowId: "library-location", title: "当前书库路径与迁移", desc: "打开目录、复制路径、切换书库、导出完整副本或迁移路径", keywords: "路径 迁移 导出 切换 书库 存储" },
  { tab: "storage", rowId: "nas-cache", title: "NAS 离线浏览缓存", desc: "查看本机缓存占用并清理当前账号缓存", keywords: "缓存 NAS 离线 清理", onlyNas: true },
  { tab: "storage", rowId: "recent-libraries", title: "最近打开的书库", desc: "快速切换历史书库或移除记录", keywords: "最近 书库 切换 历史", onlyLocal: true },
  { tab: "storage", rowId: "library-schema", title: "分类管理与字段管理", desc: "管理当前书库的分类体系与自定义字段", keywords: "分类 字段 结构 管理", needManage: true },
  { tab: "backup", rowId: "auto-backup", title: "启动自动备份与保留份数", desc: "打开书库时自动保存完整库与书评快照", keywords: "自动 备份 快照 份数", needManage: true },
  { tab: "backup", rowId: "backup-snapshots", title: "立即备份与快照恢复", desc: "手动创建备份或从历史快照恢复书库", keywords: "恢复 备份 快照 文件", needManage: true },
  { tab: "backup", rowId: "review-sync", title: "书评 Markdown 同步与前置元数据", desc: "重新扫描 reviews 目录、自动维护顶部元数据", keywords: "书评 markdown 同步 前置 元数据", needManage: true },
  { tab: "ai", rowId: "ai-connection", title: "AI 模型接口与 API Key", desc: "配置 OpenAI 兼容接口地址、模型名与密钥", keywords: "AI 接口 模型 key deepseek openai" },
  { tab: "ai", rowId: "ai-sources", title: "维基 / 豆瓣检索与请求间隔", desc: "控制维基、豆瓣 ISBN 检索开关与请求冷却秒数", keywords: "豆瓣 维基 ISBN 间隔 限流 冷却" },
  { tab: "ai", rowId: "ai-prompt", title: "书目补全 Skill 提示词与自定义工具", desc: "编辑系统提示词、恢复默认规则或配置自定义检索工具", keywords: "提示词 prompt skill 规则 自定义 工具" },
  { tab: "about", rowId: "version-update", title: "版本与更新检查", desc: "查看客户端与服务端版本、检查更新或复制诊断信息", keywords: "版本 更新 检查 升级 诊断" },
  { tab: "about", rowId: "shortcuts", title: "全局快捷键一览", desc: "导航、搜索、换肤、撤销、多选与缩放快捷键", keywords: "快捷键 ctrl esc 撤销 缩放" }
];
