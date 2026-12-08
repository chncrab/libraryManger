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
      { keys: "Ctrl + 1", desc: "切换至第一个书架视图" },
      { keys: "Ctrl + 2", desc: "切换至「全部」书库列表" },
      { keys: "Ctrl + 3", desc: "切换至「书评」页面" },
      { keys: "Ctrl + 4", desc: "切换至「阅读记录」页面" },
      { keys: "Ctrl + Shift + L", desc: "快速切换深色 / 浅色外观" },
      { keys: "Ctrl + ,", desc: "打开设置窗口" },
      { keys: "Esc", desc: "关闭当前弹窗或浮层" }
    ]
  },
  {
    title: "书库浏览与操作",
    items: [
      { keys: "Ctrl / Shift + 单击", desc: "多选书目并启用批量右键菜单" },
      { keys: "Ctrl + 滚轮", desc: "调整表格视图文字缩放大小" },
      { keys: "视图标签 右键 / 中键", desc: "编辑自定义视图或关闭当前视图" }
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
    <>
      <section className="settings-sec">
        <div className="settings-sec-h"><b>版本与更新</b></div>
        <VersionPanel clientVersion={clientVersion} serverVersion={serverVersion} />
      </section>
      <section className="settings-sec">
        <div className="settings-sec-h">
          <b>快捷键一览</b>
        </div>
        <div className="settings-shortcuts">
          {SHORTCUT_GROUPS.map((g) => (
            <div key={g.title} className="settings-card">
              <div className="settings-card-title">{g.title}</div>
              <div className="settings-kv-list">
                {g.items.map((it) => (
                  <div key={it.keys} className="settings-kv-row">
                    <code>{it.keys}</code>
                    <span>{it.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="settings-sec">
        <div className="settings-sec-h">
          <b>关于书库存储</b>
        </div>
        <div className="settings-note">
          藏书库采用 GPL-3.0 开源许可。
          <br />
          书目索引、封面图、Markdown 书评与历史备份全部存放在书库目录内，重装软件或迁移设备时整目录复制即可完整延续。
        </div>
        <div className="settings-actions">
          <button type="button" className="mini" onClick={() => void copyDiagnostics()}>
            复制诊断信息
          </button>
        </div>
      </section>
    </>
  );
}
