import {
  Armchair, BriefcaseBusiness, CalendarDays, Dumbbell, Footprints, LaptopMinimal, Moon,
  Soup, Sunrise, UsersRound, Utensils, Waves,
} from 'lucide-react';
import type { ActivityIcon, Category } from '../lib/plan';

export const activityIcons = {
  sunrise: Sunrise, laptop: LaptopMinimal, lunch: Soup, movement: Dumbbell,
  dinner: Utensils, moon: Moon, meeting: UsersRound, event: CalendarDays, work: BriefcaseBusiness,
} satisfies Record<ActivityIcon, typeof Sunrise>;

export const categoryIcons = {
  movement: Footprints, nutrition: Utensils, recovery: Waves,
} satisfies Record<Category, typeof Armchair>;
