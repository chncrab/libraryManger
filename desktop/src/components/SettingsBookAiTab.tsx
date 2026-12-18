import { useEffect, useState } from "react";
import { DEFAULT_BOOK_AI_PROMPT, type BookAiPublicSettings } from "../../shared/bookAi";
import { DEFAULT_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS, MIN_INTERVAL_SECONDS, parseIntervalSeconds } from "../../shared/intervalSeconds";

export default function SettingsBookAiTab() {
  const [settings, setSettings] = useState<BookAiPublicSettings>();
  const [key, setKey] = useState("");
  const [interval, setInterval] = useState(String(DEFAULT_INTERVAL_SECONDS));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    let active = true;
    void window.bookAi.settings().then((result) => {
      if (!active) return;
      if (result.ok) {
        setSettings(result.value);
        setInterval(String(result.value.doubanIntervalSeconds));
      }
      else setStatus(result.message);
    }).catch(() => { if (active) setStatus("无法读取 AI 设置"); });
    return () => { active = false; };
  }, []);

  async function run(save: boolean) {
    if (!settings) return;
    const doubanIntervalSeconds = parseIntervalSeconds(interval);
    if (doubanIntervalSeconds === undefined) {
      setStatus(`豆瓣请求间隔须为 ${MIN_INTERVAL_SECONDS}～${MAX_INTERVAL_SECONDS} 秒的整数`);
      return;
    }
    const next = { ...settings, doubanIntervalSeconds };
    setBusy(true);
    setStatus(save ? "正在保存…" : "正在测试普通请求和工具调用…");
    try {
      if (save) {
        const result = await window.bookAi.save(next, key || undefined);
        if (result.ok) {
          setSettings(result.value);
          setInterval(String(result.value.doubanIntervalSeconds));
          setKey("");
        }
        setStatus(result.ok ? "已保存 AI 书目补全设置" : result.message);
      } else {
        const result = await window.bookAi.test(next, key || undefined);
        setStatus(result.ok
          ? result.value.tools ? "模型已连接，工具调用可用" : "模型已连接，由客户端执行资料检索"
          : result.message);
      }
    } catch {
      setStatus("AI 设置操作失败，请重试");
    } finally { setBusy(false); }
  }

  if (!settings) return <p role="status">{status || "正在读取 AI 设置…"}</p>;
  return (
    <section className="settings-sec book-ai-settings">
      <label>接口地址
        <input className="vp-in" value={settings.baseUrl} onChange={(e) => setSettings({ ...settings, baseUrl: e.target.value })}
          placeholder="http://127.0.0.1:25754/v1" disabled={busy} />
      </label>
      <label>模型名
        <input className="vp-in" value={settings.model} onChange={(e) => setSettings({ ...settings, model: e.target.value })}
          placeholder="group/deepseek" disabled={busy} />
      </label>
      <label>API Key
        <input className="vp-in" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)}
          placeholder={settings.hasKey ? "已配置，留空继续使用" : "如接口需要 API Key，请填写"} disabled={busy} />
      </label>
      <label>书目补全提示词
        <textarea className="vp-in" rows={8} value={settings.prompt} onChange={(e) => setSettings({ ...settings, prompt: e.target.value })}
          disabled={busy} />
      </label>
      <button className="mini" type="button" disabled={busy}
        onClick={() => setSettings({ ...settings, prompt: DEFAULT_BOOK_AI_PROMPT })}>恢复默认提示词</button>
      <div className="settings-row">
        <label><input type="checkbox" checked={settings.wiki} disabled={busy}
          onChange={(e) => setSettings({ ...settings, wiki: e.target.checked })} /> 维基百科检索</label>
        <label><input type="checkbox" checked={settings.douban} disabled={busy}
          onChange={(e) => setSettings({ ...settings, douban: e.target.checked })} /> 豆瓣 ISBN 检索</label>
      </div>
      <label>豆瓣请求间隔（秒）
        <input className="vp-in" type="number" min={MIN_INTERVAL_SECONDS} max={MAX_INTERVAL_SECONDS} step={1}
          value={interval} onChange={(e) => setInterval(e.target.value)} disabled={busy} />
        <span className="dim">默认 {DEFAULT_INTERVAL_SECONDS} 秒（最小 {MIN_INTERVAL_SECONDS} 秒）。豆瓣 ISBN 页面支持短时少量访问，遇到访问限制时自动冷却。</span>
      </label>
      <div className="settings-sec-h"><b>自定义检索工具</b></div>
      {settings.tools.length ? <p className="dim">工具接收 POST 的 query 字段，返回 results 列表，每条含 title、url 和 text。</p> : null}
      {settings.tools.map((tool, index) => (
        <div key={index} className="settings-row">
          <input className="vp-in" aria-label="工具名称" placeholder="book_search" value={tool.name} disabled={busy}
            onChange={(e) => setSettings({ ...settings, tools: settings.tools.map((item, i) => i === index ? { ...item, name: e.target.value } : item) })} />
          <input className="vp-in" aria-label="工具地址" placeholder="https://example.com/search" value={tool.url} disabled={busy}
            onChange={(e) => setSettings({ ...settings, tools: settings.tools.map((item, i) => i === index ? { ...item, url: e.target.value } : item) })} />
          <button className="mini" type="button" disabled={busy}
            onClick={() => setSettings({ ...settings, tools: settings.tools.filter((_, i) => i !== index) })}>移除</button>
        </div>
      ))}
      <div className="settings-actions">
        <button className="mini" type="button" disabled={busy || settings.tools.length >= 3}
          onClick={() => setSettings({ ...settings, tools: [...settings.tools, { name: "", url: "" }] })}>添加工具</button>
        <button className="mini" type="button" disabled={busy} onClick={() => void run(false)}>测试连接</button>
        <button className="mini primary" type="button" disabled={busy} onClick={() => void run(true)}>保存设置</button>
      </div>
      {status ? <p role="status">{status}</p> : null}
    </section>
  );
}
