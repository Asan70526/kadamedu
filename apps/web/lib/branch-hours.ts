/** Branch hours from 2GIS (Қадам English): Mon–Fri 09:00–18:00, Sat–Sun closed. */
export const BRANCH_TIMEZONE = 'Asia/Almaty';
export const BRANCH_OPEN_HOUR = 9;
export const BRANCH_CLOSE_HOUR = 18;

export type BranchOpenStatus = {
  isOpen: boolean;
  /** Minutes from midnight in Asia/Almaty */
  minutesNow: number;
  /** 1=Mon … 7=Sun (ISO weekday) */
  weekday: number;
  opensAt: string;
  closesAt: string;
};

function partsInAlmaty(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: BRANCH_TIMEZONE,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  const weekdayMap: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  const weekday = weekdayMap[parts.weekday ?? ''] ?? 1;
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  return { weekday, minutesNow: hour * 60 + minute };
}

export function getBranchOpenStatus(date = new Date()): BranchOpenStatus {
  const { weekday, minutesNow } = partsInAlmaty(date);
  const openAt = BRANCH_OPEN_HOUR * 60;
  const closeAt = BRANCH_CLOSE_HOUR * 60;
  const isWeekday = weekday >= 1 && weekday <= 5;
  const isOpen = isWeekday && minutesNow >= openAt && minutesNow < closeAt;

  return {
    isOpen,
    minutesNow,
    weekday,
    opensAt: `${String(BRANCH_OPEN_HOUR).padStart(2, '0')}:00`,
    closesAt: `${String(BRANCH_CLOSE_HOUR).padStart(2, '0')}:00`,
  };
}
