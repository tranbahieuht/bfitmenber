import { ArrowRight, ArrowUp, CalendarDays, Check, Ellipsis, History, MessageSquarePlus, Mic, Plus, RotateCcw, Sparkle, Square } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { ChatEntry, ScheduleProposal } from '../lib/bana';
import type { BanaStage } from '../lib/bana-stream';
import { lifeCommand } from '../lib/member-store';
import type { TimeLifePlan } from '../lib/timelife';
import { clock, formatDay, formatDuration } from '../lib/plan';
import { BanaOrb, type OrbPhase } from './bana-orb';
import { GlassButton, GlassSurface } from './glass';
import { layoutSpring, timing } from './member-motion';

const prompts = [
  { label: 'Xếp giờ làm', text: 'Xếp thời gian làm việc từ 13h đến 15h' },
  { label: 'Thêm cuộc họp', text: 'Tôi có cuộc họp lúc 8h30' },
  { label: 'Rút ngắn buổi tập', text: 'Rút ngắn buổi tập còn 10 phút' },
  { label: 'Xem lịch tiếp theo', text: 'Lịch tiếp theo của mình là gì?' },
];
const phaseLabels: Partial<Record<OrbPhase, string>> = {
  listening: 'Đang lắng nghe', thinking: 'Đang xem lịch', responding: 'Đang phản hồi',
  updating: 'Đang lưu thay đổi', completed: 'Đã cập nhật lịch trình', error: 'BANA chưa thể phản hồi',
};
const finished = { pending: 'Chờ người phụ trách duyệt. Lịch chưa thay đổi.', rejected: 'Người phụ trách đã từ chối. Lịch được giữ nguyên.', applied: 'Đã áp dụng vào lịch trình', dismissed: 'Đã bỏ qua', undone: 'Đã hoàn tác', stale: 'Chưa thể áp dụng. Lịch đã thay đổi hoặc đề xuất đã hết hạn.' };
type Result = keyof typeof finished;

interface ChatMessageProps {
  entry: ChatEntry;
  manualReview?: boolean;
  onEdit?: () => void;
  decision?: Result;
  canUndo: boolean;
  processing?: boolean;
  onDecision: (proposal: ScheduleProposal, apply: boolean) => void;
  onUndo: (day: string) => void;
  taskSaved?: boolean;
  taskSchedule?: ScheduleProposal;
  taskScheduleDecision?: Result;
  canUndoTask?: boolean;
  onSaveTasks?: (id: string) => Promise<boolean>;
}

export function ChatMessage({ entry, manualReview, onEdit, decision, canUndo, processing, onDecision, onUndo, taskSaved, onSaveTasks,
  taskSchedule, taskScheduleDecision, canUndoTask }: ChatMessageProps) {
  const draft = entry.proposal;
  const taskDraft = entry.taskDraft;
  const [savingTasks, setSavingTasks] = useState(false);
  const [taskPreview, setTaskPreview] = useState<{ plan: TimeLifePlan; revision: number; key: string }>();
  const [taskError, setTaskError] = useState('');
  const taskDay = taskDraft?.tasks[0]?.day;
  const canPlanHere = Boolean(taskDay && taskDraft?.tasks.every(task => task.day === taskDay && task.duration));

  async function previewTasks() {
    if (!taskDay) return;
    setTaskError('');
    const result = await lifeCommand({ type: 'tasks.preview', day: taskDay, draftId: taskDraft?.id }, undefined, true);
    if (result?.plan && result.planKey && result.account) {
      setTaskPreview({ plan: result.plan, key: result.planKey, revision: result.account.revision });
    } else setTaskError(result?.issue ?? 'Chưa xem trước được. Hãy thử lại.');
  }
  return (
    <motion.div className={`chat-message message-${entry.role}`} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
      transition={{ layout: layoutSpring, duration: timing.hover, ease: timing.ease }}>
      {entry.role === 'bana' && <Sparkle className="message-mark" size={17} fill="currentColor" aria-hidden="true" />}
      <div className="message-bubble">
        <span className="sr-only">{entry.role === 'bana' ? 'BANA nói' : 'Bạn nói'}</span>
        <p>{entry.text}</p>
        {draft && (
          <div className="schedule-proposal">
            <strong>{formatDay(draft.day)}{!decision && ' · Đang đề xuất'}</strong>
            <ul>
              {draft.changes.map(({ before, after }) => (
                <li key={after.id}>
                  <strong>{after.title}</strong>
                  <span>{before && <>{clock(before.start)} – {clock(before.start + before.duration)} <ArrowRight size={13} aria-label="chuyển thành" /> </>}
                    {clock(after.start)} – {clock(after.start + after.duration)}</span>
                </li>
              ))}
            </ul>
            {decision ? (
              <div className="proposal-result" role="status">
                {decision === 'applied' && <Check size={15} aria-hidden="true" />}<span>{finished[decision]}</span>
                {decision === 'stale' && onEdit && <GlassButton disabled={processing} onClick={onEdit}>Xem lại yêu cầu</GlassButton>}
                {canUndo && decision === 'applied' && <GlassButton disabled={processing} onClick={() => onUndo(draft.day)}><RotateCcw size={13} />Hoàn tác</GlassButton>}
              </div>
            ) : (
              <div className="proposal-actions">
                <GlassButton className="button-bright" disabled={processing} onClick={() => onDecision(draft, true)}>{manualReview ? 'Gửi duyệt' : 'Áp dụng'}</GlassButton>
                {onEdit && <GlassButton disabled={processing} onClick={onEdit}>Chỉnh lại</GlassButton>}
                <GlassButton disabled={processing} onClick={() => onDecision(draft, false)}>Giữ lịch cũ</GlassButton>
              </div>
            )}
          </div>
        )}
        {taskDraft && <div className="schedule-proposal">
          <ul>{taskDraft.tasks.map((task, index) => <li key={index}><strong>{task.title}</strong>
            <span>{formatDay(task.day)} · {task.start === undefined ? 'Giờ linh hoạt' : clock(task.start)}
              {' · '}{task.duration ? formatDuration(task.duration) : 'Chưa có thời lượng'}
              {task.travel > 0 && ` · Di chuyển ${formatDuration(task.travel)} trước đó`}
              {task.deadline !== undefined && ` · Trước ${clock(task.deadline)}`}</span></li>)}</ul>
          {taskScheduleDecision && taskScheduleDecision !== 'applied' && <p role="status">{finished[taskScheduleDecision]}</p>}
          {taskSaved ? <div className="proposal-actions">
            <a className="glass-button" href={`#lich-trinh?ngay=${taskDay}${taskScheduleDecision === 'applied' || taskScheduleDecision === 'pending' ? '' : '&xep=1'}`}>Mở TimeLife</a>
            {canPlanHere && !taskPreview && taskScheduleDecision !== 'applied' && taskScheduleDecision !== 'pending' && <GlassButton disabled={processing || savingTasks} onClick={async () => {
              setSavingTasks(true);
              try { await previewTasks(); } finally { setSavingTasks(false); }
            }}>Xem lịch đề xuất</GlassButton>}
          </div> :
            onSaveTasks && !taskPreview && <GlassButton disabled={processing || savingTasks} className="button-bright" onClick={async () => {
              setSavingTasks(true);
              try {
                if (canPlanHere) await previewTasks();
                else await onSaveTasks(taskDraft.id);
              } finally { setSavingTasks(false); }
            }}>{savingTasks ? 'Đang xử lý…' : canPlanHere ? 'Xem lịch đề xuất' : 'Lưu các công việc'}</GlassButton>}
          {taskPreview && taskScheduleDecision !== 'applied' && <div>
            <strong>{taskPreview.plan.status === 'infeasible' ? 'Chưa đủ thời gian để xếp lịch' : 'Lịch đề xuất'}</strong>
            <ul>{taskPreview.plan.changes.map(({ after }) => <li key={after.id}><strong>{after.title}</strong><span>{clock(after.start)} – {clock(after.start + after.duration)}</span></li>)}
              {taskPreview.plan.unscheduled.map(task => <li key={task.id}><strong>{task.title}</strong><span>{({ capacity: 'Không đủ giờ trống', duration: 'Thiếu thời lượng', dependency: 'Chờ việc trước', protected: 'Cần nghỉ hoặc có giới hạn vận động' })[task.reason]}</span></li>)}</ul>
            {taskDay && taskPreview.plan.status !== 'infeasible' && taskPreview.plan.changes.length > 0 && <GlassButton
              disabled={processing || savingTasks} className="button-bright" onClick={async () => {
                setSavingTasks(true);
                setTaskError('');
                try {
                  const result = await lifeCommand({ type: 'tasks.apply', day: taskDay, draftId: taskDraft.id,
                    expectedRevision: taskPreview.revision, expectedPlan: taskPreview.key }, undefined, true);
                  if (!result || result.issue) {
                    setTaskPreview(undefined);
                    setTaskError(result?.issue ?? 'Lịch đã thay đổi. Hãy xem lại bản đề xuất.');
                  } else setTaskPreview(undefined);
                } finally { setSavingTasks(false); }
              }}>{manualReview ? 'Gửi duyệt lịch' : 'Áp dụng lịch'}</GlassButton>}
            <GlassButton disabled={processing || savingTasks} onClick={() => setTaskPreview(undefined)}>Đóng bản xem trước</GlassButton>
          </div>}
          {taskSchedule && taskScheduleDecision === 'applied' && <div>
            <p role="status">Đã áp dụng vào lịch trình</p>
            <ul>{taskSchedule.changes.map(({ after }) => <li key={after.id}><strong>{after.title}</strong><span>{clock(after.start)} – {clock(after.start + after.duration)}</span></li>)}</ul>
            {canUndoTask && <GlassButton disabled={processing} onClick={() => onUndo(taskSchedule.day)}><RotateCcw size={13} />Hoàn tác</GlassButton>}
          </div>}
          {taskError && <p role="alert">{taskError}</p>}
        </div>}
      </div>
    </motion.div>
  );
}

interface Dictation extends EventTarget {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface ChatProps {
  manualReview?: boolean;
  phase: OrbPhase;
  entries: ChatEntry[];
  decisions: Record<string, Result>;
  undoIds: readonly string[];
  day: string;
  threadKey: string;
  apiConnected: boolean;
  pending: boolean;
  stage?: BanaStage;
  otherRequest: boolean;
  initialPrompt?: string;
  quickPrompt?: string;
  unavailable?: boolean;
  onStop: () => void;
  onRetry?: () => void;
  workspace?: {
    day: string;
    dateLabel: string;
    threads: { id: string; title: string; dateLabel: string; searchText: string }[];
    activeThread: string;
    onThread: (id: string) => void;
  };
  onSend: (text: string) => void;
  onDecision: ChatMessageProps['onDecision'];
  onUndo: (day: string) => void;
  onClear: () => void;
  savedTaskDrafts?: Record<string, number>;
  taskSchedules?: Record<string, ScheduleProposal>;
  onSaveTasks?: (id: string) => Promise<boolean>;
}

export function BanaChat({
  phase, entries, manualReview, decisions, undoIds, day, threadKey, apiConnected, initialPrompt, quickPrompt, unavailable, pending, otherRequest, stage,
  workspace, onStop, onRetry, onSend, onDecision, onUndo, onClear, savedTaskDrafts, onSaveTasks, taskSchedules,
}: ChatProps) {
  const [input, setInput] = useState(initialPrompt ?? '');
  const [tray, setTray] = useState<'prompts' | 'menu' | 'history'>();
  const [query, setQuery] = useState('');
  const [recording, setRecording] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const stickToLatest = useRef(true);
  const lastEntry = useRef<string>(undefined);
  const lastThread = useRef(threadKey);
  const speech = useRef<Dictation>(null);
  const hasHistory = entries.length > 0;
  const busy = phase === 'thinking';
  const blocked = !day || pending || otherRequest || phase === 'updating' || unavailable;
  const filteredThreads = workspace?.threads.filter(thread => thread.searchText.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')));
  const orbPhase = (input || recording) && phase === 'idle' ? 'listening' : phase;

  useLayoutEffect(() => {
    const area = historyRef.current;
    const last = entries.at(-1);
    const sent = last?.role === 'member' && last.id !== lastEntry.current;
    if (lastThread.current !== threadKey) {
      lastThread.current = threadKey;
      stickToLatest.current = true;
    }
    lastEntry.current = last?.id;
    if (area && (stickToLatest.current || sent)) area.scrollTop = area.scrollHeight;
  }, [entries, decisions, busy, threadKey]);

  // Keep the most recent actions reachable when a mobile keyboard or reflow
  // shrinks the conversation, without pulling someone away from earlier messages.
  useLayoutEffect(() => {
    const area = historyRef.current;
    if (!area) return;
    const observer = new ResizeObserver(() => {
      if (stickToLatest.current) area.scrollTop = area.scrollHeight;
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [hasHistory, threadKey]);

  useEffect(() => () => { speech.current?.abort(); }, []);

  function send(event: FormEvent) {
    event.preventDefault();
    if (!input.trim() || blocked) return;
    stickToLatest.current = true;
    onSend(input.trim());
    setInput('');
    setTray(undefined);
    setVoiceStatus('');
  }

  function choosePrompt(text: string) {
    setInput(text);
    setTray(undefined);
    inputRef.current?.focus({ preventScroll: true });
  }

  function newChat() {
    onClear();
    setInput('');
    setTray(undefined);
    setVoiceStatus('');
    inputRef.current?.focus();
  }

  function dictate() {
    if (recording) { speech.current?.stop(); return; }
    const browser = window as Window & { SpeechRecognition?: new () => Dictation; webkitSpeechRecognition?: new () => Dictation };
    const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Recognition) { setVoiceStatus('Trình duyệt này chưa hỗ trợ nhập giọng nói.'); return; }
    const recognition = new Recognition();
    recognition.lang = 'vi-VN';
    recognition.onresult = event => {
      const text = event.results[0]?.[0]?.transcript;
      if (text) setInput(previous => [previous.trim(), text].filter(Boolean).join(' ').slice(0, 500));
      setVoiceStatus('');
      inputRef.current?.focus();
    };
    recognition.onerror = () => setVoiceStatus('Không nhận được giọng nói. Kiểm tra quyền micrô hoặc nhập tin nhắn.');
    recognition.onend = () => { setRecording(false); speech.current = null; };
    try {
      recognition.start();
      speech.current = recognition;
      setRecording(true);
      setVoiceStatus('Đang nghe. Chạm micrô lần nữa để dừng.');
    } catch {
      setVoiceStatus('Không thể mở micrô. Bạn có thể nhập tin nhắn.');
    }
  }

  return (
    <GlassSurface className={`bana-panel ${hasHistory ? 'has-history' : ''} ${workspace ? 'bana-standalone' : ''}`} aria-labelledby="bana-title"
      onKeyDown={event => { if (event.key === 'Escape') setTray(undefined); }}>
      {workspace ? <header className="conversation-heading">
        <div className="conversation-brand">
          <span className="conversation-avatar" aria-hidden="true" />
          <div>
            <h1 id="bana-title">BANA</h1>
            <a className="conversation-date" href={`#lich-trinh?ngay=${workspace.day}`}><CalendarDays size={13} aria-hidden="true" />{workspace.dateLabel}</a>
          </div>
        </div>
        <div className="conversation-tools">
          <button className="glass-button" type="button" aria-label="Lịch sử hội thoại" aria-expanded={tray === 'history'} onClick={() => setTray(tray === 'history' ? undefined : 'history')}><History size={17} aria-hidden="true" /><span>Lịch sử</span></button>
          <GlassButton className="conversation-new" aria-label="Cuộc trò chuyện mới" onClick={newChat}><MessageSquarePlus size={17} aria-hidden="true" /><span>Trò chuyện mới</span></GlassButton>
          {tray === 'history' && <div className="glass-popover conversation-history" aria-label="Hội thoại đã lưu">
            <strong>Hội thoại đã lưu</strong>
            {workspace.threads.length > 0 && <label className="conversation-search"><span className="sr-only">Tìm hội thoại</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm hội thoại…" /></label>}
            {filteredThreads?.length ? filteredThreads.map(thread => (
              <button key={thread.id} type="button" aria-pressed={thread.id === workspace.activeThread} onClick={() => {
                workspace.onThread(thread.id);
                setInput('');
                setTray(undefined);
                inputRef.current?.focus();
              }}>
                <span>{thread.title}</span><time>{thread.dateLabel}</time>
              </button>
            )) : <p>{query ? 'Không tìm thấy hội thoại phù hợp.' : 'Các cuộc trò chuyện của bạn sẽ xuất hiện ở đây.'}</p>}
          </div>}
        </div>
      </header> : <header className="bana-heading">
        <h2 id="bana-title"><span className="bana-mark"><Sparkle size={17} strokeWidth={1.6} aria-hidden="true" /></span>BANA</h2>
        <div className="bana-toolbar">
          <button type="button" className="icon-plain" aria-label="Tùy chọn hội thoại" aria-expanded={tray === 'menu'} onClick={() => setTray(tray === 'menu' ? undefined : 'menu')}><Ellipsis size={23} /></button>
          {tray === 'menu' && (
            <div className="glass-popover chat-menu">
              <a href={`#bana?ngay=${day}`}>Lịch sử hội thoại</a>
              {hasHistory && <button type="button" onClick={newChat}>Cuộc trò chuyện mới</button>}
            </div>
          )}
        </div>
      </header>}
      <BanaOrb phase={orbPhase} compact={hasHistory} />
      {hasHistory ? (
          <motion.div key="history" className="chat-history" ref={historyRef} role="log" aria-label="Hội thoại với BANA" aria-relevant="additions text" layoutScroll
            onScroll={event => {
              const area = event.currentTarget;
              stickToLatest.current = area.scrollHeight - area.scrollTop - area.clientHeight < 72;
            }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: timing.hover }}>
            {entries.map(entry => {
              const taskSchedule = entry.taskDraft && taskSchedules?.[entry.taskDraft.id];
              const source = entry.proposal && entries.find(item => item.id === entry.replyTo)?.text;
              const meeting = entry.proposal?.changes.find(change => change.after.kind === 'meeting' && !change.before)?.after;
              const editText = meeting ? `Ngày ${entry.proposal!.day} họp từ ${clock(meeting.start)} đến ${clock(meeting.start + meeting.duration)}` : source;
              return <ChatMessage key={entry.id} entry={entry} manualReview={manualReview} onEdit={editText ? () => choosePrompt(editText) : undefined} decision={entry.proposal && decisions[entry.proposal.id]} canUndo={Boolean(entry.proposal && undoIds.includes(entry.proposal.id))}
              taskSaved={Boolean(entry.taskDraft && savedTaskDrafts?.[entry.taskDraft.id])} onSaveTasks={onSaveTasks}
              taskSchedule={taskSchedule} taskScheduleDecision={taskSchedule && decisions[taskSchedule.id]} canUndoTask={Boolean(taskSchedule && undoIds.includes(taskSchedule.id))}
              processing={blocked}
              onDecision={onDecision} onUndo={onUndo} />;
            })}
            {busy && <div className="chat-thinking" aria-hidden="true"><Sparkle size={15} />
              {stage === 'saving' ? 'Đang đồng bộ lịch…' : stage === 'checking' ? 'Đang kiểm tra phương án…' : 'Đang hiểu yêu cầu…'}</div>}
          </motion.div>
        ) : (
          <motion.div key="intro" className="chat-intro" initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: timing.hover }}>
            {workspace ? <h2>Mình giúp gì cho bạn?</h2> : <p className="chat-question">Mình giúp gì cho bạn?</p>}
            {!workspace && <GlassButton className="home-chat-prompt" onClick={() => choosePrompt(quickPrompt ?? prompts[0].text)}>
              {quickPrompt?.includes('mệt') ? 'Xem lại lịch nghỉ' : quickPrompt ? 'Xem lịch tiếp theo' : 'Xếp giờ làm'} <ArrowRight size={14} aria-hidden="true" />
            </GlassButton>}
          </motion.div>
      )}
      <div className="composer-area">
        {phase === 'updating' && <p className="chat-update-label" role="status"><Sparkle size={14} aria-hidden="true" />Đang lưu thay đổi lịch trình…</p>}
        {onRetry && <div className="chat-retry" role="alert"><span>BANA chưa thể phản hồi.</span><GlassButton onClick={onRetry} disabled={blocked}>Thử lại</GlassButton></div>}
        {tray === 'prompts' && (
          <div className="glass-popover prompt-tray" aria-label="Gợi ý tin nhắn">
            {prompts.map(({ label, text }) => <button key={text} type="button" onClick={() => choosePrompt(text)}><Sparkle size={14} aria-hidden="true" />{label}</button>)}
          </div>
        )}
        {voiceStatus && <p className="voice-status" role="status">{voiceStatus}</p>}
        <form className="composer" onSubmit={send}>
          <GlassButton className="add-prompt" aria-label="Gợi ý tin nhắn" aria-expanded={tray === 'prompts'} onClick={() => setTray(tray === 'prompts' ? undefined : 'prompts')}><Plus size={22} strokeWidth={1.7} /></GlassButton>
          <label className="sr-only" htmlFor="bana-input">Nhắn với BANA</label>
          {workspace ? <textarea enterKeyHint="send" ref={node => { inputRef.current = node; }} id="bana-input" rows={1} value={input} onChange={event => setInput(event.target.value)} maxLength={500}
            placeholder="Nhắn BANA…" onKeyDown={event => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }} /> : <input ref={node => { inputRef.current = node; }} id="bana-input" enterKeyHint="send" type="text" value={input}
              onChange={event => setInput(event.target.value)} maxLength={500} placeholder="Nhắn BANA…" autoComplete="off" />}
          <button className="icon-plain voice-button" type="button" onClick={dictate} aria-label={recording ? 'Dừng ghi âm' : 'Nhập bằng giọng nói'} aria-pressed={recording}>
            {recording ? <Square size={16} fill="currentColor" /> : <Mic size={19} strokeWidth={1.8} />}
          </button>
          {pending ? <GlassButton className="send-message" aria-label="Dừng phản hồi" onClick={onStop}><Square size={16} fill="currentColor" /></GlassButton>
            : <GlassButton className="send-message" type="submit" aria-label="Gửi tin nhắn" disabled={blocked || !input.trim()}><ArrowUp size={23} strokeWidth={2} /></GlassButton>}
        </form>
        {workspace && !hasHistory && <div className="conversation-suggestions" aria-label="Gợi ý hội thoại">
          {prompts.map(({ label, text }) => <GlassButton key={text} onClick={() => choosePrompt(text)}>{label}</GlassButton>)}
        </div>}
        {apiConnected && <details className="conversation-demo"><summary>Quyền riêng tư</summary><p>Dịch vụ AI nhận tin nhắn, một phần hội thoại gần đây, khung lịch và các lựa chọn chương trình bạn cho phép dùng. Đổi quyền trong hồ sơ.</p></details>}
        {otherRequest && <p className="conversation-demo" role="status">BANA đang trả lời ở cuộc trò chuyện khác.</p>}
        <span className="sr-only" role="status">{phaseLabels[orbPhase] ?? (pending ? 'Đang gửi tin nhắn' : '')}</span>
      </div>
    </GlassSurface>
  );
}
