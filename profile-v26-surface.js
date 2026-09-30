(function(){
'use strict';
/* XNIGHT v1.29 Render Performance Core */

/* XNight v26 — profile surface background + photo effect presets. */
const PREFIX='xnight_profile_v12:'; // keep v12 key so existing color settings survive the upgrade
let editorImageData='';
let editorImageName='';

function key(login){return String(login||'').trim().toLowerCase().replace(/^@+/,'')}
function currentUser(){return typeof getFreshActiveUser==='function'?getFreshActiveUser():typeof getActiveSession==='function'?getActiveSession():null}
function displayUser(){
  const me=currentUser(); if(!me)return null;
  const vh=(typeof viewingUserHandle!=='undefined'?viewingUserHandle:null);
  if(vh&&String(vh).toLowerCase()!==String(me.login||'').toLowerCase()&&typeof findUserByLogin==='function')return findUserByLogin(vh)||me;
  return me;
}
function read(login){const k=key(login);if(!k)return {};try{const x=JSON.parse(localStorage.getItem(PREFIX+k)||'{}');return x&&typeof x==='object'?x:{}}catch(e){return {}}}
function write(login,obj){
  const k=key(login);if(!k)return false;
  try{localStorage.setItem(PREFIX+k,JSON.stringify(obj||{}));return true}catch(e){
    notify('Не удалось сохранить фото фона: хранилище браузера заполнено. Попробуйте фото меньшего размера.',true);return false;
  }
}
function notify(msg,isError){
  if(typeof showCustomMessage==='function'){try{showCustomMessage(msg,!!isError);return}catch(e){}}
  if(typeof showToast==='function'){try{showToast(msg);return}catch(e){}}
  if(isError)alert(msg);
}
function val(id,d=''){const e=document.getElementById(id);return e?e.value:d}
function checked(id){const e=document.getElementById(id);return !!(e&&e.checked)}
function setVal(id,v){const e=document.getElementById(id);if(e)e.value=v==null?'':v}
function setChecked(id,v){const e=document.getElementById(id);if(e)e.checked=!!v}
function clamp(n,min,max,def){n=Number(n);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):def}

function normalize(h){
  const x=h&&typeof h==='object'?h:{};
  const imageData=String(x.imageData||'');
  // The account stores the photo as a file under /uploads (the server turns
  // data: URIs into files), so a saved background is a path, not data:image.
  const hasImage=/^data:image\//i.test(imageData)||/^\/uploads\/[\w\/.-]+$/i.test(imageData)||/^https:\/\/[^"'()\s]+$/i.test(imageData);
  let mode=(x.mode==='custom'?'custom':x.mode==='image'&&hasImage?'image':'theme');
  return {
    mode,
    gradient:x.gradient!==false,
    start:/^#[0-9a-f]{6}$/i.test(String(x.start||''))?x.start:'#111318',
    end:/^#[0-9a-f]{6}$/i.test(String(x.end||''))?x.end:'#171922',
    preset:String(x.preset||'theme'),
    imageData:hasImage?imageData:'',
    imagePositionY:clamp(x.imagePositionY,0,100,50),
    imageDim:clamp(x.imageDim,0,75,28),
    imageEffect:['none','blur','grain','vignette','cinematic'].includes(String(x.imageEffect||''))?String(x.imageEffect):'none'
  };
}
const PRESETS={
  theme:{mode:'theme',gradient:false,start:'#0c0c0e',end:'#0c0c0e'},
  black:{mode:'custom',gradient:false,start:'#08090b',end:'#08090b'},
  graphite:{mode:'custom',gradient:true,start:'#101216',end:'#191b21'},
  midnight:{mode:'custom',gradient:true,start:'#0a1020',end:'#111a2d'},
  plum:{mode:'custom',gradient:true,start:'#17101d',end:'#24142c'},
  emerald:{mode:'custom',gradient:true,start:'#0c1512',end:'#10231d'}
};

function currentHeaderFromEditor(){
  const mode=val('v25SurfaceMode','theme');
  return normalize({
    mode,
    gradient:checked('v25HeaderBgGradient'),
    start:val('v25HeaderBgStart','#111318'),
    end:val('v25HeaderBgEnd','#171922'),
    preset:val('v25HeaderBgPreset','custom'),
    imageData:editorImageData,
    imagePositionY:val('v25SurfacePositionY','50'),
    imageDim:val('v25SurfaceDim','28'),
    imageEffect:val('v26SurfacePhotoEffect','none')
  });
}
function setPresetActive(preset){
  Object.keys(PRESETS).forEach(k=>{const b=document.getElementById('v25HeaderPreset_'+k);if(b)b.classList.toggle('active',k===preset)});
}
function setModeActive(mode){
  const color=document.getElementById('v25SurfaceModeColorBtn');
  const image=document.getElementById('v25SurfaceModeImageBtn');
  if(color)color.classList.toggle('active',mode!=='image');
  if(image)image.classList.toggle('active',mode==='image');
  const photoControls=document.getElementById('v25SurfacePhotoControls');
  const colorControls=document.getElementById('v25SurfaceColorControls');
  if(photoControls)photoControls.style.display=mode==='image'?'block':'none';
  if(colorControls)colorControls.style.display=mode==='image'?'none':'block';
}
function setPhotoEffectActive(effect){
  const active=['none','blur','grain','vignette','cinematic'].includes(effect)?effect:'none';
  ['none','blur','grain','vignette','cinematic'].forEach(k=>{
    const b=document.getElementById('v26SurfaceEffect_'+k);if(b)b.classList.toggle('active',k===active);
  });
}
window.setV26SurfacePhotoEffect=function(effect){
  const next=['none','blur','grain','vignette','cinematic'].includes(effect)?effect:'none';
  setVal('v26SurfacePhotoEffect',next);setPhotoEffectActive(next);
  if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs();
};

function updateValueLabels(){
  const p=document.getElementById('v25SurfacePositionY');
  const d=document.getElementById('v25SurfaceDim');
  const pv=document.getElementById('v25SurfacePositionYValue');
  const dv=document.getElementById('v25SurfaceDimValue');
  if(p&&pv)pv.textContent=Math.round(Number(p.value)||0)+'%';
  if(d&&dv)dv.textContent=Math.round(Number(d.value)||0)+'%';
}
function updatePhotoState(){
  const thumb=document.getElementById('v25SurfacePhotoThumb');
  const state=document.getElementById('v25SurfacePhotoState');
  const remove=document.getElementById('v25SurfaceRemovePhoto');
  if(thumb){
    thumb.style.backgroundImage=editorImageData?`url("${editorImageData}")`:'none';
    thumb.classList.toggle('has-photo',!!editorImageData);
  }
  if(state){
    state.textContent=editorImageData?(editorImageName||'Фото установлено'):'Фото не выбрано';
    state.title=editorImageName||'';
  }
  if(remove)remove.style.display=editorImageData?'inline-flex':'none';
}

window.setV25HeaderPreset=function(name){
  const p=PRESETS[name]||PRESETS.theme;
  setVal('v25SurfaceMode',p.mode);
  setVal('v25HeaderBgPreset',name);
  setVal('v25HeaderBgStart',p.start);
  setVal('v25HeaderBgEnd',p.end);
  setChecked('v25HeaderBgGradient',p.gradient);
  setPresetActive(name);setModeActive(p.mode);
  if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs();
};
window.v25HeaderCustomChanged=function(){
  setVal('v25SurfaceMode','custom');setVal('v25HeaderBgPreset','custom');
  setPresetActive('custom');setModeActive('custom');
  if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs();
};
window.v25SurfaceControlsChanged=function(){
  updateValueLabels();
  if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs();
};
window.v25UseColorSurface=function(){
  const preset=val('v25HeaderBgPreset','theme');
  const next=preset==='theme'?'theme':'custom';
  setVal('v25SurfaceMode',next);setModeActive(next);
  if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs();
};
window.v25UsePhotoSurface=function(){
  if(!editorImageData){const input=document.getElementById('v25SurfacePhotoInput');if(input)input.click();return;}
  setVal('v25SurfaceMode','image');setModeActive('image');
  if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs();
};
window.v25RemoveSurfacePhoto=function(){
  editorImageData='';editorImageName='';
  setVal('v25SurfaceMode',val('v25HeaderBgPreset','theme')==='theme'?'theme':'custom');
  const file=document.getElementById('v25SurfacePhotoInput');if(file)file.value='';
  updatePhotoState();setModeActive(val('v25SurfaceMode','theme'));
  if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs();
};

async function compressImageFile(file){
  if(!file||!/^image\//i.test(file.type||''))throw new Error('Выберите изображение.');
  if(file.size>14*1024*1024)throw new Error('Фото слишком большое. Максимум 14 МБ.');
  const src=await new Promise((resolve,reject)=>{
    const r=new FileReader();r.onload=()=>resolve(String(r.result||''));r.onerror=()=>reject(new Error('Не удалось прочитать фото.'));r.readAsDataURL(file);
  });
  const img=await new Promise((resolve,reject)=>{
    const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(new Error('Не удалось открыть фото.'));i.src=src;
  });
  const max=1600;const scale=Math.min(1,max/Math.max(img.naturalWidth||1,img.naturalHeight||1));
  const w=Math.max(1,Math.round((img.naturalWidth||1)*scale));const h=Math.max(1,Math.round((img.naturalHeight||1)*scale));
  try{
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,w,h);
    let out=canvas.toDataURL('image/webp',.84);
    if(!/^data:image\/webp/i.test(out))out=canvas.toDataURL('image/jpeg',.84);
    return out;
  }catch(e){return src;}
}
window.v25HandleSurfacePhoto=async function(event){
  const input=event&&event.target;const file=input&&input.files&&input.files[0];if(!file)return;
  try{
    const data=await compressImageFile(file);
    editorImageData=data;editorImageName=file.name||'Фото установлено';
    setVal('v25SurfaceMode','image');setModeActive('image');updatePhotoState();
    if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs();
  }catch(e){notify(e&&e.message?e.message:'Не удалось загрузить фото.',true);if(input)input.value='';}
};

function cssBackground(cfg){if(cfg.mode!=='custom')return '';return cfg.gradient?`linear-gradient(135deg, ${cfg.start}, ${cfg.end})`:cfg.start}
function removeMediaLayer(el){if(!el)return;const old=el.querySelector(':scope > .v25-profile-surface-media');if(old)old.remove()}
const v129SurfaceState=new WeakMap();
function ensureMediaLayer(el){
if(!el)return null;
let layer=el.querySelector(':scope > .v25-profile-surface-media');
if(!layer){layer=document.createElement('div');layer.className='v25-profile-surface-media';el.prepend(layer)}
let photo=layer.querySelector(':scope > .v26-surface-photo');
if(!photo){photo=document.createElement('div');photo.className='v26-surface-photo';layer.appendChild(photo)}
let dim=layer.querySelector(':scope > .v26-surface-dim');
if(!dim){dim=document.createElement('div');dim.className='v26-surface-dim';layer.appendChild(dim)}
let fx=layer.querySelector(':scope > .v26-surface-fx');
if(!fx){fx=document.createElement('div');fx.className='v26-surface-fx';layer.appendChild(fx)}
return {layer,photo,dim,fx};
}
function hideMediaLayer(el){const layer=el&&el.querySelector(':scope > .v25-profile-surface-media');if(layer)layer.style.display='none'}
function restoreTheme(el){
  el.style.removeProperty('background');
  try{
    const u=el.id==='livePreviewCard'?currentUser():displayUser();
    if(typeof applyProfileThemeToCard==='function'&&u)applyProfileThemeToCard(el,u.profileTheme||'default');
  }catch(e){}
}
function applyToCard(el,cfg){
  if(!el)return;
  hideMediaLayer(el);
  el.classList.remove('v25-surface-image');
  restoreTheme(el);
  el.dataset.v25Surface='theme';
  v129SurfaceState.set(el,{mode:'theme'});
}

// The old colour/photo editor UI was replaced by the Premium «Фото шапки
// профиля» card (assets/premium-profile-photo-v1.js), but this module still
// keeps its state in these fields — without them picking a photo did nothing.
function injectEditor(){
  if(document.getElementById('v25SurfaceMode'))return;
  const box=document.createElement('div');
  box.id='v26SurfaceState';box.hidden=true;
  box.innerHTML='<input type="hidden" id="v25SurfaceMode" value="theme">'
    +'<input type="hidden" id="v25HeaderBgPreset" value="theme">'
    +'<input type="hidden" id="v25HeaderBgStart" value="#111318">'
    +'<input type="hidden" id="v25HeaderBgEnd" value="#171922">'
    +'<input type="checkbox" id="v25HeaderBgGradient" checked>'
    +'<input type="hidden" id="v25SurfacePositionY" value="50">'
    +'<input type="hidden" id="v25SurfaceDim" value="28">'
    +'<input type="hidden" id="v26SurfacePhotoEffect" value="none">';
  (document.body||document.documentElement).appendChild(box);
}

function populate(u){
    if(!u || !u.login) return;

    // v1.30.6:
    // getUserConfig() prefers user.profileSurface from server.
    // localStorage is only a fallback cache.
    const cfg = getUserConfig(u);

    editorImageData =
        cfg.imageData || '';

    editorImageName =
        editorImageData
            ? 'Сохранённое фото'
            : '';

    setVal(
        'v25SurfaceMode',
        cfg.mode
    );

    setVal(
        'v25HeaderBgPreset',
        cfg.preset || 'custom'
    );

    setVal(
        'v25HeaderBgStart',
        cfg.start
    );

    setVal(
        'v25HeaderBgEnd',
        cfg.end
    );

    setChecked(
        'v25HeaderBgGradient',
        cfg.gradient
    );

    setVal(
        'v25SurfacePositionY',
        cfg.imagePositionY
    );

    setVal(
        'v25SurfaceDim',
        cfg.imageDim
    );

    setVal(
        'v26SurfacePhotoEffect',
        cfg.imageEffect || 'none'
    );

    setPresetActive(
        cfg.preset || 'custom'
    );

    setModeActive(
        cfg.mode
    );

    setPhotoEffectActive(
        cfg.imageEffect || 'none'
    );

    updateValueLabels();
    updatePhotoState();
}
function saveFor(login){
    if(!login) return null;

    const prev = read(login);

    const next = {
        ...prev,
        headerBackground:
            currentHeaderFromEditor()
    };

    if(!write(login, next)){
        return null;
    }

    const u = currentUser();

    // v1.30.5:
    // only an explicit editor Save may create
    // a server-persistable surface draft.
    window.__xnightProfileSurfaceDraft = {
        login: key(login),
        userId:
            u && u.id != null
                ? String(u.id)
                : '',
        record: next,
        createdAt: Date.now()
    };

    return next;
}
function getUserConfig(u){
    if(!u){
        return normalize(null);
    }

    const server =
        u.profileSurface
        && u.profileSurface.headerBackground
        && typeof u.profileSurface.headerBackground === 'object'
            ? u.profileSurface.headerBackground
            : null;

    /*
     * v1.30.8:
     * Never render another account from username-keyed
     * localStorage. That cache can survive username transfer.
     */
    if(server){
        return normalize(server);
    }

    return normalize(null);
}


/*
 * XNIGHT v1.30.7
 * The main profile Save reads the CURRENT editor state
 * through this getter.
 */
window.v1307GetExplicitProfileSurface = function(){
    return {
        headerBackground:
            currentHeaderFromEditor()
    };
};

window.ProfileHooks.useLegacy('getEffectiveProfileUser','profile-v26:getEffectiveProfileUser',function(oldEffective){return function(u){const base=oldEffective?oldEffective(u):u||{};if(!base||!base.login)return base;return {...base,headerBackground:getUserConfig(base)}};},{priority:200});

window.ProfileHooks.useLegacy('openFullEditProfilePage','profile-v26:openFullEditProfilePage',function(oldOpen){return function(){injectEditor();const r=oldOpen&&oldOpen.apply(this,arguments);const u=currentUser();if(u){populate(u);setTimeout(()=>{if(typeof updateLivePreviewFromInputs==='function')updateLivePreviewFromInputs()},0)}return r};},{priority:200});

window.ProfileHooks.useLegacy('updateLivePreviewFromInputs','profile-v26:updateLivePreviewFromInputs',function(oldUpdate){return function(){const r=oldUpdate&&oldUpdate.apply(this,arguments);applyToCard(document.getElementById('livePreviewCard'),currentHeaderFromEditor());return r};},{priority:200});

window.ProfileHooks.useLegacy('saveFullProfileChangesFromPage','profile-v26:saveFullProfileChangesFromPage',function(oldSave){
return async function(){
    /*
     * v1.30.7:
     * no independent profileSurface request here.
     * Core save owns the complete profile transaction.
     */
    window.__xnightProfileSurfaceDraft = null;

    const result =
        oldSave
            ? await oldSave.apply(
                this,
                arguments
            )
            : undefined;

    window.__xnightProfileSurfaceDraft = null;

    return result;
};
},{priority:200});

window.ProfileHooks.useLegacy('renderProfileView','profile-v26:renderProfileView',function(oldRender){return function(){const r=oldRender&&oldRender.apply(this,arguments);const u=displayUser();if(u)applyToCard(document.getElementById('profileCardHeader'),getUserConfig(u));return r};},{priority:200});

function init(){injectEditor();const u=currentUser();if(u&&document.getElementById('editProfilePageTabContent')?.classList.contains('active'))populate(u);const du=displayUser();if(du&&document.getElementById('profileTabContent')?.classList.contains('active'))applyToCard(document.getElementById('profileCardHeader'),getUserConfig(du))}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else setTimeout(init,0);
})();
