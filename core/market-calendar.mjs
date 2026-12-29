import {DAY,validDate} from './series.mjs';

// Calendar expectations are diagnostic hints, never proof that a source has
// published. Early closes remain observation days. Extraordinary closures and
// future changes still require checking the actual source release calendar.
// Reviewed 2026-12-29 against the primary sources below.
export const CALENDAR_SOURCES={
  treasury:'https://www.sifma.org/resources/general/holiday-schedule',
  federalReserve:'https://www.federalreserve.gov/aboutthefed/k8.htm',
  h15:'https://www.federalreserve.gov/releases/h15/'
};
const dayKey=t=>new Date(t).toISOString().slice(0,10);
const shift=(date,n)=>dayKey(Date.parse(date)+n*DAY);
const nthWeekday=(year,month,weekday,n)=>{
  const first=Date.UTC(year,month-1,1),offset=(weekday-new Date(first).getUTCDay()+7)%7;
  return dayKey(first+(offset+(n-1)*7)*DAY);
};
const lastMonday=(year,month)=>{
  const last=Date.UTC(year,month,0);
  return dayKey(last-((new Date(last).getUTCDay()+6)%7)*DAY);
};
const observed=(date,saturdayObserved=true)=>{
  const weekday=new Date(date).getUTCDay();
  return weekday===0?shift(date,1):weekday===6&&saturdayObserved?shift(date,-1):date;
};
function easterSunday(year){
  const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4;
  const f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30;
  const i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451);
  const month=Math.floor((h+l-7*m+114)/31),day=(h+l-7*m+114)%31+1;
  return dayKey(Date.UTC(year,month-1,day));
}
const federalHolidays=(year,{board=false}={})=>new Set([
  // The bond market can trade on Dec 31 when New Year's Day is Saturday;
  // the Board of Governors observes that holiday on the preceding Friday.
  observed(`${year}-01-01`,board),
  nthWeekday(year,1,1,3),nthWeekday(year,2,1,3),lastMonday(year,5),
  ...(year>=2021?[observed(`${year}-06-19`)]:[]),
  observed(`${year}-07-04`),nthWeekday(year,9,1,1),nthWeekday(year,10,1,2),
  observed(`${year}-11-11`,board),nthWeekday(year,11,4,4),observed(`${year}-12-25`)
]);
const holidaySets=new Map();
function holidays(year,board){
  const key=`${year}:${board}`;
  if(!holidaySets.has(key)){
    const set=new Set();
    for(const y of [year-1,year,year+1])for(const date of federalHolidays(y,{board}))set.add(date);
    // Good Friday 2026 is a U.S. early-close session, not a full holiday:
    // https://www.sifma.org/news/press-releases/sifma-fixed-income-market-close-recommendations-in-the-u-s-the-u-k-and-japan-for-good-friday-easter-monday-holidays-2026
    if(!board&&year!==2026)set.add(shift(easterSunday(year),-2));
    holidaySets.set(key,set);
  }
  return holidaySets.get(key);
}
export function isUSTreasuryBusinessDay(date){
  if(!validDate(date))return false;
  const weekday=new Date(date).getUTCDay();
  return weekday!==0&&weekday!==6&&!holidays(Number(date.slice(0,4)),false).has(date);
}
export function isFederalReserveReleaseDay(date){
  if(!validDate(date))return false;
  const weekday=new Date(date).getUTCDay();
  return weekday!==0&&weekday!==6&&!holidays(Number(date.slice(0,4)),true).has(date);
}
function previousDay(date,test,include=true){
  let candidate=include?date:shift(date,-1);
  for(let i=0;i<15;i++,candidate=shift(candidate,-1))if(test(candidate))return candidate;
  return null;
}
export function expectedTreasuryDate(now,{source='treasury'}={}){
  const time=now instanceof Date?now:new Date(now);
  if(!Number.isFinite(time.getTime()))return null;
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{
    timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'
  }).formatToParts(time).map(p=>[p.type,p.value]));
  const date=`${parts.year}-${parts.month}-${parts.day}`;
  // A conservative 17:00 New York check window, not a publication guarantee.
  // FRED fallback receives one trading-session allowance for H.15 reporting.
  const releaseDay=previousDay(date,source==='fred'?isFederalReserveReleaseDay:isUSTreasuryBusinessDay,Number(parts.hour)>=17);
  return source==='fred'&&releaseDay?previousDay(releaseDay,isUSTreasuryBusinessDay,false):releaseDay;
}
