export interface ChatTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (args: unknown, signal: AbortSignal) => Promise<unknown>;
}

const MAX_TOOL_ROUNDS = 4;
const MAX_TOTAL_TOOL_CALLS = 5;
const MAX_FINAL_CONTENT_CHARS = 32_000;
const MAX_ARGUMENT_CHARS = 16_000;
const MAX_TOOL_RESULT_CHARS = 16_000;

const TOOL_FAILURE_CONTENT = JSON.stringify({ error: "Tool execution failed" });
const TOOL_SERIALIZATION_FAILURE_CONTENT = JSON.stringify({
  error: "Tool result is not JSON serializable or is too large",
});

export class ChatToolLimitError extends Error {}

type ToolCall = {
  id: string;
  name: string;
  arguments: string;
};

type ParsedArguments =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false };

/**
 * Runs an OpenAI-style Chat Completions tool-calling conversation.
 *
 * The caller owns transport and credentials; this function only drives the
 * conversation, executes tools sequentially, and bounds sizes and iterations.
 */
export async function runChatToolLoop(options: {
  messages: Record<string, unknown>[];
  tools: ChatTool[];
  signal: AbortSignal;
  maxRounds?: number;
  maxToolCalls?: number;
  complete: (
    messages: Record<string, unknown>[],
    definitions: Record<string, unknown>[]
  ) => Promise<unknown>;
}): Promise<string> {
  throwIfAborted(options.signal);
  const maxRounds = options.maxRounds ?? MAX_TOOL_ROUNDS;
  const maxToolCalls = options.maxToolCalls ?? MAX_TOTAL_TOOL_CALLS;

  const definitions: Record<string, unknown>[] = options.tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));

  const toolsByName = new Map<string, ChatTool>();
  for (const tool of options.tools) {
    toolsByName.set(tool.name, tool);
  }

  // Work on a copy so the caller's conversation is never mutated.
  const messages = options.messages.slice();
  let completedToolRounds = 0;
  let requestedToolCalls = 0;

  while (true) {
    throwIfAborted(options.signal);

    const response = await awaitWithAbort(
      options.complete(messages.slice(), definitions),
      options.signal
    );
    throwIfAborted(options.signal);

    const message = getAssistantMessage(response);
    const calls = getToolCalls(message);

    if (calls.length === 0) {
      return getFinalContent(message);
    }

    if (completedToolRounds >= maxRounds) {
      throw new ChatToolLimitError(
        `Chat tool loop exceeded ${maxRounds} tool-call rounds.`
      );
    }

    if (requestedToolCalls + calls.length > maxToolCalls) {
      throw new ChatToolLimitError(
        `Chat tool loop exceeded ${maxToolCalls} tool calls.`
      );
    }

    completedToolRounds += 1;
    requestedToolCalls += calls.length;

    // Preserve the original assistant message, including all tool_calls and
    // reasoning_content, exactly as supplied by the provider.
    messages.push({ ...message });

    for (const call of calls) {
      throwIfAborted(options.signal);

      const content = await executeToolCall(call, toolsByName, options.signal);

      throwIfAborted(options.signal);
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content,
      });
    }
  }
}

function getAssistantMessage(response: unknown): Record<string, unknown> {
  if (!isRecord(response)) {
    throw new Error("Upstream response must be an object.");
  }

  const choices = response.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error("Upstream response must contain choices[0].");
  }

  const choice = choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) {
    throw new Error("Upstream response must contain choices[0].message.");
  }

  const message = choice.message;
  if (
    message.content !== undefined &&
    message.content !== null &&
    typeof message.content !== "string"
  ) {
    throw new Error("Upstream assistant content must be a string or null.");
  }

  return message;
}

function getToolCalls(message: Record<string, unknown>): ToolCall[] {
  const rawCalls = message.tool_calls;

  if (rawCalls === undefined || rawCalls === null) {
    return [];
  }

  if (!Array.isArray(rawCalls)) {
    throw new Error("Upstream assistant tool_calls must be an array.");
  }

  const calls: ToolCall[] = [];

  for (let index = 0; index < rawCalls.length; index += 1) {
    const rawCall = rawCalls[index];

    if (!isRecord(rawCall)) {
      throw new Error(`Malformed tool call at index ${index}.`);
    }

    if (typeof rawCall.id !== "string" || rawCall.id.length === 0) {
      throw new Error(`Tool call at index ${index} has no valid id.`);
    }

    if (!isRecord(rawCall.function)) {
      throw new Error(`Tool call at index ${index} has no function.`);
    }

    const name = rawCall.function.name;
    const serializedArguments = rawCall.function.arguments;

    if (typeof name !== "string" || name.length === 0) {
      throw new Error(`Tool call at index ${index} has no valid name.`);
    }

    if (typeof serializedArguments !== "string") {
      throw new Error(`Tool call at index ${index} has no argument string.`);
    }

    calls.push({
      id: rawCall.id,
      name,
      arguments: serializedArguments,
    });
  }

  return calls;
}

function getFinalContent(message: Record<string, unknown>): string {
  const content = message.content;

  if (typeof content !== "string" || content.trim().length === 0) {
    throw new Error(
      "Upstream response did not contain non-empty string content."
    );
  }

  return content.length > MAX_FINAL_CONTENT_CHARS
    ? content.slice(0, MAX_FINAL_CONTENT_CHARS)
    : content;
}

async function executeToolCall(
  call: ToolCall,
  toolsByName: Map<string, ChatTool>,
  signal: AbortSignal
): Promise<string> {
  const tool = toolsByName.get(call.name);
  if (!tool) {
    return toolError("Unknown tool");
  }

  const parsedArguments = parseArguments(call.arguments);
  if (!parsedArguments.ok) {
    return toolError("Invalid tool arguments");
  }

  let output: unknown;
  try {
    output = await awaitWithAbort(
      tool.run(parsedArguments.value, signal),
      signal
    );
  } catch {
    // A tool error must never expose its message or stack to the provider.
    throwIfAborted(signal);
    return TOOL_FAILURE_CONTENT;
  }

  throwIfAborted(signal);
  return serializeToolOutput(output);
}

function parseArguments(serialized: string): ParsedArguments {
  if (serialized.length > MAX_ARGUMENT_CHARS) {
    return { ok: false };
  }

  try {
    const value: unknown = JSON.parse(serialized);
    if (!isRecord(value)) {
      return { ok: false };
    }
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

function serializeToolOutput(value: unknown): string {
  let serialized: string | undefined;

  try {
    serialized = JSON.stringify(value);
  } catch {
    return TOOL_SERIALIZATION_FAILURE_CONTENT;
  }

  if (typeof serialized !== "string") {
    return TOOL_SERIALIZATION_FAILURE_CONTENT;
  }

  if (serialized.length > MAX_TOOL_RESULT_CHARS) {
    return TOOL_SERIALIZATION_FAILURE_CONTENT;
  }

  return serialized;
}

function toolError(message: string): string {
  return JSON.stringify({ error: message });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw getAbortError(signal);
  }
}

function getAbortError(signal: AbortSignal): Error {
  const reason = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }

  const error = new Error(
    typeof reason === "string" && reason.length > 0
      ? reason
      : "The operation was aborted."
  );
  error.name = "AbortError";
  return error;
}

function awaitWithAbort<T>(
  operation: Promise<T>,
  signal: AbortSignal
): Promise<T> {
  throwIfAborted(signal);

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(getAbortError(signal));
    };

    signal.addEventListener("abort", onAbort, { once: true });

    operation.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}
