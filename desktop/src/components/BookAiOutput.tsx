import { useEffect, useRef, useState } from "react";
import type { BookAiMetaEvent, BookAiToolEvent } from "../../shared/bookAi";

export type BookAiStreamState = {
  text: string;
  final: boolean;
};

export function useBookAiOutput() {
  const requestId = useRef<string>();
  const [output, setOutput] = useState<BookAiStreamState>();
  const [meta, setMeta] = useState<BookAiMetaEvent>();
  const [tools, setTools] = useState<BookAiToolEvent[]>([]);
  const [round, setRound] = useState(0);

  useEffect(() => window.bookAi.onOutput((id, event) => {
    if (id !== requestId.current) return;
    if (event.type === "meta") {
      setMeta(event);
    } else if (event.type === "tool") {
      setTools((old) => [...old, event].slice(-80));
    } else if (event.type === "start") {
      setRound((n) => n + 1);
      setOutput({ text: "", final: false });
    } else if (event.type === "final") {
      setOutput({ text: event.text, final: true });
    } else {
      setOutput((old) => ({ text: ((old?.text ?? "") + event.text).slice(-240_000), final: false }));
    }
  }), []);

  return {
    begin(id?: string) {
      requestId.current = id;
      setMeta(undefined);
      setTools([]);
      setRound(0);
      setOutput(id ? { text: "", final: false } : undefined);
    },
    output,
    meta,
    tools,
    round
  };
}

export default function BookAiOutput({ output }: { output?: BookAiStreamState }) {
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (pre.current) pre.current.scrollTop = output?.final ? 0 : pre.current.scrollHeight;
  }, [output]);
  if (!output) return null;
  return <details className="book-ai-output" open>
    <summary>{output.final ? "最终输出" : "实时输出"}</summary>
    <pre ref={pre} tabIndex={0}>{output.text || "等待模型输出…"}</pre>
  </details>;
}
