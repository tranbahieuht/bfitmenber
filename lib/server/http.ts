export async function readJson(request: Request | Response, limit: number): Promise<{ value?: unknown; tooLarge?: true }> {
  if (Number(request.headers.get('content-length')) > limit) return { tooLarge: true };
  const reader = request.body?.getReader();
  if (!reader) return {};
  const decoder = new TextDecoder();
  let text = '';
  let received = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > limit) {
        void reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { value: JSON.parse(text) };
  } catch {
    return {};
  } finally {
    reader.releaseLock();
  }
}
