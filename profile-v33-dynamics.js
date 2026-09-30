(function(){
'use strict';
/* XLARP v1.29 Render Performance Core */

const PREFIX='aeternal_profile_v33:';
const MOODS=['none','rain','snow','fog','stars'];
const FONTS=['default','outfit','jakarta','system','serif','mono'];
const FONT_LABELS={default:'Inter',outfit:'Outfit',jakarta:'Jakarta',system:'System',serif:'Serif',mono:'Mono'};

function key(login){return String(login||'').trim().toLowerCase().replace(/^@+/,'')}
function currentUser(){return typeof getFreshActiveUser==='function'?getFreshActiveUser():typeof getActiveSession==='function'?getActiveSession():null}
function displayUser(){
  const me=currentUser(); if(!me)return null;
  const vh=(typeof viewingUserHandle!=='undefined'?viewingUserHandle:null);
  if(vh&&key(vh)!==key(me.login)&&typeof findUserByLogin==='function')return findUserByLogin(vh)||me;
  return me;
}
function read(login){const k=key(login);if(!k)return {};try{const x=JSON.parse(localStorage.getItem(PREFIX+k)||'{}');return x&&typeof x==='object'?x:{}}catch(e){return {}}}
function write(login,obj){const k=key(login);if(!k)return;try{localStorage.setItem(PREFIX+k,JSON.stringify(obj||{}))}catch(e){if(typeof showCustomMessage==='function')showCustomMessage('Не удалось сохранить динамику профиля.',true)}}
function checked(id){const e=document.getElementById(id);return !!(e&&e.checked)}
function val(id,d=''){const e=document.getElementById(id);return e?e.value:d}
function setChecked(id,v){const e=document.getElementById(id);if(e)e.checked=!!v}
function setVal(id,v){const e=document.getElementById(id);if(e)e.value=v==null?'':v}
function normalize(raw){
  const x=raw&&typeof raw==='object'?raw:{};
  return {
    motion:!!x.motion,
    mood:MOODS.includes(String(x.mood||''))?String(x.mood):'none',
    font:FONTS.includes(String(x.font||''))?String(x.font):'default',
    avatarHover:x.avatarHover!==false
  };
}
function configFor(u){return normalize(u&&u.login?read(u.login):null)}
function editorConfig(){return normalize({motion:checked('v33Motion'),mood:val('v33Mood','none'),font:val('v33Font','default'),avatarHover:checked('v33AvatarHover')})}
function accent(u){
  try{if(typeof getAvatarFrameConfig==='function'){const c=getAvatarFrameConfig(u,u&&u.avatarFrameStyle);return [c.start||'#ffffff',c.end||'#b8b8c2']}}catch(e){}
  return ['#ffffff','#b8b8c2'];
}

function setActive(prefix,values,active){values.forEach(k=>{const e=document.getElementById(prefix+k);if(e)e.classList.toggle('active',k===active)})}
window.setV33Mood=function(mood){mood=MOODS.includes(mood)?mood:'none';setVal('v33Mood',mood);setActive('v33Mood_',MOODS,mood);if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs()};
window.setV33Font=function(font){font=FONTS.includes(font)?font:'default';setVal('v33Font',font);setActive('v33Font_',FONTS,font);if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs()};
window.v33DynamicsChanged=function(){if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs()};

function injectEditor(){ return; }

function populate(u){
  if(!u||!u.login)return;const cfg=configFor(u);
  setChecked('v33Motion',cfg.motion);setChecked('v33AvatarHover',cfg.avatarHover);setVal('v33Mood',cfg.mood);setVal('v33Font',cfg.font);
  setActive('v33Mood_',MOODS,cfg.mood);setActive('v33Font_',FONTS,cfg.font);
}
function saveFor(login){if(login)write(login,editorConfig())}

let v129LowPowerCache;
const v129PointerState=new WeakMap();
function v129ReducedMotion(){try{return !!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)}catch(e){return false}}
function v129LowPower(){
if(v129LowPowerCache!==undefined)return v129LowPowerCache;
const mem=Number(navigator.deviceMemory||0),cores=Number(navigator.hardwareConcurrency||0),touch=Number(navigator.maxTouchPoints||0)>0;
v129LowPowerCache=!!((mem&&mem<=4)||(cores&&cores<=4)||(touch&&((mem&&mem<=6)||(cores&&cores<=6))));
return v129LowPowerCache;
}
function v129ParticleCount(mood){
if(v129ReducedMotion())return 0;
if(!v129LowPower())return mood==='rain'?20:mood==='snow'?24:mood==='stars'?26:0;
return mood==='rain'?10:mood==='snow'?12:mood==='stars'?13:0;
}
function moodMarkup(mood){
  if(mood==='fog')return '<i></i><i></i><i></i>';
  if(mood==='rain')return Array.from({length:v129ParticleCount('rain')},(_,i)=>`<span style="--x:${(i*37+11)%101}%;--delay:${-(i%9)*.31}s;--dur:${1.05+(i%6)*.12}s"></span>`).join('');
  if(mood==='snow')return Array.from({length:v129ParticleCount('snow')},(_,i)=>`<span style="--x:${(i*43+7)%101}%;--s:${3+(i%5)}px;--delay:${-(i%11)*.73}s;--dur:${7+(i%7)*.9}s"></span>`).join('');
  if(mood==='stars')return Array.from({length:v129ParticleCount('stars')},(_,i)=>`<span style="--x:${(i*47+13)%97}%;--y:${(i*61+9)%92}%;--s:${2+(i%4)}px;--o:${.32+(i%5)*.11};--delay:${-(i%8)*.42}s;--dur:${2.2+(i%6)*.45}s"></span>`).join('');
  return '';
}
function ensureMood(card,mood){
let layer=card.querySelector(':scope > .v33-profile-mood');
if(mood==='none'){if(layer)layer.remove();return}
if(!layer){layer=document.createElement('div');card.appendChild(layer)}
layer.className='v33-profile-mood v33-mood-'+mood;
const signature=mood+':'+v129ParticleCount(mood);
if(layer.dataset.mood!==signature){layer.dataset.mood=signature;layer.innerHTML=moodMarkup(mood)}
}
function bindPointer(card){
if(!card||card.dataset.v33PointerBound==='1')return;
card.dataset.v33PointerBound='1';
const state={rect:null,scrollX:0,scrollY:0,x:0,y:0};
v129PointerState.set(card,state);
function refreshRect(){
state.rect=card.getBoundingClientRect();
state.scrollX=window.scrollX||0;state.scrollY=window.scrollY||0;
}
function schedule(job){
if(window.ProfilePerf&&typeof window.ProfilePerf.frame==='function')window.ProfilePerf.frame(card,job);
else requestAnimationFrame(job);
}
card.addEventListener('pointerenter',function(ev){
if(ev.pointerType==='touch'||v129ReducedMotion())return;
refreshRect();
},{passive:true});
card.addEventListener('pointermove',function(ev){
if(!card.classList.contains('v33-motion-enabled')||ev.pointerType==='touch'||v129ReducedMotion())return;
if(!state.rect||state.scrollX!==(window.scrollX||0)||state.scrollY!==(window.scrollY||0))refreshRect();
state.x=ev.clientX;state.y=ev.clientY;
schedule(function(){
const r=state.rect;if(!r||!r.width||!r.height)return;
const nx=((state.x-r.left)/r.width-.5)*2,ny=((state.y-r.top)/r.height-.5)*2;
card.style.setProperty('--v33-px',(nx*6).toFixed(2)+'px');
card.style.setProperty('--v33-py',(ny*4).toFixed(2)+'px');
});
},{passive:true});
card.addEventListener('pointerleave',function(){
state.rect=null;
schedule(function(){card.style.setProperty('--v33-px','0px');card.style.setProperty('--v33-py','0px')});
},{passive:true});
if(typeof ResizeObserver==='function'){
const observer=new ResizeObserver(function(){state.rect=null});
observer.observe(card);state.observer=observer;
}
}
function apply(card,cfg,u){
  if(!card)return;
  FONTS.forEach(f=>card.classList.remove('v33-font-'+f));
  card.classList.remove('v33-motion-enabled','v33-avatar-hover-enabled','v33-profile-font-scope');
  card.style.setProperty('--v33-px','0px');
  card.style.setProperty('--v33-py','0px');
  ensureMood(card,'none');
}

window.ProfileHooks.useLegacy('openFullEditProfilePage','profile-v33:openFullEditProfilePage',function(oldOpen){return function(){
  const r=oldOpen&&oldOpen.apply(this,arguments);injectEditor();const u=currentUser();if(u){populate(u);setTimeout(()=>apply(document.getElementById('livePreviewCard'),editorConfig(),u),0)}return r;
};},{priority:700});

window.ProfileHooks.useLegacy('updateLivePreviewFromInputs','profile-v33:updateLivePreviewFromInputs',function(oldUpdate){return function(){
const r=oldUpdate&&oldUpdate.apply(this,arguments);
injectEditor();
const u=currentUser()||{};
const liveUser={...u,
avatarFrameStyle:val('pageAvatarFrameStyle',u.avatarFrameStyle||'none'),
avatarFrameColors:{
start:val('pageAvatarFrameColorStart',u.avatarFrameColors&&u.avatarFrameColors.start||'#ec4899'),
end:val('pageAvatarFrameColorEnd',u.avatarFrameColors&&u.avatarFrameColors.end||'#8b5cf6')
}
};
apply(document.getElementById('livePreviewCard'),editorConfig(),liveUser);
return r;};},{priority:700});

window.ProfileHooks.useLegacy('saveFullProfileChangesFromPage','profile-v33:saveFullProfileChangesFromPage',function(oldSave){return async function(){
  const before=currentUser();if(before)saveFor(before.login);
  const r=oldSave?await oldSave.apply(this,arguments):undefined;
  const after=currentUser();if(after)saveFor(after.login);return r;
};},{priority:700});

window.ProfileHooks.useLegacy('renderProfileView','profile-v33:renderProfileView',function(oldRender){return function(){
  const r=oldRender&&oldRender.apply(this,arguments);const u=displayUser();if(u)apply(document.getElementById('profileCardHeader'),configFor(u),u);return r;
};},{priority:700});

function init(){
  injectEditor();const me=currentUser();
  if(me&&document.getElementById('editProfilePageTabContent')?.classList.contains('active')){populate(me);apply(document.getElementById('livePreviewCard'),editorConfig(),me)}
  const u=displayUser();if(u&&document.getElementById('profileTabContent')?.classList.contains('active'))apply(document.getElementById('profileCardHeader'),configFor(u),u);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>setTimeout(init,0));else setTimeout(init,0);
})();
