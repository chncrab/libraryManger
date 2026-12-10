/** Read a small JSON file without trusting Content-Length. */
export async function readSmallJson(response: Response, maxBytes: number): Promise<unknown> {
  return JSON.parse(await readSmallText(response, maxBytes)) as unknown;
}

export async function readSmallText(response: Response, maxBytes: number): Promise<string> {
  const body = response.body;
  if (!body) throw new Error("Response has no body");
  if (Number(response.headers.get("content-length")) > maxBytes) {
    await body.cancel().catch(() => undefined);
    throw new RangeError("Response body exceeds the size limit");
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) throw new RangeError("Response body exceeds the size limit");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, received));
}

export function retryAfterTime(value: string | null, now: number): number | undefined {
  const text = value?.trim() ?? "";
  const target = /^\d+$/.test(text) ? now + Number(text) * 1000
    : / GMT$/i.test(text) ? Date.parse(text) : NaN;
  return Number.isSafeInteger(target) && target >= now ? target : undefined;
}
