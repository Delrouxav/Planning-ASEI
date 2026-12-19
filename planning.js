/* Planning ASEI V1.0 — pure planning and iCalendar processing. */
(function(g){
'use strict';
const X=g.ASEIEngine||(typeof require==='function'?require('./engine.js'):null);
const fail=m=>{throw Error(m)},pad=n=>String(n).padStart(2,'0'),clean=v=>v==null?'':String(v).replace(/\r\n?/g,'\n').trim();
const value=v=>v==null?'':v.type==='s'?v.text:v.value;
const norm=s=>X.normalize(s);
const validDate=s=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;let d=new Date(s+'T00:00:00Z');return !isNaN(d)&&d.toISOString().slice(0,10)===s&&s>='1900-01-01'&&s<='2199-12-31'};
function dateCell(v,date1904=false){
 if(!v)return null;let x=value(v);
 if(v.type==='n'&&x!==''&&Number.isFinite(+x)){let n=+x;if(n<1||n>109600||!Number.isInteger(n))return null;if(!date1904&&n===60)return null;let base=date1904?Date.UTC(1904,0,1):Date.UTC(1899,11,n<60?31:30),d=new Date(base+n*86400000).toISOString().slice(0,10);return validDate(d)?d:null}
 if(typeof x!=='string')return null;let s=x.trim(),m=s.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);if(m)s=m[3]+'-'+m[2]+'-'+m[1];else if(/^\d{4}-\d{2}-\d{2}[T ]/.test(s))s=s.slice(0,10);return validDate(s)?s:null
}
function asColumn(x){try{return X.colnum(String(x).trim().toUpperCase())}catch{fail('Colonne invalide : '+x)}}
function tabInfo(s,date1904){
 let pairs=[],best=null;
 const first=[...s.rows.keys()].sort((a,b)=>a-b).slice(0,25),isAM=x=>/^(am|matin|matinee)$/.test(norm(x)),isPM=x=>/^(pm|apres midi|apres-midi)$/.test(norm(x));
 for(let r of first){let h=s.headers(r),p=[];for(let {col,label} of h){if(!isAM(label))continue;let c=asColumn(col),next=h.find(z=>asColumn(z.col)===c+1);if(next&&isPM(next.label)){let person=clean(value(s.val(r-1,c)))||clean(value(s.val(r-1,c+1)))||'Intervenant '+col;p.push({am:col,pm:next.col,person})}}
  if(p.length&&(!best||p.length>best.pairs.length))best={row:r,pairs:p,headers:h};
 }
 if(best){pairs=best.pairs;let named=best.headers.find(x=>/^(date|jour|date du jour)$/.test(norm(x.label))),date=named?.col;
  if(!date){let max=0;for(let col=1;col<Math.min(asColumn(pairs[0].am),40);col++){let n=0;for(let r of s.rows.keys())if(r>best.row&&dateCell(s.val(r,col),date1904))n++;if(n>max){max=n;date=X.colstr(col)}}}
  if(date)return{date,start:best.row+1,pairs,detected:true}
 }
 return{date:'B',start:4,pairs:[{am:'C',pm:'D',person:'Intervenant'}],detected:false}
}
function rows(s,map,date1904){
 let dc=asColumn(map.date),ac=asColumn(map.am),pc=asColumn(map.pm),start=Number(map.start),person=clean(map.person);
 if(new Set([dc,ac,pc]).size!==3)fail('Les trois colonnes doivent être différentes.');if(!Number.isInteger(start)||start<1||start>1048576)fail('Première ligne invalide.');if(!person||person.length>150)fail('Renseigne un nom d’intervenant (150 caractères maximum).');
 let out=[],bad=0;for(let r of [...s.rows.keys()].sort((a,b)=>a-b)){if(r<start)continue;let dv=s.val(r,dc),av=s.val(r,ac),pv=s.val(r,pc),d=dateCell(dv,date1904),a=clean(value(av)),p=clean(value(pv));
  if(!d){if(a||p)bad++;continue}if(av?.type==='e'||pv?.type==='e'||dv?.type==='e')fail('Valeur Excel en erreur à la ligne '+r+'.');if(a.length>2000||p.length>2000)fail('Activité trop longue à la ligne '+r+'.');out.push({date:d,person,am:a,pm:p,row:r})
 }return{rows:out,bad};
}
function scope(records,start,end){
 if(!validDate(start)||!validDate(end)||start>end)fail('Période incorrecte.');
 let map=new Map(),dupes=0;
 for(let r of records){if(r.date<start||r.date>end)continue;let key=JSON.stringify([norm(r.person),r.date]),old=map.get(key);if(old){if(old.am!==r.am||old.pm!==r.pm)fail('Conflit entre onglets : '+r.date+' / '+r.person+'. Désélectionne l’onglet en double.');dupes++;continue}map.set(key,r)}
 return{days:[...map.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.person.localeCompare(b.person)),covered:new Set(map.keys()),dupes}
}
const defaults={amStart:'08:00',amEnd:'12:00',pmStart:'13:00',pmEnd:'17:00',merge:true};
function validateTimes(h){for(let k of ['amStart','amEnd','pmStart','pmEnd'])if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(h[k]))fail('Horaire invalide : '+k);if(!(h.amStart<h.amEnd&&h.amEnd<=h.pmStart&&h.pmStart<h.pmEnd))fail('Les horaires AM et PM doivent être ordonnés et ne pas se chevaucher.');return h}
const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function localToUTC(day,time){
 let wanted=Date.parse(day+'T'+time+':00Z'),guess=wanted;
 for(let i=0;i<5;i++){let p=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x=>[x.type,x.value]));let observed=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second),dif=wanted-observed;if(!dif){let alt=[guess-3600000,guess+3600000].some(t=>fmt.format(new Date(t))===fmt.format(new Date(guess)));if(alt)fail('Horaire ambigu lors du changement d’heure : '+day+' '+time);return new Date(guess).toISOString().replace(/[-:]|\.\d{3}/g,'')}guess+=dif}
 fail('Horaire inexistant lors du changement d’heure : '+day+' '+time)
}
function makeEvents(days,h){
 validateTimes(h);let out=[];
 for(let d of days){let key=JSON.stringify([norm(d.person),d.date]);let push=(slot,title,start,end)=>{let uid=encodeURIComponent(norm(d.person))+'-'+d.date+'-'+slot+'@planning-asei.local';out.push({uid,key,date:d.date,person:d.person,slot,title,start,end,dtstart:localToUTC(d.date,start),dtend:localToUTC(d.date,end)})};
  if(h.merge&&d.am&&d.am===d.pm)push('jour',d.am,h.amStart,h.pmEnd);else{if(d.am)push('am',d.am,h.amStart,h.amEnd);if(d.pm)push('pm',d.pm,h.pmStart,h.pmEnd)}
 }return out
}
function signature(e){return JSON.stringify([e.title,e.person,e.dtstart,e.dtend])}
function compare(events,covered,baseline){
 let curr=new Map(events.map(e=>[e.uid,e])),previous=new Map((baseline||[]).filter(e=>covered.has(e.key)).map(e=>[e.uid,e])),added=[],changed=[],removed=[],same=[];
 for(let e of events){let p=previous.get(e.uid);if(!p)added.push({...e,sequence:0});else if(signature(p)!==signature(e))changed.push({...e,sequence:(p.sequence||0)+1,before:p});else same.push({...e,sequence:p.sequence||0})}
 for(let p of previous.values())if(!curr.has(p.uid))removed.push(p);
 let next=[...(baseline||[]).filter(e=>!covered.has(e.key)),...added,...same,...changed.map(({before,...e})=>e)];
 return{added,changed,removed,same,next,all:[...added,...changed.map(({before,...e})=>e),...same].sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start)||a.person.localeCompare(b.person))}
}
const escape=s=>String(s??'').replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
function fold(s){let out=[],cur='',len=0,enc=new TextEncoder();for(let x of s){let n=enc.encode(x).length;if(len+n>75){out.push(cur);cur=' ';len=1}cur+=x;len+=n}out.push(cur);return out.join('\r\n')}
function ics(events,now=new Date()){
 let dt=now.toISOString().replace(/[-:]|\.\d{3}/g,''),lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//ASEI//Planning ASEI V1.0//FR','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-CALNAME:Planning ASEI'];
 for(let e of events){lines.push('BEGIN:VEVENT','UID:'+e.uid,'DTSTAMP:'+dt,'DTSTART:'+e.dtstart,'DTEND:'+e.dtend,'SEQUENCE:'+(e.sequence||0),'SUMMARY:'+escape(e.title),'DESCRIPTION:'+escape('Planning ASEI — '+e.person+(e.slot==='jour'?' — Journée':e.slot==='am'?' — Matin':' — Après-midi')),'CATEGORIES:'+escape(e.title),'STATUS:CONFIRMED','TRANSP:OPAQUE','END:VEVENT')}
 lines.push('END:VCALENDAR');return lines.map(fold).join('\r\n')+'\r\n'
}
const api={dateCell,validDate,tabInfo,rows,scope,defaults,validateTimes,localToUTC,makeEvents,compare,ics,fold,signature,normalize:norm};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else g.PlanningEngine=api
})(typeof globalThis!=='undefined'?globalThis:this);
