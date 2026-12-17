import { normalizeTimeWords, plain, requestedTiming, type BanaResponse, type ChatEntry } from './bana';
import { executeProgramIntent, isNegativeRequest, matchingTargets, type ProgramContext, type ProgramIntent } from './bana-program';
import { lifeTimeZone, type LifeTaskInput } from './life-data';
import { planFor, type MemberState } from './member-data';
import { clock, isPending } from './plan';

type Action = Extract<ProgramIntent, { tool: 'meeting' | 'work' | 'move' | 'shorten' }>;
type WaitingFor = Action | { tool: 'tasks'; index: number };

export interface PendingTurn {
  at: number;
  today: string;
  zone: string;
  intent: WaitingFor;
  choices?: { id: string; start: number }[];
}

export type ConversationReply = BanaResponse & { pending?: PendingTurn; supersedes?: string; requireApproval?: boolean };

export function pendingTurn(context: ProgramContext, intent: WaitingFor, choices?: PendingTurn['choices']): PendingTurn {
  return { at: context.at ?? Date.now(), today: context.today, zone: lifeTimeZone(context.member.life), intent, choices };
}

function openEntry(member: MemberState, entry: ChatEntry) {
  if (entry.proposal) return !member.decisions[entry.proposal.id];
  if (entry.taskDraft) return !member.life?.acceptedTaskDrafts?.[entry.taskDraft.id];
  return Boolean(entry.pending);
}

// Only the server's most recent turn in this thread can supply missing slots.
// A change of subject, local day or time zone cannot reuse the old request.
export function resumeTurn(context: ProgramContext, history: ChatEntry[]):
  ConversationReply | { intent: Action; supersedes: string } | { tasks: LifeTaskInput[]; supersedes: string } | undefined {
  const { member } = context;
  const value = plain(context.message).trim();
  if (/\b(?:giu (?:nguyen )?lich cu|huy (?:de xuat|phuong an)|bo qua de xuat|khong ap dung)\b|^(?:thoi|huy|bo qua|thoi khoi)[,.! ]*$/.test(value)) {
    const recent = history.findLast(entry => entry.role === 'bana' && (entry.pending || entry.proposal || entry.taskDraft));
    if (recent && !openEntry(member, recent)) {
      return { text: 'Đề xuất này đã được xử lý. Nếu muốn trở lại lịch trước khi lưu, bạn hãy kiểm tra nút Hoàn tác.' };
    }
    return { text: recent ? 'Mình đã bỏ đề xuất và giữ nguyên lịch.' : 'Mình giữ nguyên lịch.', supersedes: recent?.id };
  }
  if (isNegativeRequest(value)) {
    const last = history.at(-1);
    const affectsMeal = /\b(?:bua|an trua|an toi|an sang)\b/.test(value);
    const affectsWorkout = /\b(?:tap|van dong)\b/.test(value);
    const touches = last?.proposal?.changes.some(change =>
      affectsMeal && change.after.category === 'nutrition' || affectsWorkout && change.after.category === 'movement');
    return { text: 'Mình giữ nguyên lịch. Bạn có thể chọn việc khác nếu cần dời giờ.',
      supersedes: touches && last && openEntry(member, last) ? last.id : undefined };
  }
  const entry = history.at(-1);
  const pending = entry?.pending;
  if (!entry || entry.role !== 'bana' || !pending || !openEntry(member, entry)) return;
  const age = (context.at ?? Date.now()) - pending.at;
  if (age < 0 || age > 15 * 60_000 || pending.zone !== lifeTimeZone(member.life) || pending.today !== context.today) return;

  // Parse a short answer as its own utterance. Never splice raw messages.
  const fragment = normalizeTimeWords(value).replace(/^(?:a|ah|nham|dinh chinh|sua lai|y minh la|thuc ra|khong|khong phai)[, ]+/, '')
    .replace(/\s*(?:nhe|nha|nha ban|a|nhe bana|giup minh|giup toi|thoi|co)[.! ]*$/, '').trim();
  if (!/^(?:(?:cuoc hop|buoi tap|buoi|ca|hop|luc|vao|tu|den|toi|trong|keo dai|ket thuc|xong|bat dau|sang|chieu|con|gio|tieng|phut|ph|moi|ruoi|la|h|p|thu|so|nua)\b|[\d\s.:,!?–—-]|h(?=\d))+$/.test(fragment)) return;
  const { intent, choices } = pending;
  const { start, end, duration, invalid } = requestedTiming(fragment);
  const supersedes = entry.id;
  if (invalid) return { text: 'Mốc giờ chưa hợp lệ. Bạn kiểm tra lại giúp mình nhé.', pending, supersedes };
  if (intent.tool === 'tasks') {
    const tasks = entry.taskDraft?.tasks;
    if (!tasks || !tasks[intent.index] || !duration || start !== undefined) return;
    return { tasks: tasks.map((task, index) => index === intent.index ? { ...task, duration } : task), supersedes };
  }
  if (intent.tool === 'move' || intent.tool === 'shorten') {
    if (choices) {
      const number = fragment.match(/^(?:buoi |thu |so )?(\d{1,2})$/)?.[1];
      const choice = number ? choices[Number(number) - 1] : choices.find(item => item.start === start);
      if (!choice) return { text: 'Bạn chọn giúp mình một trong các giờ vừa nêu nhé.', pending };
      return { intent: { ...intent, activityId: choice.id, from: choice.start }, supersedes };
    }
    if (intent.tool === 'move' && start !== undefined) return { intent: { ...intent, start }, supersedes };
    if (intent.tool === 'shorten' && duration) return { intent: { ...intent, duration }, supersedes };
    return;
  }
  if (start === undefined && duration === undefined) return;
  if (start !== undefined && (end !== undefined || intent.start === undefined || /\b(?:bat dau|tu)\b/.test(fragment))) {
    return { intent: { ...intent, start, duration: end === undefined ? duration ?? intent.duration : end - start }, supersedes };
  }
  if (start !== undefined && intent.start !== undefined) {
    const finish = intent.start >= 720 && start < 720 && !/\bsang\b/.test(fragment) ? start + 720 : start;
    return { intent: { ...intent, duration: finish - intent.start }, supersedes };
  }
  if (duration) return { intent: { ...intent, duration }, supersedes };
}

export function answerIntent(context: ProgramContext, request: ProgramIntent): ConversationReply {
  if (request.tool === 'read' || request.tool === 'schedule' || request.tool === 'clarify' || request.day < context.today) {
    return executeProgramIntent(context, request);
  }
  let intent = request;
  if (request.tool === 'move' || request.tool === 'shorten') {
    const matches = matchingTargets(planFor(context.member, request.day).activities, request)
      .filter(item => isPending(item) && (request.day > context.today || item.start >= context.minute));
    if (!matches.length && request.category === 'movement') {
      return { text: 'Ngày này không còn buổi tập nào chưa bắt đầu. Mình giữ nguyên lịch.' };
    }
    if (matches.length > 1) {
      const choices = matches.map(({ id, start }) => ({ id, start }));
      const hours = choices.map(item => clock(item.start)).join(' hay ');
      return { text: 'Bạn muốn đổi buổi lúc ' + hours + '?', pending: pendingTurn(context, request, choices) };
    }
    if (matches.length === 1) intent = { ...request, activityId: matches[0].id };
  }
  const pending = pendingTurn(context, intent);
  if (intent.tool === 'meeting' || intent.tool === 'work') {
    const label = intent.tool === 'meeting' ? 'Cuộc họp' : 'Công việc';
    if (intent.start === undefined) return { text: label + ' bắt đầu lúc mấy giờ?', pending };
    if (intent.day === context.today && intent.start < context.minute) {
      return { text: 'Giờ bắt đầu đã qua. Bạn muốn chọn mốc nào khác?', pending: pendingTurn(context, { ...intent, start: undefined }) };
    }
    if (intent.duration === undefined) return { text: label + ' kết thúc lúc mấy giờ?', pending };
    if (intent.duration <= 0 || intent.start + intent.duration > 1440) {
      return { text: 'Bạn chọn giờ kết thúc sau giờ bắt đầu trong cùng ngày nhé.', pending: pendingTurn(context, { ...intent, duration: undefined }) };
    }
  }
  const reply = executeProgramIntent(context, intent);
  if (reply.proposal) return { ...reply, pending };
  if (intent.tool === 'move' && intent.start === undefined || intent.tool === 'shorten' && intent.duration === undefined) {
    return { ...reply, pending };
  }
  return reply;
}

// Revoke the stale capability atomically with the replacement answer. This
// preserves chat history without leaving the old buttons usable by another tab.
export function supersedeTurn(member: MemberState, thread: string, entryId: string): MemberState {
  const entries = member.chats[thread] ?? [];
  const old = entries.find(entry => entry.role === 'bana' && entry.id === entryId);
  if (!old || !openEntry(member, old)) return member;
  const issued = { ...member.issued };
  const decisions = { ...member.decisions };
  if (old.proposal) {
    delete issued[old.proposal.id];
    decisions[old.proposal.id] = 'dismissed';
  }
  return { ...member, issued, decisions, chats: { ...member.chats, [thread]: entries.map(entry =>
    entry === old ? { ...old, pending: undefined, taskDraft: undefined } : entry) } };
}
