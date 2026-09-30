(function(){
'use strict';
function profileVisible(){
    const tab=document.getElementById('profileTabContent');
    const preview=document.getElementById('livePreviewCard');
    return Boolean(
        (tab&&tab.classList.contains('active-tab')) ||
        (preview&&preview.offsetParent)
    );
}
/* XLARP v1.29 Render Performance Core */
const rowWidths=new WeakMap();
const flowWidths=new WeakMap();
const observedRows=new WeakSet();
const observedFlows=new WeakSet();

let ro=null;
if(typeof ResizeObserver==='function'){
ro=new ResizeObserver(function(entries){
    for(const entry of entries){
        const box=entry.borderBoxSize;
        const width=box&&box.length?box[0].inlineSize:entry.contentRect.width;
        if(entry.target.classList.contains('v11-profile-quick-row'))rowWidths.set(entry.target,width);
        else flowWidths.set(entry.target,width);
    }
    schedule();
});
}
function observeFlow(flow){
    if(!flow)return;
    const row=flow.querySelector('.v11-profile-quick-row');
    if(!row)return;
    if(ro){
        if(!observedFlows.has(flow)){observedFlows.add(flow);ro.observe(flow)}
        if(!observedRows.has(row)){observedRows.add(row);ro.observe(row)}
    }
}
function syncOne(flow){
    if(!flow)return;
    const row=flow.querySelector('.v11-profile-quick-row');
    const music=flow.querySelector('.v9-music-card');
    if(!row||!music)return;
    observeFlow(flow);
    let rowWidth=rowWidths.get(row),flowWidth=flowWidths.get(flow);
    if(!ro){
        rowWidth=row.clientWidth;
        flowWidth=flow.clientWidth||rowWidth;
    }
    if(!rowWidth)return;
    const width=Math.min(rowWidth,flowWidth||rowWidth);
    const px=Math.round(width*100)/100+'px';
    if(music.style.width!==px)music.style.setProperty('width',px,'important');
    if(music.style.maxWidth!=='100%')music.style.setProperty('max-width','100%','important');
}
function syncAll(){
    if(!profileVisible())return;
    document.querySelectorAll('.v11-profile-flow').forEach(syncOne);
}
let fallbackRaf=0;
function schedule(){
    if(!profileVisible())return;
    if(window.ProfilePerf&&typeof window.ProfilePerf.frame==='function'){
        window.ProfilePerf.frame(document.documentElement,syncAll);
        return;
    }
    cancelAnimationFrame(fallbackRaf);
    fallbackRaf=requestAnimationFrame(syncAll);
}
function wrap(name){
    if(!window.ProfileHooks||typeof window.ProfileHooks.useLegacy!=='function')return;
    window.ProfileHooks.useLegacy(name,'profile-v21-ui:'+name,function(original){
        if(typeof original!=='function'||original.__v38MusicWidthPatched)return original;
        const wrapped=function(){const result=original.apply(this,arguments);schedule();return result};
        wrapped.__v38MusicWidthPatched=true;
        return wrapped;
    },{priority:500});
}
function init(){
    wrap('renderProfileView');
    wrap('updateLivePreviewFromInputs');
    schedule();
    setTimeout(schedule,120);
}
if(!ro)window.addEventListener('resize',schedule,{passive:true});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});
else init();
window.syncAeternalMusicWidth=schedule;
})();
