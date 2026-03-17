import type { ContentCategory } from '../data/types.js';

export interface DaySchedule {
  dayOfWeek: number; // 0=Sunday
  name: string;
  tweetBudget: number; // max original tweets this day
  preferredCategories: ContentCategory[];
  tone: 'data-heavy' | 'balanced' | 'philosophical';
  specialEvents: ScheduledEvent[];
}

export interface ScheduledEvent {
  hourUTC: number;
  type: 'prediction' | 'scorecard' | 'briefing' | 'weekly-briefing' | 'visual' | 'midweek-signal';
  required: boolean;
}

export const WEEKLY_CALENDAR: DaySchedule[] = [
  {
    dayOfWeek: 0, // Sunday
    name: 'Sunday',
    tweetBudget: 5,
    preferredCategories: ['routing', 'flow'],
    tone: 'balanced',
    specialEvents: [
      { hourUTC: 10, type: 'scorecard', required: true },
      { hourUTC: 16, type: 'weekly-briefing', required: true },
      { hourUTC: 18, type: 'briefing', required: true },
    ],
  },
  {
    dayOfWeek: 1, // Monday
    name: 'Monday',
    tweetBudget: 10,
    preferredCategories: ['flow', 'routing', 'message'],
    tone: 'data-heavy',
    specialEvents: [
      { hourUTC: 9, type: 'prediction', required: true },
    ],
  },
  {
    dayOfWeek: 2, // Tuesday
    name: 'Tuesday',
    tweetBudget: 8,
    preferredCategories: ['flow', 'routing'],
    tone: 'data-heavy',
    specialEvents: [
      { hourUTC: 12, type: 'visual', required: true },
    ],
  },
  {
    dayOfWeek: 3, // Wednesday
    name: 'Wednesday',
    tweetBudget: 8,
    preferredCategories: ['message', 'deployment', 'flow'],
    tone: 'balanced',
    specialEvents: [
      { hourUTC: 14, type: 'midweek-signal', required: false },
    ],
  },
  {
    dayOfWeek: 4, // Thursday
    name: 'Thursday',
    tweetBudget: 8,
    preferredCategories: ['message', 'routing'],
    tone: 'data-heavy',
    specialEvents: [
      { hourUTC: 12, type: 'visual', required: false },
    ],
  },
  {
    dayOfWeek: 5, // Friday
    name: 'Friday',
    tweetBudget: 8,
    preferredCategories: ['deployment', 'flow', 'routing'],
    tone: 'balanced',
    specialEvents: [],
  },
  {
    dayOfWeek: 6, // Saturday
    name: 'Saturday',
    tweetBudget: 5,
    preferredCategories: ['flow', 'message'],
    tone: 'philosophical',
    specialEvents: [],
  },
];

export function getTodaySchedule(): DaySchedule {
  const day = new Date().getUTCDay();
  return WEEKLY_CALENDAR[day];
}

export function isFirstOfMonth(): boolean {
  return new Date().getUTCDate() === 1;
}

export function getPreferredCategory(signals: Array<{ category: ContentCategory; priority: number }>): ContentCategory | null {
  const today = getTodaySchedule();
  const preferred = today.preferredCategories;

  // Try preferred categories first
  for (const cat of preferred) {
    const match = signals.find(s => s.category === cat);
    if (match) return match.category;
  }

  // Fall back to highest priority
  return signals[0]?.category || null;
}

export function shouldPostNow(): boolean {
  const today = getTodaySchedule();
  const hour = new Date().getUTCHours();

  // Quieter days: only post between 9-21 UTC
  if (today.tone === 'philosophical' && (hour < 9 || hour > 21)) {
    return false;
  }

  return true;
}

export function getScheduledEventsNow(): ScheduledEvent[] {
  const today = getTodaySchedule();
  const hour = new Date().getUTCHours();
  return today.specialEvents.filter(e => e.hourUTC === hour);
}

export function getTweetBudgetRemaining(tweetsPostedToday: number): number {
  const today = getTodaySchedule();
  return Math.max(0, today.tweetBudget - tweetsPostedToday);
}

export function getToneGuidance(): string {
  const today = getTodaySchedule();
  switch (today.tone) {
    case 'philosophical':
      return 'Today is a quieter day. Favor observational, almost meditative tweets. Less data-heavy, more pattern recognition and open questions. The evergreen voice.';
    case 'data-heavy':
      return 'Today is a data day. Lead with specific numbers. Protocol routing breakdowns. Chain-by-chain analysis. The numbers tell the story.';
    case 'balanced':
    default:
      return 'Balance data observations with broader pattern recognition. Mix specific numbers with what they imply.';
  }
}
