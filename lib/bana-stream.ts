export const banaStreamType = 'application/x-ndjson';
export type BanaStage = 'understanding' | 'checking' | 'saving';

type Result = { status: number; result: Record<string, unknown> };

export async function readBanaStream(response: Response, progress: (stage: BanaStage) => void): Promise<Result> {
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  if (!reader) throw new Error('Missing BANA stream');
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      let position: number;
      while ((position = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, position);
        pending = pending.slice(position + 1);
        const event = JSON.parse(line);
        if (event.type === 'final') return { status: event.status, result: event.body };
        if (event.type === 'stage' && ['understanding', 'checking', 'saving'].includes(event.stage)) progress(event.stage);
      }
    }
    throw new Error('BANA stream closed without a saved response');
  } finally {
    reader.releaseLock();
  }
}
