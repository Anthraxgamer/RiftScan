/* Explicit acquisition/tracking ownership. No DOM, database, or OCR dependencies. */
(function(root){'use strict';
const M=root.RiftMovement||(typeof require==='function'?require('./movement-v075.js'):null);
const A=root.RiftAdaptiveMotion||(typeof require==='function'?require('./adaptive-motion-v076.js'):null);
function usable(f){const d=M.describe(f);return d.art?.sd>=7&&d.id?.sd>=5;}
function compatible(a,b){const x=M.describe(a),y=M.describe(b);return M.error(x.art,y.art)<=.42&&M.error(x.id,y.id)<=.42;}
class Cycle{
 constructor(){this.tracker=new A.MotionTracker();this.reset();}
 reset(){this.tracker.reset();this.mode='ready';this.frames=[];this.pending=null;this.started=null;this.lastStamp=null;this.reason='';this.captured=0;this.scanSamples=0;this.trackSamples=0;this.captureMs=0;this.trackMs=0;}
 begin(reason='manual'){if(this.mode!=='ready'&&this.mode!=='tracking'&&this.mode!=='paused')return false;this.mode='scanning';this.frames=[];this.started=null;this.reason=reason;return true;}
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
 step(f,now,stamp,grab){
  if(this.lastStamp===stamp)return null;this.lastStamp=stamp;
  if(this.mode==='tracking'){
   this.trackSamples++;
   const tracking=this.tracker.step(f,now,stamp);
   if(tracking?.event){this.begin(tracking.event.type);return {tracking,...this.collect(f,now,stamp,grab)};}
   return {tracking};
  }
  if(this.mode==='scanning')return this.collect(f,now,stamp,grab);
  return {};
 }
 acknowledge(){if(this.mode!=='saving'||!this.pending)return false;const batch=this.pending;this.pending=null;this.captured++;this.captureMs+=batch.captureMs;if(!this.tracker.arm(batch.reference)){this.mode='paused';return false;}this.tracker.lastTime=null;this.mode='tracking';return true;}
}
const api={Cycle,usable,compatible};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.RiftAdaptiveCycle=api;
})(typeof globalThis!=='undefined'?globalThis:this);
