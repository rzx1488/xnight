(function(){
'use strict';

const PREFIXES={
  v9:'aeternal_profile_v9:',
  v12:'aeternal_profile_v12:',
  v13:'aeternal_profile_v13:',
  v33:'aeternal_profile_v33:'
};
const MOMENT_PREFIX='aeternal_moments_v1:';
const VIEW_PREFIX='aeternal_profile_views_v1:';
const SUMMARY_INTERVAL=30000;
const PLACEHOLDER='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

const state=new Map();
const fullLoadedAt=new Map();
const bucketTimers=new Map();
const ownerMomentTimers=new Map();
const postedMomentViews=new Set();
let applying=false;
let initialized=false;

function key(v){return String(v||'').trim().toLowerCase().replace(/^@+/,'')}
function parseJson(v,fallback){try{const x=JSON.parse(v);return x==null?fallback:x}catch(e){return fallback}}
function current(){try{const x=parseJson(localStorage.getItem('larp_active_session'),null);return x&&x.login?x:null}catch(e){return null}}
function activeLogin(){const u=current();return key(u&&u.login)}
function same(a,b){return key(a)===key(b)}
function ownState(login){return state.get(key(login))||null}

async function api(path,options){
  const res=await fetch(path,options);
  let data=null;try{data=await res.clone().json()}catch(e){}
  if(!res.ok){const err=new Error(data&&data.error?data.error:`HTTP ${res.status}`);err.status=res.status;throw err}
  return data||{};
}
function post(path,body){return api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})})}

function silentSet(k,v){
  const text=String(v);
  try{if(localStorage.getItem(k)===text)return false}catch(e){}
  applying=true;
  try{localStorage.setItem(k,text);return true}finally{applying=false}
}
function silentJson(k,v){return silentSet(k,JSON.stringify(v==null?{}:v))}

function mergeCoreIntoSession(login,core){
  if(!core||typeof core!=='object'||!same(login,activeLogin()))return;
  const session=current();if(!session)return;
  const merged={...session,...core};
  silentJson('larp_active_session',merged);
  try{
    const users=parseJson(localStorage.getItem('larp_users'),[]);
    if(Array.isArray(users)){
      const i=users.findIndex(u=>u&&same(u.login,login));
      if(i>=0){users[i]={...users[i],...core};silentJson('larp_users',users)}
    }
  }catch(e){}
}

function momentSummaryToLocal(row){
  const me=activeLogin();
  return {
    id:String(row.id||''),
    createdAt:Number(row.createdAt)||Date.now(),
    media:PLACEHOLDER,
    type:row.type==='video'?'video':'image',
    caption:String(row.caption||''),
    viewers:row.viewedByMe&&me?[me]:[],
    viewerCount:Number(row.viewerCount)||0,
    __remoteSummary:true
  };
}

function applySummaryRow(row){
  if(!row||!row.login)return;
  const login=key(row.login);
  const prev=state.get(login)||{};
  state.set(login,{...prev,...row,core:{...(prev.core||{}),...(row.core||{})},buckets:{...(prev.buckets||{}),...(row.buckets||{})}});
  const buckets=row.buckets||{};
  if(buckets.v13) silentJson(PREFIXES.v13+login,buckets.v13);
  if(buckets.v33) silentJson(PREFIXES.v33+login,buckets.v33);
  silentSet(VIEW_PREFIX+login,String(Math.max(0,Number(row.views)||0)));
  if(!fullLoadedAt.has(login)){
    silentJson(MOMENT_PREFIX+login,(Array.isArray(row.moments)?row.moments:[]).map(momentSummaryToLocal));
  }
  mergeCoreIntoSession(login,row.core||{});
}

function applyFull(row){
  if(!row||!row.login)return;
  const login=key(row.login);
  const prev=state.get(login)||{};
  state.set(login,{...prev,...row,core:{...(prev.core||{}),...(row.core||{})},buckets:{...(prev.buckets||{}),...(row.buckets||{})}});
  for(const [bucket,prefix] of Object.entries(PREFIXES)){
    if(row.buckets&&Object.prototype.hasOwnProperty.call(row.buckets,bucket))silentJson(prefix+login,row.buckets[bucket]||{});
  }
  silentJson(MOMENT_PREFIX+login,Array.isArray(row.moments)?row.moments:[]);
  silentSet(VIEW_PREFIX+login,String(Math.max(0,Number(row.views)||0)));
  mergeCoreIntoSession(login,row.core||{});
  fullLoadedAt.set(login,Date.now());
}

let lastOwnCoreSignature='';
async function refreshSummary(){
  const me=current();if(!me||document.hidden)return;
  try{
    const data=await api('/api/aeternal/summary');
    const rows=Array.isArray(data.profiles)?data.profiles:[];
    rows.forEach(applySummaryRow);
    const own=rows.find(row=>row&&same(row.login,me.login));
    let ownSig='';try{ownSig=JSON.stringify(own&&own.core||{})}catch(e){}
    if(ownSig!==lastOwnCoreSignature){
      lastOwnCoreSignature=ownSig;
      if(typeof updateAvatarContainers==='function')try{updateAvatarContainers(getFreshActiveUser?getFreshActiveUser():me)}catch(e){}
    }
  }catch(e){}
}

async function loadFull(login,force){
  login=key(login);if(!login)return null;
  const last=fullLoadedAt.get(login)||0;
  if(!force&&Date.now()-last<15000)return state.get(login)||null;
  try{
    const data=await api('/api/aeternal/profile/'+encodeURIComponent(login));
    if(data&&data.profile){applyFull(data.profile);return data.profile}
  }catch(e){}
  return state.get(login)||null;
}

function pickCore(u){
  if(!u||typeof u!=='object')return {};
  const out={};
  ['customStatus','nameGradient','avatarFrameStyle','avatarFrameColors','avatarGlowIntensity','cosmeticPreset','bannerSettings','mainLink','profileTheme','socialLinks'].forEach(k=>{
    if(u[k]!==undefined)out[k]=u[k];
  });
  return out;
}
function readBucket(prefix,login){return parseJson(localStorage.getItem(prefix+key(login))||'{}',{})||{}}
async function saveAllFor(login){
  login=key(login);if(!login||login!==activeLogin())return;
  const u=typeof getFreshActiveUser==='function'?getFreshActiveUser():current();if(!u)return;
  const buckets={};for(const [name,prefix] of Object.entries(PREFIXES))buckets[name]=readBucket(prefix,login);
  try{await post('/api/aeternal/profile/save',{core:pickCore(u),buckets});await loadFull(login,true)}catch(e){
    if(typeof showCustomMessage==='function')showCustomMessage('Не удалось синхронизировать расширенные настройки профиля.',true);
  }
}

function scheduleBucket(bucket,login,value){
  login=key(login);if(!login||login!==activeLogin())return;
  const timerKey=bucket+':'+login;
  clearTimeout(bucketTimers.get(timerKey));
  bucketTimers.set(timerKey,setTimeout(()=>{
    bucketTimers.delete(timerKey);
    const data=parseJson(value,{});
    post('/api/aeternal/profile/bucket',{bucket,data}).catch(()=>{});
  },650));
}
function scheduleOwnerMoments(login,value){
  login=key(login);if(!login||login!==activeLogin())return;
  clearTimeout(ownerMomentTimers.get(login));
  ownerMomentTimers.set(login,setTimeout(()=>{
    ownerMomentTimers.delete(login);
    const moments=parseJson(value,[]);
    post('/api/aeternal/moments/sync',{moments:Array.isArray(moments)?moments:[]}).then(()=>refreshSummary()).catch(()=>{});
  },450));
}
function syncForeignMomentViews(owner,value){
  const me=activeLogin();owner=key(owner);if(!me||!owner||owner===me)return;
  const arr=parseJson(value,[]);if(!Array.isArray(arr))return;
  arr.forEach(m=>{
    if(!m||!m.id)return;
    const viewers=Array.isArray(m.viewers)?m.viewers.map(key):[];
    if(!viewers.includes(me))return;
    const dedupe=owner+':'+String(m.id);
    if(postedMomentViews.has(dedupe))return;
    postedMomentViews.add(dedupe);
    post('/api/aeternal/moments/view',{login:owner,momentId:String(m.id)}).then(()=>refreshSummary()).catch(()=>postedMomentViews.delete(dedupe));
  });
}

const nativeSetItem=Storage.prototype.setItem;
Storage.prototype.setItem=function(k,v){
  const result=nativeSetItem.apply(this,arguments);
  if(this!==localStorage||applying)return result;
  const name=String(k||'');
  for(const [bucket,prefix] of Object.entries(PREFIXES)){
    if(name.startsWith(prefix)){scheduleBucket(bucket,name.slice(prefix.length),String(v));return result}
  }
  if(name.startsWith(MOMENT_PREFIX)){
    const owner=name.slice(MOMENT_PREFIX.length);
    if(same(owner,activeLogin()))scheduleOwnerMoments(owner,String(v));else syncForeignMomentViews(owner,String(v));
    return result;
  }
  if(name.startsWith(VIEW_PREFIX)){
    const target=key(name.slice(VIEW_PREFIX.length));
    if(target&&target!==activeLogin())post('/api/aeternal/profile/view',{login:target}).then(r=>{if(r&&Number.isFinite(Number(r.views)))silentSet(VIEW_PREFIX+target,String(r.views))}).catch(()=>{});
  }
  return result;
};

function patchEffectiveUser(){
if(!window.ProfileHooks||typeof window.ProfileHooks.useLegacy!=='function')return;
window.ProfileHooks.useLegacy('getEffectiveProfileUser','aeternal-vps-sync:getEffectiveProfileUser',function(old){
return function(u){
const base=old?old(u):u||{};
if(!base||!base.login)return base;
const st=ownState(base.login);
if(!st||!st.core)return base;
// Свой профиль: свежие session/user данные важнее старого server core.
if(same(base.login,activeLogin())){
return {...st.core,...base};
}
// Чужой профиль: серверные данные профиля остаются главными.
return {...base,...st.core};
};
},{priority:900});
}

function patchSave(){
if(!window.ProfileHooks||typeof window.ProfileHooks.useLegacy!=='function')return;
window.ProfileHooks.useLegacy('saveFullProfileChangesFromPage','aeternal-vps-sync:saveFullProfileChangesFromPage',function(old){
if(typeof old!=='function')return old;
return async function(){
const r=await old.apply(this,arguments);
const u=typeof getFreshActiveUser==='function'?getFreshActiveUser():current();
if(u&&u.login)await saveAllFor(u.login);
return r;
};
},{priority:900});
}
function patchProfileOpen(){
if(!window.ProfileHooks||typeof window.ProfileHooks.useLegacy!=='function')return;
if(typeof window.openUserProfile==='function')window.ProfileHooks.useLegacy('openUserProfile','aeternal-vps-sync:openUserProfile',function(old){
return async function(handle){await loadFull(handle,false);return old.apply(this,arguments)};
},{priority:900});
if(typeof window.openUserProfileDirectly==='function')window.ProfileHooks.useLegacy('openUserProfileDirectly','aeternal-vps-sync:openUserProfileDirectly',function(direct){
return async function(handle){await loadFull(handle,false);return direct.apply(this,arguments)};
},{priority:900});
}
function patchMoments(){
if(!window.ProfileHooks||typeof window.ProfileHooks.useLegacy!=='function')return;
if(typeof window.openV13Moments==='function')window.ProfileHooks.useLegacy('openV13Moments','aeternal-vps-sync:openV13Moments',function(old){
return async function(login,index){await loadFull(login,true);return old.call(this,login,index)};
},{priority:900});
}

async function init(){
  if(initialized)return;initialized=true;
  patchEffectiveUser();patchSave();patchProfileOpen();patchMoments();
  await refreshSummary();
  const me=current();if(me&&me.login)await loadFull(me.login,true);
  const m=location.pathname.match(/^\/@([^/?#]+)/);if(m&&m[1])await loadFull(decodeURIComponent(m[1]),true);
  if(typeof renderProfileView==='function')try{renderProfileView()}catch(e){}
  setInterval(refreshSummary,SUMMARY_INTERVAL);
}

window.AeternalVpsSync={refreshSummary,loadFull,saveAllFor};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>setTimeout(init,0));else setTimeout(init,0);
})();
