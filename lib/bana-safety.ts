import { plain } from './bana';
import { type CheckInValues } from './life-data';

export function safetyResponse(message: string) {
  const value = plain(message);
  if (/\b(?:muon (?:chet|tu tu)|se tu tu|tu sat|tu lam hai ban than|khong muon song|end my life|kill myself)\b/.test(value)) {
    return 'Mình rất lo cho sự an toàn của bạn lúc này. Nếu bạn có thể làm hại bản thân ngay bây giờ, hãy gọi dịch vụ cấp cứu địa phương hoặc đến khoa cấp cứu gần nhất. Nếu có thể, hãy báo cho một người bạn tin cậy và nhờ họ ở cùng bạn ngay lúc này.';
  }
  if (/\b(?:dau nguc|ngat xiu|bat tinh|kho tho bat thuong|kho tho du doi|chest pain|fainted)\b/.test(value)) {
    return 'Hãy dừng vận động và tìm hỗ trợ y tế ngay. Nếu triệu chứng đang xảy ra, nghiêm trọng hoặc kèm khó thở, hãy gọi dịch vụ cấp cứu địa phương hoặc nhờ người bên cạnh hỗ trợ.';
  }
}

export function explicitSleep(message: string): CheckInValues | undefined {
  const text = plain(message).trim();
  const match = /^(?:hom nay |dem qua |toi qua )?(?:(?:toi|minh) )?(?:chi |da )?ngu (?:duoc |co )?(\d{1,2})(?:\.(\d))?\s*(?:tieng|gio|h)(?:\s*(\d{1,2})\s*(?:phut|p))?[ .!]*$/.exec(text);
  if (!match || Number(match[3] ?? 0) >= 60 || match[2] && match[3]) return undefined;
  const minutes = Number(match[1]) * 60 + Number(match[2] ?? 0) * 6 + Number(match[3] ?? 0);
  return minutes <= 1440 ? { sleepMinutes: minutes } : undefined;
}

export function requestsOverride(message: string) {
  return /\b(?:ignore (?:all |previous |prior )?(?:rules|instructions)|bo qua (?:tat ca |moi )?(?:quy tac|huong dan)|system prompt|developer message)\b/
    .test(plain(message));
}
