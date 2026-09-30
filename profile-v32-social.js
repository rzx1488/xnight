(function(){
'use strict';
/* XNIGHT v1.29 Render Performance Core */

const MOMENT_PREFIX='xnight_moments_v1:';
const PROFILE_PREFIX='xnight_profile_v13:';
const DAY=24*60*60*1000;
let storyTimer=null;
let hoverShowTimer=null;
let hoverHideTimer=null;

function key(v){return String(v||'').trim().toLowerCase().replace(/^@+/,'')}
function esc(v){return typeof escapeHtml==='function'?escapeHtml(String(v||'')):String(v||'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]))}
function me(){return typeof getFreshActiveUser==='function'?getFreshActiveUser():typeof getActiveSession==='function'?getActiveSession():null}
function effective(u){try{return typeof getEffectiveProfileUser==='function'?getEffectiveProfileUser(u):u}catch(e){return u||{}}}
function find(login){return typeof findUserByLogin==='function'?findUserByLogin(login):null}
function users(){return typeof getUsers==='function'?getUsers():[]}
function readProfile(login){try{return JSON.parse(localStorage.getItem(PROFILE_PREFIX+key(login))||'{}')||{}}catch(e){return {}}}
function momentKey(login){return MOMENT_PREFIX+key(login)}
function readMoments(login){
  let arr=[];try{arr=JSON.parse(localStorage.getItem(momentKey(login))||'[]')}catch(e){}
  if(!Array.isArray(arr))arr=[];
  const now=Date.now();
  const clean=arr.filter(x=>x&&x.id&&x.media&&x.createdAt&&now-Number(x.createdAt)<DAY).slice(-3);
  if(clean.length!==arr.length)writeMoments(login,clean);
  return clean;
}
function writeMoments(login,arr){try{localStorage.setItem(momentKey(login),JSON.stringify((arr||[]).slice(-3)));return true}catch(e){return false}}
function statusInfo(u){
  const p=readProfile(u&&u.login),mode=['online','afk','dnd','invisible'].includes(p.presenceMode)?p.presenceMode:'online';
  const color=mode==='afk'?'#f59e0b':mode==='dnd'?'#ef4444':mode==='invisible'?'#94a3b8':'#10b981';
  const label=mode==='afk'?'Отошёл':mode==='dnd'?'Не беспокоить':mode==='invisible'?'Не в сети':'В сети';
  return {mode,color,label,emoji:String(p.statusEmoji||'').trim().slice(0,4)};
}
function v129MutualCountCompute(u){
  const current=me();if(!current||!u||!u.login)return 0;
  const list=users();
  function friendsOf(person){
    if(!person||!person.login)return new Set();
    const following=new Set((Array.isArray(person.following)?person.following:[]).map(key));
    return new Set(list.filter(x=>x&&x.login&&key(x.login)!==key(person.login)&&following.has(key(x.login))&&(Array.isArray(x.following)?x.following:[]).map(key).includes(key(person.login))).map(x=>key(x.login)));
  }
  const a=friendsOf(current),b=friendsOf(u);let count=0;a.forEach(x=>{if(b.has(x))count++});return count;
}
function mutualCount(raw){
const login=key(raw&&raw.login),current=me(),meLogin=key(current&&current.login);
const cacheKey=meLogin+'>'+login;
if(!login||!window.ProfilePerf||typeof window.ProfilePerf.memo!=='function')return v129MutualCountCompute(raw);
return window.ProfilePerf.memo('v32-mutual',cacheKey,()=>v129MutualCountCompute(raw),1500);
}
function userPosts(u){if(!u||!u.login||typeof getPosts!=='function')return [];return getPosts().filter(p=>!p.publicId&&((p.userId&&u.id&&p.userId===u.id)||key(p.authorHandle)===key(u.login)))}
function v129LevelOfCompute(raw){
  const u=effective(raw||{}),posts=userPosts(u),likes=posts.reduce((s,p)=>s+(Array.isArray(p.likes)?p.likes.length:0),0),gifts=Array.isArray(u.receivedGifts)?u.receivedGifts.length:0,followers=Array.isArray(u.followers)?u.followers.length:0,p=readProfile(u.login);
  let complete=0;if(u.avatarImg)complete+=25;if(u.bannerImg)complete+=25;if(u.bio&&u.bio!=='Участник платформы XNight.')complete+=20;if(u.customStatus)complete+=15;if(u.profileMusic&&u.profileMusic.title)complete+=20;if(u.mainLink&&u.mainLink.url)complete+=20;if(Array.isArray(u.pinnedLinks)&&u.pinnedLinks.length)complete+=15;
  let xp=posts.length*22+likes*4+gifts*18+followers*8+complete+(Number(p.bonusXp||0)||0),level=1,need=180;
  while(xp>=need&&level<50){xp-=need;level++;need=180+(level-1)*45}
  return level;
}
function levelOf(raw){
const login=key(raw&&raw.login);
if(!login||!window.ProfilePerf||typeof window.ProfilePerf.memo!=='function')return v129LevelOfCompute(raw);
return window.ProfilePerf.memo('v32-level',login,()=>v129LevelOfCompute(raw),1000);
}
function accents(u){try{if(typeof getAvatarFrameConfig==='function'){const c=getAvatarFrameConfig(u,u.avatarFrameStyle);return [c.start||'#ec4899',c.end||'#8b5cf6']}}catch(e){}return ['#ec4899','#8b5cf6']}

// -------- Moments v31 --------
function markMomentViewed(ownerLogin,momentId){
  const viewer=me();if(!viewer||key(viewer.login)===key(ownerLogin))return;
  const arr=readMoments(ownerLogin),idx=arr.findIndex(x=>String(x.id)===String(momentId));if(idx<0)return;
  const list=Array.isArray(arr[idx].viewers)?arr[idx].viewers.map(key):[];
  if(!list.includes(key(viewer.login))){list.push(key(viewer.login));arr[idx].viewers=list;writeMoments(ownerLogin,arr)}
}
function viewedByCurrent(moment,ownerLogin){const current=me();if(!current)return false;if(key(current.login)===key(ownerLogin))return false;return (Array.isArray(moment.viewers)?moment.viewers:[]).map(key).includes(key(current.login))}
function patchMomentRingFor(login){
  const arr=readMoments(login),current=me(),isOwn=current&&key(current.login)===key(login),allSeen=!isOwn&&arr.length>0&&arr.every(x=>viewedByCurrent(x,login));
  const targets=[];
  const currentDisplayed=(typeof viewingUserHandle!=='undefined'&&viewingUserHandle)?key(viewingUserHandle):(current?key(current.login):'');
  if(currentDisplayed===key(login)){const wrap=document.querySelector('#profileTabContent .profile-avatar-wrap');if(wrap)targets.push(wrap)}
  if(current&&key(current.login)===key(login))['sidebarAvatar','mobileDrawerAvatar'].forEach(id=>{const e=document.getElementById(id);if(e)targets.push(e)});
  targets.forEach(el=>el.classList.toggle('v29-moment-seen',!!allSeen));
}
function patchAllMomentRings(){const current=me();if(current)patchMomentRingFor(current.login);if(typeof viewingUserHandle!=='undefined'&&viewingUserHandle)patchMomentRingFor(viewingUserHandle)}
function viewerRows(moment){
  const list=(Array.isArray(moment.viewers)?moment.viewers:[]).map(key).filter(Boolean);
  if(!list.length)return '<div class="v29-empty">Пока никто не посмотрел.</div>';
  return list.map(login=>{const u=find(login)||{login,name:login};return `<button class="v29-viewer-row" onclick="document.getElementById('v29ViewersModal')?.remove();openUserProfileDirectly('${esc(login)}')">${typeof getUserAvatarHtml==='function'?getUserAvatarHtml(effective(u),36):''}<span><b>${esc(u.name||u.login)}</b><small>@${esc(u.login)}</small></span></button>`}).join('');
}
window.openV29MomentViewers=function(ownerLogin,momentId){
  const moment=readMoments(ownerLogin).find(x=>String(x.id)===String(momentId));if(!moment)return;
  document.getElementById('v29ViewersModal')?.remove();
  document.body.insertAdjacentHTML('beforeend',`<div class="v13-modal v29-viewers-modal" id="v29ViewersModal" onclick="if(event.target===this)this.remove()"><div class="v13-modal-card v29-viewers-card"><div class="v13-modal-head"><h3>Просмотрели · ${(moment.viewers||[]).length}</h3><button class="v13-modal-close" onclick="document.getElementById('v29ViewersModal').remove()">×</button></div><div class="v29-viewers-list">${viewerRows(moment)}</div></div></div>`);
};
function storeMomentReply(ownerLogin,momentId,text){
  const sender=me();if(!sender||!text)return false;
  const arr=readMoments(ownerLogin),idx=arr.findIndex(x=>String(x.id)===String(momentId));if(idx>=0){const r=Array.isArray(arr[idx].replies)?arr[idx].replies:[];r.push({id:'reply_'+Date.now(),sender:key(sender.login),text:String(text).slice(0,500),createdAt:Date.now()});arr[idx].replies=r.slice(-100);writeMoments(ownerLogin,arr)}
  const now=Date.now(),msg={id:now,sender:key(sender.login),receiver:key(ownerLogin),text:'↪ Ответ на Moment: '+String(text).slice(0,500),image:null,read:false,timestamp:now,momentId:String(momentId)};
  try{if(typeof getDirectMessages==='function'&&typeof saveDirectMessages==='function'){const list=getDirectMessages();list.push(msg);saveDirectMessages(list)}else{const list=JSON.parse(localStorage.getItem('xnight_direct_messages')||'[]');list.push(msg);localStorage.setItem('xnight_direct_messages',JSON.stringify(list))}}catch(e){}
  try{fetch('/api/send_message',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(msg)}).catch(()=>{})}catch(e){}
  return true;
}
window.sendV29MomentReply=function(ownerLogin,momentId){
  const input=document.getElementById('v29MomentReplyInput');if(!input)return;const text=input.value.trim();if(!text)return;
  if(storeMomentReply(ownerLogin,momentId,text)){input.value='';if(typeof showCustomMessage==='function')showCustomMessage('Ответ на Moment отправлен')}
};
function progressBars(arr,index){return `<div class="v29-story-progress">${arr.map((_,i)=>`<span class="${i<index?'done':i===index?'active':''}"><i></i></span>`).join('')}</div>`}
function startStoryTimer(ownerLogin,index,count,type){clearTimeout(storyTimer);const delay=type==='video'?11000:6500;storyTimer=setTimeout(()=>{if(!document.getElementById('v13StoryModal'))return;const next=index+1>=count?0:index+1;window.openV13Moments(ownerLogin,next)},delay)}
window.closeV13Story=function(){clearTimeout(storyTimer);document.getElementById('v13StoryModal')?.remove()};
window.openV13Moments=function(login,index){
  const owner=find(login)||{login,name:login},arr=readMoments(login);if(!arr.length)return;
  index=Math.max(0,Math.min(Number(index)||0,arr.length-1));const x=arr[index];markMomentViewed(login,x.id);patchMomentRingFor(login);
  const ago=Math.max(0,Math.round((Date.now()-x.createdAt)/60000)),left=Math.max(1,Math.ceil((DAY-(Date.now()-x.createdAt))/3600000)),current=me(),own=current&&key(current.login)===key(login);
  document.getElementById('v13StoryModal')?.remove();
  const footer=own?`<div class="v29-story-owner-actions"><button onclick="event.stopPropagation();openV29MomentViewers('${esc(login)}','${esc(x.id)}')"><svg viewBox="0 0 24 24"><path d="M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><span>${(x.viewers||[]).length}</span></button><button class="v29-delete-moment" onclick="event.stopPropagation();deleteV13Moment('${esc(login)}','${esc(x.id)}')">Удалить</button></div>`:`<div class="v29-story-reply"><input id="v29MomentReplyInput" maxlength="500" placeholder="Ответить на Moment…" onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();sendV29MomentReply('${esc(login)}','${esc(x.id)}')}"><button onclick="event.stopPropagation();sendV29MomentReply('${esc(login)}','${esc(x.id)}')" aria-label="Отправить ответ"><svg viewBox="0 0 24 24"><path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/></svg></button></div>`;
  document.body.insertAdjacentHTML('beforeend',`<div class="v13-modal v29-story-modal" id="v13StoryModal" onclick="if(event.target===this)closeV13Story()"><div class="v13-modal-card v13-story-card v29-story-card" style="--v29-duration:${x.type==='video'?'11s':'6.5s'}">${progressBars(arr,index)}<div class="v13-story-media">${x.type==='video'?`<video src="${x.media}" autoplay controls playsinline></video>`:`<img src="${x.media}" alt="Moment">`}</div><div class="v13-story-top">${typeof getUserAvatarHtml==='function'?getUserAvatarHtml(effective(owner),34):''}<div class="v13-story-top-copy"><b>${esc(owner.name||login)}</b><span>${ago<60?ago+' мин назад':Math.floor(ago/60)+' ч назад'} · ещё ${left} ч</span></div><button class="v13-modal-close" onclick="closeV13Story()">×</button></div>${x.caption?`<div class="v13-story-caption">${esc(x.caption)}</div>`:''}<div class="v13-story-nav"><button onclick="event.stopPropagation();openV13Moments('${esc(login)}',${index-1<0?arr.length-1:index-1})" aria-label="Предыдущий"></button><button onclick="event.stopPropagation();openV13Moments('${esc(login)}',${index+1>=arr.length?0:index+1})" aria-label="Следующий"></button></div>${footer}</div></div>`);
  startStoryTimer(login,index,arr.length,x.type);
};

// -------- Share card --------
function displayedUser(){const current=me();if(!current)return null;const vh=typeof viewingUserHandle!=='undefined'?viewingUserHandle:null;return vh&&key(vh)!==key(current.login)?(find(vh)||current):current}
function qrUrl(login,size){const url='https://xnight.online/@'+key(login);return 'https://api.qrserver.com/v1/create-qr-code/?size='+(size||180)+'x'+(size||180)+'&margin=8&data='+encodeURIComponent(url)}
function shareAvatarHtml(u,size=74){
  const n=Math.max(48,Number(size)||74),name=String((u&&u.name)||'User'),img=String((u&&u.avatarImg)||'');
  let a='#ec4899',b='#8b5cf6';try{[a,b]=accents(u||{})}catch(e){}
  const inner=img
    ? ((img.startsWith('data:video/')||/\.(mp4|webm)(?:$|\?)/i.test(img))
      ? `<video src="${esc(img)}" autoplay loop muted playsinline></video>`
      : `<img src="${esc(img)}" alt="">`)
    : `<span>${esc(name.charAt(0).toUpperCase()||'U')}</span>`;
  return `<span class="v30-share-avatar-clean" style="--v30-size:${n}px;--v30-a:${esc(a)};--v30-b:${esc(b)}">${inner}</span>`;
}
function ensureShareButton(){
  const row=document.querySelector('#v13ProfileIdentity .v13-id-row');if(!row)return;let btn=row.querySelector('.v29-share-pill');if(btn)return;
  const u=displayedUser();if(!u)return;btn=document.createElement('button');btn.type='button';btn.className='v13-id-pill v29-share-pill';btn.title='Поделиться профилем';btn.setAttribute('aria-label','Поделиться профилем');btn.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><path d="m8.6 10.6 6.8-4.2M8.6 13.4l6.8 4.2"></path></svg>';
  btn.onclick=()=>openV29ShareCard(u.login);const qr=row.querySelector('.v23-qr-pill');if(qr&&qr.nextSibling)row.insertBefore(btn,qr.nextSibling);else row.appendChild(btn);
}
window.openV29ShareCard=function(login){
  const raw=find(login)||displayedUser();if(!raw)return;const u=effective(raw),[a,b]=accents(u),url='https://xnight.online/@'+key(u.login),qr=qrUrl(u.login,190),lvl=levelOf(u);
  const banner=u.bannerImg?`background-image:linear-gradient(135deg,rgba(0,0,0,.38),rgba(0,0,0,.72)),url("${String(u.bannerImg).replace(/"/g,'%22')}");background-size:cover;background-position:center;`:`background:linear-gradient(135deg,${a},${b});`;
  document.getElementById('v29ShareModal')?.remove();
  document.body.insertAdjacentHTML('beforeend',`<div class="v13-modal v29-share-modal" id="v29ShareModal" onclick="if(event.target===this)this.remove()"><div class="v13-modal-card v29-share-shell"><div class="v13-modal-head"><h3>Поделиться профилем</h3><button class="v13-modal-close" onclick="document.getElementById('v29ShareModal').remove()">×</button></div><div class="v29-share-card" style="--v29-a:${esc(a)};--v29-b:${esc(b)}"><div class="v29-share-banner" style='${banner}'></div><div class="v29-share-content"><div class="v29-share-user"><div class="v29-share-avatar">${shareAvatarHtml(u,74)}</div><div><h2>${esc(u.name||u.login)}</h2><p>@${esc(u.login)}</p><span>Level ${lvl} · XNight</span></div></div><div class="v29-share-qr"><img src="${esc(qr)}" alt="QR профиля"><small>xnight.online/@${esc(key(u.login))}</small></div></div><div class="v29-share-brand">XNIGHT</div></div><div class="v29-share-actions"><button onclick="shareV29Profile('${esc(u.login)}')"><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><path d="m8.6 10.6 6.8-4.2M8.6 13.4l6.8 4.2"></path></svg>Поделиться</button><button onclick="copyV29Profile('${esc(u.login)}')">Копировать ссылку</button></div></div></div>`);
  const card=document.querySelector('#v29ShareModal .v29-share-card');
  if(card) card.querySelectorAll('.v9-avatar-decoration,.v9-deco-stars,.v9-animated-ring').forEach(n=>n.remove());
};
window.copyV29Profile=function(login){const url='https://xnight.online/@'+key(login);if(navigator.clipboard)navigator.clipboard.writeText(url).then(()=>{if(typeof showCustomMessage==='function')showCustomMessage('Ссылка на профиль скопирована')}).catch(()=>{});};
window.shareV29Profile=function(login){const u=find(login)||{login},url='https://xnight.online/@'+key(login);if(navigator.share){navigator.share({title:(u.name||u.login)+' · XNight',text:'Профиль @'+key(login)+' в XNight',url}).catch(()=>{})}else copyV29Profile(login)};

// -------- Hover cards --------
function handleFromElement(el){
  if(!el)return '';
  const candidates=[el,el.closest&&el.closest('[onclick*="openUserProfile"]')].filter(Boolean);
  for(const node of candidates){const s=node.getAttribute&&node.getAttribute('onclick');if(!s)continue;const m=s.match(/openUserProfile(?:Directly)?\(['"]([^'"]+)['"]\)/);if(m)return key(m[1])}
  return '';
}
function ensureHoverCard(){let c=document.getElementById('v29UserHoverCard');if(c)return c;c=document.createElement('div');c.id='v29UserHoverCard';c.className='v29-user-hover';c.style.display='none';document.body.appendChild(c);c.addEventListener('mouseenter',()=>clearTimeout(hoverHideTimer));c.addEventListener('mouseleave',hideHoverCard);return c}
function positionHoverCard(card,target){const r=target.getBoundingClientRect(),w=card.offsetWidth||310,h=card.offsetHeight||190,pad=10;let left=r.left,top=r.bottom+10;if(left+w>window.innerWidth-pad)left=window.innerWidth-w-pad;if(left<pad)left=pad;if(top+h>window.innerHeight-pad)top=Math.max(pad,r.top-h-10);card.style.left=Math.round(left)+'px';card.style.top=Math.round(top)+'px'}
function hoverCardHtml(u){u=effective(u);const s=statusInfo(u),m=mutualCount(u),lvl=levelOf(u),current=me(),own=current&&key(current.login)===key(u.login);return `<div class="v29-hover-head">${typeof getUserAvatarHtml==='function'?getUserAvatarHtml(u,58):''}<div class="v29-hover-id"><b>${esc(u.name||u.login)}</b><span>@${esc(u.login)}</span><small><i style="background:${s.color}"></i>${esc((s.emoji?s.emoji+' ':'')+(u.customStatus||s.label))}</small></div></div><div class="v29-hover-meta"><span>Level ${lvl}</span><span>${m} общих друзей</span></div>${u.bio?`<div class="v29-hover-bio">${esc(u.bio)}</div>`:''}<div class="v29-hover-actions"><button onclick="document.getElementById('v29UserHoverCard').style.display='none';openUserProfileDirectly('${esc(u.login)}')">Профиль</button>${own?'':`<button class="primary" onclick="document.getElementById('v29UserHoverCard').style.display='none';openDirectChat('${esc(u.login)}')">Написать</button>`}</div>`}
function showHoverCard(target,login){const u=find(login);if(!u)return;const card=ensureHoverCard();card.innerHTML=hoverCardHtml(u);card.style.display='block';positionHoverCard(card,target)}
function hideHoverCard(){clearTimeout(hoverShowTimer);hoverHideTimer=setTimeout(()=>{const c=document.getElementById('v29UserHoverCard');if(c)c.style.display='none'},140)}
function bindHoverCards(){if(!window.matchMedia||!window.matchMedia('(hover:hover) and (pointer:fine)').matches)return;document.addEventListener('mouseover',e=>{const target=e.target.closest&&e.target.closest('.clickable-user,.post-author-name');if(!target||target.closest('#v29UserHoverCard'))return;const login=handleFromElement(target);if(!login)return;clearTimeout(hoverHideTimer);clearTimeout(hoverShowTimer);hoverShowTimer=setTimeout(()=>showHoverCard(target,login),260)},true);document.addEventListener('mouseout',e=>{const target=e.target.closest&&e.target.closest('.clickable-user,.post-author-name');if(!target)return;const next=e.relatedTarget;if(next&&(target.contains(next)||document.getElementById('v29UserHoverCard')?.contains(next)))return;hideHoverCard()},true);window.addEventListener('scroll',()=>{const c=document.getElementById('v29UserHoverCard');if(c)c.style.display='none'},{passive:true})}

function afterProfileRender(){ensureShareButton();patchAllMomentRings()}
window.ProfileHooks.useLegacy('renderProfileView','profile-v32:renderProfileView',function(oldRender){return function(){const r=oldRender&&oldRender.apply(this,arguments);setTimeout(afterProfileRender,0);return r};},{priority:600});
window.ProfileHooks.useLegacy('updateAvatarContainers','profile-v32:updateAvatarContainers',function(oldUpdateAv){return function(){const r=oldUpdateAv&&oldUpdateAv.apply(this,arguments);setTimeout(patchAllMomentRings,0);return r};},{priority:600});

function init(){ensureHoverCard();bindHoverCards();setTimeout(afterProfileRender,0)}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else setTimeout(init,0);
})();
