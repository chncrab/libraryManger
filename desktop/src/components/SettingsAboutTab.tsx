import { useEffect, useState } from "react";
import api from "../api";
import type { AppInfo } from "../../shared/types";
import VersionPanel from "./VersionPanel";

interface Props {
  libraryPath: string;
  stats: { books: number; covers: number; reviews: number } | null;
  onSay: (msg: string) => void;
  clientVersion?: string;
  serverVersion?: string | null;
}

const SHORTCUT_GROUPS: {
  title: string;
  items: { keys: string; desc: string }[];
}[] = [
  {
    title: "全局与导航",
    items: [
      { keys: "/", desc: "聚焦当前页面搜索框" },
      { keys: "Ctrl + 1 / 2 / 3 / 4", desc: "在「首页 / 书库 / 作者 / 阅读记录」间快速切换" },
      { keys: "Ctrl + Shift + L", desc: "快速切换深色 / 浅色外观" },
      { keys: "Ctrl + ,", desc: "打开设置窗口" },
      { keys: "Ctrl + Z / Y", desc: "撤销 / 重做最近一次书目编辑" },
      { keys: "Esc", desc: "关闭当前弹窗、抽屉或菜单" }
    ]
  },
  {
    title: "书库浏览与操作",
    items: [
      { keys: "Ctrl / Shift + 单击", desc: "多选书目并启用批量右键菜单" },
      { keys: "Ctrl + 滚轮", desc: "平滑调节表格文字或书柜封面缩放" },
      { keys: "视图标签 右键 / 中键", desc: "编辑自定义视图或删除当前视图" }
    ]
  }
];

export default function SettingsAboutTab({ libraryPath, stats, onSay, clientVersion, serverVersion }: Props) {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    void api.info().then(setAppInfo).catch(() => undefined);
  }, [libraryPath]);

  const copyDiagnostics = async () => {
    const lines = [
      `客户端版本：${appInfo?.version || clientVersion || "未知"}`,
      `服务端版本：${serverVersion ?? "未获取"}`,
      `当前书库路径：${libraryPath || "未加载"}`,
      `书评目录：${appInfo?.reviewDir || "未设置"}`,
      `统计：${stats ? `${stats.books} 本书目 / ${stats.covers} 张封面 / ${stats.reviews} 篇书评` : "未获取"}`,
      `运行环境：${navigator.userAgent}`
    ];
    await navigator.clipboard.writeText(lines.join("\n")).catch(() => undefined);
    onSay("已复制诊断信息");
  };

  return (
    <div className="stg-stack">
      <div className="stg-group" data-row-id="version-update">
        <div className="stg-group-head">
          <span>版本与更新</span>
          <button type="button" className="mini xs stg-ghost-btn" onClick={() => void copyDiagnostics()}>
            复制诊断信息
          </button>
        </div>
        <div className="stg-card stg-card-pad">
          <VersionPanel clientVersion={clientVersion} serverVersion={serverVersion} />
        </div>
      </div>

      {SHORTCUT_GROUPS.map((g, idx) => (
        <div key={g.title} className="stg-group" data-row-id={idx === 0 ? "shortcuts" : undefined}>
          <div className="stg-group-head">
            <span>{g.title}</span>
          </div>
          <div className="stg-card">
            {g.items.map((it) => (
              <div key={it.keys} className="stg-kbd-row">
                <span>{it.desc}</span>
                <kbd className="stg-kbd">{it.keys}</kbd>
              </div>
            ))}
          </div>
        </div>
      ))}

      <div className="stg-group">
        <div className="stg-group-head">
          <span>关于书库存储</span>
        </div>
        <div className="stg-card stg-card-pad">
          <div className="stg-row-desc" style={{ marginTop: 0 }}>
            藏书库采用 GPL-3.0 开源许可。书目索引、封面图、Markdown 书评与历史备份全部以开放格式存放在书库目录内，重装软件或迁移设备时整目录复制即可完整延续。
          </div>
        </div>
      </div>
    </div>
  );
}
