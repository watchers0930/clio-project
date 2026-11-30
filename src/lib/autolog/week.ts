const DAY = 86400000;
export const todayKst = (now = new Date()) => new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export function weekStart(date: string) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}
export function dateLabel(date: string) {
  return `${date.slice(5).replace('-', '/')} (${'일월화수목금토'[new Date(`${date}T00:00:00Z`).getUTCDay()]})`;
}
export function weekPeriod(start: string, dates: string[]) {
  const end = dates.reduce((a, b) => a > b ? a : b, addDays(start, 4));
  return `${start} ~ ${end}`;
}
export function documentCreatedAt(firstDate: string, now = new Date()) {
  return new Date(Math.min(now.getTime(), Date.parse(`${firstDate}T09:00:00+09:00`))).toISOString();
}
