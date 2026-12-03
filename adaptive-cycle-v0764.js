/* Explicit acquisition/tracking ownership. No DOM, database, or OCR dependencies. */
(function(root){'use strict';
const M=root.RiftMovement||(typeof require==='function'?require('./movement-v075.js'):null);
const A=root.RiftAdaptiveMotion||(typeof require==='function'?require('./adaptive-motion-v0764.js'):null);
function usable(f){const d=M.describe(f);return d.art?.sd>=7&&d.id?.sd>=5;}
function compatible(a,b){const x=M.describe(a),y=M.describe(b);return M.error(x.art,y.art)<=.42&&M.error(x.id,y.id)<=.42;}
class Cycle{
 constructor(){this.tracker=new A.MotionTracker();this.reset();}
 reset(){this.tracker.reset();this.mode='ready';this.frames=[];this.pending=null;this.started=null;this.lastStamp=null;this.reason='';this.captured=0;this.scanSamples=0;this.trackSamples=0;this.captureMs=0;this.trackMs=0;this.seek=null;this.handoffs=0;this.cancelledHandoffs=0;}
 begin(reason='manual'){if(this.mode!=='ready'&&this.mode!=='tracking'&&this.mode!=='paused'&&this.mode!=='seeking')return false;this.mode='scanning';this.frames=[];this.started=null;this.seek=null;this.reason=reason;return true;}
 finalize(now){if(this.mode!=='scanning'||!this.frames.length)return null;this.pending={frames:this.frames.slice(),reference:this.frames[this.frames.length-1].frame,reason:this.reason,captureMs:Math.max(0,now-this.started)};this.frames=[];this.mode='saving';return this.pending;}
 collect(f,now,stamp,grab){
  if(this.started===null)this.started=now;
  if(!usable(f)||this.frames.length&&!compatible(this.frames[0].frame,f)){
   if(this.frames.length)return {batch:this.finalize(now)};
   if(now-this.started>=1000){this.mode='paused';return {error:'No usable aligned frame. Align card and try Scan card.'};}
   return {};
  }
  this.frames.push({frame:f,stamp,data:grab(f)});this.scanSamples++;
  return {batch:this.frames.length>=4||now-this.started>=150?this.finalize(now):null};
 }
 startSeek(f,now,signal){
  this.mode='seeking';this.handoffs++;
  const d=M.describe(f),old=this.tracker.anchor;
  this.seek={started:now,previous:f,stable:0,changed:M.error(old.art,d.art)>=.62||M.error(old.id,d.id)>=.62,signal,checks:0,checked:false};
 }
 cancelSeek(f,now,reason){
  this.cancelledHandoffs++;this.seek=null;this.mode='tracking';
  // Preserve the last SAVED card identity, not the temporary occluder.
  this.tracker.prev=f;this.tracker.prevDesc=M.describe(f);this.tracker.episode=null;this.tracker.incoming=null;this.tracker.matches=null;this.tracker.still=0;this.tracker.lastTime=now;
  return {seekCancelled:reason};
 }
 seekCenter(f,now,stamp,grab){
  const t=this.seek,old=this.tracker.anchor,d=M.describe(f);
  const art=M.error(old.art,d.art),id=M.error(old.id,d.id);
  const same=art<.32&&id<.32;
  const changed=art>=.85||id>=.85||art>=.62&&id>=.28||id>=.62&&art>=.28;
  const previous=t.previous;t.previous=f;t.changed||=changed;
  if(compatible(previous,f))t.stable++;else{t.stable=0;t.checked=false;}
  const outline=A.outline(f).score,oldOutline=this.tracker.anchorOutline.score;
  // If the saved card was already poorly aligned, do not demand edges it never had.
  const aligned=oldOutline<2||outline>=Math.max(1,oldOutline-1);
  const info={elapsed:Math.round(now-t.started),stable:t.stable,same,changed,aligned,outline,art,id};
  if(same&&t.changed&&t.stable>=2)return {...this.cancelSeek(f,now,'original appearance returned'),seekInfo:info};
  if(now-t.started>=1100)return {...this.cancelSeek(f,now,'center search expired'),seekInfo:info};
  if(t.stable>=2&&!t.checked&&changed&&aligned&&usable(f)){
   t.checked=true;t.checks++;
   const drift=A.samePose(this.tracker.poseRef,f);
   if(drift){this.tracker.driftVetoes++;return {...this.cancelSeek(f,now,'same card under camera drift'),seekInfo:info,drift};}
   if(!A.oldDisplaced(old,f)){
    const latency=now-t.started;
    this.begin('incoming / center handoff');
    return {seekInfo:info,centerAccepted:{latencyMs:Math.round(latency)},...this.collect(f,now,stamp,grab)};
   }
  }
  return {seekInfo:info};
 }
 step(f,now,stamp,grab){
  if(this.lastStamp===stamp)return null;this.lastStamp=stamp;
  if(this.mode==='tracking'){
   this.trackSamples++;
   const tracking=this.tracker.step(f,now,stamp);
   if(tracking?.handoff){this.startSeek(f,now,tracking.handoff);return {tracking,handoff:tracking.handoff};}
   if(tracking?.event){this.begin(tracking.event.type);return {tracking,...this.collect(f,now,stamp,grab)};}
   return {tracking};
  }
  if(this.mode==='seeking')return this.seekCenter(f,now,stamp,grab);
  if(this.mode==='scanning')return this.collect(f,now,stamp,grab);
  return {};
 }
 acknowledge(){if(this.mode!=='saving'||!this.pending)return false;const batch=this.pending;this.pending=null;this.captured++;this.captureMs+=batch.captureMs;if(!this.tracker.arm(batch.reference)){this.mode='paused';return false;}this.tracker.lastTime=null;this.mode='tracking';return true;}
}
const api={Cycle,usable,compatible};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.RiftAdaptiveCycle=api;
})(typeof globalThis!=='undefined'?globalThis:this);
