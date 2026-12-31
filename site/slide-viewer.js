'use strict';

(() => {
 const make=(tag,attrs={})=>Object.assign(document.createElement(tag),attrs);
 const dialog=make('dialog',{className:'slide-viewer'});
 dialog.setAttribute('aria-label','תצוגת תמונה במסך מלא');
 const stage=make('div',{className:'slide-stage'});
 const img=make('img',{draggable:false});
 const notice=make('p',{className:'slide-status',role:'status'});
 const bar=make('div',{className:'slide-controls'});
 bar.setAttribute('aria-label','בקרי הגדלה');
 bar.setAttribute('role','group');
 const percent=make('output',{className:'slide-percent',value:'100%'});
 let z=1,x=0,y=0,w=0,h=0,sourceButton=null,session=null,gesture;
 const pointers=new Map();
 const MIN=1,MAX=6,STEP=1.4;
 const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
 function point(cx,cy){
  const r=stage.getBoundingClientRect();
  return {x:cx-r.left-r.width/2,y:cy-r.top-r.height/2};
 }
 function render(){
  const maxX=Math.max(0,(w*z-stage.clientWidth)/2),maxY=Math.max(0,(h*z-stage.clientHeight)/2);
  x=clamp(x,-maxX,maxX);y=clamp(y,-maxY,maxY);
  img.style.transform='translate3d('+x+'px,'+y+'px,0) scale('+z+')';
  stage.classList.toggle('slide-stage--zoomed',z>MIN);
  percent.value=Math.round(z*100)+'%';
  more.setAttribute('aria-disabled',String(z>=MAX));
  less.setAttribute('aria-disabled',String(z<=MIN));
 }
 function fit(){
  if(!dialog.open||!img.naturalWidth||!stage.clientWidth)return;
  const factor=Math.min(stage.clientWidth/img.naturalWidth,stage.clientHeight/img.naturalHeight);
  if(w&&w!==factor*img.naturalWidth){x*=factor*img.naturalWidth/w;y*=factor*img.naturalWidth/w;}
  w=factor*img.naturalWidth;h=factor*img.naturalHeight;
  img.style.width=w+'px';img.style.height=h+'px';
  render();rebase();
 }
 function scale(next,p={x:0,y:0}){
  const s=clamp(next,MIN,MAX),ratio=s/z;
  x=p.x-(p.x-x)*ratio;y=p.y-(p.y-y)*ratio;z=s;
  render();rebase();
 }
 function reset(){z=1;x=0;y=0;render();rebase();}
 function control(text,label,action){
  const button=make('button',{type:'button',textContent:text});
  button.setAttribute('aria-label',label);button.title=label;
  button.addEventListener('click',action);
  return button;
 }
 const more=control('+','הגדל תמונה',()=>scale(z*STEP));
 const less=control('−','הקטן תמונה',()=>scale(z/STEP));
 const initial=control('100%','אפס הגדלה',reset);
 const close=control('סגור','סגור תצוגת תמונה',()=>dialog.close());
 close.className='slide-close';
 close.autofocus=true;
 bar.append(more,less,percent,initial,close);
 stage.append(img,notice);
 dialog.append(stage,bar);document.body.append(dialog);
 function two(){
  const [a,b]=pointers.values();
  if(!a||!b)return null;
  return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
 }
 function rebase(){
  const p=two();
  gesture=p?{...p,z,panX:x,panY:y}:null;
 }
 stage.addEventListener('pointerdown',event=>{
  if(event.button!==0||pointers.size>=2)return;
  pointers.set(event.pointerId,point(event.clientX,event.clientY));
  stage.setPointerCapture(event.pointerId);
  stage.classList.add('slide-stage--dragging');
  rebase();
 });
 stage.addEventListener('pointermove',event=>{
  const old=pointers.get(event.pointerId);
  if(!old)return;
  const p=point(event.clientX,event.clientY);pointers.set(event.pointerId,p);
  const pair=two();
  if(pair&&gesture){
   z=clamp(gesture.z*pair.distance/gesture.distance,MIN,MAX);
   const k=z/gesture.z;
   x=pair.x-(gesture.x-gesture.panX)*k;y=pair.y-(gesture.y-gesture.panY)*k;
  }else if(z>MIN){x+=p.x-old.x;y+=p.y-old.y;}
  render();
 });
 function stop(event){
  if(!pointers.delete(event.pointerId))return;
  if(!pointers.size)stage.classList.remove('slide-stage--dragging');
  rebase();
 }
 for(const event of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(event,stop);
 stage.addEventListener('dblclick',event=>z>MIN?reset():scale(2,point(event.clientX,event.clientY)));
 stage.addEventListener('wheel',event=>{
  if(event.ctrlKey||stage.classList.contains('slide-stage--zoomed')){
   event.preventDefault();
   if(event.ctrlKey)scale(z*Math.exp(-event.deltaY*.012),point(event.clientX,event.clientY));
   else{x-=event.deltaX;y-=event.deltaY;render();}
  }
 },{passive:false});
 dialog.addEventListener('keydown',event=>{
  if(event.altKey||event.metaKey||event.ctrlKey)return;
  if(event.key==='+'||event.key==='=')scale(z*STEP);
  else if(event.key==='-'||event.key==='−')scale(z/STEP);
  else if(event.key==='0')reset();
  else if(z>MIN&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
   x+=event.key==='ArrowLeft'?44:event.key==='ArrowRight'?-44:0;
   y+=event.key==='ArrowUp'?44:event.key==='ArrowDown'?-44:0;
   render();
  }else return;
  event.preventDefault();
 });
 img.addEventListener('load',()=>{notice.hidden=true;fit();});
 img.addEventListener('error',()=>{if(dialog.open){notice.hidden=false;notice.textContent='התמונה לא נטענה.';}});
 if(window.ResizeObserver)new ResizeObserver(fit).observe(stage);
 else window.addEventListener('resize',fit);
 dialog.addEventListener('close',()=>{
  const last=session;session=null;
  document.documentElement.classList.remove('slide-viewer-open');
  pointers.clear();gesture=null;stage.classList.remove('slide-stage--dragging');
  img.removeAttribute('src');
  if(last?.ownsFullscreen&&document.fullscreenElement===document.documentElement)document.exitFullscreen?.().catch(()=>{});
  if(sourceButton?.isConnected)sourceButton.focus({preventScroll:true});
  sourceButton=null;
 });
 document.addEventListener('fullscreenchange',()=>{
  if(session?.ownsFullscreen&&!document.fullscreenElement&&dialog.open)dialog.close();
 });
 window.addEventListener('hashchange',()=>{if(dialog.open)dialog.close();});
 function open(slide,alt,launcher){
  if(dialog.open||!slide?.image)return;
  let frame={ownsFullscreen:false}; session=frame;
  sourceButton=launcher;
  img.alt=alt;
  w=0;h=0;img.style.width='0px';img.style.height='0px';
  reset();notice.hidden=false;notice.textContent='התמונה נטענת…';
  dialog.showModal();document.documentElement.classList.add('slide-viewer-open');
  img.src=slide.image;
  if(img.complete&&img.naturalWidth){notice.hidden=true;fit();}
  if(!document.fullscreenElement&&document.documentElement.requestFullscreen){
   document.documentElement.requestFullscreen().then(()=>{
    if(dialog.open&&session===frame)frame.ownsFullscreen=true;
    else if(!dialog.open&&!document.querySelector('.wide[open]')&&document.fullscreenElement===document.documentElement)document.exitFullscreen?.().catch(()=>{});
   }).catch(()=>{/* CSS dialog still fills the available screen. */});
  }
 }
 window.openRambamSlide=open;
})();
