(function(){
'use strict';

function arrangeProfileMeta(){
  const avatarWrap = document.querySelector('#profileTabContent .profile-avatar-wrap');
  const level = document.getElementById('v13ProfileLevel');
  if(!avatarWrap || !level) return;

  let meta = document.getElementById('v27AvatarMeta');
  if(!meta){
    meta = document.createElement('div');
    meta.id = 'v27AvatarMeta';
    meta.setAttribute('aria-label', 'Уровень пользователя');
    avatarWrap.appendChild(meta);
  } else if(meta.parentElement !== avatarWrap){
    avatarWrap.appendChild(meta);
  }

  // v1.27.2: presence belongs after the profile name/badges; compact text is styled by app.html.
  // Remove any stale/legacy copy previously moved under the avatar.
  meta.querySelectorAll('#profileLastSeen, .profile-presence-inline').forEach(function(node){
    node.remove();
  });

  if(level.parentElement !== meta) meta.appendChild(level);
}

function patchRender(name){
if(!window.ProfileHooks||typeof window.ProfileHooks.useLegacy!=='function')return;
window.ProfileHooks.useLegacy(name,'profile-v27-layout:'+name,function(original){
if(typeof original!=='function'||original.__v271Patched)return original;
const wrapped=function(){
const result=original.apply(this,arguments);
requestAnimationFrame(arrangeProfileMeta);
setTimeout(arrangeProfileMeta,0);
return result;
};
wrapped.__v271Patched=true;
return wrapped;
},{priority:400});
}

function init(){
  patchRender('renderProfileView');
  patchRender('renderV13Profile');
  arrangeProfileMeta();
  setTimeout(arrangeProfileMeta, 60);
  setTimeout(arrangeProfileMeta, 250);
}

if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true});
else init();
window.addEventListener('popstate', function(){ setTimeout(arrangeProfileMeta, 0); });
})();
