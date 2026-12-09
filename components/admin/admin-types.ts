import type { AdminMemberView } from '../../lib/server/admin-service';
import type { LogRow } from '../../lib/server/audit';

export interface VersionRow { id: string; revision: number; actor: string; source: string; reason: string; at: number }
export interface SharedPhoto { id: string; week: string; angle: 'front' | 'back'; at: number; size: number; url: string }
export interface MemberDetail { member: AdminMemberView; versions: VersionRow[]; photos: SharedPhoto[]; sharePhotos: boolean }
export type { LogRow };

// Applies a PATCH to the member and returns either the fresh detail or a readable error.
// A 409 response carries the latest member state, so the console can show it at once.
export interface PatchOutcome { detail?: MemberDetail; error?: string; details?: string[]; warnings?: string[]; conflict?: boolean; extra?: Record<string, unknown> }
export type Patch = (body: Record<string, unknown>) => Promise<PatchOutcome>;
