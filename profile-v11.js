(function(){
'use strict';

const V9_PREFIX='xnight_profile_v9:';
let v9FavoriteGiftSelection=[];
let v9MusicAudioData='';
let v9MusicCoverData='';
let v9ViewAsOther=false;

function key(login){return String(login||'').trim().toLowerCase().replace(/^@+/,'');}
function readExt(login){
  const k=key(login); if(!k) return {};
  try{const x=JSON.parse(localStorage.getItem(V9_PREFIX+k)||'{}');return x&&typeof x==='object'?x:{}}catch(e){return {}}
}
function writeExt(login,obj){const k=key(login);if(!k)return;try{localStorage.setItem(V9_PREFIX+k,JSON.stringify(obj||{}))}catch(e){if(typeof showCustomMessage==='function')showCustomMessage('Не удалось сохранить часть оформления: localStorage заполнен.',true)}}
function safeUrl(v){const raw=String(v||'').trim();if(!raw)return '';try{const u=new URL(/^https?:\/\//i.test(raw)?raw:'https://'+raw);return ['http:','https:'].includes(u.protocol)?u.href:''}catch(e){return ''}}
function esc(v){return typeof escapeHtml==='function'?escapeHtml(String(v||'')):String(v||'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]))}
function currentUser(){return typeof getFreshActiveUser==='function'?getFreshActiveUser():typeof getActiveSession==='function'?getActiveSession():null}
function displayUser(){
  const me=currentUser(); if(!me)return null;
  const vh=(typeof viewingUserHandle!=='undefined'?viewingUserHandle:null);
  if(vh&&String(vh).toLowerCase()!==String(me.login).toLowerCase()&&typeof findUserByLogin==='function') return findUserByLogin(vh)||me;
  return me;
}
// Premium: avatar decoration, animated gradient and the banner preset are
// stored on the account (premiumCosmetics) and only apply while Premium is on.
const PREMIUM_EXT_KEYS=['avatarDecoration','animatedGradient','bannerEffect','nameAnimation','nameAnimationSpeed'];
const NAME_ANIMS=['none','shift','shine','pulse','neon','aurora','glitch'];const NAME_SPEEDS=['slow','normal','fast'];
function premiumExt(u){
  const P=window.XNightPremium,on=!!(P&&P.isActive(u)),pc=on&&u&&u.premiumCosmetics&&typeof u.premiumCosmetics==='object'?u.premiumCosmetics:{};
  return {avatarDecoration:pc.avatarDecoration==='stars'?'stars':'none',animatedGradient:!!pc.animatedGradient,bannerEffect:['blur','grain','vignette','cinematic'].includes(pc.bannerEffect)?pc.bannerEffect:'none',nameAnimation:NAME_ANIMS.includes(pc.nameAnimation)?pc.nameAnimation:(pc.animatedGradient?'shift':'none'),nameAnimationSpeed:NAME_SPEEDS.includes(pc.nameAnimationSpeed)?pc.nameAnimationSpeed:'normal'};
}
function mergeExt(u){if(!u||!u.login)return u||{};const x={...readExt(u.login)};PREMIUM_EXT_KEYS.forEach(k=>delete x[k]);return {...u,...x,...premiumExt(u)}}
function val(id,d=''){const el=document.getElementById(id);return el?el.value:d}
function checked(id){const el=document.getElementById(id);return !!(el&&el.checked)}
function setVal(id,v){const el=document.getElementById(id);if(el)el.value=v==null?'':v}
function setChecked(id,v){const el=document.getElementById(id);if(el)el.checked=!!v}
function setActiveGroup(prefix,values,active){values.forEach(k=>{const e=document.getElementById(prefix+k);if(e)e.classList.toggle('active',k===active)})}

window.ProfileHooks.useLegacy('getEffectiveProfileUser','profile-v11:getEffectiveProfileUser',function(oldEffective){return function(u){const base=oldEffective?oldEffective(u):u||{};return mergeExt(base)};},{priority:100});

function platformFor(url){
  let host='';try{host=new URL(safeUrl(url)).hostname.toLowerCase().replace(/^www\./,'')}catch(e){}
  if(host==='t.me'||host.endsWith('.t.me')||host.includes('telegram'))return 'telegram';
  if(host.includes('github.com'))return 'github';
  if(host.includes('youtube.com')||host==='youtu.be')return 'youtube';
  if(host.includes('discord.gg')||host.includes('discord.com'))return 'discord';
  if(host.includes('steamcommunity.com')||host.includes('steampowered.com'))return 'steam';
  if(host.includes('twitch.tv'))return 'twitch';
  if(host.includes('spotify.com'))return 'spotify';
  if(host==='soundlarp.online'||host.endsWith('.soundlarp.online'))return 'soundlarp';
  return 'link';
}
function platformIcon(p){
  const common='viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  if(p==='telegram')return `<svg ${common}><path d="M21 4 3.5 10.7c-.8.3-.8 1.4.1 1.7l4.2 1.4 1.6 4.8c.3.8 1.3 1 1.8.3l2.6-3 4.2 3.1c.7.5 1.7.1 1.8-.8L22 5.2c.2-.8-.3-1.4-1-1.2Z"/><path d="m8 13.8 8.8-6.5"/></svg>`;
  if(p==='github')return `<svg ${common}><path d="M9 19c-4.5 1.5-4.5-2.5-6-3m12 6v-3.9c0-1-.35-1.7-.94-2.61 3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 19 4.77 5.07 5.07 0 0 0 18.91 1S17.73.65 15 2.48a13.4 13.4 0 0 0-6 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77 5.44 5.44 0 0 0 3.5 8.55c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.1V22"/></svg>`;
  if(p==='youtube')return `<svg ${common}><path d="M22 12s0-4-1-6-2-2-9-2-9-2-9 0-9 0-1 2-1 6 0 4 1 6 1 2 9 2 9 2 7 0 9-2 1-2 1-6Z"/><path d="m10 9 5 3-5 3Z"/></svg>`;
  if(p==='discord')return `<svg ${common}><path d="M7 18c-1.5-.5-2.5-1.5-3-3-.7-2-.7-4 0-6 .5-1.5 1.5-2.5 3-3 3.3-1 6.7-1 10 0 1.5.5 2.5 1.5 3 3 .7 2 .7 4 0 6-.5 1.5-1.5 2.5-3 3-3.3 1-6.7 1-10 0Z"/><circle cx="9.5" cy="12" r="1"/><circle cx="14.5" cy="12" r="1"/><path d="M8 8.5c2.5-1 5.5-1 8 0"/></svg>`;
  if(p==='steam')return `<svg ${common}><circle cx="8" cy="15" r="3"/><circle cx="16.5" cy="7.5" r="3.5"/><path d="m10.5 13.5 3.3-3.6M5.3 13.6 2 12"/></svg>`;
  if(p==='twitch')return `<svg ${common}><path d="M5 3h16v11l-5 5h-4l-3 3v-3H5Z"/><path d="M10 8v5M15 8v5"/></svg>`;
  if(p==='soundlarp')return `<svg ${common}><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>`;
  if(p==='spotify')return `<svg ${common}><circle cx="12" cy="12" r="9"/><path d="M7 10c3.5-1 7.3-.6 10.4 1M8 13c3-.7 6.2-.4 8.8.8M9 16c2.3-.4 4.6-.2 6.5.6"/></svg>`;
  return `<svg ${common}><path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1 1"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1-1"/></svg>`;
}
function domainFor(url){try{return new URL(safeUrl(url)).hostname.replace(/^www\./,'')}catch(e){return ''}}

window.ProfileHooks.useLegacy('getMainLinkHtml','profile-v11:getMainLinkHtml',function(oldMain){return function(userObj){
  const u=mergeExt(userObj||{}),link=u.mainLink||{};const label=String(link.label||'').trim(),url=safeUrl(link.url||'');if(!label||!url)return '';
  const style=['minimal','card','glow','solid'].includes(u.mainLinkStyle)?u.mainLinkStyle:'card';
  let a='#ec4899',b='#8b5cf6';try{const cfg=getAvatarFrameConfig(u,u.avatarFrameStyle);a=cfg.start;b=cfg.end}catch(e){}
  const p=platformFor(url),domain=domainFor(url);
  return `<a class="profile-main-link v9-main-link-${style}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="--profile-accent-a:${esc(a)};--profile-accent-b:${esc(b)}"><span class="profile-main-link-icon">${platformIcon(p)}</span><span class="profile-main-link-copy"><span class="profile-main-link-label">${esc(label)}</span>${domain?`<span class="profile-main-link-domain">${esc(domain)}</span>`:''}</span><svg class="profile-main-link-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg></a>`;
};},{priority:100});

function pinnedLinksHtml(u){
  const links=Array.isArray(u.pinnedLinks)?u.pinnedLinks.slice(0,3):[];if(!links.length)return '';
  let a='#ec4899',b='#8b5cf6';try{const cfg=getAvatarFrameConfig(u,u.avatarFrameStyle);a=cfg.start;b=cfg.end}catch(e){}
  return `<div class="v9-pinned-links" style="--v9-a:${esc(a)};--v9-b:${esc(b)}">${links.map(x=>{const url=safeUrl(x.url),lab=String(x.label||'').trim();if(!url||!lab)return '';return `<a class="v9-pinned-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><span class="v9-pinned-icon">${platformIcon(platformFor(url))}</span><span class="v9-pinned-copy"><div class="v9-pinned-label">${esc(lab)}</div><div class="v9-pinned-domain">${esc(domainFor(url))}</div></span></a>`}).join('')}</div>`;
}
function musicHtml(u){
  const m=u.profileMusic||{};const audio=String(m.audio||'').trim(),title=String(m.title||'').trim();if(!audio||!title)return '';
  let a='#ec4899',b='#8b5cf6';try{const cfg=getAvatarFrameConfig(u,u.avatarFrameStyle);a=cfg.start;b=cfg.end}catch(e){}
  const cover=m.cover?`<img class="v9-music-cover" src="${esc(m.cover)}" alt="">`:`<div class="v9-music-cover v9-music-placeholder">${platformIcon('spotify')}</div>`;
  return `<div class="v9-music-card" style="--v9-a:${esc(a)};--v9-b:${esc(b)}">${cover}<div class="v9-music-copy"><div class="v9-music-kicker">Музыка профиля</div><div class="v9-music-title">${esc(title)}</div></div><audio preload="none" src="${esc(audio)}"></audio><button class="v9-music-play" type="button" onclick="toggleV9ProfileMusic(this)" title="Воспроизвести"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7Z"/></svg></button></div>`;
}
window.toggleV9ProfileMusic=function(btn){const card=btn.closest('.v9-music-card'),audio=card&&card.querySelector('audio');if(!audio)return;document.querySelectorAll('.v9-music-card audio').forEach(a=>{if(a!==audio){a.pause();a.currentTime=0}});if(audio.paused){audio.play().catch(()=>{});btn.innerHTML='<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>'}else{audio.pause();btn.innerHTML='<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7Z"/></svg>'}}
// Inventory copies of a gift that have no gift record of their own.
function spareInventory(u){const spare={};(Array.isArray(u.inventory)?u.inventory:[]).forEach(i=>{spare[i]=(spare[i]||0)+1});(Array.isArray(u.receivedGifts)?u.receivedGifts:[]).forEach(g=>{if(g&&spare[g.itemId])spare[g.itemId]-=1});return spare}
function stillOwned(u,g,spare){if(!g)return false;const id=String(g.id||'');const rec=Array.isArray(u.receivedGifts)?u.receivedGifts:[];if(rec.some(x=>x&&String(x.id)===id))return true;if(id.startsWith('inventory:')){return ((spare||spareInventory(u))[g.itemId]||0)>0}return false}
function ownedFavorites(u){const spare=spareInventory(u);return (Array.isArray(u.favoriteGifts)?u.favoriteGifts:[]).filter(g=>stillOwned(u,g,spare))}
function favoriteGiftsHtml(u){const arr=ownedFavorites(u).slice(0,3);if(!arr.length)return '';return `<div class="v9-favorite-gifts"><span class="v9-favorite-gift-title">Любимые</span>${arr.map(g=>`<div class="v9-favorite-gift" title="${esc(g.name||'Подарок')}">${g.img?`<img src="${esc(g.img)}" alt="">`:'🎁'}</div>`).join('')}</div>`}
function profileMetaHtml(u){
  let date='';if(u.createdAt){const d=new Date(u.createdAt);if(!isNaN(d))date=d.toLocaleDateString('ru-RU',{month:'long',year:'numeric'})}
  const views=getViewCount(u.login);
  const cal='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>';
  const eye='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  return `<div class="v9-profile-meta">${date?`<span>${cal}В XNight с ${esc(date)}</span>`:''}<span>${eye}${views.toLocaleString('ru-RU')} просмотров</span></div>`;
}
function getViewCount(login){try{return Number(localStorage.getItem('xnight_profile_views_v1:'+key(login))||0)||0}catch(e){return 0}}
function maybeBumpView(u){const me=currentUser();if(!u||!u.login||!me||key(u.login)===key(me.login)||v9ViewAsOther)return;const once='xnight_viewed_session:'+key(u.login);try{if(sessionStorage.getItem(once))return;sessionStorage.setItem(once,'1');const k='xnight_profile_views_v1:'+key(u.login);localStorage.setItem(k,String(getViewCount(u.login)+1))}catch(e){}}

function normalizeAvatarDecoration(kind){return String(kind||'none')==='stars'?'stars':'none'}
function decorationHtml(kind){
  if(normalizeAvatarDecoration(kind)!=='stars')return '';
  return `<span class="v9-avatar-decoration v9-deco-stars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>`;
}
window.ProfileHooks.useLegacy('getUserAvatarHtml','profile-v11:getUserAvatarHtml',function(oldAvatar){return function(handleOrUser,size=44){
  const raw=typeof handleOrUser==='object'?handleOrUser:(typeof findUserByLogin==='function'?findUserByLogin(handleOrUser):null),u=mergeExt(raw||{});const base=oldAvatar?oldAvatar(u,size):'';
  const deco=normalizeAvatarDecoration(u.avatarDecoration),anim=!!u.animatedGradient,animFrame=anim&&String(u.avatarFrameStyle||'none')!=='none'; if(deco==='none'&&!animFrame)return base;
  let a='#ec4899',b='#8b5cf6';try{const cfg=getAvatarFrameConfig(u,u.avatarFrameStyle);a=cfg.start;b=cfg.end}catch(e){}
  return `<span class="v9-avatar-shell${animFrame?' v9-animated':''}" style="--v9-avatar-size:${Number(size)||44}px;--v9-a:${esc(a)};--v9-b:${esc(b)};width:${Number(size)||44}px;height:${Number(size)||44}px">${animFrame?'<span class="v9-animated-ring"></span>':''}${base}${decorationHtml(deco)}</span>`;
};},{priority:100});
window.ProfileHooks.useLegacy('getGradientNameHtml','profile-v11:getGradientNameHtml',function(oldGradient){return function(name,userObj){const u=mergeExt(userObj||{});const html=oldGradient?oldGradient(name,u):esc(name);return xnAnimateName(html,u)};},{priority:100});
// Premium nickname animation: wraps the rendered name; styles in assets/xnight-redesign.css.
function xnNameGlow(u){const g=u&&u.nameGradient;if(g&&g.enabled&&/^#[0-9a-f]{6}$/i.test(String(g.start||'')))return g.start;const c=String(u&&u.handleColor||'');return /^#[0-9a-f]{3,6}$/i.test(c)?c:'#8b7bff'}
function xnAnimateName(html,u,anim,speed){const a=NAME_ANIMS.includes(anim)?anim:(u&&u.nameAnimation)||'none';if(a==='none')return html;const sp=NAME_SPEEDS.includes(speed)?speed:(u&&u.nameAnimationSpeed)||'normal';return `<span class="xn-name-anim xn-na-${a} xn-ns-${sp}" style="--xn-glow:${xnNameGlow(u)}">${html}</span>`}
window.xnAnimateName=xnAnimateName;

const oldBanner=window.applyBannerVisual;
window.applyBannerVisual=function(el,source,fallback,settings){
  if(oldBanner)oldBanner(el,source,fallback,settings);if(!el)return;
  ['blur','grain','vignette','cinematic'].forEach(x=>el.classList.remove('v9-banner-effect-'+x));
  let effect='none';if(el.id==='liveBannerPreview')effect=val('pageBannerEffect','none');else{const u=mergeExt(displayUser()||{});effect=u.bannerEffect||'none'}
  if(effect!=='none')el.classList.add('v9-banner-effect-'+effect);
  const vid=el.querySelector('video');
  if(vid){vid.style.filter=effect==='blur'?'blur(3px)':effect==='cinematic'?'saturate(.82) contrast(1.13) brightness(.88)':'';vid.style.transform=effect==='blur'?'scale(1.035)':'';}
  // Base v8 uses background for images. For filter effects make a media layer from it.
  const bg=el.style.backgroundImage;
  // Is this the hardcoded default (dark) banner? Its start colour is #181826,
  // which the browser serialises as rgb(24, 24, 38). Tag it so the white theme
  // can recolour it without touching real user banners (images / picked colours).
  const isDefaultBanner=!!bg&&(/#181826/i.test(bg)||/\b24,\s*24,\s*38\b/.test(bg))&&!/url\(/i.test(bg);
  if(bg&&bg!=='none'&&!el.querySelector('.banner-media-layer')){const layer=document.createElement('div');layer.className='banner-media-layer'+(isDefaultBanner?' banner-default':'');layer.style.backgroundImage=bg;layer.style.backgroundPosition=el.style.backgroundPosition||'center';layer.style.backgroundSize='cover';el.style.backgroundImage='none';el.prepend(layer)}
  if(!el.querySelector('.v9-banner-fx')){const fx=document.createElement('div');fx.className='v9-banner-fx';el.appendChild(fx)}
};

function buildV11Flow(bioId,statusId,mainLinkId,socialId,extrasId,flowId,quickId){
  const bio=document.getElementById(bioId);if(!bio)return;
  let flow=document.getElementById(flowId);
  if(!flow){flow=document.createElement('div');flow.id=flowId;flow.className='v11-profile-flow';bio.insertAdjacentElement('afterend',flow)}
  let quick=document.getElementById(quickId);
  if(!quick){quick=document.createElement('div');quick.id=quickId;quick.className='v11-profile-quick-row';flow.appendChild(quick)}
  const status=document.getElementById(statusId);if(status&&status.parentElement!==quick)quick.appendChild(status);
  const main=document.getElementById(mainLinkId);if(main&&main.parentElement!==quick)quick.appendChild(main);
  let extras=document.getElementById(extrasId);
  if(!extras){extras=document.createElement('div');extras.id=extrasId}
  if(extras.parentElement!==flow)flow.appendChild(extras);
  const social=document.getElementById(socialId);if(social&&social.parentElement!==flow)flow.appendChild(social);
}
function ensureProfileSlots(){
  buildV11Flow('profileBio','profileCustomStatus','profileMainLink','profileSocialLinks','v9ProfileExtras','v11ProfileFlow','v11ProfileQuickRow');
  buildV11Flow('liveBioPreview','liveStatusPreview','liveMainLinkPreview','liveSocialPreview','v9LiveExtras','v11LiveFlow','v11LiveQuickRow');
}
function renderExtras(target,u){if(!target)return;target.innerHTML=musicHtml(u)+pinnedLinksHtml(u)+favoriteGiftsHtml(u)+profileMetaHtml(u)}

function injectEditor(){
  const mainLabel=document.getElementById('pageMainLinkLabel');if(!mainLabel||document.getElementById('v9MainLinkStyles'))return;
  const mainCard=mainLabel.closest('.form-field-card');
  mainCard.insertAdjacentHTML('beforeend',`<div id="v9MainLinkStyles" style="margin-top:12px"><div style="font-size:12.5px;font-weight:800;margin-bottom:8px;color:var(--text-main)">Стиль главной ссылки</div><div class="v9-style-row">${['minimal','card','glow','solid'].map(x=>`<button type="button" id="v9LinkStyle_${x}" class="v9-style-btn" onclick="setV9LinkStyle('${x}')">${x[0].toUpperCase()+x.slice(1)}</button>`).join('')}</div></div>`);
  mainCard.insertAdjacentHTML('afterend',`
  <div class="form-field-card" id="v9PinnedLinksCard"><div class="form-label">Закреплённые ссылки — до 3</div><div class="edit-section-caption" style="margin-top:0">Иконка Telegram / GitHub / YouTube / Discord / Steam и других сервисов определяется автоматически по URL.</div><div style="display:grid;gap:9px;margin-top:10px">${[1,2,3].map(i=>`<div class="v9-link-edit-row"><input class="input" id="v9PinnedLabel${i}" maxlength="26" placeholder="Название ${i}" oninput="updateLivePreviewFromInputs()"><input class="input" id="v9PinnedUrl${i}" placeholder="https://..." oninput="updateLivePreviewFromInputs()"></div>`).join('')}</div></div>
  <div class="form-field-card" id="v9MusicCardEdit"><div class="form-label">Музыка профиля</div><input class="input" id="v9MusicTitle" maxlength="48" placeholder="Название трека" oninput="updateLivePreviewFromInputs()"><input class="input" id="v9MusicUrl" style="margin-top:9px" placeholder="Ссылка на MP3/OGG или загрузите файл ниже" oninput="v9MusicAudioData='';updateLivePreviewFromInputs()"><div class="v9-control-grid" style="margin-top:9px"><label class="file-select-btn"><span>Загрузить аудио</span><input type="file" id="v9MusicFile" accept="audio/*" style="display:none"></label><label class="file-select-btn"><span>Обложка</span><input type="file" id="v9MusicCoverFile" accept="image/*" style="display:none"></label></div><input class="input" id="v9MusicCoverUrl" style="margin-top:9px" placeholder="Или URL обложки" oninput="v9MusicCoverData='';updateLivePreviewFromInputs()"><div class="v9-file-note">Аудио не запускается автоматически. Аудиофайл — до 2.5 МБ.</div></div>
  <div class="form-field-card" id="v9DecoCard" data-premium-card><div class="form-label">Декорация аватара</div><div class="v9-style-row">${[['none','Нет'],['stars','Звёзды']].map(([k,n])=>`<button type="button" id="v9Deco_${k}" class="v9-style-btn" onclick="setV9Decoration('${k}')">${n}</button>`).join('')}</div><label style="display:flex;align-items:center;gap:9px;margin-top:14px;font-size:13px;font-weight:750"><input type="checkbox" id="v9AnimatedGradient" style="width:18px;height:18px;accent-color:#ec4899" onchange="updateLivePreviewFromInputs()"> Анимированная рамка аватара</label></div>

  <div class="form-field-card" id="xnNameAnimCard" data-premium-card><div class="form-label">Анимация ника</div><div class="xn-name-anim-preview" id="xnNameAnimPreview"></div><div class="v9-style-row xn-anim-row">${[['none','Без анимации'],['shift','Переливание'],['shine','Блик'],['pulse','Пульс'],['neon','Неон'],['aurora','Аврора'],['glitch','Глитч']].map(([k,n])=>`<button type="button" id="xnNameAnim_${k}" class="v9-style-btn" onclick="setXnNameAnim('${k}')">${n}</button>`).join('')}</div><div class="form-label" style="margin-top:14px">Скорость</div><div class="v9-style-row">${[['slow','Медленно'],['normal','Обычно'],['fast','Быстро']].map(([k,n])=>`<button type="button" id="xnNameSpeed_${k}" class="v9-style-btn" onclick="setXnNameSpeed('${k}')">${n}</button>`).join('')}</div><input type="hidden" id="xnNameAnim" value="none"><input type="hidden" id="xnNameAnimSpeed" value="normal"></div>
  <div class="form-field-card"><div class="form-label">Любимые подарки</div><div class="edit-section-caption" style="margin-top:0">Выберите до 3 подарков из своей коллекции — они появятся компактно под био.</div><div class="v9-gift-picker" id="v9GiftPicker"><span style="color:var(--text-muted);font-size:12px">Загрузка подарков…</span></div></div>
  <div class="form-field-card"><div class="form-label">Предпросмотр</div><button type="button" class="submit-button" style="margin-top:0;background:var(--input-bg);color:var(--text-main);border:1px solid var(--border-color)" onclick="openV9ViewAsOther()">Посмотреть профиль глазами другого пользователя</button><div class="edit-section-caption">Откроется сохранённая версия профиля без кнопок владельца и управления постами.</div></div>`);

  const bannerDim=document.getElementById('pageBannerDim');const bannerCard=bannerDim&&bannerDim.closest('.form-field-card');
  if(bannerCard&&!document.getElementById('pageBannerEffect'))bannerCard.insertAdjacentHTML('beforeend',`<div id="v9BannerEffectBlock" data-premium-inline style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-color)"><div style="font-size:13px;font-weight:800;margin-bottom:8px">Пресет баннера</div><div class="v9-style-row">${['none','blur','grain','vignette','cinematic'].map(k=>`<button type="button" id="v9Banner_${k}" class="v9-style-btn" onclick="setV9BannerEffect('${k}')">${k==='none'?'Без эффекта':k[0].toUpperCase()+k.slice(1)}</button>`).join('')}</div><input type="hidden" id="pageBannerEffect" value="none"></div>`);

  const f=document.getElementById('v9MusicFile');if(f)f.addEventListener('change',e=>readAudioFile(e.target.files&&e.target.files[0]));
  const c=document.getElementById('v9MusicCoverFile');if(c)c.addEventListener('change',e=>readCoverFile(e.target.files&&e.target.files[0]));
}
function readAudioFile(file){if(!file)return;if(file.size>2.5*1024*1024){if(typeof showCustomMessage==='function')showCustomMessage('Аудиофайл — максимум 2.5 МБ.',true);return}const r=new FileReader();r.onload=e=>{v9MusicAudioData=e.target.result;setVal('v9MusicUrl','Локальный аудиофайл');updateLivePreviewFromInputs()};r.readAsDataURL(file)}
function readCoverFile(file){if(!file)return;if(file.size>1.2*1024*1024){if(typeof showCustomMessage==='function')showCustomMessage('Обложка — максимум 1.2 МБ.',true);return}const r=new FileReader();r.onload=e=>{v9MusicCoverData=e.target.result;setVal('v9MusicCoverUrl','Локальная обложка');updateLivePreviewFromInputs()};r.readAsDataURL(file)}
window.setV9LinkStyle=function(k){setVal('v9MainLinkStyle',k);setActiveGroup('v9LinkStyle_',['minimal','card','glow','solid'],k);updateLivePreviewFromInputs()}
window.setV9Decoration=function(k){k=normalizeAvatarDecoration(k);setVal('v9AvatarDecoration',k);setActiveGroup('v9Deco_',['none','stars'],k);updateLivePreviewFromInputs()}
window.setV9BannerEffect=function(k){setVal('pageBannerEffect',k);setActiveGroup('v9Banner_',['none','blur','grain','vignette','cinematic'],k);updateLivePreviewFromInputs()}

function extFromEditor(base){
  const pins=[];for(let i=1;i<=3;i++){const label=val('v9PinnedLabel'+i).trim(),url=safeUrl(val('v9PinnedUrl'+i));if(label&&url)pins.push({label,url})}
  return {
    mainLinkStyle:val('v9MainLinkStyle','card'),pinnedLinks:pins,avatarDecoration:normalizeAvatarDecoration(val('v9AvatarDecoration','none')),animatedGradient:checked('v9AnimatedGradient'),bannerEffect:val('pageBannerEffect','none'),
    profileMusic:{title:val('v9MusicTitle').trim(),audio:v9MusicAudioData||safeUrl(val('v9MusicUrl')),cover:v9MusicCoverData||safeUrl(val('v9MusicCoverUrl'))},favoriteGifts:v9FavoriteGiftSelection.slice(0,3)
  };
}
function populateEditor(u){
  const x=readExt(u.login);const st=x.mainLinkStyle||'card';
  if(!document.getElementById('v9MainLinkStyle')){const h=document.createElement('input');h.type='hidden';h.id='v9MainLinkStyle';document.body.appendChild(h)}setVal('v9MainLinkStyle',st);setActiveGroup('v9LinkStyle_',['minimal','card','glow','solid'],st);
  const pins=Array.isArray(x.pinnedLinks)?x.pinnedLinks:[];for(let i=1;i<=3;i++){setVal('v9PinnedLabel'+i,pins[i-1]?.label||'');setVal('v9PinnedUrl'+i,pins[i-1]?.url||'')}
  const m=x.profileMusic||{};v9MusicAudioData=String(m.audio||'').startsWith('data:')?m.audio:'';v9MusicCoverData=String(m.cover||'').startsWith('data:')?m.cover:'';setVal('v9MusicTitle',m.title||'');setVal('v9MusicUrl',v9MusicAudioData?'Локальный аудиофайл':m.audio||'');setVal('v9MusicCoverUrl',v9MusicCoverData?'Локальная обложка':m.cover||'');
  if(!document.getElementById('v9AvatarDecoration')){const h=document.createElement('input');h.type='hidden';h.id='v9AvatarDecoration';document.body.appendChild(h)}const px=premiumExt(u);const deco=normalizeAvatarDecoration(px.avatarDecoration);setVal('v9AvatarDecoration',deco);setActiveGroup('v9Deco_',['none','stars'],deco);setChecked('v9AnimatedGradient',px.animatedGradient);setVal('xnNameAnim',px.nameAnimation);setVal('xnNameAnimSpeed',px.nameAnimationSpeed);setActiveGroup('xnNameAnim_',NAME_ANIMS,px.nameAnimation);setActiveGroup('xnNameSpeed_',NAME_SPEEDS,px.nameAnimationSpeed);xnRenderNamePreview();
  setVal('pageBannerEffect',px.bannerEffect);setActiveGroup('v9Banner_',['none','blur','grain','vignette','cinematic'],px.bannerEffect);
  v9FavoriteGiftSelection=ownedFavorites({...u,favoriteGifts:x.favoriteGifts}).slice(0,3);if(Array.isArray(x.favoriteGifts)&&x.favoriteGifts.length!==v9FavoriteGiftSelection.length){writeExt(u.login,{...x,favoriteGifts:v9FavoriteGiftSelection})}renderGiftPicker(u);
}
async function renderGiftPicker(u){const box=document.getElementById('v9GiftPicker');if(!box)return;let map={};try{if(typeof fetchShopItems==='function'){const items=await fetchShopItems();items.forEach(i=>map[i.id]=i)}}catch(e){}
  const rec=Array.isArray(u.receivedGifts)?u.receivedGifts:[],seen=new Set(),opts=[];rec.forEach(g=>{if(!g)return;const id=String(g.id||g.itemId||'');if(!id||seen.has(id))return;seen.add(id);const it=map[g.itemId]||g;opts.push({id,itemId:g.itemId||id,name:(g.upgrade&&g.upgrade.title)||it.name||'Подарок',img:(g.upgrade&&g.upgrade.img)||it.img||g.img||''})});
  const cosmeticIds=new Set(['vip_badge','gold_border','neon_banner','pro_title','legend_title']);
  // Only inventory copies without a gift record: a bought gift is listed once.
  const spare=spareInventory(u);
  (Array.isArray(u.inventory)?u.inventory:[]).forEach((itemId,idx)=>{if(!itemId||cosmeticIds.has(itemId)||!(spare[itemId]>0))return;spare[itemId]-=1;const id='inventory:'+itemId+':'+idx;if(seen.has(id))return;seen.add(id);const it=map[itemId]||{};opts.push({id,itemId,name:it.name||String(itemId),img:it.img||''})});
  if(!opts.length){box.innerHTML='<span style="color:var(--text-muted);font-size:12px">Пока нет полученных подарков для выбора.</span>';return}
  box.innerHTML=opts.map((g,i)=>`<button type="button" class="v9-gift-pick${v9FavoriteGiftSelection.some(x=>String(x.id)===String(g.id))?' active':''}" data-i="${i}" title="${esc(g.name)}">${g.img?`<img src="${esc(g.img)}">`:'🎁'}</button>`).join('');box.querySelectorAll('.v9-gift-pick').forEach(btn=>btn.addEventListener('click',()=>{const g=opts[Number(btn.dataset.i)];const idx=v9FavoriteGiftSelection.findIndex(x=>String(x.id)===String(g.id));if(idx>=0)v9FavoriteGiftSelection.splice(idx,1);else if(v9FavoriteGiftSelection.length<3)v9FavoriteGiftSelection.push(g);else{if(typeof showCustomMessage==='function')showCustomMessage('Можно выбрать максимум 3 любимых подарка.',true)};renderGiftPicker(u);updateLivePreviewFromInputs()}))
}

window.ProfileHooks.useLegacy('openFullEditProfilePage','profile-v11:openFullEditProfilePage',function(oldOpen){return function(){injectEditor();const r=oldOpen&&oldOpen.apply(this,arguments);const u=currentUser();if(u){populateEditor(u);setTimeout(()=>{if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs()},0)}return r};},{priority:100});
window.ProfileHooks.useLegacy('updateLivePreviewFromInputs','profile-v11:updateLivePreviewFromInputs',function(oldUpdate){return function(){const r=oldUpdate&&oldUpdate.apply(this,arguments);ensureProfileSlots();const u=currentUser();if(u){const merged={...mergeExt(u),...extFromEditor(u)};renderExtras(document.getElementById('v9LiveExtras'),merged);const liveMain=document.getElementById('liveMainLinkPreview');if(liveMain){const html=getMainLinkHtml(merged);liveMain.innerHTML=html;liveMain.style.display=html?'block':'none'}const liveName=document.getElementById('liveNamePreview');if(liveName&&merged.animatedGradient){const sp=liveName.querySelector('span[style*="background-image"]');if(sp)sp.classList.add('v9-animated-name')}const av=document.getElementById('liveAvatarPreview');if(av){
const editing=!!document.getElementById('editProfilePageTabContent')?.classList.contains('active-tab');
if(!editing){
const sz=Math.max(72,Math.round(av.getBoundingClientRect().width||88));
if(typeof liveUploadedAvatar!=='undefined'&&liveUploadedAvatar)merged.avatarImg=liveUploadedAvatar;
av.innerHTML=getUserAvatarHtml(merged,sz);
av.style.setProperty('background','transparent','important');
av.style.setProperty('border','0','important');
av.style.setProperty('box-shadow','none','important');
av.style.setProperty('overflow','visible','important');
}
}}
  return r};},{priority:100});
window.ProfileHooks.useLegacy('saveFullProfileChangesFromPage','profile-v11:saveFullProfileChangesFromPage',function(oldSave){return async function(){const u=currentUser();if(u){const ext=extFromEditor(u);writeExt(u.login,ext)}const r=oldSave?await oldSave.apply(this,arguments):undefined;const fresh=currentUser();if(fresh){const ext=extFromEditor(fresh);writeExt(fresh.login,ext)}return r};},{priority:100});

function renderProfileExtension(){ensureProfileSlots();const u=mergeExt(displayUser()||{});if(!u||!u.login)return;maybeBumpView(u);renderExtras(document.getElementById('v9ProfileExtras'),u);const name=document.getElementById('profileName');if(name&&u.animatedGradient){const sp=name.querySelector('span[style*="background-image"]');if(sp)sp.classList.add('v9-animated-name')}
  if(v9ViewAsOther){document.body.classList.add('v9-view-as-other');const act=document.getElementById('profileActionBtnArea');if(act)act.innerHTML='<button class="profile-follow-btn" disabled style="opacity:.75">Читать</button><button class="profile-edit-btn" disabled style="opacity:.75">Написать</button><button class="profile-edit-btn" onclick="closeV9ViewAsOther()">Выйти из предпросмотра</button>';const header=document.getElementById('profileCardHeader');if(header&&!document.getElementById('v9PreviewOtherBar'))header.insertAdjacentHTML('afterbegin','<div id="v9PreviewOtherBar" class="v9-preview-other-bar"><span>Предпросмотр: так профиль видят другие пользователи</span><button onclick="closeV9ViewAsOther()" style="border:0;background:transparent;color:var(--text-main);font-weight:800;cursor:pointer">Закрыть</button></div>')}
  else{document.body.classList.remove('v9-view-as-other');document.getElementById('v9PreviewOtherBar')?.remove()}
}
window.ProfileHooks.useLegacy('renderProfileView','profile-v11:renderProfileView',function(oldRender){return function(){const r=oldRender&&oldRender.apply(this,arguments);renderProfileExtension();return r};},{priority:100});
window.openV9ViewAsOther=function(){v9ViewAsOther=true;if(typeof viewingUserHandle!=='undefined')viewingUserHandle=null;if(typeof switchDockTab==='function')switchDockTab('profile');if(typeof renderProfileView==='function')renderProfileView()};
window.closeV9ViewAsOther=function(){v9ViewAsOther=false;document.body.classList.remove('v9-view-as-other');if(typeof renderProfileView==='function')renderProfileView()};

function init(){injectEditor();ensureProfileSlots();const u=currentUser();if(u&&document.getElementById('editProfilePageTabContent')?.classList.contains('active'))populateEditor(u);if(document.getElementById('profileTabContent')?.classList.contains('active'))renderProfileExtension()}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else setTimeout(init,0);

// Premium nickname animation editor.
function xnRenderNamePreview(){const box=document.getElementById('xnNameAnimPreview');if(!box)return;const u=mergeExt(currentUser()||{});const name=(document.getElementById('pageEditName')||{}).value||u.name||u.login||'Ваш ник';const base=typeof getGradientNameHtml==='function'?getGradientNameHtml(name,{...u,nameAnimation:'none'}):esc(name);box.innerHTML=xnAnimateName(base,u,val('xnNameAnim','none'),val('xnNameAnimSpeed','normal'))}
window.setXnNameAnim=function(k){if(!NAME_ANIMS.includes(k))k='none';setVal('xnNameAnim',k);setActiveGroup('xnNameAnim_',NAME_ANIMS,k);xnRenderNamePreview();if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs()};
window.setXnNameSpeed=function(k){if(!NAME_SPEEDS.includes(k))k='normal';setVal('xnNameAnimSpeed',k);setActiveGroup('xnNameSpeed_',NAME_SPEEDS,k);xnRenderNamePreview()};
})();
