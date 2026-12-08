'use client';

import { Bell, X } from 'lucide-react';
import { LayoutGroup, MotionConfig } from 'motion/react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { flushSync } from 'react-dom';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ChatEntry, ScheduleProposal } from '../lib/bana';
import type { BanaStage } from '../lib/bana-stream';
import type { ProposalDecision } from '../lib/member-actions';
import { autonomyOf, dailyProgramBaseline, planFor, type MemberProfile } from '../lib/member-data';
import { freeSlots, unavailableSlots } from '../lib/timelife';
import { accountChangeKey, isCurrentAccount, lifeCommand, memberCommand, navigateMember, refreshAccount, reportMemberError, sendMemberChat, updateMember, useAccount, useLocalMinute, useMember, useMemberError, useOnline, useToday } from '../lib/member-store';
import { lifeTimeZone, type ActivityFeedback, type LifeProfile } from '../lib/life-data';
import type { WeeklyReview } from '../lib/onboarding';
import type { WorkBlock } from '../lib/work-block';
import {
  activityKinds, canEditActivity, canManageActivity, clock, formatDay, isProtected, nextActivity, nextDay, optimizationPrompt, ordered, overlaps, protectedSlots, shiftDay, validDay, workFlexWindow,
  type Activity, type ActivityDraft,
} from '../lib/plan';
import { BanaChat } from './bana-chat';
import type { OrbPhase } from './bana-orb';
import { GlassButton } from './glass';
import { AccountMenu, GlassSidebar, navigation } from './glass-sidebar';
import { useGlassPointer } from './member-motion';
import { NextActivity } from './next-activity';
import { PlanProgress } from './plan-progress';

const loading = () => <div className="loading-panel glass-surface" role="status">
  <span className="sr-only">Đang tải nội dung</span><i /><i /><i />
</div>;
const MemberCalendar = dynamic(() => import('./member-calendar').then(module => module.MemberCalendar), { loading });
const MemberSettings = dynamic(() => import('./member-details').then(module => module.MemberSettings), { loading });
const MemberEntry = dynamic(() => import('./member-entry').then(module => module.MemberEntry), { loading });
const MemberOnboarding = dynamic(() => import('./member-onboarding').then(module => module.MemberOnboarding), { loading });
const ProgressTrends = dynamic(() => import('./progress-trends').then(module => module.ProgressTrends), { loading });
const WeeklyProgram = dynamic(() => import('./weekly-program').then(module => module.WeeklyProgram), { loading });
const CoachPreparation = dynamic(() => import('./program-journey').then(module => module.CoachPreparation), { loading });
const LifeSettings = dynamic(() => import('./life-settings').then(module => module.LifeSettings), { loading });
const LifeCheckIn = dynamic(() => import('./life-settings').then(module => module.LifeCheckIn), { loading });
const TimeLifeTasks = dynamic(() => import('./timelife-tasks').then(module => module.TimeLifeTasks), { loading });
const AccountProfile = dynamic(() => import('./account-profile').then(module => module.AccountProfile), { loading });
const BodyProgress = dynamic(() => import('./body-progress').then(module => module.BodyProgress), { loading });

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
type ChatRequest = { day: string; thread: string; owner?: string; thinking: boolean; stage?: BanaStage };

export function MemberLayout() {
  const route = useSyncExternalStore(subscribePath, currentRoute, () => '');
  const [slug, params] = route.split('?');
  const view = slug === 'cai-dat' ? slug : navigation.find(item => item.id === slug)?.id ?? 'hom-nay';
  const member = useMember();
  const account = useAccount();
  const online = useOnline();
  const syncError = useMemberError();
  const timeZone = lifeTimeZone(member.life);
  const today = useToday(timeZone);
  const minute = useLocalMinute(timeZone);
  const tomorrow = nextDay(today);
  const [isTomorrow, setIsTomorrow] = useState(false);
  const datedView = view === 'lich-trinh' || view === 'bana';
  const routeParams = new URLSearchParams(params);
  const requestedSection = routeParams.get('muc');
  const settingsSection = requestedSection === 'ho-so' || requestedSection === 'bana' || requestedSection === 'ho-tro'
    ? requestedSection : 'chung';
  const optimizeDay = routeParams.get('xep') === '1';
  const programDay = routeParams.get('ngay');
  const requestedDay = datedView ? routeParams.get('ngay') : null;
  const homeDay = isTomorrow ? tomorrow : today;
  const day = validDay(requestedDay) ? requestedDay : view === 'hom-nay' || view === 'bana' ? homeDay : today;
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
  const resetPage = slug === 'dat-lai-mat-khau';
  const page = !account || slug === 'tai-khoan' || resetPage ? 'tai-khoan' : slug === 'bat-dau' ? slug : view;
  useGlassPointer(shell);

  useEffect(() => {
    const refresh = () => { void refreshAccount(); };
    const onStorage = (event: StorageEvent) => { if (event.key === accountChangeKey) refresh(); };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('storage', onStorage);
      request.current?.abort();
      clearTimeout(phaseTimer.current);
      clearTimeout(noticeTimer.current);
    };
  }, []);

  const signedIn = Boolean(account);
  useEffect(() => {
    if (!signedIn || !online) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !request.current) void refreshAccount();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [signedIn, online]);

  const remindersEnabled = Boolean(account && member.life?.noticePreferences?.enabled);
  useEffect(() => {
    if (!remindersEnabled || !online) return;
    const scan = () => { if (!document.hidden) void lifeCommand({ type: 'notices.scan' }, undefined, true); };
    scan();
    const timer = window.setInterval(scan, 4 * 60_000);
    document.addEventListener('visibilitychange', scan);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', scan);
    };
  }, [online, remindersEnabled]);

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
    if (accept) showPhase(draft.day, 'updating');
    const saved = await memberCommand<{ decision: ProposalDecision }>({ action: 'decide', id: draft.id, accept });
    proposalPending.current = false;
    if (saved && saved.decision === 'applied') showPhase(draft.day, 'completed', draft.changes.map(change => change.after.id));
    else if (accept) showPhase(draft.day, saved ? 'idle' : 'error');
  }

  async function send(message: string, retryEntry?: ChatEntry) {
    if (!account || !day || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const context = { day, thread, owner: account?.id };
    setPending({ ...context, thinking: false });
    const entry: ChatEntry = retryEntry ?? { id: crypto.randomUUID(), role: 'member', text: message };
    setFailed(undefined);
    try {
      setPending({ ...context, thinking: true });
      const result = await sendMemberChat<{ reply: ChatEntry }>({ entryId: entry.id, message, day, thread }, controller.signal,
        stage => setPending({ ...context, thinking: true, stage }));
      if (!result) throw new Error('BANA request failed');
      if (isCurrentAccount(account.id) && !controller.signal.aborted) showPhase(day, 'responding');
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

  async function undo(target = day) {
    const result = await memberCommand<{ changedIds: string[] }>({ action: 'undo', day: target });
    if (result) {
      showPhase(target, 'completed', result.changedIds);
      announce('Đã hoàn tác thay đổi trong lịch trình.');
    }
  }

  async function toggleTaskOn(target: string, id: string) {
    if (!target) return false;
    let completed: boolean | undefined;
    const saved = await updateMember(previous => {
      const current = planFor(previous, target, today);
      const observed = new Set(current.observed);
      const toggle = <T extends { id: string; completed: boolean; category?: Activity['category'] }>(task: T): T => {
        if (task.id !== id) return task;
        completed = !task.completed;
        if (task.category) observed.add(task.category);
        return { ...task, completed };
      };
      const activities = current.activities.map(item => item.skipped ? item : toggle(item));
      const habits = current.habits.map(toggle);
      if (completed === undefined) return previous;
      const updated = { ...current, activities, habits, observed: [...observed] };
      return { ...previous, days: { ...previous.days, [target]: updated } };
    });
    if (saved && completed !== undefined) announce(completed ? 'Đã ghi nhận hoàn thành.' : 'Đã bỏ đánh dấu hoàn thành.');
    return saved && completed !== undefined;
  }

  const toggleTask = (id: string) => toggleTaskOn(day, id);

  async function changeActivityStatus(id: string, action: 'lock' | 'skip') {
    let notice = '';
    const saved = await updateMember(previous => {
      const current = planFor(previous, day, today);
      const item = current.activities.find(activity => activity.id === id);
      if (!item || isProtected(item) || action === 'skip' && (item.locked || item.completed || item.content && item.category !== 'movement')) return previous;
      if (item.adminLock) {
        notice = 'Hoạt động này do người phụ trách khóa. Bạn vẫn có thể đánh dấu hoàn thành.';
        return previous;
      }
      const restored = action === 'skip' && item.skipped;
      if (restored && previous.life?.deferred?.some(move => !move.undone && move.sourceDay === day && move.before.id === id)) {
        notice = 'Buổi tập này đã chuyển ngày. Bạn có thể hoàn tác trong Chương trình cá nhân.';
        return previous;
      }
      if (restored && current.activities.some(other => other.id !== id && !other.skipped && other.start < item.start + item.duration && item.start < other.start + other.duration)) {
        notice = 'Khung giờ cũ đã có hoạt động khác. Hãy dời lịch trước khi khôi phục.';
        return previous;
      }
      const replacement = action === 'lock' ? { ...item, locked: !item.locked } : { ...item, skipped: !item.skipped };
      notice = action === 'lock' ? (replacement.locked ? 'Đã khóa hoạt động.' : 'Đã mở khóa hoạt động.') : (replacement.skipped ? 'Đã ghi nhận bỏ qua hôm nay.' : 'Đã khôi phục hoạt động.');
      const observed = action === 'skip' && item.category ? [...new Set([...current.observed ?? [], item.category])] : current.observed;
      return { ...previous, days: { ...previous.days, [day]: { ...current, observed,
        activities: current.activities.map(activity => activity.id === id ? replacement : activity) } } };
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
      if (existing?.content && end - start !== existing.duration) {
        issue = 'Dùng BANA để duyệt phương án thay đổi thời lượng của chương trình.';
        return previous;
      }
      if (protectedSlots(previous.protectedTime).some(slot => overlaps(slot, { start, duration: end - start }))) {
        issue = 'Khung giờ này đã được bảo vệ.';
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
        : flexible && (kind === 'work' || kind === 'focus') ? workFlexWindow(existing, start, end, account ? [0, 1440] : undefined) : undefined;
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

  async function saveWork(input: WorkBlock) {
    const result = await memberCommand<{ issue?: string; changedIds?: string[] }>({ action: 'work-block', day, ...input });
    if (!result) return 'Chưa lưu được công việc. Hãy thử lại.';
    const { issue, changedIds: moved = [] } = result;
    if (issue) return issue;
    if (moved.length) showPhase(day, 'completed', moved);
    announce(moved.length ? `Đã lưu công việc. BANA đã dời ${moved.length} hoạt động.` : 'Đã lưu công việc.');
  }

  async function removeActivity(id: string) {
    let removed = false;
    const saved = await updateMember(previous => {
      const current = planFor(previous, day, today);
      const activities = current.activities.filter(item => item.id !== id || item.locked || isProtected(item) || !canManageActivity(item));
      if (activities.length === current.activities.length) return previous;
      removed = true;
      return { ...previous, days: { ...previous.days, [day]: { ...current, activities } } };
    });
    if (saved && removed) announce('Đã xóa hoạt động khỏi lịch trình.');
  }

  async function saveProfile(profile: MemberProfile, start?: string, revision?: number, lifeProfile?: LifeProfile) {
    return Boolean(await memberCommand(start ? { action: 'program', start, profile, lifeProfile } : { action: 'profile', profile, lifeProfile }, revision));
  }

  async function startProgram(start: string, review: WeeklyReview, revision: number) {
    return Boolean(await memberCommand({ action: 'program', start, review }, revision));
  }

  function exportData() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(member, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'bfit-member.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function recordActivityFeedback(id: string, status: ActivityFeedback['status']) {
    const result = await lifeCommand({ type: 'activity.feedback', day, id, status });
    if (result?.issue) announce(result.issue);
    else if (result) announce('Đã lưu phản hồi.');
  }

  const next = nextActivity(planFor(member, today).activities, today, today, minute);
  const pendingHere = Boolean(pending && pending.day === day && pending.thread === thread && pending.owner === account?.id);
  const phase = pendingHere && pending?.thinking ? 'thinking' : activity?.day === day ? activity.phase : 'idle';
  const changed = activity?.day === day ? activity.ids : emptyChanges;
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
  const notices = member.life?.notices?.slice(0, 5) ?? [];
  const schedules = new Map(member.history?.map(({ proposal }) => [proposal.id, proposal]));
  const taskSchedules = Object.fromEntries(Object.entries(member.life?.taskSchedules ?? {}).flatMap(([id, schedule]) => {
    const draft = schedules.get(schedule);
    return draft ? [[id, draft] as const] : [];
  }));
  const availability = view === 'lich-trinh' && day >= today && Boolean(today)
    ? freeSlots([...plan.activities, ...unavailableSlots(member, day, today)], day === today ? minute : 0)
      .filter(([from, to]) => to - from >= 15).slice(0, 5) : [];
  const chat = (standalone: boolean) => <BanaChat key={`${account?.id ?? 'guest'}:${day}:${standalone ? promptId ?? '' : ''}`} phase={phase}
    entries={entries} decisions={member.decisions} apiConnected={account?.banaMode === 'adapter' && Boolean(member.profile?.shareAiContext)}
    savedTaskDrafts={member.life?.acceptedTaskDrafts} taskSchedules={taskSchedules} onSaveTasks={account ? async id => {
      const result = await lifeCommand({ type: 'task.import', draftId: id });
      if (result?.issue) announce(result.issue);
      else if (result) announce('Đã lưu vào danh sách việc cần xếp.');
      return Boolean(result && !result.issue);
    } : undefined}
    pending={pendingHere} otherRequest={Boolean(pending && !pendingHere)}
    stage={pendingHere ? pending?.stage : undefined}
    day={day} threadKey={thread} initialPrompt={standalone ? prompt : undefined}
    quickPrompt={quickPrompt} unavailable={Boolean(account && !online)} onStop={() => request.current?.abort()}
    onRetry={chatFailed ? () => { void send(chatFailed.entry.text, chatFailed.entry); } : undefined}
    workspace={standalone ? { day, dateLabel: formatDay(day, true), threads: chatThreads, activeThread: thread, onThread: openChat } : undefined}
    undoIds={Object.values(member.undo).map(draft => draft.id)} onSend={send} onDecision={apply} onUndo={undo} onClear={newChat} />;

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
                {page !== 'suc-khoe' && page !== 'lich-trinh' && <time dateTime={today || undefined}>{formatDay(today)}</time>}
              </div>
              <div className="top-actions" onKeyDown={event => { if (event.key === 'Escape') setNotification(false); }}>
                <GlassButton className="notification-button" aria-label="Thông báo" aria-expanded={notification} onClick={() => setNotification(!notification)}>
                  <Bell size={20} strokeWidth={1.65} />{(next || notices.some(item => !item.seen)) && <i />}
                </GlassButton>
                {account ? <AccountMenu name={member.name} compact onOpen={() => setNotification(false)} />
                  : <a href="#tai-khoan" className="top-account glass-button" onClick={() => setNotification(false)}>Đăng nhập</a>}
                {notification && (
                  <section className="glass-popover notification-popover" aria-labelledby="notification-title">
                    <div><h2 id="notification-title">Thông báo</h2><button className="icon-plain" type="button" aria-label="Đóng thông báo" onClick={() => setNotification(false)}><X size={18} /></button></div>
                    <p>{next ? `Hôm nay, ${clock(next.start)} · ${next.title}` : 'Hôm nay hiện không có hoạt động sắp tới.'}</p>
                    {notices.length > 0 && <ul className="member-notices">{notices.map(notice => <li key={notice.id}>
                      <a href={notice.href} onClick={() => { setNotification(false); void lifeCommand({ type: 'notices.read' }); }}>{notice.text}</a>
                    </li>)}</ul>}
                    <a href="#lich-trinh" onClick={() => setNotification(false)}>Xem lịch trình</a>
                  </section>
                )}
              </div>
            </header>
            <main ref={content} id="noi-dung" tabIndex={-1} className="page-content" data-page={page}>
              {!online && <p className="connection-banner" role="status">{account ? 'Bạn đang ngoại tuyến. Bạn có thể xem lịch đã tải và lưu thay đổi khi kết nối lại.' : 'Bạn đang ngoại tuyến. Hãy kết nối để đăng nhập.'}</p>}
              {syncError && <div className="connection-banner" role="alert"><span>{syncError}</span><GlassButton onClick={() => reportMemberError('')}>Đóng</GlassButton></div>}
              {slug === 'tai-khoan' || resetPage || !account ? <MemberEntry account={account} resetToken={resetPage ? routeParams.get('ma') ?? '' : undefined} /> : slug === 'bat-dau' ? (
                account && <MemberOnboarding key={account.id} member={member} revision={account.revision} today={today} onConfirm={saveProfile} />
              ) : view === 'hom-nay' ? (
                <>
                  {account && !Object.keys(member.weeks ?? {}).length && <a href="#bat-dau" className="connection-banner">Cùng BANA thiết lập kế hoạch tuần <span aria-hidden="true">→</span></a>}
                  <div className="today-grid">
                    <NextActivity activities={plan.activities} day={day} today={today} tomorrow={tomorrow} changed={changed} minute={minute}
                      onDay={selected => setIsTomorrow(selected === tomorrow)} onToggle={toggleTask} />
                    {chat(false)}
                  </div>
                  <PlanProgress plan={plan} baseline={dailyProgramBaseline(member, day)} isToday={!isTomorrow} />
                  {account && today && <LifeCheckIn key={account.id} member={member} today={today} />}
                </>
              ) : view === 'bana' ? (
                chat(true)
              ) : (
                <div key={view} className="secondary-page">
                  {view === 'lich-trinh' && day && <><MemberCalendar key={`${account?.id ?? 'guest'}:${day}:${routeParams.get('sua') ?? ''}`}
                    day={day} today={today} activities={plan.activities} habits={plan.habits} changed={changed} availability={availability}
                    minute={minute} history={member.history?.filter(record => record.proposal.day === day) ?? []} editId={routeParams.get('sua')}
                    feedback={member.life?.feedback?.[day]} onFeedback={account && day <= today ? recordActivityFeedback : undefined}
                    onLock={id => void changeActivityStatus(id, 'lock')} onSkip={id => void changeActivityStatus(id, 'skip')}
                    hasUndo={Boolean(member.undo[day])} onUndo={() => void undo()} onToggle={toggleTask} onSave={saveActivity} onSaveWork={saveWork} onRemove={removeActivity}
                    onDay={selected => navigateMember(`lich-trinh?ngay=${selected}`)} />
                    {account && day >= today && <TimeLifeTasks key={`${account.id}:${day}:${optimizeDay}`} tasks={member.life?.tasks ?? []}
                      day={day} revision={account.revision} autoPreview={optimizeDay} />}
                  </>}
                  {view === 'suc-khoe' && (today && account !== undefined ? <WeeklyProgram key={account?.id ?? 'guest'} member={member} today={today}
                    requestedDay={validDay(programDay) ? programDay : undefined} revision={account?.revision}
                    onConfirm={startProgram} onToggle={toggleTaskOn}
                    onCheckIn={value => updateMember(previous => ({ ...previous, checkIns: { ...previous.checkIns, [today]: value } }))} /> : loading())}
                  {(view === 'tien-do' || view === 'cai-dat') && (
                    <h1 className="page-title">{view === 'cai-dat' ? 'Tài khoản' : 'Tiến trình'}</h1>
                  )}
                  {view === 'tien-do' && today && <>
                    <BodyProgress key={`body:${account.id}`} member={member} today={today} />
                    <ProgressTrends key={account.id} today={today} member={member} />
                  </>}
                  {view === 'cai-dat' && <>
                    <nav className="account-sections" aria-label="Các mục cài đặt">
                      {([{ id: 'ho-so', title: 'Hồ sơ' }, { id: 'bana', title: 'BANA' }, { id: 'chung', title: 'Chung' }, { id: 'ho-tro', title: 'Hỗ trợ' }] as const)
                        .map(section => <a key={section.id} href={`#cai-dat?muc=${section.id}`} aria-current={settingsSection === section.id ? 'page' : undefined}>{section.title}</a>)}
                    </nav>
                    {settingsSection === 'ho-tro' ? <section className="account-support" aria-label="Trợ giúp và hỗ trợ">
                      <a className="glass-button" href="#bana">Hỏi BANA</a>
                      <CoachPreparation key={account.id} draft={member.coachDraft}
                        onSave={coachDraft => updateMember(previous => ({ ...previous, coachDraft }))} />
                    </section> : <>
                    {settingsSection === 'ho-so' && today && <AccountProfile key={account.id} member={member} email={account.email} today={today} />}
                    {settingsSection !== 'ho-so' && <MemberSettings section={settingsSection} name={member.name} mode={autonomyOf(member)} protectedTime={member.protectedTime} accountEmail={account.email}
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
                    <LifeSettings key={`${account.id}:${settingsSection}`} member={member} section={settingsSection} />
                    </>}
                  </>}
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
