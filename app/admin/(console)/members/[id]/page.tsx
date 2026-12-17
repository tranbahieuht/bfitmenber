import { notFound } from 'next/navigation';
import { MemberConsole } from '../../../../../components/admin/member-console';
import { lifeTimeZone } from '../../../../../lib/life-data';
import { localDay } from '../../../../../lib/plan';
import { canAccessMember, listAdmins, memberAssignments } from '../../../../../lib/server/admin-auth';
import { requireAdmin } from '../../../../../lib/server/admin-page';
import { loadMember, memberDetail } from '../../../../../lib/server/admin-service';
import { logEvent, readLogs } from '../../../../../lib/server/audit';

export const dynamic = 'force-dynamic';

export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  // Authorisation is checked before any member data is read; unknown and unassigned look the same.
  if (!/^[0-9a-f-]{36}$/.test(id) || !await canAccessMember(admin, id)) notFound();
  const record = await loadMember(id);
  if (!record) notFound();
  await logEvent({ memberId: id, actor: admin.email, source: 'ADMIN', event: 'access.member', outcome: 'info', summary: 'Mở hồ sơ thành viên.' });
  // Sequential reads keep the request within one pooled connection on small serverless pools.
  const initial = await memberDetail(record);
  const logs = await readLogs({ memberId: id, limit: 100 });
  const coaches = admin.role === 'owner' ? (await listAdmins()).filter(item => item.role === 'coach') : [];
  const assigned = admin.role === 'owner' ? await memberAssignments(id) : [];
  return <MemberConsole key={id} admin={admin} initial={initial}
    initialLogs={logs} today={localDay(lifeTimeZone(initial.member.state.life))} coaches={coaches.map(item => ({ id: item.id, email: item.email, status: item.status }))}
    assigned={assigned} />;
}
