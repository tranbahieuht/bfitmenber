'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { initialMember, type MemberAccount, type MemberState } from './member-data';
import { localDay, localMinute } from './plan';

const empty = JSON.stringify(initialMember);
const key = 'bfit-member:v1';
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
    const owner = account.id;
    queue = queue.then(async () => {
      if (account?.id !== owner) return false;
      const previous = account;
      const next = update(previous.state);
      if (next === previous.state) return true;
      try {
        const response = await fetch('/api/member', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountId: owner, state: next, revision: previous.revision }),
        });
        const result = await response.json();
        if (account?.id !== owner) return false;
        if (result.account) setAccount(result.account as MemberAccount);
        if (!response.ok) {
          if (response.status === 401) setAccount(null);
          reportMemberError(result.error ?? 'Chưa lưu được thay đổi. Hãy thử lại.');
          return false;
        }
        reportMemberError('');
        return true;
      } catch {
        reportMemberError('Chưa lưu được thay đổi. Kiểm tra kết nối và thử lại.');
        return false;
      }
    });
    return queue;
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

function subscribeDate(callback: () => void) {
  const timer = window.setInterval(callback, 30_000);
  window.addEventListener('focus', callback);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener('focus', callback);
  };
}

export function useToday() {
  return useSyncExternalStore(subscribeDate, localDay, () => '');
}

export function useLocalMinute() {
  return useSyncExternalStore(subscribeDate, localMinute, () => 0);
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
