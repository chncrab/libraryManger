import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { NasConnection } from "../shared/nas";
import { callNasCommand, nasConnection } from "./nasClient";

let closePrevious: (() => void) | undefined;

export function watchNasReviews(origin: NasConnection, dir: string): void {
  closePrevious?.();
  fs.mkdirSync(dir, { recursive: true });
  const read = () => new Map(fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name))
    .map((entry) => {
      const file = path.join(dir, entry.name);
      const size = fs.lstatSync(file).size;
      if (size > 2 * 1024 * 1024) throw new Error("书评文件超过同步大小限制");
      const content = fs.readFileSync(file);
      return [entry.name, { content, hash: createHash("sha256").update(content).digest("hex") }] as const;
    }));
  let base = read();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let queued = false;
  const watcher = fs.watch(dir, { persistent: false }, schedule);
  const stop = () => { if (timer) clearTimeout(timer); watcher.close(); };
  watcher.on("error", stop);
  closePrevious = stop;

  function schedule() {
    if (nasConnection() !== origin) return stop();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void sync(); }, 700);
    timer.unref();
  }

  async function sync(): Promise<void> {
    if (nasConnection() !== origin) return stop();
    if (busy) { queued = true; return; }
    busy = true;
    try {
      const next = read();
      const changes = [...new Set([...base.keys(), ...next.keys()])].flatMap((name) => {
        const expected = base.get(name)?.hash ?? null;
        const item = next.get(name);
        return expected === (item?.hash ?? null) ? [] : [{ name, expected, data: item?.content.toString("base64") ?? null }];
      });
      for (let at = 0; at < changes.length; at += 20) {
        if (nasConnection() !== origin) return stop();
        const batch = changes.slice(at, at + 20);
        await callNasCommand("reviews:mirrorSync", [batch]);
        for (const { name } of batch) {
          const item = next.get(name);
          if (item) base.set(name, item);
          else base.delete(name);
        }
      }
    } catch {
      // A conflict leaves the user's file in this folder. The IPC bridge displays the server error.
    } finally {
      busy = false;
      if (queued) { queued = false; schedule(); }
    }
  }
}
