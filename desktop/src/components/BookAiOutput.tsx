import { useEffect, useRef, useState } from "react";

export function useBookAiOutput() {
  const requestId = useRef<string>();
  const [output, setOutput] = useState<{ text: string; final: boolean }>();

  useEffect(() => window.bookAi.onOutput((id, event) => {
    if (id !== requestId.current) return;
    if (event.type === "start") setOutput({ text: "", final: false });
    else if (event.type === "final") setOutput({ text: event.text, final: true });
    else setOutput((old) => ({ text: ((old?.text ?? "") + event.text).slice(-240_000), final: false }));
  }), []);

  return {
    begin(id?: string) {
      requestId.current = id;
      setOutput(id ? { text: "", final: false } : undefined);
    },
    output
  };
}

export default function BookAiOutput({ output }: { output?: { text: string; final: boolean } }) {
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
