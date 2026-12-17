import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { programModes, lockScopes, supervised, type ProgramSnapshot } from '../../../../../lib/coach';
import { lifeTimeZone } from '../../../../../lib/life-data';
import { localDay, localMinute, mondayOf } from '../../../../../lib/plan';
import { addLock, adminSavePlans, decideProposal, draftProgram, removeLock, restoreProgramVersion, setMode } from '../../../../../lib/program-governance';
import { profileFields, type ProfileFields } from '../../../../../lib/member-support';
import { canAccessMember, type Admin } from '../../../../../lib/server/admin-auth';
import { adminError, adminHeaders, guardAdmin } from '../../../../../lib/server/admin-http';
import { adminWrite, deleteMember, loadMember, markDeletion, memberDetail as detail, memberSharing, readVersion, sendInvitation, sendPasswordReset, setAccess, type MemberRecord } from '../../../../../lib/server/admin-service';
import { logEvent, type LogEntry, type VersionEntry } from '../../../../../lib/server/audit';
import { dateSchema, plan as planSchema } from '../../../../../lib/server/member-schema';
import { readJson, withAccountStorage } from '../../../../../lib/server/http';
import type { MemberState } from '../../../../../lib/member-data';
import { protectFutureMovement } from '../../../../../lib/server/life-service';

export const runtime = 'nodejs';
const revision = { expectedRevision: z.number().int().nonnegative() };
const reason = z.string().trim().min(3).max(300);
const days = z.record(dateSchema, planSchema).refine(value => Object.keys(value).length > 0 && Object.keys(value).length <= 14);
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('profile.request'), ...revision, reason, fields: z.strictObject({
    name: z.string().trim().min(1).max(40).optional(), goal: z.string().trim().max(220).optional(),
    occupation: z.string().trim().max(220).optional(), movementLimits: z.string().trim().max(220).optional(),
    heightCm: z.number().min(100).max(250).optional(), weightKg: z.number().min(25).max(350).multipleOf(0.1).optional(),
  }) }),
  z.object({ action: z.literal('support.note'), ...revision, text: z.string().trim().min(3).max(800) }),
  z.object({ action: z.literal('guidance'), ...revision, instructions: z.string().trim().max(600),
    guidance: z.enum(['normal', 'lighter', 'rest']).optional(),
  }),
  z.object({ action: z.literal('status'), status: z.enum(['active', 'locked']) }),
  z.object({ action: z.literal('invite') }),
  z.object({ action: z.literal('reset') }),
  z.object({ action: z.literal('deletion'), requested: z.boolean() }),
  z.object({ action: z.literal('delete'), confirmEmail: z.string().max(254) }),
  z.object({ action: z.literal('mode'), ...revision, mode: z.enum(programModes) }),
  z.object({ action: z.literal('lock.add'), ...revision, scope: z.enum(lockScopes), day: dateSchema, activityId: z.string().max(80).optional(),
    category: z.enum(['movement', 'nutrition', 'wellbeing', 'recovery']).optional(), until: z.number().int().positive().optional(), reason }),
  z.object({ action: z.literal('lock.remove'), ...revision, id: z.uuid() }),
  z.object({ action: z.literal('program.save'), ...revision, days, reason }),
  z.object({ action: z.literal('bana.regenerate'), ...revision, week: dateSchema }),
  z.object({ action: z.literal('proposal.decide'), ...revision, id: z.uuid(), approve: z.boolean(), days: days.optional(), reason: reason.optional() }),
  z.object({ action: z.literal('version.restore'), ...revision, versionId: z.uuid(), reason }),
]);

type Action = z.infer<typeof schema>;
type Change = { state: MemberState; logs: Omit<LogEntry, 'memberId'>[]; version?: VersionEntry; warnings?: string[] };

function admin(entry: { event: string; summary: string; outcome?: LogEntry['outcome'] }): Omit<LogEntry, 'memberId'> {
  return { actor: 'admin', source: 'ADMIN', outcome: entry.outcome ?? 'ok', event: entry.event, summary: entry.summary };
}

async function stateChange(actor: Admin, record: MemberRecord, action: Exclude<Action, { action: 'status' | 'invite' | 'reset' | 'deletion' | 'delete' }>):
  Promise<Change | { issue: string; details?: string[]; status?: number }> {
  const now = Date.now();
  const today = localDay(lifeTimeZone(record.state.life), new Date(now));
  const state = record.state;
  if (record.status === 'locked') return { issue: 'Tài khoản đã tạm khóa. Hãy mở khóa trước khi chỉnh chương trình.', status: 403 };
  if (!state.support?.shareCare) return { issue: 'Thành viên chưa bật chia sẻ dữ liệu chăm sóc.', status: 403 };
  switch (action.action) {
    case 'profile.request': {
      const before = profileFields(state);
      const fields = Object.fromEntries(Object.entries(action.fields).filter(([key, value]) => (before[key as keyof ProfileFields] ?? '') !== value)) as ProfileFields;
      if (!Object.keys(fields).length) return { issue: 'Chưa có thay đổi để đề xuất.' };
      if (fields.goal !== undefined && !state.profile) return { issue: 'Thành viên cần hoàn thành thiết lập trước khi cập nhật mục tiêu.' };
      const profileChange = { id: crypto.randomUUID(), at: now, reason: action.reason, fields,
        before: Object.fromEntries(Object.entries(before).filter(([key]) => key in fields)) };
      return { state: { ...state, support: { ...state.support, profileChange } },
        logs: [admin({ event: 'member.profile.request', summary: 'Gửi đề xuất cập nhật hồ sơ để thành viên xác nhận.' })] };
    }
    case 'support.note': {
      const note = { id: crypto.randomUUID(), at: now, text: action.text };
      return { state: { ...state, support: { ...state.support, notes: [note, ...(state.support.notes ?? [])] } },
        logs: [admin({ event: 'member.support.note', summary: 'Gửi hướng dẫn chăm sóc cho thành viên.' })] };
    }
    case 'guidance': {
      const guidance = action.guidance === undefined ? state.coach?.guidance : action.guidance === 'normal' ? undefined : action.guidance;
      let next: MemberState = { ...state, coach: { ...supervised(state, now).coach!, instructions: action.instructions || undefined, guidance, updatedAt: now } };
      if (guidance === 'rest') {
        next = protectFutureMovement(next, { today, minute: localMinute(lifeTimeZone(state.life), new Date(now)), at: now });
      }
      return { state: next, logs: [admin({ event: 'program.guidance', summary: 'Cập nhật chỉ dẫn chăm sóc cho BANA.' })] };
    }
    case 'mode':
      return { state: setMode(state, action.mode, now), logs: [admin({ event: 'program.mode', summary: `Chuyển chế độ vận hành sang ${action.mode}.` })] };
    case 'lock.add': {
      const result = addLock(state, action, actor.email, now);
      if ('issue' in result) return result;
      return { state: result.state, logs: [admin({ event: 'program.lock', summary: `Khóa ${action.scope} ${result.lock.day}${action.until ? ` đến ${new Date(action.until).toISOString()}` : ''}.` })] };
    }
    case 'lock.remove': {
      const next = removeLock(state, action.id, now);
      if (!next) return { issue: 'Khóa không còn tồn tại.', status: 404 };
      return { state: next, logs: [admin({ event: 'program.unlock', summary: 'Mở khóa thủ công.' })] };
    }
    case 'program.save': {
      const result = adminSavePlans(state, action.days, today, now, actor.email);
      if ('issue' in result) return result;
      return { state: result.state, warnings: result.warnings,
        version: { actor: actor.email, source: 'ADMIN', reason: action.reason, before: result.before, after: result.after },
        logs: [admin({ event: 'program.edit', summary: `Điều chỉnh chương trình trong ${Object.keys(action.days).length} ngày.` })] };
    }
    case 'bana.regenerate': {
      const drafted = draftProgram(state, action.week, today, now, 'admin');
      if ('issue' in drafted) {
        await logEvent({ memberId: record.id, actor: 'BANA', source: 'BANA', event: 'program.draft', outcome: drafted.error ? 'error' : 'rejected', summary: drafted.issue });
        return { issue: drafted.issue };
      }
      return { state: drafted.state, logs: [{ actor: 'BANA', source: 'BANA', event: 'program.draft', outcome: 'pending',
        summary: `Tuần ${mondayOf(action.week)} · ${Object.keys(drafted.proposal.days).length} ngày chờ duyệt · ${drafted.proposal.issues.length} lưu ý.` }] };
    }
    case 'proposal.decide': {
      const result = decideProposal(state, action.id, action.approve, actor.email, today, now, action.days);
      if ('issue' in result) return result;
      const edited = Boolean(action.days);
      return { state: result.state,
        version: action.approve ? { actor: actor.email, source: edited ? 'ADMIN' : 'BANA', before: result.before, after: result.after,
          reason: action.reason ?? `Duyệt đề xuất BANA${edited ? ' sau khi chỉnh sửa' : ''}.` } : undefined,
        logs: [admin({ event: 'program.review', outcome: action.approve ? 'ok' : 'rejected',
          summary: action.approve ? `Phê duyệt đề xuất BANA${edited ? ' đã chỉnh sửa' : ''}.` : 'Từ chối đề xuất BANA.' })] };
    }
    case 'version.restore': {
      const version = await readVersion(record.id, action.versionId);
      if (!version) return { issue: 'Không tìm thấy phiên bản.', status: 404 };
      const snapshot = version.before as ProgramSnapshot;
      const restored = restoreProgramVersion(state, snapshot, today, now, actor.email);
      if ('issue' in restored) return restored;
      return { state: restored.state, warnings: restored.warnings,
        version: { actor: actor.email, source: 'ADMIN', reason: `Khôi phục phiên bản ${version.revision}: ${action.reason}`, before: restored.before, after: restored.after },
        logs: [admin({ event: 'program.restore', summary: `Khôi phục chương trình về trước phiên bản ${version.revision}.` })] };
    }
  }
}

const GETHandler = async (request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const actor = await guardAdmin(request, { member: id });
  if (actor instanceof NextResponse) return actor;
  if (request.nextUrl.searchParams.get('sharing') === '1') {
    const sharing = await memberSharing(id);
    return sharing ? NextResponse.json({ ...sharing, adminId: actor.id }, { headers: adminHeaders }) : adminError('Không tìm thấy thành viên.', 404);
  }
  const record = await loadMember(id);
  if (!record) return adminError('Không tìm thấy thành viên.', 404);
  await logEvent({ memberId: id, actor: actor.email, source: 'ADMIN', event: 'access.member', outcome: 'info', summary: 'Đọc hồ sơ thành viên.' });
  return NextResponse.json(await detail(record), { headers: adminHeaders });
};

const PATCHHandler = async (request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return adminError('Không tìm thấy thành viên.', 404);
  const actor = await guardAdmin(request, { member: id });
  if (actor instanceof NextResponse) return actor;
  const body = await readJson(request, 400_000);
  const input = schema.safeParse(body.value);
  if (body.tooLarge || !input.success) return adminError('Dữ liệu chưa hợp lệ. Kiểm tra giờ, thời lượng và các trường bắt buộc.', 400);
  const action = input.data;
  const record = await loadMember(id);
  if (!record) return adminError('Không tìm thấy thành viên.', 404);
  switch (action.action) {
    case 'status':
      if (!await setAccess(actor, id, action.status)) return adminError('Không tìm thấy thành viên.', 404);
      return NextResponse.json(await detail((await loadMember(id))!), { headers: adminHeaders });
    case 'invite': {
      if (record.status !== 'invited') return adminError('Tài khoản đã được kích hoạt.', 409);
      const sent = await sendInvitation(record.email);
      await logEvent({ memberId: id, actor: actor.email, source: 'ADMIN', event: 'member.invite', outcome: 'ok', summary: 'Gửi lại lời mời kích hoạt.' });
      return NextResponse.json({ ...(await detail(record)), invitation: sent }, { headers: adminHeaders });
    }
    case 'reset': {
      if (actor.role !== 'owner') return adminError('Chỉ Super admin được tạo liên kết đặt lại mật khẩu.', 403);
      if (record.status === 'locked') return adminError('Hãy kích hoạt lại tài khoản trước.', 409);
      const reset = await sendPasswordReset(record.email);
      if (!reset) return adminError('Không tạo được liên kết đặt lại mật khẩu.', 409);
      await logEvent({ memberId: id, actor: actor.email, source: 'ADMIN', event: 'member.reset', outcome: 'ok',
        summary: reset.delivered ? 'Gửi liên kết đặt lại mật khẩu tới email thành viên.' : 'Tạo liên kết đặt lại mật khẩu dùng một lần để giao trực tiếp.' });
      return NextResponse.json({ ...(await detail(record)), reset }, { headers: adminHeaders });
    }
    case 'deletion':
      if (!await markDeletion(actor, id, action.requested)) return adminError('Không tìm thấy thành viên.', 404);
      return NextResponse.json(await detail((await loadMember(id))!), { headers: adminHeaders });
    case 'delete':
      if (actor.role !== 'owner') return adminError('Chỉ quản trị viên chính được xóa tài khoản.', 403);
      if (!record.deletionRequestedAt) return adminError('Cần ghi nhận yêu cầu xóa trước khi xóa vĩnh viễn.', 409);
      if (action.confirmEmail.toLowerCase() !== record.email) return adminError('Nhập đúng email của thành viên để xác nhận.', 422);
      if (!await deleteMember(actor, record)) return adminError('Yêu cầu xóa hoặc thông tin tài khoản đã thay đổi. Hãy tải lại hồ sơ.', 409);
      return NextResponse.json({ deleted: true }, { headers: adminHeaders });
  }
  // Optimistic concurrency: an admin edit never overwrites a newer change by the member or BANA.
  if (action.expectedRevision !== record.revision) {
    return adminError('Dữ liệu vừa được thành viên hoặc BANA cập nhật. Hãy xem bản mới nhất rồi thử lại.', 409, await detail(record));
  }
  const change = await stateChange(actor, record, action);
  if ('issue' in change) return adminError(change.issue, change.status ?? 422, { details: change.details });
  if (!await adminWrite(actor, record, record.revision, change.state, { logs: change.logs, version: change.version })) {
    if (!await canAccessMember(actor, id)) return adminError('Không tìm thấy thành viên.', 404);
    const latest = await loadMember(id);
    if (!latest) return adminError('Không tìm thấy thành viên.', 404);
    return adminError('Dữ liệu vừa được cập nhật ở nơi khác. Hãy xem bản mới nhất rồi thử lại.', 409, await detail(latest));
  }
  return NextResponse.json({ ...(await detail((await loadMember(id))!)), warnings: change.warnings ?? [] }, { headers: adminHeaders });
};

export const GET = withAccountStorage(GETHandler);
export const PATCH = withAccountStorage(PATCHHandler);
