import type { MemberState } from './member-data';

export interface ProfileFields {
  name?: string;
  goal?: string;
  occupation?: string;
  movementLimits?: string;
  heightCm?: number;
  weightKg?: number;
}

export interface MemberSupport {
  shareCare?: boolean;
  consentAt?: number;
  profileChange?: { id: string; at: number; reason: string; fields: ProfileFields; before: ProfileFields };
  notes?: { id: string; at: number; text: string }[];
}

export const profileFieldLabels: Record<keyof ProfileFields, string> = {
  name: 'Họ và tên', goal: 'Mục tiêu', occupation: 'Nghề nghiệp', movementLimits: 'Hạn chế vận động',
  heightCm: 'Chiều cao (cm)', weightKg: 'Cân nặng (kg)',
};

export function profileFields(state: MemberState): ProfileFields {
  const life = state.life?.profile;
  return { name: state.name, goal: state.profile?.goal, occupation: life?.occupation, movementLimits: life?.movementLimits,
    heightCm: life?.heightCm, weightKg: life?.weightKg };
}
