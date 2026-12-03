(()=>{
'use strict';
const $=id=>document.getElementById(id),M=RiftMovement,Q=RiftQueue,C=RiftCore,v=$('video'),cycle=new RiftAdaptiveCycle.Cycle(),tracker=cycle.tracker;
const sampleCanvas=document.createElement('canvas');sampleCanvas.width=M.W;sampleCanvas.height=M.H;const g=sampleCanvas.getContext('2d',{willReadFrequently:true});
let stream=null,opening=false,epoch=0,lastStamp=null,geometry=null,lastFrame=null,trace=[],eventLines=[],lastPhase='',lastLog=0,samples=0,firstAt=0,lastHudAt=-Infinity,callback=null,callbackKind=null,lastGreen={},seenAmbiguous=0,sessionSaved=0,ambiguousTotal=0,scanWork=0,trackWork=0,scanN=0,trackN=0,storageMs=0,scanWatchAt=0,grabMs=0;
let db=null,jobs=[],pendingStore=null,saving=false,clearing=false,worker=null,processing=false,workerPaused=false,active=true,reviewId=null,reviewURL=null,releaseLock=null;
const status=(t,phase='neutral')=>{const n=$('state');if(n.textContent!==t)n.textContent=t;n.dataset.phase=phase;};
const state=t=>status(t),work=t=>$('workerState').textContent=t,track=()=>stream?.getVideoTracks()[0];
const busy=()=>saving||cycle.mode==='scanning'||cycle.mode==='saving';
function log(event,data={}){trace.push({ms:Math.round(performance.now()),event,...data});if(trace.length>500)trace.shift();}
function syncCount(){$('candidateCount').textContent=String(sessionSaved);$('ambiguousCount').textContent=ambiguousTotal+' ambiguous';}
function controls(){
 const live=!!stream&&!opening,b=busy(),full=Q.admission(jobs,'new-id')==='full';
 $('start').disabled=!db||opening||b||clearing;$('stop').disabled=(!stream&&!opening)||b||clearing;
 $('arm').disabled=!db||!live||!lastFrame||b||full||clearing;$('arm').textContent=cycle.mode==='tracking'||cycle.mode==='seeking'?'Scan next card (manual)':'Scan card';
 $('focus').disabled=!live||b||cycle.mode==='tracking'||clearing;$('retryStore').disabled=!cycle.pending||saving||clearing;
 $('resume').disabled=!db||processing||clearing;$('export').disabled=!db||!jobs.length||clearing;$('clearHistory').disabled=!db||opening||b||clearing||!jobs.length;
 for(const node of document.querySelectorAll('[data-adjust],#zoneDefaults'))node.disabled=b||clearing;
}
function reset(reason){cycle.reset();lastGreen={};seenAmbiguous=0;lastFrame=null;lastStamp=null;lastPhase='';samples=0;firstAt=0;lastHudAt=-Infinity;scanWork=trackWork=scanN=trackN=0;scanWatchAt=0;log('reset',{reason});draw(null);syncCount();controls();}
function stop(force=false){if(!force&&busy())return;cancelSampling();epoch++;stream?.getTracks().forEach(t=>t.stop());stream=null;v.srcObject=null;opening=false;geometry=null;if(!force)reset('camera stopped');status('Camera stopped · OCR may continue.');controls();}
function geometryChanged(){if(cycle.mode==='scanning'){const b=cycle.finalize(performance.now());if(b)void persist(b);else cycle.mode='paused';}else if(cycle.mode!=='saving')reset('native camera dimensions changed');status('Camera dimensions changed · check alignment.');}
function region(){
 const w=v.videoWidth,h=v.videoHeight;if(!w||!h)return null;
 const sw=Math.min(w*.96,h*.96*M.W/M.H),sh=sw*M.H/M.W;
 return {x:(w-sw)/2,y:(h-sh)/2,w:sw,h:sh,vw:w,vh:h};
}
function layout(){
 const r=region();if(!r)return;
 if(geometry&&(geometry.vw!==r.vw||geometry.vh!==r.vh)){geometryChanged();}
 geometry=r;const b=v.getBoundingClientRect(),k=Math.min(b.width/r.vw,b.height/r.vh);
 Object.assign($('overlay').style,{left:((b.width-r.vw*k)/2+r.x*k)+'px',top:((b.height-r.vh*k)/2+r.y*k)+'px',width:r.w*k+'px',height:r.h*k+'px'});
}
function draw(r){
 const guide=RiftAdaptiveMotion.card;for(const [k,attr] of [['x','x'],['y','y'],['w','width'],['h','height']])$('cardGuide').setAttribute(attr,guide[k]);
 if(!r)lastGreen={};const box=cycle.mode==='seeking'?{x:(M.W-16)/2,y:(M.H-16)/2,w:16,h:16}:r?.incoming?.box,blue=$('motionBox');
 if(box){for(const key of ['x','y','w','h'])blue.setAttribute(key==='w'?'width':key==='h'?'height':key,box[key]);blue.setAttribute('stroke-dasharray',cycle.mode==='seeking'||r?.incoming?.misses?'3 2':'none');blue.setAttribute('visibility','visible');}else blue.setAttribute('visibility','hidden');
 $('motionTiles').setAttribute('d',(r?.motion?.tiles||[]).map(t=>`M${t.x} ${t.y}h8v8h-8z`).join(' '));
 for(const [name,suffix] of [['art','Art'],['id','Id']]){
  const z=M.zones[name],fixed=$('fixed'+suffix),moving=$('moving'+suffix),match=r?.[name];
  for(const node of [fixed,moving]){node.setAttribute('width',z.w);node.setAttribute('height',z.h);}
  fixed.setAttribute('x',z.x);fixed.setAttribute('y',z.y);
  const good=match?match.error<M.cfg.loss:!!tracker.anchor&&!r;
  if(good)lastGreen[name]=match?{dx:match.dx,dy:match.dy}:{dx:0,dy:0};
  const p=lastGreen[name]||{dx:0,dy:0};moving.setAttribute('x',z.x+p.dx);moving.setAttribute('y',z.y+p.dy);moving.setAttribute('stroke-dasharray',good?'none':'3 2');
  moving.setAttribute('stroke',good?'#53e5ae':'#ef7777');moving.setAttribute('visibility',tracker.anchor&&cycle.mode==='tracking'?'visible':'hidden');
 }
}
async function start(){
 const device=$('device').value,w=Number($('res').value);
 if(!db||busy())return;stop();const token=epoch;opening=true;controls();status('Opening camera…');
 try{
  const next=await navigator.mediaDevices.getUserMedia({audio:false,video:{...(device?{deviceId:{exact:device}}:{facingMode:{ideal:'environment'}}),width:{ideal:w},height:{ideal:Math.round(w*9/16)},frameRate:{ideal:30}}});
  if(token!==epoch){next.getTracks().forEach(t=>t.stop());return;}
  stream=next;v.srcObject=next;await v.play();if(token!==epoch)return;
  const t=next.getVideoTracks()[0];const modes=t.getCapabilities?.().focusMode||[];
  if(modes.includes('continuous'))try{const c=t.getConstraints();await t.applyConstraints({...c,advanced:[...(c.advanced||[]),{focusMode:'continuous'}]});}catch(_){}
  if(token!==epoch)return;
  try{const ds=await navigator.mediaDevices.enumerateDevices();if(token!==epoch)return;$('device').replaceChildren(new Option('Automatic rear camera',''),...ds.filter(d=>d.kind==='videoinput').map((d,i)=>new Option(d.label||'Camera '+i,d.deviceId)));const actual=t.getSettings?.().deviceId;if([...$('device').options].some(o=>o.value===actual))$('device').value=actual;}catch(_){}
  if(token!==epoch)return;$('cameraSettings').open=false;layout();$('liveStage').scrollIntoView({block:'start',behavior:'auto'});status('Align first card, then tap Scan card. '+t.label+' · '+v.videoWidth+'×'+v.videoHeight);log('camera opened',{label:t.label,resolution:[v.videoWidth,v.videoHeight]});
 }catch(e){if(token===epoch){stop();status('Camera error: '+e.message);}}
 finally{if(token===epoch){opening=false;controls();if(stream)schedule();}}
}
function cancelSampling(){
 if(callback!==null){if(callbackKind==='video')v.cancelVideoFrameCallback?.(callback);else cancelAnimationFrame(callback);}
 callback=null;callbackKind=null;
}
function schedule(){
 if(callback!==null||!stream)return;
 if(typeof v.requestVideoFrameCallback==='function'){
  callbackKind='video';callback=v.requestVideoFrameCallback((now,meta)=>tick(now,meta));
 }else{callbackKind='animation';callback=requestAnimationFrame(now=>tick(now,null));}
}
function tick(now,meta){
 callback=null;callbackKind=null;
 try{sample(now,meta);}catch(e){status('Tracking error: '+e.message);log('error',{message:e.message});}
 finally{schedule();}
}

function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
function cropZone(z,width){const r=region(),x=r.x+z.x*r.w/M.W,y=r.y+z.y*r.h/M.H,w=z.w*r.w/M.W,h=z.h*r.h/M.H;const c=canvas(Math.max(1,Math.round(width||w)),Math.max(1,Math.round((width||w)*h/w)));c.getContext('2d').drawImage(v,x,y,w,h,0,0,c.width,c.height);return c;}
function quality(c){const w=Math.min(320,c.width),h=Math.max(3,Math.round(c.height*w/c.width)),p=canvas(w,h),ctx=p.getContext('2d',{willReadFrequently:true});ctx.drawImage(c,0,0,w,h);const a=ctx.getImageData(0,0,w,h).data;let s=0;for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=(y*w+x)*4;s+=Math.abs(4*a[i]-a[i-4]-a[i+4]-a[i-4*w]-a[i+4*w]);}return s/Math.max(1,(w-2)*(h-2));}
function grab(){const started=performance.now(),id=cropZone(M.zones.id),art=cropZone(M.zones.art,240),thumb=cropZone(RiftAdaptiveMotion.card,180),sharp=quality(id);grabMs=performance.now()-started;scanWork+=grabMs;scanN++;return {id,art,thumb,sharp};}
function blob(c,type='image/png',q){return new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(Error('Image encoding failed')),type,q));}
async function persist(batch){
 if(saving||!batch||clearing)return;saving=true;controls();const started=performance.now();status('SAVING · Wait for image receipt','saving');
 try{
  if(!pendingStore){
   const ranked=[...batch.frames].sort((a,b)=>b.data.sharp-a.data.sharp),images=await Promise.all(ranked.slice(0,2).map(x=>blob(x.data.id))),art=await Promise.all(batch.frames.map(x=>blob(x.data.art,'image/jpeg',.85))),thumbnail=await blob(batch.frames[0].data.thumb,'image/jpeg',.8);
   pendingStore={id:crypto.randomUUID(),created:Date.now(),images,art,thumbnail,frameCount:batch.frames.length,settings:{sets:$('sets').value.toUpperCase().split(/[,\s]+/).filter(Boolean),threshold:Math.min(90,Math.max(40,Number($('threshold').value)||50))},finish:'review',note:'Captured · '+batch.reason};
  }
  const job=pendingStore,result=await Q.enqueue(db,job);if(result!=='ok'&&result!=='duplicate')throw Error('Backlog full. Resolve review jobs and retry storage.');
  pendingStore=null;if(!jobs.some(j=>j.id===job.id))jobs.push({...job,state:'queued'});
  const armed=cycle.acknowledge();storageMs=performance.now()-started;sessionSaved++;syncCount();$('lastCandidate').textContent='IMAGE SAVED ✓ · '+job.id.slice(0,8)+' · '+job.frameCount+' frames';
  log('stored',{id:job.id,frames:job.frameCount,reason:batch.reason,captureMs:batch.captureMs,storageMs:Math.round(storageMs),armed});
  status(armed?'TRACK ONLY · Move to next card':'IMAGE SAVED · Tracking reference unavailable','held');try{navigator.vibrate?.(45);}catch(_){}
  draw(null);void refresh().then(()=>pump()).catch(e=>work('Saved; queue display error: '+e.message));
 }catch(e){log('save error',{message:e.message});status('SAVE PAUSED · '+e.message,'saving');}
 finally{saving=false;controls();}
}
function sample(now,meta){
 if(!stream||opening||document.hidden||v.readyState<2)return;
 const key=meta?.presentedFrames!==undefined?'f'+meta.presentedFrames:'t'+v.currentTime;if(key===lastStamp)return;lastStamp=key;
 if(cycle.mode==='saving')return;
 const began=performance.now(),r=region();if(!r)return;if(!geometry||r.vw!==geometry.vw||r.vh!==geometry.vh)layout();if(cycle.mode==='saving')return;
 g.drawImage(v,r.x,r.y,r.w,r.h,0,0,M.W,M.H);const data=g.getImageData(0,0,M.W,M.H).data,p=new Uint8Array(M.W*M.H);
 for(let i=0;i<p.length;i++)p[i]=.299*data[i*4]+.587*data[i*4+1]+.114*data[i*4+2];
 lastFrame={w:M.W,h:M.H,p};const before=cycle.mode;let out;grabMs=0;
 try{out=cycle.step(lastFrame,now,key,grab);}catch(e){const b=cycle.finalize(now);if(b)void persist(b);else{cycle.mode='paused';status('SCAN PAUSED · '+e.message);}log('capture error',{message:e.message});controls();return;}
 if(!out)return;const ms=performance.now()-began;if(!samples)firstAt=now;samples++;
 if(before==='tracking'||before==='seeking'){trackWork+=Math.max(0,ms-grabMs);trackN++;}if(cycle.mode==='scanning'&&!scanWatchAt)scanWatchAt=performance.now();else if(cycle.mode!=='scanning')scanWatchAt=0;
 const result=out.tracking;
 if(result){
  draw(result.event||out.handoff?null:result);const detail={phase:result.phase,outer:result.motion.outer,inner:result.motion.inner,outline:result.outline.score,incoming:result.incoming,episode:result.episode,still:result.still,change:result.change};
  if(lastPhase!==result.phase||now-lastLog>=300||result.event){log('tracking',detail);lastPhase=result.phase;lastLog=now;}
  if(result.ambiguousReturns>seenAmbiguous){ambiguousTotal+=result.ambiguousReturns-seenAmbiguous;seenAmbiguous=result.ambiguousReturns;log('ambiguous return',result.lastAmbiguous);$('trackHud').textContent='Ambiguous identical / return · Scan next card only for a new copy';}
  else if(result.event){log('replacement',result.event);eventLines.unshift('Replacement · '+result.event.type+' · '+result.event.latencyMs+'ms');$('events').textContent=eventLines.slice(0,100).join('\n');}
  else if(now-lastHudAt>=150)$('trackHud').textContent='Green: '+(result.episode?.oldMoved?'outgoing':result.art&&result.id?'matched':'uncertain')+' · Blue: '+(result.incoming?'tracking':'none');
  if(cycle.mode==='tracking')status('TRACK ONLY · '+result.phase.toUpperCase(),result.phase==='held'?'held':'moving');
 }
 if(result?.drift||out.drift){const d=result?.drift||out.drift;log('same-card pose veto',d);$('trackHud').textContent='Camera drift / same card · no new capture';draw(null);status('TRACK ONLY · Same card','held');}
 if(out.seekInfo&&(out.centerAccepted||out.seekCancelled||now-lastHudAt>=150)){log('center assessment',out.seekInfo);}
 if(out.handoff){log('blue edge handoff',out.handoff);$('trackHud').textContent='Blue released · looking at fixed regions';}
 if(out.seekCancelled){log('handoff cancelled',{reason:out.seekCancelled});$('trackHud').textContent='Handoff cancelled · '+out.seekCancelled;draw(null);status('TRACK ONLY · Waiting for replacement','held');}
 if(out.centerAccepted){log('center accepted',out.centerAccepted);$('trackHud').textContent='Center accepted · scanning new card';draw(null);}
 if(cycle.mode==='seeking'){status('REARMED · Looking for next card','scanning');if(now-lastHudAt>=150)draw(null);}
 if(out.error)status(out.error);if(cycle.mode==='scanning')status('SCANNING · '+cycle.frames.length+'/4 images','scanning');
 if(out.batch)void persist(out.batch);
 if(now-lastHudAt>=150||out.batch){lastHudAt=now;const fps=samples>1?(samples-1)*1000/Math.max(1,now-firstAt):0;$('rateHud').textContent=fps.toFixed(1)+' samples/s · '+tracker.detailRuns+' detailed searches';$('perfStats').textContent='Track '+(trackN?(trackWork/trackN).toFixed(1):'—')+' ms/frame · Scan '+(scanN?(scanWork/scanN).toFixed(1):'—')+' ms/frame · Last storage '+Math.round(storageMs)+' ms';$('diag').textContent='Mode '+cycle.mode+' · '+trackN+' tracking frames · '+cycle.scanSamples+' acquired frames · '+ambiguousTotal+' ambiguous · '+cycle.handoffs+' handoffs / '+cycle.cancelledHandoffs+' cancelled · '+tracker.driftVetoes+' same-card vetoes';}
 controls();
}
$('start').onclick=start;$('stop').onclick=()=>stop();
$('arm').onclick=()=>{if(!lastFrame||$('arm').disabled)return;if((cycle.mode==='tracking'||cycle.mode==='seeking')&&!confirm('Only scan again if a different physical card is presented. Continue?'))return;if(cycle.begin('manual')){scanWatchAt=performance.now();log('manual scan');status('SCANNING · Hold card aligned','scanning');controls();}};
$('retryStore').onclick=()=>{if(cycle.pending)void persist(cycle.pending);};
$('focus').onclick=async()=>{const t=track();if(!t||$('focus').disabled)return;opening=true;controls();try{const c=t.getConstraints(),m=t.getCapabilities?.().focusMode||[];if(m.includes('single-shot'))await t.applyConstraints({...c,advanced:[{focusMode:'single-shot'}]});if(m.includes('continuous'))await t.applyConstraints({...c,advanced:[{focusMode:'continuous'}]});status('Autofocus requested. Align first card.');}catch(e){status('Focus error: '+e.message);}finally{opening=false;controls();}};
// Only UI calibration preferences; no scan data or tracker thresholds changed.
const calibrationKey='riftscan-adaptive-calibration-v2',legacyCalibrationKey='riftscan-adaptive-calibration-v1';
const G=RiftAdaptiveMotion;
const calibrationDefaults={art:{...M.defaults.art},id:{...M.defaults.id,x:28,y:146},card:{...G.defaultCard}};
function calibrationSnapshot(){return {art:{...M.zones.art},id:{...M.zones.id},card:{...G.card}};}
function getRegion(name){return name==='card'?G.card:M.zones[name];}
function setRegion(name,value){return name==='card'?G.setCard(value):M.setZone(name,value);}
let calibrationNote='Using new defaults';
function applyCalibration(value){
 const names=['art','id','card'];
 if(!value||!names.every(n=>value[n]&&['x','y','w','h'].every(k=>Number.isFinite(value[n][k]))))return false;
 const before=calibrationSnapshot();
 for(const n of names)if(!setRegion(n,value[n])){for(const k of names)setRegion(k,before[k]);return false;}
 return true;
}
function restoreCalibration(){
 applyCalibration(calibrationDefaults);
 try{
  const raw=localStorage.getItem(calibrationKey);
  if(raw){const saved=JSON.parse(raw);calibrationNote=applyCalibration(saved)?'Saved calibration restored':'Invalid saved calibration; using defaults';}
  else{const legacy=localStorage.getItem(legacyCalibrationKey);if(legacy){const saved=JSON.parse(legacy);calibrationNote=applyCalibration({...saved,card:calibrationDefaults.card})?'Previous crop settings restored · larger card guide':'Invalid saved calibration; using defaults';}}
 }catch(e){calibrationNote='Saved calibration unavailable; using defaults';}
}
function saveCalibration(){
 try{localStorage.setItem(calibrationKey,JSON.stringify(calibrationSnapshot()));calibrationNote='Calibration saved on this browser';}
 catch(e){calibrationNote='Calibration active for this session only';}
}
function showZone(){const name=$('zoneSelect').value,z=getRegion(name);$('zoneInfo').textContent=name.toUpperCase()+' · X '+z.x+' · Y '+z.y+' · Width '+z.w+' · Height '+z.h;$('calibrationStatus').textContent=calibrationNote;}
function zoneChanged(){saveCalibration();reset('tracking regions adjusted');log('zones',{zones:calibrationSnapshot()});showZone();status('Regions adjusted. Scan only an unsaved card.');}
$('zoneSelect').onchange=showZone;
for(const button of document.querySelectorAll('[data-adjust]'))button.onclick=()=>{if(busy()||clearing)return;const name=$('zoneSelect').value,[key,delta]=button.dataset.adjust.split(':'),z={...getRegion(name)};z[key]+=Number(delta);if(setRegion(name,z))zoneChanged();else status('Region limit reached · keep a margin around the card guide.');};
$('zoneDefaults').onclick=()=>{if(busy()||clearing)return;applyCalibration(calibrationDefaults);zoneChanged();};
restoreCalibration();showZone();draw(null);
function makeVariant(raw,invert,enhance){
 const w=Math.min(1200,Math.max(750,raw.width*2)),h=Math.max(1,Math.round(w*raw.height/raw.width));
 const c=canvas(w+48,h+48),g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(raw,24,24,w,h);
 const im=g.getImageData(24,24,w,h);for(let i=0;i<im.data.length;i+=4){let x=.299*im.data[i]+.587*im.data[i+1]+.114*im.data[i+2];if(enhance)x=Math.max(0,Math.min(255,(x-128)*1.45+128));if(invert)x=255-x;im.data[i]=im.data[i+1]=im.data[i+2]=x;}g.putImageData(im,24,24);return c;
}
async function getWorker(){
 if(worker)return worker;
 if(!window.Tesseract)throw Error('OCR library unavailable');
 const w=await Tesseract.createWorker('eng',1);
 try{await w.setParameters({tessedit_char_whitelist:'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/\\ .·•-'});worker=w;return w;}catch(e){await w.terminate();throw e;}
}
function bounded(promise,ms,label){let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' timed out')),ms);})]).finally(()=>clearTimeout(timer));}
async function recognize(job,w){
 const reads=[];
 for(const [i,image] of job.images.entries()){
  const raw=await createImageBitmap(image);
  try{
   for(const mode of [{invert:true,enhance:false,psm:'11'},{invert:true,enhance:true,psm:'7'}]){
    await w.setParameters({tessedit_pageseg_mode:mode.psm});
    const r=await w.recognize(makeVariant(raw,mode.invert,mode.enhance)),d=r.data,p=C.parse(d.text,job.settings.sets),confidence=Number(d.confidence)||0;
    reads.push({frame:i,key:p?p.set+' '+p.num+'/'+p.den:null,parsed:p,text:d.text,confidence,threshold:job.settings.threshold,method:mode.psm});
    if(p&&confidence>=job.settings.threshold)break;
   }
  }finally{raw.close();}
 }
 const verdict=Q.vote(reads,2);
 return {state:verdict.accepted?'saved':'review',result:verdict.accepted?verdict.good[0].parsed:verdict.best?.parsed||null,reads,finish:'review',note:verdict.accepted?'ID confirmed · finish uncertain':verdict.conflict?'Conflicting IDs · review required':'Not enough matching accepted reads'};
}
async function pump(){
 if(!db||processing||workerPaused||!active||clearing)return;processing=true;controls();
 try{
  while(active&&!workerPaused&&!clearing){
   if(!jobs.some(j=>j.state==='queued'))break;
   work('Loading / preparing OCR worker…');const w=await getWorker();if(!active||clearing)break;
   const job=await Q.claim(db);if(!job)break;await refresh();work('Processing '+job.id.slice(0,8)+' · camera remains independent');
   try{const result=await bounded(recognize(job,w),30000,'OCR job');if(!active)return;if(!await Q.finish(db,job.id,'processing',result))throw Error('Job state changed');}
   catch(e){if(!active)return;await Q.finish(db,job.id,'processing',{state:'queued',note:'Processing interrupted: '+e.message});throw e;}
   await refresh();
  }
  if(!workerPaused)work('Queue drained or waiting for captures');
 }catch(e){workerPaused=true;work('Processing paused: '+e.message+' · Jobs retained. Tap Resume processing.');try{await worker?.terminate();}catch(_){}worker=null;try{await refresh();}catch(_){}}
 finally{processing=false;controls();}
}
function button(label,action){const b=document.createElement('button');b.textContent=label;b.onclick=action;return b;}
async function refresh(){
 const latest=await Q.list(db);if(clearing)return;jobs=latest;const n=Q.counts(jobs);$('stats').textContent=jobs.length+' captured · '+n.queued+' queued · '+n.processing+' processing · '+n.saved+' IDs saved · '+n.review+' ID review · '+jobs.filter(j=>j.state==='discarded').length+' discarded';
 const list=$('jobs');list.replaceChildren();
 for(const j of [...jobs].reverse()){
  const a=document.createElement('article'),p=document.createElement('p');p.textContent='#'+j.id.slice(0,8)+' · '+j.state.toUpperCase()+(j.result?' · '+j.result.set+' '+j.result.num:'')+' · '+(j.note||'');a.append(p);
  if(j.state==='review'||j.state==='saved')a.append(button('View / review',()=>openReview(j.id)));if(j.state==='review')a.append(button('Discard false capture',async()=>{if(!confirm('Mark this capture as not a card? It will remain in the audit log.'))return;try{await Q.finish(db,j.id,'review',{state:'discarded',note:'User marked false capture'});await refresh();void pump();}catch(e){state(e.message);}}));list.append(a);
 }
 controls();
}
function openReview(id){
 if(clearing)return;
 const j=jobs.find(x=>x.id===id);if(!j)return;reviewId=id;
 if(reviewURL)URL.revokeObjectURL(reviewURL);reviewURL=URL.createObjectURL(j.images[0]);$('reviewImg').src=reviewURL;
 $('reviewSet').value=j.result?.set||'';$('reviewNum').value=j.result?.num||'';$('reviewFinish').value=j.finish||'review';
 $('reviewNote').textContent=j.note+' · '+(j.reads||[]).map(r=>r.confidence+'% '+(r.key||'unreadable')).join(' / ');
 $('reviewStatus').textContent='';$('review').hidden=false;$('review').scrollIntoView({block:'nearest'});
}
function closeReview(){reviewId=null;$('review').hidden=true;if(reviewURL)URL.revokeObjectURL(reviewURL);reviewURL=null;$('reviewImg').removeAttribute('src');}
$('confirmReview').onclick=async()=>{
 if(clearing)return;
 const j=jobs.find(x=>x.id===reviewId);if(!j)return;const set=$('reviewSet').value.trim().toUpperCase(),num=$('reviewNum').value.trim().toLowerCase(),finish=$('reviewFinish').value;
 if(!C.validate(set,num)){ $('reviewStatus').textContent='Enter a 3-letter set and a valid collector number.';return;}
 $('confirmReview').disabled=true;
 try{if(!await Q.finish(db,j.id,j.state,{state:'saved',result:{set,num,den:j.result?.set===set&&j.result?.num===num?j.result.den:null},finish,note:'Manually verified'}))throw Error('Job changed; reopen review');closeReview();await refresh();void pump();}
 catch(e){$('reviewStatus').textContent=e.message;}finally{$('confirmReview').disabled=false;}
};
$('closeReview').onclick=closeReview;

async function clearScanHistory(){
 if(!db||clearing||opening||busy()||!jobs.length)return;
 if(!confirm('Permanently clear '+jobs.length+' Adaptive Lab captures and images? Other labs and your regular collection are unaffected.'))return;
 clearing=true;controls();stop(true);closeReview();try{await Q.clearHistory(db);active=false;location.reload();}catch(e){clearing=false;status('Clear failed: '+e.message);controls();void refresh().then(()=>pump()).catch(()=>{});}
}
$('clearHistory').onclick=clearScanHistory;
function download(name,payload){const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('export').onclick=()=>download('riftscan-adaptive-results.json',jobs.map(({images,art,thumbnail,...j})=>j));
$('exportDiagnostics').onclick=()=>download('riftscan-adaptive-v0764-diagnostics.json',{version:'0.7.6.4',calibrationNote,cardGuide:{...G.card},driftVetoes:tracker.driftVetoes,handoffs:cycle.handoffs,cancelledHandoffs:cycle.cancelledHandoffs,mode:cycle.mode,sessionSaved,ambiguousTotal,trackN,trackWork,scanN,scanWork,storageMs,detailRuns:tracker.detailRuns,zones:JSON.parse(JSON.stringify(M.zones)),camera:track()?.label,resolution:[v.videoWidth,v.videoHeight],motionHistory:tracker.history,trace});
$('resume').onclick=()=>{workerPaused=false;void pump();};
v.addEventListener('resize',layout);window.addEventListener('resize',layout);
window.addEventListener('beforeunload',e=>{if(busy()){e.preventDefault();e.returnValue='';}});
window.addEventListener('pagehide',()=>{active=false;stop(true);closeReview();releaseLock?.();});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
async function init(){if(!navigator.locks){status('Adaptive Lab requires browser tab locking. Try Chrome.');return;}try{await navigator.locks.request('riftscan-adaptive-lab-v1',{ifAvailable:true},async lock=>{if(!lock){status('Adaptive Lab open in another tab. Close it and reload.');return;}db=await Q.open();const recovered=await Q.restore(db);await refresh();status('Storage ready · '+recovered+' interrupted jobs restored. Start camera.');controls();void pump();if(!active){db.close();return;}await new Promise(resolve=>{releaseLock=resolve;});db.close();});}catch(e){status('Queue unavailable: '+e.message);db=null;controls();}}
// If camera callbacks stop mid-burst, retain already acquired frames rather than hang.
setInterval(()=>{if(cycle.mode!=='scanning'){scanWatchAt=0;return;}if(!scanWatchAt)scanWatchAt=performance.now();if(performance.now()-scanWatchAt<1100)return;const b=cycle.finalize(performance.now());scanWatchAt=0;if(b)void persist(b);else{cycle.mode='paused';status('SCAN PAUSED · No usable camera frame. Reopen camera or try Scan card.');controls();}},250);
draw(null);controls();void init();
})();