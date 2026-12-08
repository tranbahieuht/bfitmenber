'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { initialMember, type MemberAccount, type MemberState } from './member-data';
import { localDay, localMinute } from './plan';
import type { LifeAction } from './server/life-schema';
import type { TimeLifePlan } from './timelife';
import { banaStreamType, readBanaStream, type BanaStage } from './bana-stream';
import type { WorkoutPreview } from './life-data';

const empty = JSON.stringify(initialMember);
const key = 'bfit-member:v1';
export const accountChangeKey = 'bfit-account-change:v1';
let fallback = empty;
let useFallback = false;
let account: MemberAccount | null | undefined;
let accountSnapshot = empty;
let fetchVersion = 0;
let queue = Promise.resolve(true);
let error = '';
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

function notifyOtherTabs() {
  try { localStorage.setItem(accountChangeKey, crypto.randomUUID()); } catch { /* Cross-tab sync is optional. */ }
}

function setAccount(next: MemberAccount | null) {
  if (account?.id === next?.id && account && next && account.revision > next.revision) return;
  account = next;
  accountSnapshot = next ? JSON.stringify(next.state) : empty;
  notify();
}

function read() {
  if (account) return accountSnapshot;
  try { return useFallback ? fallback : localStorage.getItem(key) ?? empty; } catch { return fallback; }
}

function parse(snapshot: string): MemberState {
  try { return { ...initialMember, ...JSON.parse(snapshot) }; } catch { return initialMember; }
}

function subscribe(callback: () => void) {
  listeners.add(callback);
  function onStorage(event: StorageEvent) {
    if (event.key === key || event.key === null) callback();
  }
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(callback);
    window.removeEventListener('storage', onStorage);
  };
}

export function useMember() {
  const snapshot = useSyncExternalStore(subscribe, read, () => empty);
  return useMemo(() => parse(snapshot), [snapshot]);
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
    const response = await fetch('/api/member', { cache: 'no-store' });
    if (!response.ok) throw new Error('Invalid session response');
    const data: { account: MemberAccount | null } = await response.json();
    if (version === fetchVersion) {
      setAccount(data.account);
      if (explicit) reportMemberError('');
    }
    return data.account;
  } catch {
    if (version === fetchVersion && account === undefined) setAccount(null);
    if (explicit) reportMemberError('Không thể tải tài khoản. Hãy kiểm tra kết nối và thử lại.');
    return undefined;
  }
}

export function updateMember(update: (previous: MemberState) => MemberState) {
  if (account) {
    return accountWrite('/api/member', 'PUT', previous => {
      const state = update(previous.state);
      return state === previous.state ? undefined : { state };
    }).then(Boolean);
  }
  if (account === undefined) {
    reportMemberError('Đang kiểm tra phiên. Hãy thử lại sau khi tải xong.');
    return Promise.resolve(false);
  }
  const previous = parse(read());
  const next = update(previous);
  if (next === previous) return Promise.resolve(true);
  fallback = JSON.stringify(next);
  try { localStorage.setItem(key, fallback); } catch { useFallback = true; }
  reportMemberError('');
  notify();
  return Promise.resolve(true);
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
      const response = await fetch(path, {
        method, headers: { 'Content-Type': 'application/json', ...(onStage ? { Accept: banaStreamType } : {}) }, signal,
        body: JSON.stringify({ ...payload, accountId: owner, revision: account.revision }),
      });
      const parsed = onStage && response.headers.get('content-type')?.includes(banaStreamType)
        ? await readBanaStream(response, onStage) : { status: response.status, result: await response.json() };
      const { status, result } = parsed;
      const ok = status >= 200 && status < 300;
      if (account?.id !== owner) return false as const;
      if (result.account) {
        const changed = result.account.revision !== account?.revision;
        setAccount(result.account as MemberAccount);
        if (changed && ok) notifyOtherTabs();
      }
      if (!ok) {
        if (status === 401) setAccount(null);
        if (path === '/api/life' && result.issue) return result as T;
        if (!quiet && path !== '/api/bana') reportMemberError(result.error ?? 'Chưa lưu được thay đổi. Hãy thử lại.');
        return false as const;
      }
      if (!quiet) reportMemberError('');
      return result as T;
    } catch {
      if (!quiet && !signal?.aborted && path !== '/api/bana') reportMemberError('Chưa lưu được thay đổi. Kiểm tra kết nối và thử lại.');
      return false as const;
    }
  });
  queue = task.then(Boolean);
  return task;
}

export function memberCommand<T extends object = object>(payload: object, expectedRevision?: number, requestId = crypto.randomUUID()) {
  return accountWrite<T>('/api/member', 'PATCH', () => ({ ...payload, expectedRevision, requestId }));
}

export function lifeCommand(action: LifeAction, requestId = crypto.randomUUID(), quiet = false) {
  return accountWrite<{ plan?: TimeLifePlan; planKey?: string; workout?: WorkoutPreview; issue?: string; account?: MemberAccount; duplicate?: boolean }>(
    '/api/life', 'POST', () => ({ action, requestId }), undefined, quiet).then(result => result || undefined);
}

export async function deleteMemberAccount(password: string) {
  const response = await fetch('/api/session', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete-account', password }),
  });
  if (!response.ok) return (await response.json()).error as string;
  setAccount(null);
  notifyOtherTabs();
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
