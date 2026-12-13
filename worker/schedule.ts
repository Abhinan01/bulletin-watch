// Cron also services mail every ten minutes. Only checks of government sites use
// the bulletin calendar. Eastern dates track the agencies through DST changes.
const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric'
});

export function sourceInterval(time:number): 10 | 30 | null {
  const parts=eastern.formatToParts(time);
  const value=(part:string)=>Number(parts.find(p=>p.type===part)!.value);
  const year=value('year'),month=value('month'),day=value('day');
  const weekday=new Date(Date.UTC(year,month-1,day)).getUTCDay();
  if(weekday===0 || weekday===6) return null;
  const last=new Date(Date.UTC(year,month,0)).getUTCDate();
  return day<=10 || last-day<5 ? 30 : 10;
}

export function sourceDue(scheduledTime:number, now=Date.now()) {
  const interval=sourceInterval(scheduledTime);
  return interval!==null && new Date(scheduledTime).getUTCMinutes()%interval===0 && sourceInterval(now)!==null;
}
