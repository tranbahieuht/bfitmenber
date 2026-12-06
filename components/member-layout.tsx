'use client';

import { Bell, X } from 'lucide-react';
import { LayoutGroup, MotionConfig } from 'motion/react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { flushSync } from 'react-dom';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { demoBana, type BanaResponse, type ChatEntry, type ScheduleProposal } from '../lib/bana';
import { allowsAutomaticChange, decideSchedule, reverseSchedule, type ProposalDecision } from '../lib/member-actions';
import { autonomyOf, planFor, type MemberProfile } from '../lib/member-data';
import { isCurrentAccount, navigateMember, refreshAccount, reportMemberError, updateMember, useAccount, useLocalMinute, useMember, useMemberError, useOnline, useToday } from '../lib/member-store';
import {
  activityKinds, canEditActivity, canManageActivity, clock, formatDay, minutesOf, nextActivity, nextDay, optimizationPrompt, ordered, shiftDay, validDay, workFlexWindow,
  type Activity, type ActivityDraft, type DayPlan,
} from '../lib/plan';
import { BanaChat } from './bana-chat';
import type { OrbPhase } from './bana-orb';
import { GlassButton } from './glass';
import { Avatar, GlassSidebar, navigation } from './glass-sidebar';
import { useGlassPointer } from './member-motion';
import { NextActivity } from './next-activity';
import { PlanProgress } from './plan-progress';

const loading = () => <div className="loading-panel glass-surface" role="status">
  <span className="sr-only">Đang tải nội dung</span><i /><i /><i />
</div>;
const MemberCalendar = dynamic(() => import('./member-calendar').then(module => module.MemberCalendar), { loading });
const HealthPlan = dynamic(() => import('./member-details').then(module => module.HealthPlan), { loading });
const MemberDetails = dynamic(() => import('./member-details').then(module => module.MemberDetails), { loading });
const MemberSettings = dynamic(() => import('./member-details').then(module => module.MemberSettings), { loading });
const MemberEntry = dynamic(() => import('./member-entry').then(module => module.MemberEntry), { loading });
const MemberOnboarding = dynamic(() => import('./member-entry').then(module => module.MemberOnboarding), { loading });
const ProgressTrends = dynamic(() => import('./progress-trends').then(module => module.ProgressTrends), { loading });

function currentRoute() {
  return window.location.hash.slice(1);
}

function subscribePath(callback: () => void) {
  let transition: ViewTransition | undefined;
  const onPath = (event: HashChangeEvent) => {
    const from = new URL(event.oldURL).hash.slice(1).split('?')[0] || 'hom-nay';
    const to = currentRoute().split('?')[0] || 'hom-nay';
    const changed = from !== to;
    const keyboard = document.activeElement?.matches(':focus-visible');
    const update = () => {
      flushSync(callback);
      if (!changed) return;
      window.scrollTo(0, 0);
      if (keyboard) document.getElementById('noi-dung')?.focus({ preventScroll: true });
    };
    transition?.skipTransition();
    if (changed && document.startViewTransition && !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      transition = document.startViewTransition(update);
    } else {
      update();
    }
  };
  window.addEventListener('hashchange', onPath);
  return () => {
    transition?.skipTransition();
    window.removeEventListener('hashchange', onPath);
  };
}

const emptyChat: ChatEntry[] = [];
const emptyChanges: string[] = [];
type ChatRequest = { day: string; thread: string; owner?: string; thinking: boolean };

export function MemberLayout() {
  const route = useSyncExternalStore(subscribePath, currentRoute, () => '');
  const [slug, params] = route.split('?');
  const view = navigation.find(item => item.id === slug)?.id ?? 'hom-nay';
  const member = useMember();
  const account = useAccount();
  const online = useOnline();
  const syncError = useMemberError();
  const today = useToday();
  const minute = useLocalMinute();
  const tomorrow = nextDay(today);
  const [isTomorrow, setIsTomorrow] = useState(false);
  const datedView = view === 'lich-trinh' || view === 'bana';
  const routeParams = new URLSearchParams(params);
  const requestedDay = datedView ? routeParams.get('ngay') : null;
  const homeDay = isTomorrow ? tomorrow : today;
  const day = validDay(requestedDay) ? requestedDay : view === 'lich-trinh' ? today : homeDay;
  const plan = planFor(member, day, today);
  const thread = member.activeChats[day] ?? day;
  const entries = member.chats[thread] ?? emptyChat;
  const [notification, setNotification] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [activity, setActivity] = useState<{ day: string; phase: OrbPhase; ids: string[] }>();
  const [pending, setPending] = useState<ChatRequest>();
  const [failed, setFailed] = useState<{ day: string; thread: string; owner?: string; entry: ChatEntry }>();
  const request = useRef<AbortController | null>(null);
  const proposalPending = useRef(false);
  const phaseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const content = useRef<HTMLElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const page = slug === 'tai-khoan' || slug === 'bat-dau' ? slug : view;
  useGlassPointer(shell);

  useEffect(() => {
    const refresh = () => { void refreshAccount(); };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      request.current?.abort();
      clearTimeout(phaseTimer.current);
      clearTimeout(noticeTimer.current);
    };
  }, []);

  function announce(text: string) {
    clearTimeout(noticeTimer.current);
    setFeedback(text);
    noticeTimer.current = setTimeout(() => setFeedback(''), 4800);
  }

  function showPhase(target: string, phase: OrbPhase, ids: string[] = []) {
    clearTimeout(phaseTimer.current);
    setActivity({ day: target, phase, ids });
    if (phase !== 'updating') {
      phaseTimer.current = setTimeout(() => setActivity(undefined), phase === 'completed' ? 1250 : 650);
    }
  }

  async function apply(draft: ScheduleProposal, accept: boolean) {
    if (proposalPending.current) return;
    proposalPending.current = true;
    let result: ProposalDecision | undefined;
    if (accept) showPhase(draft.day, 'updating');
    const saved = await updateMember(previous => {
      const { state, decision } = decideSchedule(previous, draft, accept, today, Date.now());
      result = decision;
      return state;
    });
    proposalPending.current = false;
    if (saved && result === 'applied') showPhase(draft.day, 'completed', draft.changes.map(change => change.after.id));
    else if (accept) showPhase(draft.day, saved ? 'idle' : 'error');
  }

  async function send(message: string, retryEntry?: ChatEntry) {
    if (!day || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const context = { day, thread, owner: account?.id };
    setPending({ ...context, thinking: false });
    const entry: ChatEntry = retryEntry ?? { id: crypto.randomUUID(), role: 'member', text: message };
    setFailed(undefined);
    try {
      const sent = await updateMember(previous => {
        const history = previous.chats[thread] ?? [];
        return history.some(item => item.id === entry.id) ? previous : { ...previous, chats: { ...previous.chats, [thread]: [...history, entry] } };
      });
      if (!sent) throw new Error('Message could not be saved');
      controller.signal.throwIfAborted();
      setPending({ ...context, thinking: true });
      let reply: BanaResponse;
      if (account) {
        const response = await fetch('/api/bana', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountId: account.id, message, day }), signal: controller.signal,
        });
        if (!response.ok) throw new Error('BANA request failed');
        reply = await response.json();
      } else {
        reply = await demoBana.reply({ message, day, plan, protectedTime: member.protectedTime }, controller.signal);
      }
      if (!isCurrentAccount(account?.id)) return;
      controller.signal.throwIfAborted();
      setPending({ ...context, thinking: false });
      const answer: ChatEntry = { id: crypto.randomUUID(), role: 'bana', ...reply };
      let autoApply = false;
      const answered = await updateMember(previous => {
        autoApply = Boolean(reply.proposal && allowsAutomaticChange(previous, reply.proposal));
        return { ...previous, chats: { ...previous.chats, [thread]: [...(previous.chats[thread] ?? []), answer] } };
      });
      if (!answered) throw new Error('Reply could not be saved');
      if (!isCurrentAccount(account?.id)) return;
      setPending(undefined);
      showPhase(day, 'responding');
      if (autoApply && reply.proposal) await apply(reply.proposal, true);
    } catch {
      if (!controller.signal.aborted && isCurrentAccount(account?.id)) {
        setFailed({ day, thread, owner: account?.id, entry });
        showPhase(day, 'error');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(undefined);
      }
    }
  }

  async function undo() {
    let draftUndone: ScheduleProposal | undefined;
    let failure: string | undefined;
    const saved = await updateMember(previous => {
      const { state, draft, error } = reverseSchedule(previous, day, today);
      draftUndone = draft;
      failure = error;
      return state;
    });
    if (!saved) return;
    if (draftUndone) {
      showPhase(day, 'completed', draftUndone.changes.flatMap(change => change.before ? [change.before.id] : []));
      announce('Đã hoàn tác thay đổi trong lịch trình.');
    } else if (failure) {
      announce(failure);
    }
  }

  async function toggleTask(id: string) {
    if (!day) return;
    let completed: boolean | undefined;
    const saved = await updateMember(previous => {
      const current = planFor(previous, day, today);
      const toggle = <T extends { id: string; completed: boolean }>(task: T): T => {
        if (task.id !== id) return task;
        completed = !task.completed;
        return { ...task, completed };
      };
      const updated = { activities: current.activities.map(item => item.skipped ? item : toggle(item)), habits: current.habits.map(toggle) };
      if (completed === undefined) return previous;
      return { ...previous, days: { ...previous.days, [day]: updated } };
    });
    if (saved && completed !== undefined) announce(completed ? 'Đã ghi nhận hoàn thành.' : 'Đã bỏ đánh dấu hoàn thành.');
  }

  async function changeActivityStatus(id: string, action: 'lock' | 'skip') {
    let notice = '';
    const saved = await updateMember(previous => {
      const current = planFor(previous, day, today);
      const item = current.activities.find(activity => activity.id === id);
      if (!item || item.id === 'sleep' || action === 'skip' && (item.locked || item.completed)) return previous;
      const restored = action === 'skip' && item.skipped;
      if (restored && current.activities.some(other => other.id !== id && !other.skipped && other.start < item.start + item.duration && item.start < other.start + other.duration)) {
        notice = 'Khung giờ cũ đã có hoạt động khác. Hãy dời lịch trước khi khôi phục.';
        return previous;
      }
      const replacement = action === 'lock' ? { ...item, locked: !item.locked } : { ...item, skipped: !item.skipped };
      notice = action === 'lock' ? (replacement.locked ? 'Đã khóa hoạt động.' : 'Đã mở khóa hoạt động.') : (replacement.skipped ? 'Đã ghi nhận bỏ qua hôm nay.' : 'Đã khôi phục hoạt động.');
      return { ...previous, days: { ...previous.days, [day]: { ...current, activities: current.activities.map(activity => activity.id === id ? replacement : activity) } } };
    });
    if (saved && notice) announce(notice);
  }

  function newChat() {
    if (!day || !entries.length) return;
    const id = `${day}/${crypto.randomUUID()}`;
    updateMember(previous => ({ ...previous, activeChats: { ...previous.activeChats, [day]: id } }));
  }

  async function openChat(id: string) {
    const target = id.split('/')[0];
    if (!validDay(target)) return;
    if (await updateMember(previous => ({ ...previous, activeChats: { ...previous.activeChats, [target]: id } })) && target !== day) {
      navigateMember(`bana?ngay=${target}`);
    }
  }

  async function saveActivity({ title, start, end, kind, flexible }: ActivityDraft, expected?: Activity) {
    if (!title) return 'Nhập tên hoạt động.';
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end >= 1440 || end <= start) {
      return 'Chọn giờ kết thúc sau giờ bắt đầu trong cùng ngày.';
    }
    let issue: string | undefined;
    const saved = await updateMember(previous => {
      const current = planFor(previous, day, today);
      const existing = expected && current.activities.find(item => item.id === expected.id);
      if (expected && (!existing || JSON.stringify(expected) !== JSON.stringify(existing))) {
        issue = 'Hoạt động đã thay đổi. Hãy mở lại mục này để chỉnh sửa.';
        return previous;
      }
      if (existing && !canEditActivity(existing)) {
        issue = 'Hoạt động này đang cố định hoặc đã được khóa.';
        return previous;
      }
      const previousDay = planFor(previous, shiftDay(day, -1), today);
      const overlap = current.activities.find(item => item.id !== existing?.id && !item.skipped && start < item.start + item.duration && end > item.start) ??
        previousDay.activities.find(item => !item.skipped && start < item.start + item.duration - 1440);
      if (overlap) {
        issue = `Khung giờ trùng với “${overlap.title}”. Hãy chọn giờ khác.`;
        return previous;
      }
      if (existing?.category && existing.window && (start < existing.window[0] || end > existing.window[1])) {
        issue = `Chọn giờ trong khoảng ${clock(existing.window[0])} – ${clock(existing.window[1])} của hoạt động này.`;
        return previous;
      }
      const window = existing?.category ? existing.window
        : flexible && (kind === 'work' || kind === 'focus') ? workFlexWindow(existing, start, end) : undefined;
      const event: Activity = {
        ...(existing ?? { id: crypto.randomUUID(), completed: false, origin: 'member' }),
        title, start, duration: end - start, icon: existing?.category ? existing.icon : activityKinds[kind].icon,
        kind: existing?.category ? existing.kind : kind, window,
      };
      const activities = ordered([...current.activities.filter(item => item.id !== event.id), event]);
      return { ...previous, days: { ...previous.days, [day]: { ...current, activities } } };
    });
    if (!saved) return 'Chưa lưu được hoạt động. Hãy thử lại.';
    if (!issue) announce(expected ? 'Đã cập nhật hoạt động.' : 'Đã thêm vào lịch trình.');
    return issue;
  }

  async function removeActivity(id: string) {
    let removed = false;
    const saved = await updateMember(previous => {
      const current = planFor(previous, day, today);
      const activities = current.activities.filter(item => item.id !== id || item.locked || !canManageActivity(item));
      if (activities.length === current.activities.length) return previous;
      removed = true;
      return { ...previous, days: { ...previous.days, [day]: { ...current, activities } } };
    });
    if (saved && removed) announce('Đã xóa hoạt động khỏi lịch trình.');
  }

  async function saveProfile(profile: MemberProfile, starter: DayPlan) {
    if (!today || !account) return false;
    return updateMember(previous => {
      const start = minutesOf(profile.sleepStart);
      const end = minutesOf(profile.sleepEnd);
      return {
        ...previous, profile,
        protectedTime: start !== undefined && end !== undefined && start !== end ? [start, end] : previous.protectedTime,
        days: previous.profile || previous.days[today] ? previous.days : { ...previous.days, [today]: starter },
      };
    });
  }

  function exportData() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(member, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'bfit-member.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const planOn = (date: string) => planFor(member, date, today);
  const next = nextActivity(planOn(today).activities, today, today, minute);
  const pendingHere = Boolean(pending && pending.day === day && pending.thread === thread && pending.owner === account?.id);
  const phase = pendingHere && pending?.thinking ? 'thinking' : activity?.day === day ? activity.phase : 'idle';
  const changed = activity?.day === day ? activity.ids : emptyChanges;
  const plannedDays = new Set([...(member.sample === false ? [] : [today, tomorrow]), ...Object.entries(member.days).filter(([, saved]) => saved.activities.length).map(([date]) => date)]);
  const chatThreads = view === 'bana' ? Object.entries(member.chats).reverse().flatMap(([id, messages]) => {
    const title = messages.find(entry => entry.role === 'member')?.text;
    const date = id.split('/')[0];
    return title && validDay(date) ? [{ id, title, dateLabel: formatDay(date), searchText: messages.map(entry => entry.text).join(' ') }] : [];
  }) : [];
  const promptId = routeParams.get('goi-y');
  const promptActivity = plan.activities.find(item => item.id === promptId);
  const prompt = promptActivity ? optimizationPrompt(promptActivity) : promptId === 'nghi' ? 'Hôm nay tôi hơi mệt, hãy giúp tôi xem lại lịch.' : promptId === 'lich' ? 'Lịch tiếp theo của mình là gì?' : undefined;
  const chatFailed = failed?.day === day && failed.thread === thread && failed.owner === account?.id ? failed : undefined;
  const checkIn = member.checkIns?.[day];
  const quickPrompt = checkIn === 'tired' ? 'Hôm nay tôi hơi mệt, hãy giúp tôi xem lại lịch.' : checkIn === 'busy' ? 'Lịch tiếp theo của mình là gì?' : undefined;
  const chat = (standalone: boolean) => <BanaChat key={`${account?.id ?? 'guest'}:${day}:${standalone ? promptId ?? '' : ''}`} phase={phase}
    entries={entries} decisions={member.decisions} sample={!account} apiConnected={account?.banaMode === 'adapter'}
    pending={pendingHere} otherRequest={Boolean(pending && !pendingHere)}
    day={day} threadKey={thread} initialPrompt={standalone ? prompt : undefined}
    quickPrompt={quickPrompt} unavailable={Boolean(account && !online)} onStop={() => request.current?.abort()}
    onRetry={chatFailed ? () => { void send(chatFailed.entry.text, chatFailed.entry); } : undefined}
    workspace={standalone ? { day, dateLabel: formatDay(day, true), threads: chatThreads, activeThread: thread, onThread: openChat } : undefined}
    undoId={member.undo[day]?.id} onSend={send} onDecision={apply} onUndo={undo} onClear={newChat} />;

  return (
    <MotionConfig reducedMotion="user">
      <div className="site-backdrop" aria-hidden="true" />
      <a className="skip-link" href="#noi-dung" onClick={event => { event.preventDefault(); content.current?.focus(); }}>Đến nội dung</a>
      <LayoutGroup>
        <div className="member-shell" ref={shell}>
          <GlassSidebar view={view} name={member.name} />
          <div className="member-main">
            <header className="top-bar">
              <div className="top-date">
                <span className="mobile-brand"><Image src="/bfit-brand.svg" width={23} height={18} alt="" unoptimized /> BFit Member</span>
                {page === 'hom-nay' && <h1>Hôm nay</h1>}
                <time dateTime={today || undefined}>{formatDay(today)}</time>
              </div>
              <div className="top-actions" onKeyDown={event => { if (event.key === 'Escape') setNotification(false); }}>
                <GlassButton className="notification-button" aria-label="Thông báo" aria-expanded={notification} onClick={() => setNotification(!notification)}>
                  <Bell size={20} strokeWidth={1.65} />{next && <i />}
                </GlassButton>
                {account ? <a href="#cai-dat" className="top-profile" aria-label="Cài đặt hồ sơ" onClick={() => setNotification(false)}><Avatar /></a>
                  : <a href="#tai-khoan" className="top-account glass-button" onClick={() => setNotification(false)}>Đăng nhập</a>}
                {notification && (
                  <section className="glass-popover notification-popover" aria-labelledby="notification-title">
                    <div><h2 id="notification-title">Thông báo</h2><button className="icon-plain" type="button" aria-label="Đóng thông báo" onClick={() => setNotification(false)}><X size={18} /></button></div>
                    <p>{next ? `Hôm nay, ${clock(next.start)} · ${next.title}` : 'Hôm nay hiện không có hoạt động sắp tới.'}</p>
                    <a href="#lich-trinh" onClick={() => setNotification(false)}>Xem lịch trình</a>
                  </section>
                )}
              </div>
            </header>
            <main ref={content} id="noi-dung" tabIndex={-1} className="page-content" data-page={page}>
              {!online && <p className="connection-banner" role="status">{account ? 'Bạn đang ngoại tuyến. Bạn có thể xem lịch đã tải và lưu thay đổi khi kết nối lại.' : 'Bạn đang ngoại tuyến. Lịch mẫu vẫn dùng được trong tab này.'}</p>}
              {syncError && <div className="connection-banner" role="alert"><span>{syncError}</span><GlassButton onClick={() => reportMemberError('')}>Đóng</GlassButton></div>}
              {slug === 'tai-khoan' || slug === 'bat-dau' && !account ? <MemberEntry account={account} /> : slug === 'bat-dau' ? (
                <MemberOnboarding name={member.name} existing={member.profile} onConfirm={saveProfile} />
              ) : view === 'hom-nay' ? (
                <>
                  {account && !member.profile && <a href="#bat-dau" className="connection-banner">Cùng BANA thiết lập kế hoạch đầu tiên <span aria-hidden="true">→</span></a>}
                  <div className="today-grid">
                    {chat(false)}
                    <NextActivity activities={plan.activities} day={day} today={today} tomorrow={tomorrow} changed={changed} minute={minute}
                      onDay={selected => setIsTomorrow(selected === tomorrow)} onToggle={toggleTask} />
                  </div>
                  <PlanProgress plan={plan} isToday={!isTomorrow} />
                </>
              ) : view === 'bana' ? (
                chat(true)
              ) : (
                <div key={view} className="secondary-page">
                  {view === 'lich-trinh' && day && <MemberCalendar day={day} today={today} activities={plan.activities} changed={changed} plannedDays={plannedDays}
                    minute={minute} history={member.history?.filter(record => record.proposal.day === day) ?? []} editId={routeParams.get('sua')}
                    protectedTime={member.protectedTime} planOn={planOn} onLock={id => void changeActivityStatus(id, 'lock')} onSkip={id => void changeActivityStatus(id, 'skip')}
                    hasUndo={Boolean(member.undo[day])} onUndo={undo} onToggle={toggleTask} onSave={saveActivity} onRemove={removeActivity}
                    onDay={selected => navigateMember(`lich-trinh?ngay=${selected}`)} />}
                  {view === 'suc-khoe' && <HealthPlan day={day} plan={plan} onToggle={toggleTask} checkIn={checkIn}
                    onCheckIn={value => void updateMember(previous => ({ ...previous, checkIns: { ...previous.checkIns, [day]: value } }))} />}
                  {(view === 'tien-do' || view === 'cai-dat') && (
                    <h1 className="page-title">{navigation.find(item => item.id === view)?.title}</h1>
                  )}
                  {view === 'tien-do' && <><PlanProgress plan={plan} full isToday={!isTomorrow} />
                    {today && <ProgressTrends today={today} planOn={planOn} note={member.reflections?.[today]} onNote={async note => {
                      const saved = await updateMember(previous => ({ ...previous, reflections: { ...previous.reflections, [today]: note } }));
                      if (saved) announce('Đã lưu ghi nhận.');
                      return saved;
                    }} />}
                    <MemberDetails plan={plan} onToggle={toggleTask} /></>}
                  {view === 'cai-dat' && <MemberSettings name={member.name} mode={autonomyOf(member)} protectedTime={member.protectedTime} accountEmail={account?.email}
                    onName={async name => {
                      const saved = await updateMember(previous => ({ ...previous, name }));
                      if (saved) announce('Đã lưu tên hiển thị.');
                      return saved;
                    }}
                    onMode={autonomy => updateMember(previous => ({ ...previous, autonomy, autoAdjust: autonomy !== 'manual' }))}
                    onProtect={async protectedTime => {
                      const saved = await updateMember(previous => ({ ...previous, protectedTime }));
                      if (saved) announce('Đã lưu khung giờ được bảo vệ.');
                      return saved;
                    }} onExport={exportData} />}
                </div>
              )}
            </main>
          </div>
        </div>
      </LayoutGroup>
      <output className={`feedback-toast ${feedback ? 'toast-visible' : ''}`} role="status">{feedback}</output>
    </MotionConfig>
  );
}
