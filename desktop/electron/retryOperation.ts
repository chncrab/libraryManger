export async function retryOperation<T>(
  send: () => Promise<T>,
  canRetry: (error: unknown) => boolean,
): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (!canRetry(error)) throw error;
    return send();
  }
}
