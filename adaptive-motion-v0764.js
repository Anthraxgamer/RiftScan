/* Experimental frame-rate motion / occlusion lab. Candidate events only. */
(function(root){'use strict';
const M=root.RiftMovement||(typeof require==='function'?require('./movement-v075.js'):null);
const defaultCard=Object.freeze({x:16,y:12,w:112,h:164}),card={...defaultCard},TILE=8;
// Keep an exterior observation margin and all outline taps inside the frame.
function setCard(value){
 if(!value||!['x','y','w','h'].every(k=>Number.isFinite(value[k])))return false;
 const r=Object.fromEntries(['x','y','w','h'].map(k=>[k,Math.round(value[k])]));
 if(r.x<8||r.y<8||r.w<48||r.h<64||r.x+r.w>M.W-8||r.y+r.h>M.H-8)return false;
 Object.assign(card,r);return true;
}
const finite=x=>Number.isFinite(x)?x:9;
const inside=(x,y,r)=>x>=r.x&&x<r.x+r.w&&y>=r.y&&y<r.y+r.h;
function motion(a,b){
 if(!a||!b)return {active:false,outer:0,inner:0,total:0,box:null,depth:null,tiles:[]};
 let offset=0,n=0;for(let i=0;i<b.p.length;i+=4){offset+=b.p[i]-a.p[i];n++;}offset/=n;
 let outer=0,inner=0,total=0,x0=b.w,y0=b.h,x1=0,y1=0,sx=0,sy=0;const tiles=[];
 for(let y=0;y<b.h;y+=TILE)for(let x=0;x<b.w;x+=TILE){
  let d=0,k=0;for(let j=y;j<Math.min(y+TILE,b.h);j+=2)for(let i=x;i<Math.min(x+TILE,b.w);i+=2){d+=Math.abs(b.p[j*b.w+i]-a.p[j*b.w+i]-offset);k++;}
  if(d/k<15)continue;
  const cx=x+TILE/2,cy=y+TILE/2;
  if(inside(cx,cy,card))inner++;else outer++;
  total++;sx+=cx;sy+=cy;x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+TILE);y1=Math.max(y1,y+TILE);tiles.push({x,y});
 }
 const depth=total?Math.min(sx/total-card.x,card.x+card.w-sx/total,sy/total-card.y,card.y+card.h-sy/total):null;
 return {active:total>=3,outer,inner,total,box:total?{x:x0,y:y0,w:Math.min(b.w,x1)-x0,h:Math.min(b.h,y1)-y0}:null,depth,tiles};
}
function outline(f){
 const at=(x,y)=>f.p[y*f.w+x];
 function side(vertical,pos,lo,hi){
  let best=0;
  for(let shift=-4;shift<=4;shift+=2){
   let hits=0,n=0;const p=pos+shift;
   for(let q=lo+8;q<hi-8;q+=4){const a=vertical?at(p-2,q):at(q,p-2),b=vertical?at(p+2,q):at(q,p+2);if(Math.abs(a-b)>=13)hits++;n++;}
   best=Math.max(best,hits/Math.max(1,n));
  }return best;
 }
 const edges=[side(true,card.x,card.y,card.y+card.h),side(true,card.x+card.w,card.y,card.y+card.h),side(false,card.y,card.x,card.x+card.w),side(false,card.y+card.h,card.x,card.x+card.w)];
 return {edges,score:edges.filter(x=>x>=.36).length};
}
function diff(a,b){return {art:finite(M.error(a?.art,b?.art)),id:finite(M.error(a?.id,b?.id))};}
function texture(d){return d.art?.sd>=7&&d.id?.sd>=5;}
// Allocation-free normalized comparison using the same sampled template lattice.
function matchFast(a,f,z,range=30,pred={dx:0,dy:0}){
 let best={error:Infinity,dx:0,dy:0};
 const scratch=new Float32Array(a.a.length);
 function test(dx,dy){
  if(Math.abs(dx)>range||Math.abs(dy)>range)return;
  const x=z.x+dx,y=z.y+dy;
  if(x<0||y<0||x+z.w>f.w||y+z.h>f.h)return;
  let n=0,sum=0,sq=0;
  for(let j=0;j<z.h;j+=2)for(let i=0;i<z.w;i+=2){const v=f.p[(y+j)*f.w+x+i];scratch[n++]=v;sum+=v;sq+=v*v;}
  const mean=sum/n,sd=Math.sqrt(Math.max(0,sq/n-mean*mean));
  if(sd<3||a.sd<3)return;
  let err=0;for(let i=0;i<n;i++)err+=Math.abs(a.a[i]-(scratch[i]-mean)/sd);
  err/=n;
  if(err<best.error-1e-7||Math.abs(err-best.error)<1e-7&&Math.hypot(dx,dy)<Math.hypot(best.dx,best.dy))best={error:err,dx,dy};
 }
 test(0,0);test(pred.dx,pred.dy);
 for(let y=pred.dy-6;y<=pred.dy+6;y+=3)for(let x=pred.dx-6;x<=pred.dx+6;x+=3)test(x,y);
 if(best.error>.24)for(let y=-range;y<=range;y+=3)for(let x=-range;x<=range;x+=3)test(x,y);
 const b={...best};for(let y=b.dy-2;y<=b.dy+2;y++)for(let x=b.dx-2;x<=b.dx+2;x++)test(x,y);
 return best;
}
function matching(anchor,f,previous){const art=matchFast(anchor.art,f,M.zones.art,30,previous?.art),id=matchFast(anchor.id,f,M.zones.id,30,previous?.id);const coherent=art.error<.45&&id.error<.45&&Math.hypot(art.dx-id.dx,art.dy-id.dy)<=6;return {art,id,coherent,dist:coherent?Math.min(Math.hypot(art.dx,art.dy),Math.hypot(id.dx,id.dy)):0};}
// Independent, short-lived incoming texture track. It is NOT the old template.
const size=16,center=r=>({x:r.x+r.w/2,y:r.y+r.h/2});
function overlap(a,b){return Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));}
function depth(r){const c=center(r);return Math.min(c.x-card.x,card.x+card.w-c.x,c.y-card.y,card.y+card.h-c.y);}
function seedIncoming(f,previous,m){
 if(!previous||!m.outer)return null;let best=null;
 for(const t of m.tiles){
  const x=Math.max(0,Math.min(f.w-size,t.x-4)),y=Math.max(0,Math.min(f.h-size,t.y-4)),r={x,y,w:size,h:size};
  if(overlap(r,card)>size*size*.4)continue;
  const p=M.patch(f,r),prior=M.patch(previous,r);if(!p||p.sd<10)continue;
  const change=finite(M.error(p,prior));if(change<.5)continue;
  const score=Math.min(change,2)*10+p.sd*.05+Math.max(-24,depth(r))*.25;
  if(!best||score>best.score)best={r,p,score};
 }
 return best?{box:best.r,template:best.p,startDepth:depth(best.r),maxDepth:depth(best.r),dx:0,dy:0,overlap:0,artOverlap:0,idOverlap:0,misses:0,travel:0,entered:false,quality:0}:null;
}
function advanceIncoming(t,f){
 const z=t.box;let best={error:Infinity,dx:0,dy:0};
 const test=(dx,dy)=>{const e=M.error(t.template,M.patch(f,z,dx,dy));if(e<best.error-1e-6||Math.abs(e-best.error)<1e-6&&Math.hypot(dx,dy)<Math.hypot(best.dx,best.dy))best={error:e,dx,dy};};
 test(0,0);for(let y=-24;y<=24;y+=4)for(let x=-24;x<=24;x+=4)test(x,y);
 const b={...best};for(let y=b.dy-3;y<=b.dy+3;y++)for(let x=b.dx-3;x<=b.dx+3;x++)test(x,y);
 if(best.error>.48){t.misses++;t.quality=finite(best.error);return t;}
 t.misses=0;t.quality=best.error;t.dx=best.dx;t.dy=best.dy;t.travel+=Math.hypot(best.dx,best.dy);
 t.box={...z,x:z.x+best.dx,y:z.y+best.dy};const dep=depth(t.box);t.maxDepth=Math.max(t.maxDepth,dep);
 t.overlap=overlap(t.box,card)/(size*size);t.artOverlap=overlap(t.box,M.zones.art)/(size*size);t.idOverlap=overlap(t.box,M.zones.id)/(size*size);
 t.entered||=t.maxDepth-t.startDepth>=7&&t.overlap>=.5&&t.travel>=7;
 return t;
}
// Entry trigger, not confirmation of a physical replacement. Stop chasing blue
// once a reliable inward patch crosses the white card guide.
function edgeHandoff(t,e){
 if(!t||!e||e.oldMoved||t.misses||t.quality>.48||t.travel<7)return false;
 const current=depth(t.box),fraction=overlap(t.box,card)/(t.box.w*t.box.h);
 return current-t.startDepth>=5&&fraction>=.12;
}
function oldDisplaced(anchor,f){const m=matching(anchor,f);return m.coherent&&m.dist>=8;}
// Verify the original card under a shared small translation/rotation/scale.
// This is a conservative same-card veto, not physical camera pose estimation.
function poseReference(f){
 const zones=[M.zones.art,M.zones.id].map(z=>{
  const points=[];let sum=0,sq=0;
  for(let y=z.y+1;y<z.y+z.h;y+=3)for(let x=z.x+1;x<z.x+z.w;x+=3){const v=f.p[y*f.w+x];points.push({x:x-72,y:y-96,v});sum+=v;sq+=v*v;}
  return {points,sum,variance:sq-sum*sum/points.length};
 });
 return zones;
}
function poseScore(ref,f,dx,dy,angle,scale){
 const c=Math.cos(angle)*scale,s=Math.sin(angle)*scale;let worst=0,total=0;
 for(const z of ref){
  let sum=0,sq=0,cross=0;const n=z.points.length;if(z.variance<n*16)return 2;
  for(const p of z.points){
   const x=72+dx+c*p.x-s*p.y,y=96+dy+s*p.x+c*p.y,ix=Math.floor(x),iy=Math.floor(y);
   if(ix<0||iy<0||ix+1>=f.w||iy+1>=f.h)return 2;
   const a=x-ix,b=y-iy,i=iy*f.w+ix;
   const v=(1-b)*((1-a)*f.p[i]+a*f.p[i+1])+b*((1-a)*f.p[i+f.w]+a*f.p[i+f.w+1]);
   sum+=v;sq+=v*v;cross+=v*p.v;
  }
  const variance=sq-sum*sum/n;if(variance<n*9)return 2;
  const error=1-(cross-z.sum*sum/n)/Math.sqrt(variance*z.variance);
  worst=Math.max(worst,error);total+=error;
 }
 return worst*.7+total*.15;
}
function samePose(ref,f){
 if(!ref)return null;
 let best={error:2,dx:0,dy:0,angle:0,scale:1};
 function test(dx,dy,angle=0,scale=1){
  if(Math.abs(dx)>10||Math.abs(dy)>10)return;
  const error=poseScore(ref,f,dx,dy,angle,scale);
  if(error<best.error)best={error,dx,dy,angle,scale};
 }
 test(0,0);if(best.error<=.10)return best;
 for(let y=-10;y<=10;y+=2)for(let x=-10;x<=10;x+=2)test(x,y);
 let b={...best};
 for(let y=b.dy-1;y<=b.dy+1;y++)for(let x=b.dx-1;x<=b.dx+1;x++)test(x,y);
 if(best.error<=.14)return best;
 // Only invoked on proposed transitions. Search nearby affine poses, with
 // half-step refinement so mixed small tilt and scale do not hide the old card.
 for(const angle of [0,-.026,.026,-.052,.052])for(const scale of [1,.98,1.02,.96,1.04]){
  if(angle===0&&scale===1)continue;
  for(let y=-10;y<=10;y+=2)for(let x=-10;x<=10;x+=2)test(x,y,angle,scale);
  if(best.error<=.10)return best;
 }
 b={...best};
 for(let y=b.dy-1;y<=b.dy+1;y+=.5)for(let x=b.dx-1;x<=b.dx+1;x+=.5)for(const angle of [b.angle-.013,b.angle,b.angle+.013])for(const scale of [b.scale-.01,b.scale,b.scale+.01])test(x,y,angle,scale);
 return best.error<=.22?best:null;
}
function publicTrack(t){if(!t)return null;const {template,...rest}=t;return rest;}
class MotionTracker{
 constructor(){this.reset();}
 reset(){this.anchor=null;this.prev=null;this.prevDesc=null;this.lastStamp=null;this.lastTime=null;this.lastMatchAt=-Infinity;this.matches=null;this.events=0;this.phase='align';this.history=[];this.episode=null;this.still=0;this.detailRuns=0;this.frames=0;this.incoming=null;this.ambiguousReturns=0;this.lastAmbiguous=null;this.poseRef=null;this.driftVetoes=0;}
 arm(f){const d=M.describe(f);if(!texture(d))return false;this.anchor=d;this.poseRef=poseReference(f);this.prev=f;this.prevDesc=d;this.anchorOutline=outline(f);this.episode=null;this.incoming=null;this.still=0;this.matches=null;this.lastMatchAt=-Infinity;this.phase='held';return true;}
 step(f,now,stamp){
  if(this.lastStamp===stamp)return null;
  if(this.lastTime!==null&&now-this.lastTime>500){this.episode=null;this.incoming=null;this.prev=null;this.prevDesc=null;this.still=0;this.matches=null;}
  this.lastStamp=stamp;this.lastTime=now;this.frames++;
  const prior=this.prev,m=motion(prior,f),d=M.describe(f),change=diff(this.anchor,d),delta=diff(this.prevDesc,d),edge=outline(f);
  this.prev=f;this.prevDesc=d;
  this.history.push({t:now,outer:m.outer,inner:m.inner,depth:m.depth,box:m.box});if(this.history.length>24)this.history.shift();
  const base={motion:m,change,outline:edge,texture:texture(d),event:null};
  if(!this.anchor)return {...base,phase:'align'};
  const same=change.art<.32&&change.id<.32;
  const different=change.art>=.85||change.id>=.85||(change.art>=.62&&change.id>=.28)||(change.id>=.62&&change.art>=.28);
  const still=delta.art<.28&&delta.id<.28&&!m.active;
  this.still=still?this.still+1:0;
  if(m.active){
   if(!this.episode)this.episode={started:now,last:now,outer:false,inner:false,inward:false,outward:false,crossing:false,depth:null,peak:0,oldOffset:false,oldFar:false,oldMoved:false,oldLost:false,blueEntered:false,blueOverlap:false,hadChanged:false,box:null,observations:0};
   const e=this.episode;e.last=now;e.observations++;e.peak=Math.max(e.peak,m.total);e.box=m.box;
   if(e.outer&&m.inner>=3)e.inward=true;
   if(e.inner&&m.outer>=3)e.outward=true;
   if(e.depth!==null&&m.depth!==null){if(m.depth-e.depth>5)e.inward=true;if(e.depth-m.depth>5)e.outward=true;}
   e.outer||=m.outer>=3;e.inner||=m.inner>=3;e.crossing||=e.outer&&e.inner;e.depth=m.depth;e.hadChanged||=different;
  }
  let e=this.episode;if(e&&now-e.last>950){this.episode=null;this.incoming=null;e=null;}
  // Search only during a transition, more frequently at its beginning to
  // avoid missing a brief displacement. The old reference is never overwritten here.
  const interval=e&&!e.oldFar&&e.observations<=3?28:75;
  if(e&&!same&&((m.active&&now-this.lastMatchAt>=interval)||!this.matches||this.still===2)){
   this.matches=matching(this.anchor,f,this.matches);this.lastMatchAt=now;this.detailRuns++;
   e.oldOffset=this.matches.dist>=8;e.oldMoved||=e.oldOffset;e.oldFar||=this.matches.dist>=18;e.oldLost||=e.oldMoved&&!this.matches.coherent;
  }else if(same){this.matches={art:{dx:0,dy:0,error:change.art},id:{dx:0,dy:0,error:change.id},dist:0};if(e)e.oldOffset=false;}
  // A green coherent displacement owns the motion. Blue is only an independent
  // incoming hypothesis when the original reference is not moving coherently.
  if(e){
   if(e.oldOffset){this.incoming=null;}
   else if(this.incoming&&m.active){advanceIncoming(this.incoming,f);if(this.incoming.misses>2)this.incoming=null;}
   if(!this.incoming&&!e.oldMoved&&m.active)this.incoming=seedIncoming(f,prior,m);
   if(this.incoming){e.blueEntered||=this.incoming.entered;e.blueOverlap||=this.incoming.entered&&(this.incoming.artOverlap>.12||this.incoming.idOverlap>.12);}
  }else this.incoming=null;
  const incomingView=publicTrack(this.incoming);
  const aligned=edge.score>=Math.max(1,this.anchorOutline.score-1)||this.anchorOutline.score===0&&(e?.oldMoved||e?.blueOverlap);
  const newCenter=!!e&&different&&e.inner&&aligned&&texture(d)&&!e.oldOffset;
  const identical=!!e&&same&&e.crossing&&e.oldFar&&aligned&&texture(d);
  // Same appearance after motion is not sufficient to distinguish a real identical
  // reveal from returning the same physical card. Report it separately, not as a count.
  let event=null,handoff=null,drift=null;
  const crossing=edgeHandoff(this.incoming,e),replacement=this.still>=2&&newCenter;
  // Veto before arm() can overwrite the last saved reference.
  if(crossing||replacement)drift=samePose(this.poseRef,f);
  // An incoming card may cross the edge while the original center is unchanged.
  if(crossing&&!replacement&&drift&&Math.hypot(drift.dx,drift.dy)<1&&Math.abs(drift.angle)<.013&&Math.abs(drift.scale-1)<.01)drift=null;
  if(drift){
   this.driftVetoes++;this.episode=null;this.incoming=null;this.matches=null;this.still=0;this.phase='same card / camera drift';
  }else if(crossing){
   handoff={type:'blue edge / seek center',latencyMs:Math.round(now-e.started),box:{...this.incoming.box},coverage:overlap(this.incoming.box,card)/(this.incoming.box.w*this.incoming.box.h)};
   this.episode=null;this.incoming=null;this.phase='center handoff';
  }else if(this.still>=2&&newCenter){
   const type=e.oldMoved?'outgoing / revealed':e.blueEntered&&e.blueOverlap?'incoming / covered':'direction uncertain';
   event={index:++this.events,type,ambiguous:true,latencyMs:Math.round(now-e.started),oldFar:e.oldFar,crossing:e.crossing,blueEntered:e.blueEntered,blueOverlap:e.blueOverlap};
   this.arm(f);this.phase='replacement';
  }else if(e&&this.still>=2&&identical){this.lastAmbiguous={index:++this.ambiguousReturns,type:'same appearance after outward motion',latencyMs:Math.round(now-e.started)};this.episode=null;this.incoming=null;this.phase='possible identical / return';}
  else if(e&&this.still>=3&&same){this.episode=null;this.incoming=null;this.phase='held';}
  else if(e&&this.still>=3&&!aligned)this.phase='waiting for aligned card';
  else if(e&&this.still>=3&&e.oldOffset)this.phase='original card offset';
  else if(e&&this.still>=2&&(different||same))this.phase='settling / uncertain';
  else if(e)this.phase=e.oldMoved?'outgoing motion':e.blueEntered?'incoming motion / overlap':this.incoming?'incoming motion / tracking':'motion observed';
  else this.phase=same?'held':'uncertain';
  const trusted=this.matches&&(same||this.matches.coherent);return {...base,phase:this.phase,event,handoff,drift,art:trusted?this.matches.art:null,id:trusted?this.matches.id:null,incoming:incomingView,episode:e?{...e}:null,still:this.still,aligned,same,different,detailRuns:this.detailRuns,frames:this.frames,ambiguousReturns:this.ambiguousReturns,lastAmbiguous:this.lastAmbiguous};
 }
}
const api={MotionTracker,motion,outline,card,defaultCard,setCard,TILE,seedIncoming,advanceIncoming,overlap,matchFast,edgeHandoff,oldDisplaced,poseReference,poseScore,samePose};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.RiftAdaptiveMotion=api;
})(typeof globalThis!=='undefined'?globalThis:this);
