'use client';

import { useSyncExternalStore } from 'react';
import { initialMember, type MemberAccount, type MemberState } from './member-data';
import { localDay, localMinute } from './plan';
import type { LifeAction } from './server/life-schema';
import type { TimeLifePlan } from './timelife';
import { banaStreamType, readBanaStream, type BanaStage } from './bana-stream';
import type { WorkoutPreview } from './life-data';

export const accountChangeKey = 'bfit-account-change:v1';
let account: MemberAccount | null | undefined;
let fetchVersion = 0;
let queue = Promise.resolve(true);
let error = '';
const refreshError = 'Không thể tải tài khoản. Hãy kiểm tra kết nối và thử lại.';
const pendingCommands = new Map<string, Promise<object | false>>();
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

function notifyOtherTabs(session = false) {
  try { localStorage.setItem(accountChangeKey, (session ? 'session:' : '') + crypto.randomUUID()); } catch { /* Cross-tab sync is optional. */ }
}

function setAccount(next: MemberAccount | null) {
  if (account?.id === next?.id && account && next && account.revision > next.revision) return;
  if (account?.id !== next?.id) {
    error = '';
    pendingCommands.clear();
  }
  account = next;
  notify();
}

// Session cookies are shared across tabs. Hide the previous account before awaiting a fresh read.
export function onMemberStorage(event: StorageEvent) {
  if (event.key !== accountChangeKey) return;
  if (event.newValue?.startsWith('session:')) {
    setAccount(null);
  }
  void refreshAccount();
}

function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

export function useMember() {
  return useSyncExternalStore(subscribe, () => account?.state ?? initialMember, () => initialMember);
}

export function useAccount() {
  return useSyncExternalStore(subscribe, () => account, () => undefined);
}

export function isCurrentAccount(id?: string) {
  return account?.id === id;
}

export function navigateMember(hash: string) {
  window.location.hash = hash;
}

export async function logoutMember() {
  try {
    const response = await fetch('/api/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error('Unable to end session');
    fetchVersion++;
    setAccount(null);
    notifyOtherTabs(true);
    navigateMember('tai-khoan');
    return true;
  } catch {
    reportMemberError('Chưa đăng xuất được. Hãy kiểm tra kết nối và thử lại.');
    return false;
  }
}

export function useMemberError() {
  return useSyncExternalStore(subscribe, () => error, () => '');
}

export function reportMemberError(message: string) {
  if (error === message) return;
  error = message;
  notify();
}

export async function refreshAccount(explicit = false) {
  const version = ++fetchVersion;
  try {
    const response = await fetch('/api/member', { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error('Invalid session response');
    const data: { account: MemberAccount | null } = await response.json();
    if (version === fetchVersion) {
      setAccount(data.account);
      if (explicit || !data.account || error === refreshError) reportMemberError('');
      if (explicit) notifyOtherTabs(true);
    }
    return data.account;
  } catch {
    if (version === fetchVersion) {
      if (account === undefined) setAccount(null);
      reportMemberError(refreshError);
    }
    return undefined;
  }
}

export function updateMember(update: (previous: MemberState) => MemberState) {
  return accountWrite('/api/member', 'PUT', previous => {
    const state = update(previous.state);
    return state === previous.state ? undefined : { state };
  }).then(Boolean);
}

function accountWrite<T extends object = object>(
  path: string, method: string, body: (previous: MemberAccount) => object | undefined, signal?: AbortSignal, quiet = false,
  onStage?: (stage: BanaStage) => void,
): Promise<T | false> {
  const owner = account?.id;
  const task = queue.then(async () => {
    if (!owner || account?.id !== owner || signal?.aborted) return false as const;
    try {
      const payload = body(account);
      if (!payload) return {} as T;
      const deadline = AbortSignal.timeout(onStage ? 35_000 : 15_000);
      const response = await fetch(path, {
        method, headers: { 'Content-Type': 'application/json', ...(onStage ? { Accept: banaStreamType } : {}) },
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        body: JSON.stringify({ ...payload, accountId: owner, revision: account.revision }),
      });
      const parsed = onStage && response.headers.get('content-type')?.includes(banaStreamType)
        ? await readBanaStream(response, onStage) : { status: response.status, result: await response.json() };
      const { status, result } = parsed;
      const ok = status >= 200 && status < 300;
      if (account?.id !== owner) return false as const;
      if (result.account && result.account.id !== owner) {
        setAccount(null);
        void refreshAccount();
        return false as const;
      }
      if (result.account) {
        const changed = result.account.revision !== account?.revision;
        setAccount(result.account as MemberAccount);
        if (changed && ok) notifyOtherTabs();
      }
      if (!ok) {
        if (status === 401) {
          fetchVersion++;
          setAccount(null);
          reportMemberError('Phiên đã kết thúc. Hãy đăng nhập lại.');
          return false as const;
        }
        if (status === 403) void refreshAccount();
        if (path === '/api/life' && result.issue) return result as T;
        if (!quiet && path !== '/api/bana') reportMemberError(result.error ?? 'Chưa lưu được thay đổi. Hãy thử lại.');
        return false as const;
      }
      if (!quiet) reportMemberError('');
      return result as T;
    } catch {
      if (account?.id === owner && !quiet && !signal?.aborted && path !== '/api/bana') reportMemberError('Chưa xác nhận được thay đổi. Hãy kiểm tra kết nối và thử lại.');
      return false as const;
    }
  });
  queue = task.then(Boolean);
  return task;
}

export function memberCommand<T extends object = object>(payload: object, expectedRevision?: number, requestId = crypto.randomUUID()) {
  const key = JSON.stringify([account?.id, payload, expectedRevision]);
  const pending = pendingCommands.get(key);
  if (pending) return pending as Promise<T | false>;
  const task = accountWrite<T>('/api/member', 'PATCH', () => ({ ...payload, expectedRevision, requestId })).finally(() => {
    if (pendingCommands.get(key) === task) pendingCommands.delete(key);
  });
  pendingCommands.set(key, task);
  return task;
}

export function lifeCommand(action: LifeAction, requestId = crypto.randomUUID(), quiet = false) {
  return accountWrite<{ plan?: TimeLifePlan; planKey?: string; workout?: WorkoutPreview; issue?: string; account?: MemberAccount; duplicate?: boolean; pendingReview?: boolean }>(
    '/api/life', 'POST', () => ({ action, requestId }), undefined, quiet).then(result => result || undefined);
}

export async function deleteMemberAccount(password: string) {
  const response = await fetch('/api/session', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete-account', password }),
  });
  if (!response.ok) return (await response.json()).error as string;
  fetchVersion++;
  setAccount(null);
  notifyOtherTabs(true);
}

export function sendMemberChat<T extends object>(payload: object, signal: AbortSignal, onStage: (stage: BanaStage) => void) {
  return accountWrite<T>('/api/bana', 'POST', () => payload, signal, false, onStage);
}

function subscribeDate(callback: () => void) {
  const timer = window.setInterval(callback, 30_000);
  window.addEventListener('focus', callback);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener('focus', callback);
  };
}

export function useToday(timeZone?: string) {
  return useSyncExternalStore(subscribeDate, () => localDay(timeZone), () => '');
}

export function useLocalMinute(timeZone?: string) {
  return useSyncExternalStore(subscribeDate, () => localMinute(timeZone), () => 0);
}

export function useOnline() {
  return useSyncExternalStore(callback => {
    window.addEventListener('online', callback);
    window.addEventListener('offline', callback);
    return () => {
      window.removeEventListener('online', callback);
      window.removeEventListener('offline', callback);
    };
  }, () => navigator.onLine, () => true);
}
