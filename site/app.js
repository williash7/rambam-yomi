'use strict';
const root=document.getElementById('main');
const storage='rambam-yomi.study.v1';
const dateZone='Asia/Jerusalem';
const dISO=new Intl.DateTimeFormat('sv-SE',{timeZone:dateZone});
const pretty=new Intl.DateTimeFormat('he-IL',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'});
const hebrewDate=new Intl.DateTimeFormat('he-IL-u-ca-hebrew',{day:'numeric',month:'long',timeZone:'UTC'});
const today=()=>dISO.format(new Date());
const advance=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+86400000*n).toISOString().slice(0,10);
const nextLabel=d=>d===today()?'היום':d===advance(today(),1)?'מחר':d===advance(today(),-1)?'אתמול':pretty.format(new Date(d+'T12:00:00Z'));
const fmtDate=d=>pretty.format(new Date(d+'T12:00:00Z'));
const jewishDate=d=>hebrewDate.formatToParts(new Date(d+'T12:00:00Z')).map(p=>p.type==='day'?heb(Number(p.value)):p.value).join('');
const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d+'T12:00:00Z'));
function heb(n){
 let txt='';while(n>=400){txt+='ת';n-=400}
 for(const [value,char] of [[300,'ש'],[200,'ר'],[100,'ק'],[90,'צ'],[80,'פ'],[70,'ע'],[60,'ס'],[50,'נ'],[40,'מ'],[30,'ל'],[20,'כ']])if(n>=value){txt+=char;n-=value;}
 if(n===15)txt+='טו';else if(n===16)txt+='טז';else{if(n>=10){txt+='י';n-=10}txt+=(' אבגדהוזחט'[n]||'').trim();}
 return txt.length<2?txt+'׳':txt.slice(0,-1)+'״'+txt.at(-1);
}
const chabad=d=>{const [y,m,b]=d.split('-');return 'https://he.chabad.org/dailystudy/rambam.asp?rambamChapters=3&tdate='+encodeURIComponent(Number(m)+'/'+Number(b)+'/'+y)};
const path=ref=>encodeURIComponent(ref.replaceAll(' ','_'));
const sefaria=(ref,i)=>'https://www.sefaria.org/'+path(ref+(i?'.'+i:''))+'?lang=he&vhe=hebrew%7CTorat_Emet_363';
const localSources=new Map(), dynamic=new Map();let calendar={},decks={},introductions={books:{},groups:{}},epoch=0,memory={},saved=true;
try{memory=JSON.parse(localStorage.getItem(storage)||'{}')||{};}catch{saved=false}
const e=(tag,txt=null,atts={})=>{let el=document.createElement(tag);if(txt!==null)el.textContent=txt;for(const [a,b] of Object.entries(atts))el.setAttribute(a,b);return el};
const put=(parent,...nodes)=>(parent.append(...nodes.filter(x=>x!==null&&x!==undefined)),parent);
const a=(txt,href,css)=>e('a',txt,{href,...(css?{class:css}:{})});
const b=(txt,css,action)=>{const b=e('button',txt,{type:'button',class:'btn '+css});b.addEventListener('click',action);return b};
const progress=(value,max)=>e('progress',null,{value,max:max||1,'aria-label':'התקדמות יומית'});
const hash=(d,c=0,h=1)=>'#day/'+d+'/'+(c+1)+'/'+h;
const sync=window.RambamSync;
const planFor=chapters=>chapters.map(c=>({ref:c.ref,number:c.chapter,count:c.paragraphs.length}));
const loadablePlan=plan=>plan.length===3&&plan.every(c=>c.count>0);
const lessonLabel=(c,h)=>c.preliminary?(c.ref.includes('Mitzvot')?'מצווה ':'סעיף ')+heb(h):'הלכה '+heb(h);
const lessonTitle=(c,h)=>c.preliminary?c.name+' · '+lessonLabel(c,h):'פרק '+heb(c.chapter)+' · הלכה '+heb(h);
const lessonSource=(c,h)=>c.preliminary?'https://www.sefaria.org/'+path(c.sourceRefs[h-1]||c.ref)+'?lang=he&vhe=hebrew%7CWikisource_Mishneh_Torah':sefaria(c.ref,h);
function normalizePreliminary(schedule){
 for(const day of Object.values(schedule)){
  const first=day.items?.[0]?.[0];if(!first)continue;
  const base=first.replace(/\.\d+(?:[.-]\d+)*$/,'');
  const c=localSources.get(base);
  if(c?.preliminary&&day.items.every(([ref])=>ref.startsWith(base+'.')))day.items=[[base,1]];
 }
 return schedule;
}
let syncView=null;
let syncMessage='';
let catchupDays=null,catchupDate=null,catchupBusy=false;
const catchupLabel=n=>n===1?'הלכה אחת עם שקופית נותרה להשלמה':n+' הלכות עם שקופיות נותרו להשלמה';
const hasSlides=ref=>Object.keys(decks[ref]||{}).some(h=>getSlide({ref},Number(h)));
function missingLessons(days){
 const list=[];
 for(const {d,chapters} of days)for(const [ci,c] of chapters.entries())
  for(let h=1;h<=c.paragraphs.length;h++)if(getSlide(c,h)&&!checked(d,c,h))list.push({d,ci,h});
 return list;
}
async function showCatchup(token){
 updateHeading('catchup');
 syncView=null;
 if(!catchupDays||catchupDate!==today()){
  const loading=e('p','בודק את ההתקדמות…',{role:'status'});
  root.replaceChildren(hero('המעקב שלי','לימוד כל ההשלמות','רק הלכות שיש להן שקופית, לפי סדר התאריכים…'),loading);
  const dates=Object.keys(calendar).filter(d=>d<=today()&&calendar[d].items.some(([ref])=>hasSlides(ref))).sort();
  const days=[];
  try{
   for(let i=0;i<dates.length;i+=8){
    const batch=await Promise.all(dates.slice(i,i+8).map(async d=>{
     const chapters=await Promise.all(calendar[d].items.map(([r,n])=>chapter(r,n)));
     const plan=planFor(chapters);
     if(!loadablePlan(plan)&&!chapters.every(c=>c.preliminary&&c.paragraphs.length))throw Error('טעינת נוסח ההלכות לתאריך '+fmtDate(d)+' לא הושלמה.');
     if(sync.connected()&&loadablePlan(plan)){
      const shared=await sync.get(d);
      if(shared){if(!sync.samePlan(shared.plan,plan))throw Error('חלוקת הפרקים שונה בין האפליקציות.');applyShared(d,shared,plan);}
     }
     return {d,chapters};
    }));
    if(token!==epoch)return;
    days.push(...batch);loading.textContent='נבדקו '+days.length+' מתוך '+dates.length+' ימי לימוד';
   }
  }catch(err){
   if(token!==epoch)return;
   closeWide();root.replaceChildren(hero('המעקב שלי','לימוד כל ההשלמות','לא ניתן לבדוק את כל ההלכות עם השקופיות כרגע.'),e('p',err.message,{class:'warning',role:'status'}),b('נסה שוב','primary',route),a('למעקב שלי','#progress','btn'));return;
  }
  catchupDays=days;catchupDate=today();
 }
 const queue=missingLessons(catchupDays);
 if(!queue.length){
  closeWide();root.replaceChildren(hero('המעקב שלי','כל ההשלמות נלמדו!','כל ההלכות שיש להן שקופית עד היום סומנו כנלמדו.'),a('ללימוד היומי','#today','btn primary'),a('למעקב שלי','#progress','btn'));return;
 }
 const {d,ci,h}=queue[0];
 await showDay(d,ci,h,token,true);
}
async function catchupNext(d,c,h,refresh){
 if(catchupBusy)return;
 const token=epoch;catchupBusy=true;
 try{
  if(!checked(d,c,h))await (sync.connected()&&!c.preliminary?commitLinked(d,c,h,true):commit(d,c,h));
  if(token!==epoch)return;
  if(!checked(d,c,h)){refresh();return;}
  await route();
 }finally{catchupBusy=false;}
}

function prefixFor(day,plan){
 let done=0;
 for(const chapter of plan){
  const marked=new Set(baseLog(day,chapter.ref).items);
  for(let i=1;i<=chapter.count;i++){
   if(!marked.has(i))return done;
   done++;
  }
 }
 return done;
}
function applyShared(day,shared,plan){
 let remaining=shared.done;
 memory[day] ||= {};
 for(const chapter of plan){
  const size=Math.min(remaining,chapter.count);
  memory[day][chapter.ref]={total:chapter.count,items:Array.from({length:size},(_,i)=>i+1)};
  for(const h of extraLog(day,chapter.ref))if(h<=size)setExtra(day,chapter.ref,h,false);
  remaining-=size;
 }
 try{localStorage.setItem(storage,JSON.stringify(memory));}catch{saved=false}
}
function syncPanel(day,plan){
 const panel=e('div',null,{class:'line'});
 const label=e('span',null,{class:'muted source',role:'status'});
 const linkButton=b('חיבור לאפליקציית הלימוד','',async()=>{
  const url=sync.link(sync.studySite);
  try{
   if(loadablePlan(plan)){
    const shared=await sync.save(day,plan,prefixFor(day,plan),'seed');
    if(shared&&sync.samePlan(shared.plan,plan))applyShared(day,shared,plan);
   }
   location.href=url;
  }catch(err){label.textContent=err.message;}
 });
 if(sync.connected())linkButton.textContent='פתיחת אפליקציית הלימוד וחיבור אליה';
 return put(panel,linkButton,label);
}
function noteStorage(){
 if(!saved)return e('p','הדפדפן אינו מאפשר שמירה קבועה. הסימונים יישמרו רק עד סגירת הדף.',{class:'warning',role:'status'});
 return e('p','ההתקדמות נשמרת בדפדפן ובמכשיר הזה, לא מסתנכרנת אוטומטית.',{class:'muted source'});
}
const extraKey=()=>{try{return 'rambam-catchup-gaps-v1:'+localStorage.getItem('rambam-linked-profile-v1')}catch{return 'rambam-catchup-gaps-v1'}};
let extras={},extrasProfile='';
function extraLog(d,ref){
 if(!sync.connected())return [];
 const key=extraKey();
 if(extrasProfile!==key){extrasProfile=key;try{extras=JSON.parse(localStorage.getItem(key)||'{}')||{}}catch{extras={}}}
 return extras[d]?.[ref]||[];
}
function setExtra(d,ref,h,mark){
 const items=new Set(extraLog(d,ref));if(mark)items.add(h);else items.delete(h);
 (extras[d]||={})[ref]=[...items].sort((a,b)=>a-b);
 try{localStorage.setItem(extraKey(),JSON.stringify(extras));}catch{saved=false}
}
function baseLog(d,ref){return memory[d]?.[ref]||{total:0,items:[]};}
function readLog(d,ref){
 const base=baseLog(d,ref);return {total:base.total,items:[...new Set([...base.items,...extraLog(d,ref)])].sort((a,b)=>a-b)};
}
function tallyDay(d){
 const info=calendar[d];if(!info)return {done:0,full:false,parts:0,count:0};
 let done=0,count=0;
 for(const [ref] of info.items){const r=readLog(d,ref);count+=r.items.length;if(r.total>0&&r.items.length===r.total)done++;}
 return {done,full:info.items.length>0&&done===info.items.length,parts:info.items.length,count};
}
function checked(d,c,i){return readLog(d,c.ref).items.includes(i);}
async function commitLinked(day,chapter,halacha,catchup=false){
 const view=syncView;
 if(!view||view.day!==day||!loadablePlan(view.plan)||view.saving)return;
 const index=view.plan.findIndex(item=>item.ref===chapter.ref);
 if(index<0)return;
 const done=prefixFor(day,view.plan);
 const target=view.plan.slice(0,index).reduce((sum,item)=>sum+item.count,0)+halacha;
 const undo=target<=done;
 syncMessage='';
 if(!catchup&&target>done&&extraLog(day,chapter.ref).includes(halacha)){setExtra(day,chapter.ref,halacha,false);return;}
 if(target>done+1){
  if(extraLog(day,chapter.ref).includes(halacha)){if(!catchup)setExtra(day,chapter.ref,halacha,false);return;}
  if(catchup){setExtra(day,chapter.ref,halacha,true);return;}
  syncMessage='השלם תחילה את ההלכה הקודמת לפי הסדר.';return;
 }
 if(undo&&target<done&&!confirm('לבטל את הסימון מהלכה זו ועד סוף הרצף שנלמד היום?')) return;
 view.saving=true;
 try{
  let next=target;
  if(!undo){
   let pos=0;
   for(const ch of view.plan)for(let h=1;h<=ch.count;h++){
    pos++;
    if(pos===next+1&&extraLog(day,ch.ref).includes(h))next=pos;
   }
  }
  const shared=await sync.save(day,view.plan,undo?target-1:next,undo?'reset':'advance');
  if(shared)applyShared(day,shared,view.plan);
 }catch(err){syncMessage=err.message;}
 finally{view.saving=false;}
}
function commit(d,c,i,whole=false){
 if(sync.connected()&&!c.preliminary)return commitLinked(d,c,i);
 const current=readLog(d,c.ref);const set=new Set(current.items);const n=c.paragraphs.length;
 if(whole){if(set.size===n)set.clear();else for(let k=1;k<=n;k++)set.add(k);}
 else if(set.has(i))set.delete(i);else set.add(i);
 if(!memory[d])memory[d]={};
 memory[d][c.ref]={total:n,items:[...set].filter(j=>Number.isInteger(j)&&j>=1&&j<=n).sort((a,b)=>a-b)};
 try{localStorage.setItem(storage,JSON.stringify(memory));}catch{saved=false}
}
function hero(label,title,description){return put(e('section',null,{class:'hero'}),e('p',label,{class:'label'}),e('h1',title),e('p',description));}
function navDates(d){
 const x=e('nav',null,{class:'dates','aria-label':'בחירת יום הלימוד'}),inp=e('input',null,{type:'date',value:d,class:'datebox','aria-label':'בחר תאריך'});
 inp.addEventListener('change',()=>{if(validDate(inp.value))location.hash=hash(inp.value);});
 for(const [label,date] of [['היום',today()],['מחר',advance(today(),1)],['הקודם',advance(d,-1)],['הבא',advance(d,1)]]){
  const same=(label==='היום'||label==='מחר')&&d===date, l=a(label,hash(date),'btn'+(same?' selected':''));if(same)l.setAttribute('aria-current','date');put(x,l);
 }return put(x,inp);
}
async function json(url){const r=await fetch(url,{signal:AbortSignal.timeout(14000)});if(!r.ok)throw Error(r.status);return r.json();}
function plain(html){
 return String(html).replace(/<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi,(whole,k)=>{
 const m={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
 if(k[0]==='#'){const cp=/^#x/i.test(k)?parseInt(k.slice(2),16):parseInt(k.slice(1),10);return cp>0&&cp<=0x10ffff?String.fromCodePoint(cp):whole;}
 return m[k.toLowerCase()]||whole;
 }).trim();
}
async function chapter(ref,number){
 if(localSources.has(ref))return localSources.get(ref);
 if(!dynamic.has(ref))dynamic.set(ref,(async()=>{
  try{
   const data=await json('https://www.sefaria.org/api/texts/'+path(ref)+'?vhe=Torat%20Emet%20363&commentary=0');
   if(data.heVersionTitle!=='Torat Emet 363'||data.heLicense!=='CC-BY-NC'||!Array.isArray(data.he)||!data.he.length||!data.he.every(s=>typeof s==='string'&&s.trim()))throw new Error('missing edition');
   return {ref,chapter:number,name:(data.heTitle||data.heIndexTitle||ref.split('.').at(0)).replace(/^משנה תורה,\s*הלכות\s*/,''),paragraphs:data.he.map(plain),url:sefaria(ref)};
  }catch{dynamic.delete(ref);return {ref,chapter:number,name:'פרק',paragraphs:[],url:sefaria(ref)};}
 })());
 return dynamic.get(ref);
}
function updateHeading(active){
 document.querySelectorAll('header nav a').forEach(el=>{if(el.hash==='#'+active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');});
}
const validSlide=s=>s?.image&&/^slides\/[a-z0-9/_-]+\.(webp|png|jpe?g)$/.test(s.image);
const getSlide=(c,h)=>{const s=decks[c.ref]?.[String(h)];return validSlide(s)?s:null;};
const imageParts=s=>Array.isArray(s?.parts)&&s.parts.length&&s.parts.every(validSlide)?s.parts:[s];
function inlineOpening(item,kind){
 const label='הקדמת '+item.title;
 const parts=item.text.split(/\n\n+/);
 // The group title is part of the source; use it as the visible heading, once.
 const heading=kind==='group'&&parts[0].startsWith('הלכות ')?parts.shift():label;
 const origin=item.sourceKind==='book'?item.bookUrl:item.url;
 return put(e('section',null,{class:'intro-section intro-'+kind,'aria-label':label}),
  e('h2',heading,{class:'intro-heading'}),
  ...parts.filter(Boolean).map(part=>e('p',part,{class:'intro-text text'})),
  ...(item.slides||[]).filter(validSlide).map((slide,i)=>put(e('figure',null,{class:'intro-illustration'}),...slideViewerEntries(e('img',null,{src:slide.image,alt:slide.alt,class:'slide-img',loading:'lazy',decoding:'async'}),slide),e('figcaption','שקופית הקדמה '+(i+1),{class:'source muted'}))),
  put(e('p',null,{class:'source intro-source'}),'לשון הרמב״ם · ויקיטקסט: ',a('למקור',origin),' · ',a('CC BY-SA 4.0','https://creativecommons.org/licenses/by-sa/4.0/deed.he')));
}
function readingIntros(c,h,catchup=false){
 // An opening is part of the reading only at the actual chapter 1, halacha 1.
 // Catch-up still navigates only to illustrated halachot.
 if(c.chapter!==1||h!==1||(catchup&&!getSlide(c,h)))return null;
 const ref=c.ref.replace(/\.\d+$/,'');
 const group=introductions.groups[ref];if(!group)return null;
 const book=introductions.books[group.book];
 return put(e('div',null,{class:'intro-in-sequence','aria-label':'פתיחת הלימוד'}),
  book?.firstRef===ref?inlineOpening(book,'book'):null,
  inlineOpening(group,'group'));
}
function slideWarning(slide,id){
 return put(e('aside',null,{class:'slide-warning',id,'aria-label':'הערת דיוק לאיור'}),e('strong','שימו לב לאיור: '),e('span',slide.warning));
}
function slideViewerEntries(img,slide,warningId){
 const label='תמונה בלבד במסך מלא';
 const open=ev=>window.openRambamSlide(slide,img.alt,ev.currentTarget);
 const pictureButton=put(e('button',null,{type:'button',class:'slide-image-entry','aria-label':'פתיחת התמונה במסך מלא','aria-haspopup':'dialog'}),img);
 const launch=b(label,'slide-viewer-launch',open);
 launch.setAttribute('aria-haspopup','dialog');
 if(warningId){
  pictureButton.setAttribute('aria-describedby',warningId);
  launch.setAttribute('aria-describedby',warningId);
 }
 pictureButton.addEventListener('click',open);
 return [pictureButton,launch];
}
function slideCard(c,h){
 const heading=e('h2','שקופית וביאור',{tabindex:'-1'});
 const x=put(e('aside',null,{class:'panel visual-panel','aria-label':'שקופית והסבר'}),heading);
 const s=getSlide(c,h);
 if(s){
  if(s.warning)put(x,slideWarning(s,'card-slide-warning'));
  const parts=imageParts(s);
  for(const [index,part] of parts.entries()){
   const img=e('img',null,{src:part.image,alt:part.alt||'שקופית מקורית להלכה '+heb(h),class:'slide-img',decoding:'async',loading:index?'lazy':'eager'});
   if(parts.length>1)put(x,e('p','שקופית '+(index+1)+' מתוך '+parts.length+' · עמוד '+part.page+' במצגת',{class:'part-label source muted'}));
   put(x,...slideViewerEntries(img,part,s.warning?'card-slide-warning':null));
  }
  if(s.description)put(x,e('h3','מה רואים'),e('p',s.description));
  if(s.explanation)put(x,e('h3','איך זה מסביר את ההלכה'),e('p',s.explanation));else put(x,e('p','ביאור השקופית טרם נוסף.',{class:'muted'}));
  if(s.page&&parts.length===1)put(x,e('small','שקופית '+s.page+' במצגת המקורית',{class:'muted'}));
 }else{
  put(x,put(e('div',null,{class:'placeholder'}),e('strong','השקופית טרם נקלטה'),e('div','כשהמצגת תיכנס לאפליקציה, כאן יוצגו האיור המקורי והסבר קצר שמחבר אותו ללשון ההלכה.')));
 }
 return x;
}
const session=e('dialog',null,{class:'wide','aria-labelledby':'wide-title'});
document.body.append(session);
let wideModel, wideLauncher, orientationLocked=false, enteredNative=false;
function closeWide(){
 if(session.open)session.close();
}
session.addEventListener('close',()=>{
 document.documentElement.classList.remove('wide-open');
 if(orientationLocked){try{screen.orientation.unlock()}catch{}orientationLocked=false;}
 if(enteredNative&&document.fullscreenElement===document.documentElement) document.exitFullscreen().catch(()=>{});
 enteredNative=false;
 if(wideLauncher?.isConnected)wideLauncher.focus();
 else document.getElementById('wide-launch')?.focus();
});
document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&orientationLocked){try{screen.orientation.unlock()}catch{}orientationLocked=false;}});
function viewWide(){
 if(!wideModel||session.open)return;
 wideLauncher=document.activeElement; drawWide();session.showModal();
 document.documentElement.classList.add('wide-open');
 if(!document.fullscreenElement&&document.documentElement.requestFullscreen){
  document.documentElement.requestFullscreen().then(async()=>{
   if(!session.open){if(document.fullscreenElement===document.documentElement)document.exitFullscreen().catch(()=>{});return;}
   enteredNative=true;
   if(session.open&&matchMedia('(pointer:coarse)').matches&&screen.orientation?.lock){
    try{await screen.orientation.lock('landscape');if(session.open&&document.fullscreenElement===document.documentElement)orientationLocked=true;else screen.orientation.unlock();}catch{}
   }
  }).catch(()=>{});
 }
}
function drawWide(){
 const {d,chs,ci,h,c,refresh,catchup}=wideModel, slide=getSlide(c,h);
 const close=b('יציאה ממסך מלא','wide-close',closeWide);close.setAttribute('autofocus','');
 const title=e('h2',(catchup?'השלמות · '+catchupLabel(missingLessons(catchupDays).length)+' · '+fmtDate(d)+' · ':'')+lessonTitle(c,h),{id:'wide-title'});
 const prev=h>1?hash(d,ci,h-1):ci>0&&chs[ci-1].paragraphs.length?hash(d,ci-1,chs[ci-1].paragraphs.length):null;
 const next=h<c.paragraphs.length?hash(d,ci,h+1):ci<chs.length-1?hash(d,ci+1,1):null;
 const go=(txt,u)=>{const el=b(txt,'',()=>{if(u)location.hash=u});el.disabled=!u;return el};
 const nextButton=b(catchup?'למדתי · להשלמה הבאה':next&&c.paragraphs[h-1]?'למדתי · הבאה':'הבאה','',()=>{
  if(catchup)return catchupNext(d,c,h,refresh);
  if(!next)return;
  if(c.paragraphs[h-1]&&!checked(d,c,h)){commit(d,c,h);refresh();}
  location.hash=next;
 });
 nextButton.disabled=!catchup&&!next;
 const toolbar=put(e('div',null,{class:'wide-bar'}),title,put(e('nav',null,{class:'wide-nav','aria-label':'ניווט במסך מלא'}),catchup?null:go('הקודמת',prev),nextButton,close));
 const picture=e('figure',null,{class:'wide-picture','aria-label':'שקופית'});
 if(slide){
  const parts=imageParts(slide);
  picture.classList.add('wide-picture--interactive');
  if(slide.warning){picture.classList.add('wide-picture--warn');put(picture,slideWarning(slide,'wide-slide-warning'));}
  if(parts.length>1){
   picture.classList.add('wide-picture--multipart');
   let i=0;
   const slot=e('div',null,{class:'wide-part-image'});
   const caption=e('span',null,{class:'wide-part-count','aria-live':'polite'});
   const prevPart=b('הקודמת','wide-part-button',()=>{if(i>0){i--;renderPart();}});
   const nextPart=b('הבאה','wide-part-button',()=>{if(i<parts.length-1){i++;renderPart();}});
   function renderPart(){
    const part=parts[i],img=e('img',null,{src:part.image,alt:part.alt||'שקופית מקורית להלכה '+heb(h),draggable:'false'});
    slot.replaceChildren(...slideViewerEntries(img,part,slide.warning?'wide-slide-warning':null));
    caption.textContent='שקופית '+(i+1)+' מתוך '+parts.length;
    prevPart.disabled=i===0;nextPart.disabled=i===parts.length-1;
   }
   put(picture,put(e('nav',null,{class:'wide-part-nav','aria-label':'מעבר בין שקופיות של אותה הלכה'}),prevPart,caption,nextPart),slot);
   renderPart();
  }else{
   const img=e('img',null,{src:slide.image,alt:slide.alt||'שקופית מקורית להלכה '+heb(h),draggable:'false'});
   put(picture,...slideViewerEntries(img,slide,slide.warning?'wide-slide-warning':null));
  }
 }else put(picture,e('p','השקופית טרם נקלטה'));
 const prose=e('article',null,{class:'wide-prose',tabindex:'0','aria-label':'טור הקריאה הנגלל'});
 put(prose,readingIntros(c,h,catchup));
 if(c.paragraphs[h-1])put(prose,e('h3','לשון הרמב״ם · '+lessonLabel(c,h)),e('p',c.paragraphs[h-1],{class:'text'}));
 else put(prose,e('p','הנוסח לא נטען כרגע.'),a('למקור בספריא',c.url));
 if(slide?.description)put(prose,e('h3','מה רואים'),e('p',slide.description));
 if(slide?.explanation)put(prose,e('h3','איך זה מסביר את ההלכה'),e('p',slide.explanation));
 if(c.paragraphs.length){
  const mark=b('','primary',async()=>{if(catchup)return catchupNext(d,c,h,refresh);await commit(d,c,h);refresh();setMark()});
  const setMark=()=>{const is=checked(d,c,h);mark.textContent=catchup?'למדתי · להשלמה הבאה':is?'נלמדה · ביטול סימון':c.preliminary?'סמן סעיף כנלמד':'סמן הלכה כנלמדה';if(!catchup)mark.setAttribute('aria-pressed',String(is));};
  setMark();put(prose,mark,put(e('p',null,{class:'source'}),a('למקור בספריא',lessonSource(c,h))));
 }
 session.replaceChildren(toolbar,e('p','סובב את הטלפון כדי לקרוא לצד השקופית.',{class:'wide-rotate'}),put(e('div',null,{class:'wide-grid'}),picture,prose));
 if(session.open)title.setAttribute('tabindex','-1'),title.focus({preventScroll:true});
}
function navAfter(d,chs,ci,h){
 const nav=e('nav',null,{class:'pager','aria-label':'מעבר בין הלכות'});
 const c=chs[ci],prev=h>1?hash(d,ci,h-1):ci>0&&chs[ci-1].paragraphs.length?hash(d,ci-1,chs[ci-1].paragraphs.length):null;
 const next=h<c.paragraphs.length?hash(d,ci,h+1):ci<chs.length-1?hash(d,ci+1,1):null;
 return put(nav,prev?a(c.preliminary?'הסעיף הקודם':'הלכה קודמת',prev,'btn'):e('span',''),next?a(c.preliminary?'הסעיף הבא':'הלכה הבאה',next,'btn primary'):e('span',''));
}
async function showDay(d,ci,h,token,catchup=false){
 updateHeading(catchup?'catchup':'today'); const info=calendar[d];
 const first=hero(jewishDate(d)+' · '+fmtDate(d),nextLabel(d)=== 'היום'?'הלימוד של היום':nextLabel(d)==='מחר'?'הלימוד של מחר':nextLabel(d)==='אתמול'?'הלימוד של אתמול':'לימוד לפי תאריך','מסלול שלושה פרקים · קריאה לפי הלכות');
 first.classList.add('day-hero');
 root.replaceChildren(first,catchup?put(e('div',null,{class:'line'}),a('יציאה מהשלמות','#progress','btn'),e('strong',catchupLabel(missingLessons(catchupDays).length),{role:'status'})):navDates(d));
 if(catchup)first.querySelector('h1').textContent='השלמות עם שקופיות';
 if(!info?.items.length){
  closeWide();
  put(root,put(e('div',null,{class:'panel'}),e('h2','הלימוד לתאריך הזה'),e('p',info?'לתאריך זה לא נמצאה חלוקה לפרקים במקור הלוח. ניתן לפתוח את השיעור הרשמי.':'התאריך אינו כלול בלוח הזמין באפליקציה.'),a('לשיעור הרשמי באתר חב״ד',chabad(d),'btn')));
  return;
 }
 const busy=e('p','טוען נוסח מלא…',{role:'status'});put(root,busy);
 const preliminary=info.items.length===1&&localSources.get(info.items[0][0])?.preliminary;
 const remote=sync.connected()&&!preliminary?sync.get(d).catch(err=>({error:err})):null;
 const chapters=await Promise.all(info.items.map(([r,n])=>chapter(r,n)));
 if(epoch!==token)return;
 const plan=planFor(chapters);
 syncView={day:d,plan,saving:false};
 syncMessage='';
 if(sync.connected()&&loadablePlan(plan)){
  try{
   const received=await remote;
   if(received?.error)throw received.error;
   const shared=received || await sync.save(d,plan,prefixFor(d,plan),'seed');
   if(shared&&sync.samePlan(shared.plan,plan))applyShared(d,shared,plan);
   else if(shared)syncMessage='חלוקת הפרקים שונה בין האפליקציות.';
  }catch(err){syncMessage=err.message;}
  if(epoch!==token)return;
  if(ci<0){
   const next=sync.position({plan,done:prefixFor(d,plan)});
   if(next){ci=next.index-1;h=next.halacha;}
  }
 }
 if(catchup&&syncMessage){closeWide();put(root,e('p',syncMessage,{class:'warning'}),b('נסה שוב','primary',route));busy.remove();return;}
 if(preliminary&&ci<0){ci=0;h=chapters[0].paragraphs.findIndex((_,i)=>!checked(d,chapters[0],i+1))+1||1;}
 if(catchup&&checked(d,chapters[ci],h)){await route();return;}
 busy.remove(); ci=Math.min(chapters.length-1,Math.max(0,ci));
 const c=chapters[ci];h=Math.min(c.paragraphs.length||1,Math.max(1,h));
 const title=preliminary?c.name:chapters.every(x=>x.name===c.name)?'הלכות '+c.name+' · פרקים '+heb(chapters[0].chapter)+'–'+heb(chapters.at(-1).chapter):chapters.map(x=>x.name+' '+heb(x.chapter)).join(' · ');
 first.lastElementChild.textContent=title;
 const summary=e('div',null,{class:'summarybar','aria-live':'polite'});put(root,summary);
 const chapNav=e('nav',null,{class:'chapters','aria-label':'פרקי הלימוד'});
 const chapButtons=chapters.map((x,n)=>a(x.preliminary?x.name:'פרק '+heb(x.chapter),hash(d,n),'btn'+(ci===n?' selected':'')));
 chapButtons[ci].setAttribute('aria-current','page');if(!catchup&&!preliminary)put(root,put(chapNav,...chapButtons));
 const choose=e('select',null,{class:'halacha-picker','aria-label':preliminary?'בחירת סעיף':'בחירת הלכה'});
 const halOptions=c.paragraphs.map((_,j)=>e('option',null,{value:j+1}));
 if(halOptions.length){put(choose,...halOptions);choose.value=String(h);choose.addEventListener('change',()=>{location.hash=hash(d,ci,Number(choose.value));});}
 else {put(choose,e('option','אין הלכות זמינות'));choose.disabled=true;}
 const titleH=e('h2',lessonTitle(c,h));
 const visual=preliminary&&!getSlide(c,h)?null:slideCard(c,h);
 const jump=getSlide(c,h)?b('לאיור ולביאור','visual-jump',()=>{
  visual.querySelector('h2').focus({preventScroll:true});
  visual.scrollIntoView({block:'start',behavior:'instant'});
 }):null;
 const text=put(e('article',null,{class:'panel text-panel'}),
  readingIntros(c,h,catchup),
  put(e('div',null,{class:'reading-head'}),put(e('div',null),e('span','לשון הרמב״ם',{class:'reading-label'}),titleH),jump));
 const saveH=b('', 'primary',async()=>{if(catchup)return catchupNext(d,c,h,refresh);await commit(d,c,h);refresh()});
 const saveC=b('', '',()=>{commit(d,c,h,true);refresh()});
 const syncLine=e('div',null,{class:'line'});
 if(c.paragraphs.length){
  put(text,e('p',c.paragraphs[h-1],{class:'text'}),put(e('div',null,{class:'line'}),saveH,catchup||sync.connected()&&!preliminary?null:saveC),put(e('p',null,{class:'source'}),a('לנוסח בספריא',lessonSource(c,h)),' · ',a('לחלוקה היומית באתר חב״ד',chabad(d))));
 }else{
  put(text,e('p','הנוסח לא נטען כרגע. אפשר ללמוד מהקישור למקור ולחזור כשהטקסט זמין.'),a('לפרק המלא בספריא',c.url,'btn'));
 }
 const launch=b('מסך מלא לרוחב','wide-launch',viewWide);launch.id='wide-launch';
 put(root,catchup||preliminary?null:syncPanel(d,plan),syncLine,put(e('div',null,{class:'study-tools'}),catchup?null:choose,launch),put(e('div',null,{class:'study',...(preliminary&&!visual?{style:'grid-template-columns:1fr'}:{})}),text,visual),catchup?put(e('nav',null,{class:'pager'}),b('למדתי · להשלמה הבאה','primary',()=>catchupNext(d,c,h,refresh))):navAfter(d,chapters,ci,h),sync.connected()&&!preliminary?null:noteStorage(),
 put(e('p',null,{class:'source muted'}),'לוח: ',a('Hebcal · שלושה פרקים','https://www.hebcal.com/learning/rambam3'),preliminary?'. נוסח: ויקיטקסט דרך ספריא (Wikisource Mishneh Torah), ':'. נוסח: תורת אמת 363 דרך ספריא, ',preliminary?a('רישיון CC BY-SA','https://creativecommons.org/licenses/by-sa/4.0/'):a('רישיון CC BY-NC','https://creativecommons.org/licenses/by-nc/4.0/'),'. תגיות תצוגה הוסרו.'));
 function refresh(){
  if(sync.connected()&&!preliminary){
   const done=prefixFor(d,plan);
   const next=sync.position({plan,done});
   const button=next?a('המשך ללמוד · פרק '+heb(next.chapter)+', הלכה '+heb(next.halacha),hash(d,next.index-1,next.halacha),'btn primary'):null;
   syncLine.replaceChildren(...[catchup?null:button,syncMessage?e('span',syncMessage,{class:'warning',role:'status'}):e('span','סנכרון רמב״ם מחובר',{class:'muted source'})].filter(Boolean));
   const current=plan.slice(0,ci).reduce((sum,item)=>sum+item.count,0)+h;
   saveH.disabled=!loadablePlan(plan)||(!catchup&&current>done+1&&!extraLog(d,c.ref).includes(h));
   if(catchup)put(syncLine,e('span','הלכה עם שקופית אחרי פער ברצף נשמרת במכשיר זה עד השלמת הרצף.',{class:'muted source'}));
  }
  const t=tallyDay(d),total=chapters.reduce((a,x)=>a+x.paragraphs.length,0);
  summary.replaceChildren(put(e('div',null,{class:'summary-labels'}),e('strong',t.count+(total?' מתוך '+total:'')+(preliminary?' סעיפים נלמדו':' הלכות נלמדו')),e('span',preliminary?'קריאת ההקדמה':t.done+' מתוך '+t.parts+' פרקים')),progress(t.count,total));
  chapButtons.forEach((r,n)=>{const done=readLog(d,chapters[n].ref);r.classList.toggle('done',done.total>0&&done.items.length===done.total);});
  halOptions.forEach((r,n)=>{r.textContent=lessonLabel(c,n+1)+(checked(d,c,n+1)?' · נלמדה':'');});
  saveH.textContent=catchup?'למדתי · להשלמה הבאה':checked(d,c,h)?'נלמדה · ביטול סימון':c.preliminary?'סמן סעיף כנלמד':'סמן הלכה כנלמדה';
  if(!catchup)saveH.setAttribute('aria-pressed',String(checked(d,c,h)));
  const complete=c.paragraphs.length>0&&readLog(d,c.ref).items.length===c.paragraphs.length;
  saveC.textContent=complete?'בטל סימון '+(preliminary?'הלימוד':'הפרק'):'סמן את כל '+(preliminary?'הלימוד':'הפרק');saveC.setAttribute('aria-pressed',String(complete));
 }
 refresh();
 syncView.refresh=refresh;
 wideModel={d,chs:chapters,ci,h,c,refresh,catchup};if(session.open)drawWide();
}
function showProgress(){
 closeWide();
 updateHeading('progress');const t=today(), prev=advance(t,-1);
 const days=Object.keys(calendar).filter(d=>d<=t&&calendar[d].items.length>0);
 const recent=days.filter(d=>d>=advance(t,-6));let streak=0;
 for(let d=tallyDay(t).full?t:prev;tallyDay(d).full;d=advance(d,-1))streak++;
 const done=days.filter(d=>tallyDay(d).full).length;
 const metrics=e('div',null,{class:'metrics'});
 for(const [n,title] of [[streak,'ימי רצף מלאים'],[recent.filter(d=>tallyDay(d).full).length+' / '+recent.length,'ימים שהושלמו בשבוע'],[done,'ימי לימוד שהושלמו']])put(metrics,put(e('div',null,{class:'metric'}),e('strong',String(n)),e('span',title)));
 const table=e('ul',null,{class:'history'});let filter=e('select',null,{'aria-label':'טווח להשלמות'});
 put(filter,e('option','14 הימים האחרונים',{value:'14'}),e('option','30 הימים האחרונים',{value:'30'}),e('option','כל התאריכים בלוח',{value:'all'}));
 const only=e('input',null,{type:'checkbox',id:'only'});only.checked=true;
 function rows(){
  table.replaceChildren();
  const opts=days.filter(d=>d<t&&(filter.value==='all'||d>=advance(t,-Number(filter.value)))&&(!only.checked||!tallyDay(d).full)).reverse();
  if(!opts.length)put(table,e('li','אין ימים להצגה בטווח הזה.'));
  for(const d of opts){const k=tallyDay(d);put(table,put(e('li',null),e('strong',fmtDate(d)),e('span',k.done+' מתוך '+k.parts+' פרקים'+(k.count?' · '+k.count+' הלכות':''),{class:'muted'}),a(k.full?'פתח יום':'להשלמה',hash(d),'btn')));}
 }
 filter.addEventListener('change',rows);only.addEventListener('change',rows);rows();
 root.replaceChildren(hero('המעקב שלי','רצף והשלמות','יום נחשב מושלם כשכל סעיפי הלימוד היומי סומנו. אפשר להשלים ימים גם בדיעבד.'),metrics,put(e('section',null,{class:'panel'}),e('h2','ימי לימוד קודמים'),a('לימוד כל ההשלמות עם שקופיות','#catchup','btn primary'),put(e('div',null,{class:'line'}),filter,put(e('label',null,{for:'only'}),only,' הצג ימים להשלמה בלבד')),table),noteStorage());
}
async function route(){
 const token=++epoch; const [p,d,n,j]=location.hash.slice(1).split('/');
 if(p!=='catchup')catchupDays=null;
 if(p==='catchup')await showCatchup(token);else if(p==='progress')showProgress();else await showDay(p==='day'&&validDate(d)?d:today(),n?(parseInt(n)||1)-1:-1,parseInt(j)||1,token);
 if(token===epoch)window.scrollTo({top:0,behavior:'instant'});
}
async function start(){
 try{
  sync.followPairLink();
  const [body,schedule,slides,intros]=await Promise.all([json('data/text.json'),json('data/calendar.json'),json('data/slides.json'),json('data/intros.json').catch(()=>null)]);
  calendar=schedule;decks=slides;if(intros?.books&&intros?.groups)introductions=intros;
  for(const c of Object.values(body.chapters))localSources.set(c.ref,c);
  normalizePreliminary(calendar);
  window.addEventListener('hashchange',route);route();
  const pull=()=>{
   if(document.visibilityState!=='visible'||!sync.connected()||!syncView||!loadablePlan(syncView.plan))return;
   const view=syncView;
   void sync.get(view.day).then(shared=>{
    if(!shared||syncView!==view||!sync.samePlan(shared.plan,view.plan))return;
    if(prefixFor(view.day,view.plan)!==shared.done){
     applyShared(view.day,shared,view.plan);
     if(location.hash==='#catchup'){void route();return;}
     view.refresh?.();
     if(session.open)drawWide();
    }
   }).catch(()=>{});
  };
  document.addEventListener('visibilitychange',pull);
  setInterval(pull,15000);
 }catch{root.replaceChildren(put(e('div',null,{class:'panel'}),e('h1','הלימוד לא נטען'),a('פתח את שיעור היום באתר חב״ד',chabad(today()),'btn')));}
}
start();
