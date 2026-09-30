(function(){
'use strict';
/* XNIGHT v1.29 Render Performance Core — shared memo + one-rAF scheduler. */
if(window.ProfilePerf && window.ProfilePerf.version==='1.29.0') return;

const cache=new Map();
const frameStates=new WeakMap();
const metrics={memoHits:0,memoMisses:0,frames:0,invalidations:0};

function now(){return (window.performance&&typeof performance.now==='function')?performance.now():Date.now()}
function cacheKey(scope,key){return String(scope||'default')+'|'+String(key||'')}
function memo(scope,key,compute,ttl){
    const k=cacheKey(scope,key),t=now(),life=Math.max(50,Number(ttl)||1000);
    const row=cache.get(k);
    if(row && t-row.at<life){
        metrics.memoHits++;
        return row.value;
    }
    metrics.memoMisses++;
    const value=compute();
    cache.set(k,{at:t,value});
    return value;
}
function invalidate(scope,key){
    metrics.invalidations++;
    if(scope==null){cache.clear();return}
    const prefix=String(scope)+'|';
    if(key!=null){cache.delete(cacheKey(scope,key));return}
    for(const k of Array.from(cache.keys())) if(k.startsWith(prefix)) cache.delete(k);
}
function frame(owner,fn){
    if(!owner || typeof fn!=='function'){
        if(typeof requestAnimationFrame==='function') return requestAnimationFrame(fn||function(){});
        return setTimeout(fn||function(){},16);
    }
    let state=frameStates.get(owner);
    if(!state){state={id:0,fn:null};frameStates.set(owner,state)}
    state.fn=fn;
    if(state.id) return state.id;
    const raf=typeof requestAnimationFrame==='function'?requestAnimationFrame:function(cb){return setTimeout(cb,16)};
    state.id=raf(function(){
        state.id=0;
        const job=state.fn;state.fn=null;
        metrics.frames++;
        if(job) job();
    });
    return state.id;
}
function stats(){return {...metrics,cacheEntries:cache.size}}

window.ProfilePerf={version:'1.29.0',memo,invalidate,frame,stats};

window.addEventListener('storage',function(){invalidate()},{passive:true});
document.addEventListener('visibilitychange',function(){if(!document.hidden)invalidate()});
})();