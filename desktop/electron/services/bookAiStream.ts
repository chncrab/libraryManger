import { object } from "./bookAiResult";

type StreamCall = { id?: string; type: "function"; function: { name: string; arguments: string } };

export async function readChatStream(response: Response, onText: (text: string) => void, maxBytes: number): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("模型没有返回输出流");
  const decoder = new TextDecoder();
  const calls = new Map<number, StreamCall>();
  let content = "";
  let reasoning = "";
  let buffer = "";
  let data: string[] = [];
  let bytes = 0;
  let done = false;
  let sawChunk = false;

  function dispatch() {
    if (!data.length) return;
    const payload = data.join("\n");
    data = [];
    if (payload.trim() === "[DONE]") { done = true; return; }
    const chunk = object(JSON.parse(payload));
    if (chunk?.error) throw new Error("模型输出流中断");
    const choice = Array.isArray(chunk?.choices) ? chunk.choices.map(object).find((item) => item &&
      (item.index === 0 || item.index === undefined)) : undefined;
    const delta = object(choice?.delta);
    if (!delta) return;
    sawChunk = true;
    if (typeof delta.content === "string" && delta.content) {
      content += delta.content;
      onText(delta.content);
    }
    if (typeof delta.reasoning_content === "string") reasoning += delta.reasoning_content;
    if (Array.isArray(delta.tool_calls)) for (const item of delta.tool_calls) {
      const part = object(item);
      const index = part?.index ?? 0;
      if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 || index > 255) continue;
      const call = calls.get(index) ?? { type: "function", function: { name: "", arguments: "" } };
      const fn = object(part?.function);
      if (typeof part?.id === "string") call.id = part.id;
      if (typeof fn?.name === "string") call.function.name += fn.name;
      if (typeof fn?.arguments === "string") call.function.arguments += fn.arguments;
      calls.set(index, call);
    }
  }

  function line(raw: string) {
    const text = raw.replace(/\r$/, "");
    if (!text) dispatch();
    else if (text.startsWith("data:")) data.push(text.slice(5).replace(/^ /, ""));
  }

  try {
    while (!done) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > maxBytes) throw new Error("模型输出太长");
      buffer += decoder.decode(next.value, { stream: true });
      let end = buffer.indexOf("\n");
      while (!done && end >= 0) {
        line(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        end = buffer.indexOf("\n");
      }
    }
    if (!done) {
      line(buffer + decoder.decode());
      dispatch();
    }
    if (!sawChunk) throw new Error("模型没有返回可用内容");
    return { choices: [{ message: { role: "assistant", content: content || null,
      ...(reasoning ? { reasoning_content: reasoning } : {}),
      ...(calls.size ? { tool_calls: [...calls].sort(([a], [b]) => a - b).map(([, call]) => call) } : {})
    } }] };
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
