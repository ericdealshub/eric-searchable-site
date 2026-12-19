(() => {
  const $ = id => document.getElementById(id), cfg = window.HUB_CONFIG || {};
  const API = String(cfg.MEDIA_API_URL || "").replace(/\/$/,""), PART = 32*1024*1024, SUPABASE_BUCKET = "media-corner-private";
  const STATE = "erics_media_corner_uploads_v1", TASKS = "erics_media_corner_tasks_v1";
  const liveFiles = new Map(), urlCache = new Map();
  let db, user, files=[], folder="",category="all",playbackQueue=[],playbackIndex=-1,viewMode="list",selectionMode=false,selectedIds=new Set(),contextItem=null,longPressTimer=null,suppressNextClick=false;
  // Keep selected File objects while this page remains open so Resume can continue without another picker.
  const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const sizeText = n => {if(!n)return "0 B";const u=["B","KB","MB","GB","TB"];let i=0;while(n>=1024&&i<4){n/=1024;i++;}return n.toFixed(i?1:0)+" "+u[i];};
  const say = (s,bad=false) => {$("mc-status").textContent=s;$("mc-status").style.color=bad?"#ff9da9":"";};
  const getStates = () => {try{return JSON.parse(localStorage.getItem(STATE)||"{}");}catch{return {};}};
  const setStates = s => localStorage.setItem(STATE,JSON.stringify(s));
  const getTasks = () => {try{return JSON.parse(localStorage.getItem(TASKS)||"{}");}catch{return {};}};
  function saveTask(id,patch){const all=getTasks();all[id]={...(all[id]||{}),...patch,id,updatedAt:Date.now()};localStorage.setItem(TASKS,JSON.stringify(all));renderTransfers();}
  function recoverTransferTasks(){const tasks=getTasks(),parts=getStates();Object.keys(parts).forEach(id=>{if(!tasks[id]){const bits=id.split("|");tasks[id]={id,name:bits[0]||"Previously started upload",size:Number(bits[1])||0,lastModified:Number(bits[2])||0,status:"paused",message:"Previous upload found. Select the original file to resume.",progress:0,updatedAt:Date.now()};}});Object.values(tasks).forEach(t=>{if(t.status==="uploading"){t.status="paused";t.message="The page was refreshed or closed. Select the original file to resume.";t.updatedAt=Date.now();}});localStorage.setItem(TASKS,JSON.stringify(tasks));}
  function renderTransfers(){
    const host=$("mc-transfer-list");if(!host)return;
    const all=Object.values(getTasks()).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
    host.innerHTML=all.length?all.map(t=>{
      const resume=["paused","cancelled","queued"].includes(t.status),finished=t.status==="completed";
      return '<article class="mc-transfer-card '+(finished?"is-complete":"")+'"><div class="mc-transfer-card-top"><div><strong>'+esc(t.name)+'</strong><small class="mc-transfer-meta">'+sizeText(Number(t.size)||0)+'</small></div><span class="mc-transfer-status">'+(finished?"✓ Complete":esc(t.status))+'</span></div>'+(finished?"":'<progress max="100" value="'+(Number(t.progress)||0)+'"></progress>')+'<div class="mc-transfer-status">'+esc(t.message||"")+'</div><div class="mc-transfer-actions">'+(resume?'<button type="button" data-resume-task="'+esc(t.id)+'">Resume / reselect file</button>':"")+(finished?'<button type="button" data-remove-task="'+esc(t.id)+'">Remove from history</button>':"")+(!["completed","uploading"].includes(t.status)?'<button type="button" class="mc-remove-task" data-remove-task="'+esc(t.id)+'">Remove task</button>':"")+'</div></article>';
    }).join(""):'<p class="mc-empty">No saved upload tasks yet.</p>';
  }
  function taskUpdate(id,status,message,progress){saveTask(id,{status,message,progress:progress??(getTasks()[id]?.progress||0)});}
  const fileId = f => [f.name,f.size,f.lastModified].join("|");
  function createAuthStorage(){return {getItem:async key=>{try{return localStorage.getItem(key);}catch{throw Error("Media Corner cannot read persistent sign-in storage. Allow site data for ericdealshub.github.io in your browser settings.");}},setItem:async(key,value)=>{try{localStorage.setItem(key,value);if(localStorage.getItem(key)!==value)throw Error("Persistent sign-in storage could not be verified.");}catch(error){throw Error("Media Corner could not save your sign-in between visits. Enable site data/storage for ericdealshub.github.io, then sign in again. "+(error?.message||""));}},removeItem:async key=>{try{localStorage.removeItem(key);}catch{}}};}
  function createClient(){if(db)return db;db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,{auth:{storageKey:"erics_web_hub_media_auth",persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storage:createAuthStorage()}});db.auth.onAuthStateChange((event,session)=>{if(event==="SIGNED_OUT"&&!session){user=null;$("mc-app").hidden=true;$("mc-login").hidden=false;}});return db;}
  async function accessToken(){const r=await db.auth.getSession();if(r.error)throw r.error;if(!r.data.session)throw Error("Your Media Corner sign-in is no longer available. Sign in again.");return r.data.session.access_token;}
  async function expireMediaSession(){
    try{await db.auth.signOut({scope:"local"});}catch{}
    user=null;
    $("mc-app").hidden=true;
    $("mc-login").hidden=false;
    const message=$("mc-login-message");
    if(message)message.textContent="Your Media Corner sign-in expired. Sign in again to continue. Saved upload recovery records have been kept.";
  }
  async function api(path,opts={}){
    if(!API)throw Error("Cloudflare Worker URL is missing. Complete the setup in cloudflare/README.md.");
    const send=jwt=>fetch(API+path,{...opts,headers:{Authorization:"Bearer "+jwt,...(opts.headers||{})}});
    let jwt=await accessToken(),res=await send(jwt),data=await res.json().catch(()=>({}));
    const invalidSession=/sign in again to continue|session is invalid or expired|session from session_id claim in jwt does not exist/i;
    if(!res.ok&&invalidSession.test(String(data.error||""))){
      const refreshed=await db.auth.refreshSession();
      if(refreshed.error||!refreshed.data.session){
        await expireMediaSession();
        throw Error("Your Media Corner session no longer exists in Supabase. Sign in to Media Corner again. Your saved upload recovery records have not been deleted.");
      }
      res=await send(refreshed.data.session.access_token);data=await res.json().catch(()=>({}));
      if(!res.ok&&invalidSession.test(String(data.error||""))){
        await expireMediaSession();
        throw Error("Supabase still rejects the refreshed Media Corner session. Sign in to Media Corner again. Your saved upload recovery records have not been deleted.");
      }
    }
    if(!res.ok)throw Error(data.error||"Storage request failed ("+res.status+").");
    return data;
  }
  async function checkAdmin(u){
    const r=await db.from("hub_admins").select("user_id").eq("user_id",u.id).maybeSingle();
    if(r.error)throw r.error;if(!r.data)throw Error("Access denied. This account is not an approved administrator.");
  }
  async function refresh(){
    $("mc-files-list").innerHTML='<p class="mc-empty">Loading…</p>';
    const r=await db.from("hub_private_files").select("*").order("folder_path").order("name");
    if(r.error)throw r.error;files=r.data||[];render();
    let r2Used=0,supabaseUsed=0,b2Used=0;
    for(const file of files){
      const bytes=Number(file.size_bytes)||0;
      if(file.storage_provider==="supabase")supabaseUsed+=bytes;
      else if(file.storage_provider==="backblaze_b2")b2Used+=bytes;
      else if((file.storage_provider||"r2")==="r2")r2Used+=bytes;
    }
    const quota=10*1000**3;
    $("mc-storage-text").textContent="R2 "+sizeText(r2Used)+" · Supabase "+sizeText(supabaseUsed)+" · B2 "+sizeText(b2Used);
    $("mc-storage-bar").style.width=Math.min(100,r2Used/quota*100)+"%";
    $("mc-storage-note").textContent="R2: 10 GB meter · Supabase: separate plan quota.";
  }
  function mimeOf(f){
    if(f.mime_type&&f.mime_type!=="application/octet-stream")return f.mime_type;
    const ext=(f.name||"").split(".").pop().toLowerCase();
    const map={mp4:"video/mp4",m4v:"video/x-m4v",mov:"video/quicktime",webm:"video/webm",mkv:"video/x-matroska",avi:"video/x-msvideo",wmv:"video/x-ms-wmv",flv:"video/x-flv",mpeg:"video/mpeg",mpg:"video/mpeg",ogv:"video/ogg",mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",wav:"audio/wav",ogg:"audio/ogg",flac:"audio/flac",opus:"audio/opus",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",webp:"image/webp",pdf:"application/pdf"};
    return map[ext]||f.mime_type||"application/octet-stream";
  }
  function render(){
    const q=$("mc-search").value.toLowerCase().trim(),type=category;
    const inFolder=f=>!folder||f.folder_path===folder||f.folder_path.startsWith(folder+"/");
    const filtered=files.filter(f=>inFolder(f)&&(f.name+" "+f.folder_path).toLowerCase().includes(q)&&
      (type==="all"||(type==="document"?!/^(audio|video|image)\//.test(mimeOf(f)):mimeOf(f).startsWith(type+"/"))));
    const sort=$("mc-sort").value;filtered.sort((a,b)=>sort==="size"?Number(b.size_bytes)-Number(a.size_bytes):sort==="newest"?new Date(b.created_at)-new Date(a.created_at):sort==="type"?mimeOf(a).localeCompare(mimeOf(b)):a.name.localeCompare(b.name));
    const direct=filtered.filter(f=>q||(f.folder_path||"")===folder);
    const prefixes=new Set();
    filtered.forEach(f=>{const p=(f.folder_path||"").split("/").filter(Boolean);const start=folder?folder.split("/").length:0;if(p.length>start)prefixes.add(p.slice(0,start+1).join("/"));});
    const dirs=Array.from(prefixes).filter(p=>p!==folder).sort();
    let html="";
    dirs.forEach(p=>{html+='<article class="mc-file mc-file-folder" data-folder-path="'+esc(p)+'"><div class="mc-file-main"><span class="mc-file-icon">📁</span><div class="mc-file-info"><strong>'+esc(p.split("/").pop())+'</strong><small>Folder · tap to open · long-press for options</small></div></div></article>';});
    direct.forEach(f=>{const selectable=!isExternalStorageFile(f);html+='<article class="mc-file mc-file-entry" data-file-id="'+esc(f.id)+'">'+(selectable?'<input class="mc-select-box" type="checkbox" aria-label="Select '+esc(f.name)+'" data-select-file="'+esc(f.id)+'">':'')+'<div class="mc-file-main" data-tap-file="'+esc(f.id)+'"><span class="mc-file-icon">'+icon(mimeOf(f))+'</span><div class="mc-file-info"><strong>'+esc(f.name)+'</strong><small>'+esc(mimeOf(f))+' · '+sizeText(Number(f.size_bytes))+' · '+(f.storage_provider==='supabase'?'Supabase':f.storage_provider==='google_drive'?'Google Drive':f.storage_provider==='onedrive'?'OneDrive':f.storage_provider==='backblaze_b2'?'Backblaze B2':f.storage_provider==='oracle_object_storage'?'Oracle Object Storage':'R2')+(f.folder_path?' · '+esc(f.folder_path):'')+'</small><small class="mc-tap-hint">Tap to open · long-press for options</small></div></div></article>';});
    const list=$("mc-files-list");list.classList.toggle("mc-grid-mode",viewMode==="grid");list.innerHTML=html||'<p class="mc-empty">No files or folders found here.</p>';$("mc-item-count").textContent=direct.length+" items";list.classList.toggle("mc-selecting",selectionMode);list.querySelectorAll("[data-select-file]").forEach(box=>{box.checked=selectedIds.has(box.dataset.selectFile);});$("mc-bulk-tools").hidden=!selectionMode;$("mc-selected-count").textContent=selectedIds.size+" selected";$("mc-select-all").checked=direct.length>0&&direct.every(f=>selectedIds.has(String(f.id)));
    let crumbs='<button data-crumb="">Home</button>';
    if(folder){const p=folder.split("/");p.forEach((x,i)=>{crumbs+=' / <button data-crumb="'+esc(p.slice(0,i+1).join("/"))+'">'+esc(x)+'</button>';});}
    $("mc-breadcrumbs").innerHTML=crumbs;
  }
  function icon(m){return m.startsWith("audio/")?"♫":m.startsWith("video/")?"▶":m.startsWith("image/")?"▧":m==="application/pdf"?"PDF":"▤";}
  function setSelectionMode(on,initialId){selectionMode=!!on;selectedIds.clear();if(initialId)selectedIds.add(String(initialId));render();}
  function showFileMenu(item){contextItem=item;const d=$("mc-file-dialog"),isFolder=item.kind==="folder",external=!isFolder&&isExternalStorageFile(item.file),externalFolder=isFolder&&(item.path.startsWith("Google Drive")||item.path.startsWith("Backblaze B2"));d.querySelector("[data-dialog-title]").textContent=isFolder?item.path.split("/").pop():item.file.name;d.querySelectorAll("[data-file-action]").forEach(b=>{b.hidden=(isFolder&&["download","play","select","delete","new-folder"].includes(b.dataset.fileAction))||(!isFolder&&b.dataset.fileAction==="open-folder")||(external&&["rename","move","delete","select","new-folder"].includes(b.dataset.fileAction))||(externalFolder&&["rename","move"].includes(b.dataset.fileAction));});d.showModal();}
  async function bulkDelete(){const ids=Array.from(selectedIds);if(!ids.length)return;if(!confirm("Permanently delete "+ids.length+" selected file(s)? This cannot be undone."))return;const chosen=files.filter(f=>ids.includes(String(f.id)));say("Deleting "+chosen.length+" files…");$("mc-bulk-delete").disabled=$("mc-bulk-move").disabled=true;try{const sb=chosen.filter(f=>f.storage_provider==="supabase"),r2=chosen.filter(f=>(f.storage_provider||"r2")!=="supabase");if(sb.length){const removed=await db.storage.from(SUPABASE_BUCKET).remove(sb.map(f=>f.object_key));if(removed.error)throw removed.error;}await Promise.all(r2.map(f=>api("/api/delete",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:f.object_key})})));const r=await db.from("hub_private_files").delete().in("id",ids);if(r.error)throw r.error;setSelectionMode(false);files=files.filter(f=>!ids.includes(String(f.id)));ids.forEach(id=>urlCache.delete(String(id)));render();await refresh();say("Deleted "+ids.length+" files.");}finally{$("mc-bulk-delete").disabled=$("mc-bulk-move").disabled=false;}}
  async function moveOneFile(f,clean){if(isExternalStorageFile(f))throw Error("Files in connected external storage are read-only here. Move them in the original cloud account.");let objectKey=f.object_key;if((f.storage_provider||"r2")==="supabase"){const nextKey=user.id+"/"+[clean,Date.now()+"-"+Math.random().toString(36).slice(2,8),f.name].filter(Boolean).join("/");const moved=await db.storage.from(SUPABASE_BUCKET).move(f.object_key,nextKey);if(moved.error)throw moved.error;objectKey=nextKey;}const r=await db.from("hub_private_files").update({folder_path:clean,object_key:objectKey,updated_at:new Date().toISOString()}).eq("id",f.id);if(r.error)throw r.error;urlCache.delete(String(f.id));}
  async function bulkMove(){const ids=Array.from(selectedIds);if(!ids.length)return;const destination=prompt("Move "+ids.length+" selected files to a folder path. Enter a new folder name/path to create it automatically, or leave blank for the root folder:",folder||"");if(destination===null)return;const clean=destination.split("/").filter(part=>part&&part!=="."&&part!=="..").join("/");const chosen=files.filter(f=>ids.includes(String(f.id)));say("Moving "+chosen.length+" files…");$("mc-bulk-delete").disabled=$("mc-bulk-move").disabled=true;try{let next=0,errors=[];async function worker(){while(next<chosen.length){const f=chosen[next++];try{await moveOneFile(f,clean);}catch(e){errors.push(f.name+": "+e.message);}}}await Promise.all(Array.from({length:Math.min(4,chosen.length)},worker));setSelectionMode(false);await refresh();say(errors.length?"Moved with "+errors.length+" error(s): "+errors.slice(0,2).join("; "):"Moved "+chosen.length+" files to "+(clean||"the root folder")+".",errors.length>0);}finally{$("mc-bulk-delete").disabled=$("mc-bulk-move").disabled=false;}}

  function buildPlaybackQueue(file){
    const rawKind=mimeOf(file).split("/")[0],kind=rawKind==="audio"||rawKind==="video"?rawKind:rawKind==="image"?"image":"document";
    const sameType=f=>kind==="document"?!/^(audio|video|image)\//.test(mimeOf(f)):mimeOf(f).startsWith(kind+"/");
    const q=$("mc-search").value.toLowerCase().trim(),inFolder=f=>!folder||f.folder_path===folder||f.folder_path.startsWith(folder+"/");
    let pool=files.filter(f=>inFolder(f)&&(f.name+" "+f.folder_path).toLowerCase().includes(q)&&(category==="all"||(category==="document"?!/^(audio|video|image)\//.test(mimeOf(f)):mimeOf(f).startsWith(category+"/")))&&sameType(f));
    const sort=$("mc-sort").value;
    pool.sort((a,b)=>sort==="size"?Number(b.size_bytes)-Number(a.size_bytes):sort==="newest"?new Date(b.created_at)-new Date(a.created_at):sort==="type"?mimeOf(a).localeCompare(mimeOf(b)):a.name.localeCompare(b.name));
    if(!pool.some(x=>String(x.id)===String(file.id)))pool.unshift(file);
    playbackQueue=pool;playbackIndex=pool.findIndex(x=>String(x.id)===String(file.id));
  }
  function queueControls(file){
    const prev=playbackQueue[playbackIndex-1],next=playbackQueue[playbackIndex+1];
    const kind=f=>{const m=mimeOf(f);return m.startsWith("video/")?"VIDEO":m.startsWith("audio/")?"AUDIO":m.startsWith("image/")?"PHOTO":"DOCUMENT";};
    const glyph=f=>kind(f)==="VIDEO"?"▶":kind(f)==="AUDIO"?"♫":kind(f)==="PHOTO"?"▧":"▤";
    const items=playbackQueue.map((f,i)=>"<button type='button' class='mc-queue-pick' data-queue-index='"+i+"' "+(i===playbackIndex?"aria-current='true'":"")+"><span class='mc-queue-number'>"+(i===playbackIndex?"▶":String(i+1).padStart(2,"0"))+"</span><span class='mc-queue-icon'>"+glyph(f)+"</span><span class='mc-queue-copy'><strong>"+esc(f.name)+"</strong><small>"+kind(f)+" · "+sizeText(Number(f.size_bytes||f.size||0))+"</small></span><span class='mc-queue-state'>"+(i===playbackIndex?"NOW PLAYING":"PLAY")+"</span></button>").join("");
    return "<section class='mc-playback-queue'><div class='mc-queue-top'><div><small>YOUR PLAYBACK</small><strong>Up next <span>"+playbackQueue.length+" items</span></strong></div><span class='mc-queue-position'>"+(playbackIndex+1)+" / "+playbackQueue.length+"</span></div><div class='mc-queue-controls'><button type='button' class='mc-secondary' data-queue-step='-1' "+(!prev?"disabled":"")+">⏮ <span>Previous</span></button><div class='mc-queue-current'>"+(next?"Next: "+esc(next.name):"End of queue")+"</div><button type='button' class='mc-secondary' data-queue-shuffle>🔀 <span>Shuffle</span></button><button type='button' class='mc-secondary' data-queue-step='1' "+(!next?"disabled":"")+"><span>Next</span> ⏭</button></div><details class='mc-queue-picker'><summary>☷ Choose from queue <span>"+playbackQueue.length+"</span></summary><div class='mc-queue-list'>"+items+"</div></details></section>";
  }
  async function shufflePlaybackQueue(){
    if(playbackQueue.length<2)return;
    for(let i=playbackQueue.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[playbackQueue[i],playbackQueue[j]]=[playbackQueue[j],playbackQueue[i]];}
    playbackIndex=0;await openFile(playbackQueue[0],false,true);
  }
  async function stepPlaybackQueue(direction){
    const next=playbackIndex+direction;if(next<0||next>=playbackQueue.length)return;
    playbackIndex=next;await openFile(playbackQueue[next],false,true);
  }
  function isGoogleDriveFile(file){return file.storage_provider==="google_drive";}
  function isBackblazeFile(file){return file.storage_provider==="backblaze_b2";}
  function isExternalStorageFile(file){return isGoogleDriveFile(file)||isBackblazeFile(file);}
  async function getUrl(file){
    const key=String(file.id),google=isGoogleDriveFile(file),backblaze=isBackblazeFile(file),cached=urlCache.get(key);
    if(!google&&!backblaze&&cached&&cached.expires>Date.now())return cached.url;
    if(google||backblaze)urlCache.delete(key);
    let url,ttl;
    if(google){const d=await api("/api/providers/google/url",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({recordId:file.id})});if(!d.url)throw Error("Google Drive did not return a playback URL.");url=d.url;ttl=0;}
    else if(backblaze){const d=await api("/api/providers/backblaze/url",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({recordId:file.id})});if(!d.url)throw Error("Backblaze B2 did not return a playback URL.");url=d.url;ttl=0;}
    else if((file.storage_provider||"r2")==="supabase"){const r=await db.storage.from(SUPABASE_BUCKET).createSignedUrl(file.object_key,3600);if(r.error)throw r.error;url=r.data.signedUrl;ttl=50*60*1000;}
    else{const d=await api("/api/download-token",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:file.object_key})});url=d.url;ttl=23*60*60*1000;}
    if(!google&&!backblaze)urlCache.set(key,{url,expires:Date.now()+ttl});return url;
  }
  function autoHideMediaControls(player){
    if(!player)return;
    let timer=0;
    const show=()=>{player.classList.remove("mc-controls-hidden");clearTimeout(timer);timer=setTimeout(()=>player.classList.add("mc-controls-hidden"),3000);};
    ["pointermove","pointerdown","touchstart","click","keydown"].forEach(type=>player.addEventListener(type,show,{passive:type==="touchstart"}));
    player.addEventListener("focusin",show);player.addEventListener("focusout",show);show();
  }
  function closePreview(){
    playbackQueue=[];playbackIndex=-1;
    const p=$("mc-player");
    p.querySelectorAll("video,audio").forEach(el=>{try{el.pause();el.removeAttribute("src");el.load();}catch{}});
    p.querySelectorAll("iframe,img").forEach(el=>{try{el.src="about:blank";}catch{}});
    p.innerHTML="";
    p.hidden=true;
    document.body.classList.remove("mc-viewer-open");
  }
  async function openFile(f,download,fromQueue=false){
    if(!download&&!fromQueue)buildPlaybackQueue(f);
    if(!download){const preview=$("mc-player");document.body.classList.add("mc-viewer-open");preview.hidden=false;preview.innerHTML="<p class='mc-empty'>Preparing secure preview for "+esc(f.name)+"…</p>";preview.scrollIntoView({behavior:"smooth",block:"center"});}
    let url;
    try{
      url=await getUrl(f);
      if(!download&&isGoogleDriveFile(f)){
        const diagnostic=await api("/api/providers/google/diagnose",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({recordId:f.id})});
        if(diagnostic.ok!==true){
          const detail=[diagnostic.stage||"Google Drive check",diagnostic.status?"HTTP "+diagnostic.status:"",diagnostic.message||"",diagnostic.googleMime?"Google type: "+diagnostic.googleMime:"",diagnostic.contentType?"Returned type: "+diagnostic.contentType:""].filter(Boolean).join(" — ");
          const p=$("mc-player");
          const drivePreview="https://drive.google.com/file/d/"+encodeURIComponent(f.external_file_id)+"/preview";
          p.innerHTML=queueControls(f)+"<div class='mc-preview-head'><strong>"+esc(f.name)+"</strong><button type='button' class='mc-secondary mc-preview-close' data-close-preview>Close preview ×</button></div><p class='mc-preview-note'>Media Corner streaming is unavailable for this item. Trying Google's embedded player.</p><iframe title='"+esc(f.name)+"' src='"+esc(drivePreview)+"' allow='autoplay; encrypted-media; fullscreen' allowfullscreen loading='eager' style='width:100%;min-height:420px;border:0;background:#111'></iframe><p class='mc-preview-note'>"+esc(detail||"Google Drive embedded preview is active.")+"</p><p><a class='mc-secondary' href='https://drive.google.com/file/d/"+encodeURIComponent(f.external_file_id)+"/view' target='_blank' rel='noopener noreferrer'>Open original in Google Drive ↗</a></p>";
          p.hidden=false;p.scrollIntoView({behavior:"smooth",block:"center"});
          say("Using Google Drive's own preview for "+f.name+".",false);
          return;
        }
      }
    }catch(error){
      if(!download&&isGoogleDriveFile(f)){
        const p=$("mc-player");
        const drivePreview="https://drive.google.com/file/d/"+encodeURIComponent(f.external_file_id)+"/preview";p.innerHTML=queueControls(f)+"<div class='mc-preview-head'><strong>"+esc(f.name)+"</strong><button type='button' class='mc-secondary mc-preview-close' data-close-preview>Close preview ×</button></div><p class='mc-preview-warning'>Media Corner's stream request failed: "+esc(error.message||"Unknown error")+". Trying Google's own player.</p><iframe title='"+esc(f.name)+"' src='"+esc(drivePreview)+"' allow='autoplay; encrypted-media; fullscreen' allowfullscreen loading='eager' style='width:100%;min-height:420px;border:0;background:#111'></iframe><p><a class='mc-secondary' href='https://drive.google.com/file/d/"+encodeURIComponent(f.external_file_id)+"/view' target='_blank' rel='noopener noreferrer'>Open original in Google Drive ↗</a></p>";
        p.hidden=false;p.scrollIntoView({behavior:"smooth",block:"center"});
      }
      throw error;
    }
    if(download){url+="&download=1";const row=document.createElement("div");row.className="mc-queue-item";row.dataset.active="true";row.innerHTML="<strong>"+esc(f.name)+"</strong><div class='mc-upload-state'>Starting download…</div><progress max='100' value='0'></progress>";$("mc-downloads").hidden=false;$("mc-downloads").appendChild(row);try{await downloadWithProgress(url,f.name,row);row.dataset.active="false";}catch(e){row.dataset.active="false";row.querySelector(".mc-upload-state").textContent="Download failed: "+e.message;throw e;}return;}
    const p=$("mc-player"),m=mimeOf(f),head=queueControls(f)+"<div class='mc-preview-head'><strong>"+esc(f.name)+"</strong><button type='button' class='mc-secondary mc-preview-close' data-close-preview>Close preview ×</button></div>";
    const explainStreamError=async(note,media)=>{note.textContent="Switching to Google's Drive preview…";note.classList.add("mc-preview-warning");const drivePreview="https://drive.google.com/file/d/"+encodeURIComponent(f.external_file_id)+"/preview";const frame=document.createElement("iframe");frame.title=f.name+" — Google Drive preview";frame.src=drivePreview;frame.allow="autoplay; encrypted-media; fullscreen";frame.allowFullscreen=true;frame.style.cssText="width:100%;min-height:420px;border:0;background:#111";media.replaceWith(frame);note.textContent="The Media Corner stream failed. Google's own Drive preview is being used; the original remains in your Google Drive.";const driveLink=document.createElement("a");driveLink.href="https://drive.google.com/file/d/"+encodeURIComponent(f.external_file_id)+"/view";driveLink.target="_blank";driveLink.rel="noopener noreferrer";driveLink.textContent="Open original in Google Drive";driveLink.className="mc-secondary";note.after(driveLink);try{const d=await api("/api/providers/google/diagnose",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({recordId:f.id})});const detail=[d.stage||"Google check",d.status?"HTTP "+d.status:"",d.message||""].filter(Boolean).join(" — ");if(detail&&d.stage!=="Google Drive and Media Corner stream successful")note.textContent+=" Diagnostic: "+detail;}catch(error){note.textContent+=" The automatic diagnostic could not complete.";}};
    if(m.startsWith("audio/")){p.innerHTML=head+"<audio controls autoplay preload='auto' src='"+esc(url)+"'></audio><p class='mc-preview-note' id='mc-audio-note'>Loading audio…</p>";const audio=p.querySelector("audio"),note=p.querySelector("#mc-audio-note");audio.addEventListener("ended",()=>stepPlaybackQueue(1));audio.addEventListener("error",()=>explainStreamError(note,audio));}
    else if(m.startsWith("video/")){const probe=document.createElement("video"),support=probe.canPlayType(m);p.innerHTML=head+"<small>"+esc(m)+" · "+sizeText(Number(f.size_bytes))+"</small><video controls playsinline preload='auto' src='"+esc(url)+"'></video><p class='mc-preview-note' id='mc-video-note'>"+(support?"Loading video…":"This format may not be supported by this browser.")+"</p><button type='button' class='mc-secondary' data-preview-download='"+esc(f.id)+"'>Download original</button>";const video=p.querySelector("video"),note=p.querySelector("#mc-video-note");video.addEventListener("ended",()=>stepPlaybackQueue(1));video.addEventListener("error",()=>explainStreamError(note,video));autoHideMediaControls(p);}
    else if(m.startsWith("image/")){p.innerHTML=head+"<div class='mc-image-tools'><button type='button' class='mc-secondary' data-mc-image-zoom='-'>− Zoom</button><button type='button' class='mc-secondary' data-mc-image-zoom='+'>＋ Zoom</button><button type='button' class='mc-secondary' data-mc-image-reset>Reset</button><button type='button' class='mc-secondary' data-mc-image-fullscreen>Fullscreen</button></div><div class='mc-image-viewport'><img data-mc-image data-zoom='1' style='max-width:100%;max-height:75vh;display:block;margin:12px auto 0;transform-origin:center center' src='"+esc(url)+"' alt='"+esc(f.name)+"'></div><p class='mc-preview-note' id='mc-image-note'>Loading image… Pinch or use zoom controls.</p>";const img=p.querySelector("img"),note=p.querySelector("#mc-image-note");img.addEventListener("error",()=>explainStreamError(note,img));}
    else if(m==="application/pdf")p.innerHTML=head+"<button type='button' class='mc-secondary' data-mc-doc-fullscreen>⛶ View full screen</button><iframe title='"+esc(f.name)+"' src='"+esc(url)+"'></iframe>";
    else{window.open(url,"_blank","noopener");closePreview();return;}
    p.hidden=false;p.scrollIntoView({behavior:"smooth",block:"center"});
  }
  // Device-aware controls for remote/keyboard, pointer and touch preview interaction.
  function installMediaInputControls(){
    const player=$("mc-player");player.tabIndex=0;
    player.addEventListener("wheel",e=>{const img=player.querySelector("[data-mc-image]");if(img&&(e.ctrlKey||e.metaKey)){e.preventDefault();zoomMcImage(e.deltaY<0?1.12:1/1.12);}},{passive:false});
    player.addEventListener("dblclick",e=>{if(e.target.closest("[data-mc-image]")){const img=player.querySelector("[data-mc-image]");setMcImageZoom(Number(img.dataset.zoom||1)>1.05?1:2);}});
    player.addEventListener("pointerdown",e=>{const img=e.target.closest("[data-mc-image]");if(!img||e.pointerType==="touch")return;player._mcDrag={x:e.clientX,y:e.clientY,left:player.scrollLeft,top:player.scrollTop};});
    player.addEventListener("pointermove",e=>{const d=player._mcDrag,img=player.querySelector("[data-mc-image]");if(!d||!img||Number(img.dataset.zoom||1)<=1)return;player.scrollLeft=d.left-(e.clientX-d.x);player.scrollTop=d.top-(e.clientY-d.y);});
    ["pointerup","pointercancel","pointerleave"].forEach(type=>player.addEventListener(type,()=>{player._mcDrag=null;}));
    player.addEventListener("touchstart",e=>{if(e.touches.length===2&&player.querySelector("[data-mc-image]")){const a=e.touches[0],b=e.touches[1];player._mcPinch={distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),zoom:Number(player.querySelector("[data-mc-image]").dataset.zoom||1)};}},{passive:true});
    player.addEventListener("touchmove",e=>{if(e.touches.length!==2||!player._mcPinch)return;e.preventDefault();const a=e.touches[0],b=e.touches[1],distance=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);setMcImageZoom(Math.max(.5,Math.min(5,player._mcPinch.zoom*distance/player._mcPinch.distance)));},{passive:false});
    player.addEventListener("touchend",()=>{player._mcPinch=null;},{passive:true});
    document.addEventListener("keydown",e=>{
      if(player.hidden||!player.innerHTML)return;
      const tag=(e.target&&e.target.tagName||"").toLowerCase();if(["input","textarea","select"].includes(tag)||e.target?.isContentEditable)return;
      const key=e.key.toLowerCase(),media=player.querySelector("video,audio"),img=player.querySelector("[data-mc-image]");
      if(["escape","browserback","goback","back"].includes(key)){e.preventDefault();closePreview();return;}
      if(["mediaplaypause","playpause"].includes(key)){if(media){e.preventDefault();media.paused?media.play().catch(()=>{}):media.pause();}return;}
      if(["mediatracknext","tracknext"].includes(key)){e.preventDefault();stepPlaybackQueue(1);return;}
      if(["mediatrackprevious","trackprevious"].includes(key)){e.preventDefault();stepPlaybackQueue(-1);return;}
      if(key===" "||key==="k"||key==="enter"){if(media&&!e.target.closest("button,a,summary")){e.preventDefault();media.paused?media.play().catch(()=>{}):media.pause();}return;}
      if(key==="n"||key==="p"){e.preventDefault();stepPlaybackQueue(key==="n"?1:-1);return;}
      if(key==="f"){e.preventDefault();const el=media||img||player;if(el.requestFullscreen)el.requestFullscreen().catch(()=>{});return;}
      if(media&&["arrowleft","arrowright"].includes(key)){e.preventDefault();if(Number.isFinite(media.duration))media.currentTime=Math.max(0,Math.min(media.duration,media.currentTime+(key==="arrowright"?10:-10)));return;}
      if(media&&["arrowup","arrowdown","volumeup","volumedown"].includes(key)){e.preventDefault();media.volume=Math.max(0,Math.min(1,media.volume+((key==="arrowup"||key==="volumeup")?.05:-.05)));return;}
      if(player.querySelector("iframe")&&["arrowup","arrowdown","arrowleft","arrowright","enter"].includes(key)){const frame=player.querySelector("iframe");if(frame){frame.focus();return;}}
      if(img&&(key==="+"||key==="="||key==="-")){e.preventDefault();zoomMcImage(key==="-"?1/1.2:1.2);return;}
      if(img&&["arrowleft","arrowright","arrowup","arrowdown"].includes(key)){e.preventDefault();player.scrollBy({left:key==="arrowleft"?-100:key==="arrowright"?100:0,top:key==="arrowup"?-100:key==="arrowdown"?100:0,behavior:"smooth"});}
    });
  }
  function setMcImageZoom(value){const img=$("mc-player").querySelector("[data-mc-image]");if(!img)return;const z=Math.max(.5,Math.min(5,Number(value)||1));img.dataset.zoom=z;img.style.transform="scale("+z+")";$("mc-player").classList.toggle("mc-image-zoomed",z>1.02);}
  function zoomMcImage(factor){const img=$("mc-player").querySelector("[data-mc-image]");if(img)setMcImageZoom(Number(img.dataset.zoom||1)*factor);}
  installMediaInputControls();
  const NOTIFY_PREF = "erics_media_corner_notifications_enabled_v1";
  function notificationsWanted(){
    try{return localStorage.getItem(NOTIFY_PREF)==="true";}catch{return false;}
  }
  function saveNotificationPreference(enabled){
    try{localStorage.setItem(NOTIFY_PREF,enabled?"true":"false");}catch{}
  }
  function syncNotificationControl(){
    const button=$("mc-enable-notifications");
    if(!button)return;
    if(!("Notification" in window)){button.textContent="Notifications unsupported";button.disabled=true;return;}
    if(Notification.permission==="granted"){
      // A granted browser permission is persistent. Remember it locally so the UI
      // continues to show the enabled state on every visit.
      saveNotificationPreference(true);
      button.textContent="✓ Notifications enabled";
      button.disabled=false;
      button.setAttribute("aria-pressed","true");
    }else if(Notification.permission==="denied"){
      button.textContent="Notifications blocked in browser";
      button.disabled=false;
      button.setAttribute("aria-pressed","false");
    }else{
      button.textContent=notificationsWanted()?"Enable notifications again":"Enable notifications";
      button.disabled=false;
      button.setAttribute("aria-pressed","false");
    }
  }
  function transferNotice(title,body){
    if("Notification" in window && Notification.permission==="granted" && notificationsWanted()){
      try{new Notification(title,{body,icon:"favicon.svg"});}catch{}
    }
  }
  function updateProgress(row,label,bar,percent,detail){
    bar.value=Math.max(0,Math.min(100,percent));
    label.textContent=detail+" · "+Math.round(bar.value)+"%";
  }
  async function sendPart(key,id,n,blob,signal,onProgress){
    let last;
    for(let attempt=1;attempt<=3;attempt++){
      if(signal.aborted)throw new DOMException("Upload cancelled","AbortError");
      try{
        const jwt=await accessToken();
        return await new Promise((resolve,reject)=>{
          const xhr=new XMLHttpRequest();
          xhr.open("POST",API+"/api/part");
          xhr.setRequestHeader("Authorization","Bearer "+jwt);
          xhr.setRequestHeader("X-Upload-Key",key);
          xhr.setRequestHeader("X-Upload-Id",id);
          xhr.setRequestHeader("X-Part-Number",String(n));
          xhr.upload.onprogress=e=>onProgress?.(e.loaded,e.lengthComputable?e.total:blob.size);
          xhr.onload=()=>{let d={};try{d=JSON.parse(xhr.responseText||"{}");}catch{};if(xhr.status<200||xhr.status>=300)reject(Error(d.error||"Part failed"));else resolve(d.etag);};
          xhr.onerror=()=>reject(Error("Network error while uploading part"));
          xhr.onabort=()=>reject(new DOMException("Upload cancelled","AbortError"));
          signal.addEventListener("abort",()=>xhr.abort(),{once:true});
          xhr.send(blob);
        });
      }catch(e){if(signal.aborted||e.name==="AbortError")throw e;last=e;if(attempt<3)await new Promise(ok=>setTimeout(ok,700*attempt));}
    }throw last||Error("Upload part failed");
  }
  function downloadWithProgress(url,name,row){
    return new Promise((resolve,reject)=>{
      const xhr=new XMLHttpRequest();xhr.open("GET",url);xhr.responseType="blob";
      const label=row.querySelector(".mc-upload-state"),bar=row.querySelector("progress");
      xhr.onprogress=e=>{const total=e.lengthComputable?e.total:0;updateProgress(row,label,bar,total?e.loaded/total*100:0,"Downloading "+sizeText(e.loaded)+(total?" of "+sizeText(total):""));};
      xhr.onload=()=>{
        if(xhr.status<200||xhr.status>=300){reject(Error("Download failed ("+xhr.status+")"));return;}
        const blob=xhr.response,objectURL=URL.createObjectURL(blob),a=document.createElement("a");
        a.href=objectURL;a.download=name||"download";document.body.appendChild(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(objectURL),60000);
        updateProgress(row,label,bar,100,"Download ready · "+sizeText(blob.size));transferNotice("Download ready",name);resolve();
      };
      xhr.onerror=()=>reject(Error("Network error during download"));
      xhr.send();
    });
  }
  function optimalPartSize(){const memory=Number(navigator.deviceMemory)||4,down=Number(navigator.connection?.downlink)||0;return memory<=4||(down>0&&down<5)?16*1024*1024:32*1024*1024;}
  async function uploadFile(f,relative,index,total){
    const row=document.createElement("div");row.className="mc-queue-item";row.dataset.active="true";row.innerHTML="<strong>"+esc(f.name)+"</strong><div class='mc-upload-state'>Preparing…</div><progress max='100' value='0'></progress><button type='button' class='mc-cancel-upload' data-cancel-upload>Cancel upload</button>";$("mc-queue").appendChild(row);
    const label=row.querySelector(".mc-upload-state"),bar=row.querySelector("progress"),cancel=row.querySelector("[data-cancel-upload]"),controller=new AbortController(),states=getStates(),id=fileId(f);let st=states[id];
    saveTask(id,{name:f.name,size:f.size,status:"uploading",message:"Preparing upload",progress:0});
    cancel.addEventListener("click",()=>{cancel.disabled=true;cancel.textContent="Cancelling…";taskUpdate(id,"cancelled","Upload cancelled; completed parts are saved.",bar.value);controller.abort();});
    try{
      if(!st){const init=await api("/api/init",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({size:f.size,mimeType:f.type||mimeOf(f),requestedPartSize:optimalPartSize()})});st={key:init.key,uploadId:init.uploadId,partSize:init.partSize||PART,parts:[]};states[id]=st;setStates(states);}
      const partSize=st.partSize||PART,count=Math.ceil(f.size/partSize);
      // Upload at most two R2 parts at once. This improves throughput without
      // creating an excessive number of large in-flight requests on phones.
      let nextPart=1,partFailure=null;
      const activeBytes=new Map();
      const completedBytes=()=>st.parts.reduce((sum,p)=>sum+Math.min(partSize,Math.max(0,f.size-(p.partNumber-1)*partSize)),0);
      async function partWorker(){
        while(!partFailure&&!controller.signal.aborted){
          while(nextPart<=count&&st.parts.some(p=>p.partNumber===nextPart))nextPart++;
          const n=nextPart++;
          if(n>count)return;
          const start=(n-1)*partSize,chunk=f.slice(start,Math.min(f.size,n*partSize));
          label.textContent="Uploading · file "+(index+1)+"/"+total+" · part "+n+"/"+count;
          try{
            const etag=await sendPart(st.key,st.uploadId,n,chunk,controller.signal,(loaded)=>{
              activeBytes.set(n,loaded);
              const live=completedBytes()+Array.from(activeBytes.values()).reduce((a,b)=>a+b,0);
              updateProgress(row,label,bar,live/f.size*100,"Uploading "+sizeText(live)+" of "+sizeText(f.size));
            });
            activeBytes.delete(n);
            st.parts.push({partNumber:n,etag});
            st.parts.sort((a,b)=>a.partNumber-b.partNumber);
            states[id]=st;setStates(states);
            const done=completedBytes();
            bar.value=Math.round(done/f.size*100);
            taskUpdate(id,"uploading","Uploading parts",bar.value);
          }catch(error){activeBytes.delete(n);partFailure=error;return;}
        }
      }
      const partWorkers=Number(navigator.deviceMemory)<=4?2:3;await Promise.all(Array.from({length:partWorkers},()=>partWorker()));
      if(partFailure)throw partFailure;
      if(controller.signal.aborted)throw new DOMException("Upload cancelled","AbortError");
      label.textContent="Completing upload…";
      try{await api("/api/complete",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:st.key,uploadId:st.uploadId,parts:st.parts.sort((a,b)=>a.partNumber-b.partNumber)}),signal:controller.signal});}
      catch(error){if(error.message.includes("completed upload was removed")){delete states[id];setStates(states);}throw error;}
      const bits=(relative||f.name).split("/").filter(Boolean),name=bits.pop()||f.name,path=bits.join("/");
      const saved=await db.from("hub_private_files").insert({user_id:user.id,name,folder_path:path,object_key:st.key,storage_provider:"r2",mime_type:mimeOf(f),size_bytes:f.size,last_modified:f.lastModified,is_published:false,public_title:null,public_description:null});
      delete states[id];setStates(states);if(saved.error){await api("/api/delete",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:st.key})}).catch(()=>{});throw saved.error;}label.textContent="✓ Complete — uploaded successfully";bar.value=100;bar.hidden=true;row.classList.add("mc-queue-complete");row.dataset.active="false";cancel.remove();taskUpdate(id,"completed","Upload finished successfully",100);transferNotice("Upload complete",f.name);return true;
    }catch(e){
      if(controller.signal.aborted||e.name==="AbortError"){label.textContent="Cancelled. Completed parts are saved; select this same file later to resume.";row.dataset.active="false";cancel.textContent="Cancelled";cancel.disabled=true;}
      else{label.textContent="Paused: "+e.message;row.dataset.active="false";cancel.remove();taskUpdate(id,"paused","Paused: "+e.message,bar.value);}
      row.insertAdjacentHTML("beforeend","<small>Completed parts are retained. Reselect this same file to resume.</small>");return false;}
  }
  const TUS_CHUNK=8*1024*1024; // Conservative resumable chunks for mobile memory and reliable retries.
  function supabaseTusEndpoint(){
    const u=new URL(cfg.SUPABASE_URL);
    const host=u.hostname.replace(".supabase.co",".storage.supabase.co");
    return "https://"+host+"/storage/v1/upload/resumable";
  }
  function tusMeta(value){return btoa(unescape(encodeURIComponent(String(value))));}
  function tusRequest(method,url,headers={},body=null,signal=null,onProgress=null){
    return new Promise((resolve,reject)=>{
      const xhr=new XMLHttpRequest();xhr.open(method,url);
      Object.entries(headers).forEach(([k,v])=>xhr.setRequestHeader(k,v));
      if(onProgress&&body instanceof Blob)xhr.upload.onprogress=e=>onProgress(e.loaded,e.lengthComputable?e.total:body.size);
      xhr.onload=()=>resolve({status:xhr.status,headers:xhr.getAllResponseHeaders(),location:xhr.getResponseHeader("Location"),offset:xhr.getResponseHeader("Upload-Offset"),body:xhr.responseText||""});
      xhr.onerror=()=>reject(Error("Network error during Supabase resumable upload"));
      xhr.onabort=()=>reject(new DOMException("Upload paused","AbortError"));
      if(signal)signal.addEventListener("abort",()=>xhr.abort(),{once:true});
      xhr.send(body);
    });
  }
  async function tusHeaders(extra={}){
    return {apikey:cfg.SUPABASE_ANON_KEY,Authorization:"Bearer "+await accessToken(),"Tus-Resumable":"1.0.0",...extra};
  }
  async function tusCreate(file,objectPath){
    const metadata=[["bucketName",SUPABASE_BUCKET],["objectName",objectPath],["contentType",mimeOf(file)],["cacheControl","3600"]].map(([k,v])=>k+" "+tusMeta(v)).join(",");
    const r=await tusRequest("POST",supabaseTusEndpoint(),await tusHeaders({"Upload-Length":String(file.size),"Upload-Metadata":metadata,"x-upsert":"false"}));
    if(r.status!==201||!r.location)throw Error("Supabase could not start the resumable upload ("+r.status+").");
    return new URL(r.location,supabaseTusEndpoint()).href;
  }
  async function tusOffset(url){
    const r=await tusRequest("HEAD",url,await tusHeaders());
    if(r.status===404||r.status===410)return null;
    if(r.status!==200)throw Error("Could not check saved upload progress ("+r.status+").");
    return Number(r.offset||0);
  }
  async function uploadSupabaseFile(f,relative,index,total){
    const row=document.createElement("div");row.className="mc-queue-item";row.dataset.active="true";row.innerHTML="<strong>"+esc(f.name)+" · Supabase</strong><div class='mc-upload-state'>Preparing resumable upload…</div><progress max='100' value='0'></progress><button type='button' class='mc-cancel-upload' data-cancel-upload>Pause upload</button>";
    $("mc-queue").appendChild(row);const label=row.querySelector(".mc-upload-state"),bar=row.querySelector("progress"),cancel=row.querySelector("[data-cancel-upload]"),id="supabase|"+fileId(f),states=getStates(),controller=new AbortController();
    let st=states[id]||{},objectPath=st.objectPath||"";
    saveTask(id,{name:f.name,size:f.size,status:"uploading",message:"Uploading to Supabase with resumable parts",progress:Number(getTasks()[id]?.progress)||0});
    cancel.addEventListener("click",()=>{cancel.disabled=true;cancel.textContent="Pausing…";controller.abort();});
    try{
      if(f.size>50*1024*1024)throw Error("Supabase Storage is currently limited to 50 MB per file here. Use Cloudflare R2 for larger files.");
      if(!objectPath){const bits=(relative||f.name).split("/").filter(Boolean),safe=bits.map(x=>x.replace(/[\\\\]/g,"_"));objectPath=user.id+"/"+Date.now()+"-"+Math.random().toString(36).slice(2,8)+"/"+safe.join("/");}
      let uploadUrl=st.uploadUrl||"",offset=uploadUrl?await tusOffset(uploadUrl):null;
      if(offset===null){uploadUrl=await tusCreate(f,objectPath);offset=0;}
      st={...st,uploadUrl,objectPath,fileSize:f.size,fileName:f.name,lastModified:f.lastModified};states[id]=st;setStates(states);
      label.textContent="Uploading in resumable 8 MB parts · file "+(index+1)+"/"+total;
      while(offset<f.size){
        if(controller.signal.aborted)throw new DOMException("Upload paused","AbortError");
        const end=Math.min(offset+TUS_CHUNK,f.size),chunk=f.slice(offset,end);let completed=false,lastError;
        for(let attempt=0;attempt<4&&!completed;attempt++){
          if(controller.signal.aborted)throw new DOMException("Upload paused","AbortError");
          try{
            const jwt=await accessToken();
            const r=await tusRequest("PATCH",uploadUrl,{apikey:cfg.SUPABASE_ANON_KEY,Authorization:"Bearer "+jwt,"Tus-Resumable":"1.0.0","Upload-Offset":String(offset),"Content-Type":"application/offset+octet-stream"},chunk,controller.signal,(loaded,chunkTotal)=>{
              const pct=((offset+loaded)/f.size)*100;bar.value=Math.min(99,Math.round(pct));label.textContent="Uploading part · "+sizeText(offset+loaded)+" of "+sizeText(f.size)+" · "+Math.round(pct)+"%";
            });
            if(r.status!==204)throw Error("Supabase part upload failed ("+r.status+").");
            offset=Number(r.offset??end);completed=true;st.offset=offset;states[id]=st;setStates(states);
          }catch(error){
            if(controller.signal.aborted||error.name==="AbortError")throw error;
            lastError=error;
            try{const actual=await tusOffset(uploadUrl);if(actual!==null){offset=actual;st.offset=offset;states[id]=st;setStates(states);if(offset>=end||offset>end-chunk.size){completed=true;break;}}else{uploadUrl=await tusCreate(f,objectPath);offset=0;st.uploadUrl=uploadUrl;st.offset=0;states[id]=st;setStates(states);}}
            catch(checkError){lastError=checkError;}
            if(attempt<3)await new Promise(ok=>setTimeout(ok,1000*(attempt+1)));
          }
        }
        if(!completed)throw lastError||Error("A Supabase upload part could not be completed.");
        bar.value=Math.min(99,Math.round(offset/f.size*100));taskUpdate(id,"uploading","Uploaded "+sizeText(offset)+" of "+sizeText(f.size),bar.value);
      }
      label.textContent="Saving file details…";bar.value=99;
      const bits=(relative||f.name).split("/").filter(Boolean),name=bits.pop()||f.name,path=bits.join("/");
      const saved=await db.from("hub_private_files").insert({user_id:user.id,name,folder_path:path,object_key:objectPath,storage_provider:"supabase",mime_type:mimeOf(f),size_bytes:f.size,last_modified:f.lastModified,is_published:false,public_title:null,public_description:null});
      if(saved.error){await db.storage.from(SUPABASE_BUCKET).remove([objectPath]);throw saved.error;}
      delete states[id];setStates(states);bar.value=100;bar.hidden=true;label.textContent="✓ Complete — all parts uploaded and saved";row.dataset.active="false";row.classList.add("mc-queue-complete");cancel.remove();taskUpdate(id,"completed","Supabase resumable upload finished successfully",100);transferNotice("Upload complete",f.name);return true;
    }catch(e){
      row.dataset.active="false";cancel.disabled=true;cancel.textContent="Paused";
      if(controller.signal.aborted||e.name==="AbortError"){label.textContent="Paused safely. Completed parts are saved; reselect this same file to resume.";taskUpdate(id,"paused","Paused — completed Supabase parts are saved",bar.value);}
      else{label.textContent="Paused: "+(e.message||"Supabase upload failed");taskUpdate(id,"paused","Supabase upload failed: "+(e.message||e),bar.value);}
      row.insertAdjacentHTML("beforeend","<small>Reselect the exact same file to continue from the last confirmed part. Supabase resumable upload links expire after 24 hours.</small>");return false;
    }
  }
  function externalUploadRequest(endpoint,file,relative,signal,onProgress,connectionId){
    return new Promise(async(resolve,reject)=>{
      try{const jwt=await accessToken(),xhr=new XMLHttpRequest(),url=API+endpoint+(connectionId?"?connectionId="+encodeURIComponent(connectionId):"");
        xhr.open("POST",url);xhr.setRequestHeader("Authorization","Bearer "+jwt);xhr.setRequestHeader("Content-Type",file.type||"application/octet-stream");
        xhr.setRequestHeader("X-File-Name",file.name||"upload.bin");xhr.setRequestHeader("X-Relative-Path",relative||file.name||"upload.bin");xhr.setRequestHeader("X-File-Size",String(file.size));
        xhr.upload.onprogress=e=>{if(onProgress)onProgress(e.loaded,e.lengthComputable?e.total:file.size);};
        xhr.onload=()=>{let data={};try{data=JSON.parse(xhr.responseText||"{}");}catch{}if(xhr.status<200||xhr.status>=300){reject(Error(data.error||data.message||"Cloud upload failed ("+xhr.status+")."));return;}resolve(data);};
        xhr.onerror=()=>reject(Error("Network error during cloud upload."));xhr.onabort=()=>reject(new DOMException("Upload cancelled","AbortError"));if(signal)signal.addEventListener("abort",()=>xhr.abort(),{once:true});xhr.send(file);
      }catch(error){reject(error);}
    });
  }
  function uploadXhr(url,method,headers,blob,signal,onProgress){
    return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open(method,url);Object.entries(headers||{}).forEach(([k,v])=>xhr.setRequestHeader(k,String(v)));xhr.upload.onprogress=e=>onProgress?.(e.loaded);xhr.onload=()=>resolve({status:xhr.status,text:xhr.responseText,headers:xhr.getAllResponseHeaders()});xhr.onerror=()=>reject(Error("Network error while uploading a chunk."));xhr.onabort=()=>reject(new DOMException("Upload cancelled","AbortError"));if(signal)signal.addEventListener("abort",()=>xhr.abort(),{once:true});xhr.send(blob);});
  }
  const CLOUD_CHUNK=16*1024*1024;
  async function sha1Hex(blob){const digest=await crypto.subtle.digest("SHA-1",await blob.arrayBuffer());return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");}
  async function uploadBackblazeFile(f,relative,index,total){
    const row=document.createElement("div");row.className="mc-queue-item";row.dataset.active="true";row.innerHTML="<strong>"+esc(f.name)+" · Backblaze B2</strong><div class='mc-upload-state'>Recovering multipart upload…</div><progress max='100' value='0'></progress><button type='button' class='mc-cancel-upload' data-cancel-upload>Pause upload</button>";$("mc-queue").appendChild(row);
    const label=row.querySelector(".mc-upload-state"),bar=row.querySelector("progress"),cancel=row.querySelector("[data-cancel-upload]"),controller=new AbortController(),id="backblaze|"+fileId(f),states=getStates();let st=states[id]||null;
    saveTask(id,{name:f.name,size:f.size,status:"uploading",message:"Recovering Backblaze upload session",progress:Number(getTasks()[id]?.progress)||0});cancel.addEventListener("click",()=>controller.abort());
    try{
      if(!st?.fileId){
        const started=await api("/api/providers/backblaze/upload-start",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:f.name,relative,size:f.size,mime:mimeOf(f)})});
        st={fileId:started.fileId,name:started.name,parts:started.parts||[],size:f.size,lastModified:f.lastModified,relative,mime:mimeOf(f),partChecksums:{}};states[id]=st;setStates(states);
      }
      if(Number(st.size)!==f.size||Number(st.lastModified)!==f.lastModified)throw Error("This is not the same original file. The saved upload was not changed.");
      const recovered=await api("/api/providers/backblaze/upload-resume",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({fileId:st.fileId})});
      const count=Math.ceil(f.size/CLOUD_CHUNK),checks=new Array(count),progress=new Array(count).fill(0);
      for(const part of recovered.parts||[]){const n=Number(part.partNumber);if(n>=1&&n<=count){checks[n-1]=part.contentSha1;progress[n-1]=Math.min(CLOUD_CHUNK,f.size-(n-1)*CLOUD_CHUNK);}}
      let next=0,completed=progress.reduce((a,b)=>a+b,0);bar.value=completed/f.size*100;label.textContent="Resuming from "+sizeText(completed)+" of "+sizeText(f.size);
      async function partWorker(){while(true){const n=next++;if(n>=count)return;if(checks[n])continue;const offset=n*CLOUD_CHUNK,blob=f.slice(offset,Math.min(f.size,offset+CLOUD_CHUNK)),sha1=await sha1Hex(blob);let attempt=0;
        while(true){try{let token=await accessToken(),part=await uploadXhr(API+"/api/providers/backblaze/upload-part?partNumber="+(n+1)+"&fileId="+encodeURIComponent(st.fileId)+"&sha1="+sha1,"POST",{"Authorization":"Bearer "+token,"Content-Type":"application/octet-stream"},blob,controller.signal);if((part.status===401||part.status===403)&&/session_id claim|session is invalid|sign in again|supabase rejected/i.test(part.text)){const renewed=await db.auth.refreshSession();if(renewed.error||!renewed.data.session){await expireMediaSession();throw Error("Your Media Corner session expired during the Backblaze upload. Sign in again; saved Backblaze parts are preserved.");}part=await uploadXhr(API+"/api/providers/backblaze/upload-part?partNumber="+(n+1)+"&fileId="+encodeURIComponent(st.fileId)+"&sha1="+sha1,"POST",{"Authorization":"Bearer "+renewed.data.session.access_token,"Content-Type":"application/octet-stream"},blob,controller.signal);}if(part.status<200||part.status>=300)throw Error("Backblaze part "+(n+1)+" failed ("+part.status+"): "+part.text.slice(0,160));const data=JSON.parse(part.text||"{}");checks[n]=data.contentSha1||sha1;progress[n]=blob.size;completed=progress.reduce((a,b)=>a+b,0);st.partChecksums=checks;states[id]=st;setStates(states);bar.value=completed/f.size*100;label.textContent="Uploading · "+sizeText(completed)+" of "+sizeText(f.size);taskUpdate(id,"uploading","Backblaze multipart upload · confirmed parts saved",bar.value);break;}catch(e){if(controller.signal.aborted)throw e;if(++attempt>=3)throw e;await new Promise(r=>setTimeout(r,700*attempt));}}
      }}
      await Promise.all([partWorker(),partWorker()]);if(controller.signal.aborted)throw new DOMException("Upload paused","AbortError");
      if(checks.some(x=>!x))throw Error("Some Backblaze parts are not confirmed. Resume to retry them.");
      const finish=await api("/api/providers/backblaze/upload-finish",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({fileId:st.fileId,partSha1Array:checks,name:st.name||f.name,parts:st.parts||[],size:f.size,mime:mimeOf(f)})});
      delete states[id];setStates(states);label.textContent="✓ Complete — uploaded to Backblaze B2";bar.value=100;bar.hidden=true;row.classList.add("mc-queue-complete");row.dataset.active="false";cancel.remove();taskUpdate(id,"completed","Uploaded to Backblaze B2 successfully",100);transferNotice("Upload complete",f.name);return true;
    }catch(e){row.dataset.active="false";if(controller.signal.aborted||e.name==="AbortError"){label.textContent="Paused. Confirmed parts are saved; resume will continue from them.";taskUpdate(id,"paused","Backblaze upload paused; confirmed parts retained",bar.value);cancel.textContent="Paused";cancel.disabled=true;}else{label.textContent="Paused: "+e.message;cancel.remove();taskUpdate(id,"paused","Backblaze recovery/upload issue: "+e.message,bar.value);}return false;}
  }
  async function uploadGoogleFile(f,relative,index,total){
    const row=document.createElement("div");row.className="mc-queue-item";row.dataset.active="true";row.innerHTML="<strong>"+esc(f.name)+" · Google Drive</strong><div class='mc-upload-state'>Recovering resumable upload…</div><progress max='100' value='0'></progress><button type='button' class='mc-cancel-upload' data-cancel-upload>Pause upload</button>";$("mc-queue").appendChild(row);
    const label=row.querySelector(".mc-upload-state"),bar=row.querySelector("progress"),cancel=row.querySelector("[data-cancel-upload]"),controller=new AbortController(),id="google|"+fileId(f),states=getStates();let st=states[id]||null,account=$("mc-google-account")?.value||"";
    saveTask(id,{name:f.name,size:f.size,status:"uploading",message:"Recovering Google Drive resumable session",progress:Number(getTasks()[id]?.progress)||0});cancel.addEventListener("click",()=>controller.abort());
    try{
      if(!st?.session){
        if(!account)throw Error("Connect a Google Drive account and select it before uploading.");
        const started=await api("/api/providers/google/upload-start",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({connectionId:account,name:f.name,relative,size:f.size,mime:mimeOf(f)})});
        st={session:started.session,connectionId:started.connectionId||account,account:started.account||"",parts:started.parts||[],size:f.size,lastModified:f.lastModified,relative,mime:mimeOf(f),offset:0};states[id]=st;setStates(states);
      }
      if(Number(st.size)!==f.size||Number(st.lastModified)!==f.lastModified)throw Error("This is not the same original file. The saved upload was not changed.");
      if(st.connectionId&&$("mc-google-account"))$("mc-google-account").value=st.connectionId;
      const recovered=await api("/api/providers/google/upload-status",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({session:st.session,size:f.size})});
      if(recovered.expired){delete states[id];setStates(states);throw Error("Google Drive's saved upload session has expired. A new session is required; the previous session cannot be resumed.");}
      let offset=Number(recovered.offset)||0,fileData=recovered.file||null;bar.value=offset/f.size*100;label.textContent="Resuming from "+sizeText(offset)+" of "+sizeText(f.size);st.offset=offset;states[id]=st;setStates(states);
      while(offset<f.size){if(controller.signal.aborted)throw new DOMException("Upload paused","AbortError");const end=Math.min(f.size,offset+CLOUD_CHUNK),blob=f.slice(offset,end);let attempt=0,advanced=false;
        while(!advanced){try{const r=await uploadXhr(st.session,"PUT",{"Content-Type":mimeOf(f),"Content-Range":"bytes "+offset+"-"+(end-1)+"/"+f.size},blob,controller.signal);
          if(r.status===308){const range=(r.headers.match(/(?:^|\\r?\\n)range:\\s*bytes=0-(\\d+)/i)||[])[1];const confirmed=range?Number(range)+1:end;offset=Math.max(offset,confirmed);advanced=true;}
          else if(r.status===200||r.status===201){fileData=JSON.parse(r.text||"{}");offset=f.size;advanced=true;}
          else throw Error("Google Drive chunk upload failed ("+r.status+"): "+r.text.slice(0,180));
        }catch(e){if(controller.signal.aborted)throw e;if(++attempt>=3)throw e;const check=await api("/api/providers/google/upload-status",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({session:st.session,size:f.size})});if(check.expired)throw Error("Google Drive upload session expired.");if(check.status===200||check.status===201){fileData=check.file;offset=f.size;advanced=true;}else{offset=Number(check.offset)||0;await new Promise(r=>setTimeout(r,700*attempt));}}
        }
        st.offset=offset;states[id]=st;setStates(states);bar.value=offset/f.size*100;label.textContent="Uploading · "+sizeText(offset)+" of "+sizeText(f.size);taskUpdate(id,"uploading","Google Drive resumable upload · server offset saved",bar.value);
      }
      if(!fileData){const check=await api("/api/providers/google/upload-status",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({session:st.session,size:f.size})});fileData=check.file;}
      if(!fileData)throw Error("Google Drive did not confirm the completed upload.");const result=await api("/api/providers/google/upload-finish",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({connectionId:st.connectionId,file:fileData,name:f.name,parts:st.parts||[],size:f.size,mime:mimeOf(f)})});
      delete states[id];setStates(states);label.textContent="✓ Complete — uploaded to Google Drive ("+result.account+")";bar.value=100;bar.hidden=true;row.classList.add("mc-queue-complete");row.dataset.active="false";cancel.remove();taskUpdate(id,"completed","Uploaded to Google Drive successfully",100);transferNotice("Upload complete",f.name);return true;
    }catch(e){row.dataset.active="false";if(controller.signal.aborted||e.name==="AbortError"){label.textContent="Paused. Server-confirmed progress is saved; resume will continue from that offset.";taskUpdate(id,"paused","Google Drive upload paused; server offset retained",bar.value);cancel.textContent="Paused";cancel.disabled=true;}else{label.textContent="Paused: "+e.message;cancel.remove();taskUpdate(id,"paused","Google Drive recovery/upload issue: "+e.message,bar.value);}return false;}
  }
  async function uploadSelection(input){
    const selected=Array.from(input.files||[]);if(!selected.length)return;$("mc-queue").hidden=false;
    selected.forEach(file=>liveFiles.set((($("mc-storage-provider")?.value||"r2")==="supabase"?"supabase|":($("mc-storage-provider")?.value||"r2")==="backblaze_b2"?"backblaze|":($("mc-storage-provider")?.value||"r2")==="google_drive"?"google|":"")+fileId(file),{file,relative:file.webkitRelativePath||file.name}));
    const provider=$("mc-storage-provider")?.value||"r2";
    const memory=Number(navigator.deviceMemory)||4,down=Number(navigator.connection?.downlink)||0;const maxTransfers=memory<=4||(down>0&&down<5)?2:3;const concurrency=Math.min(maxTransfers,selected.length);let next=0,done=0,failed=0;
    say("Uploading "+selected.length+" file(s) to "+(provider==="supabase"?"Supabase Storage":provider==="backblaze_b2"?"Backblaze B2":provider==="google_drive"?"Google Drive":"Cloudflare R2")+" with up to "+concurrency+" simultaneous transfers…");
    async function worker(){while(true){const index=next++;if(index>=selected.length)return;const file=selected[index];const ok=provider==="supabase"?await uploadSupabaseFile(file,file.webkitRelativePath||file.name,index,selected.length):provider==="backblaze_b2"?await uploadBackblazeFile(file,file.webkitRelativePath||file.name,index,selected.length):provider==="google_drive"?await uploadGoogleFile(file,file.webkitRelativePath||file.name,index,selected.length):await uploadFile(file,file.webkitRelativePath||file.name,index,selected.length);if(ok)done++;else failed++;}}
    await Promise.all(Array.from({length:concurrency},()=>worker()));
    say("Upload run: "+done+" completed, "+failed+" failed. Reselect failed files to resume.",failed>0);input.value="";await refresh();renderTransfers();
  }
  async function changeFile(id,action){
    const f=files.find(x=>x.id===id);if(!f)return;
    if(action==="delete"){if(isExternalStorageFile(f))throw Error("Connected cloud files are read-only here. Delete them in their original cloud account.");if(!confirm("Permanently delete "+f.name+"?"))return;if((f.storage_provider||"r2")==="supabase"){const removed=await db.storage.from(SUPABASE_BUCKET).remove([f.object_key]);if(removed.error)throw removed.error;}else{await api("/api/delete",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:f.object_key})});}const r=await db.from("hub_private_files").delete().eq("id",id);if(r.error)throw r.error;}
    if(action==="rename"){if(isExternalStorageFile(f))throw Error("Rename this file in its original cloud account.");const n=prompt("New file name:",f.name);if(!n||!n.trim())return;if((f.storage_provider||"r2")==="supabase"){const newPath=f.object_key.slice(0,f.object_key.lastIndexOf("/")+1)+n.trim();const moved=await db.storage.from(SUPABASE_BUCKET).move(f.object_key,newPath);if(moved.error)throw moved.error;const r=await db.from("hub_private_files").update({name:n.trim(),object_key:newPath,updated_at:new Date().toISOString()}).eq("id",id);if(r.error)throw r.error;}else{const r=await db.from("hub_private_files").update({name:n.trim(),updated_at:new Date().toISOString()}).eq("id",id);if(r.error)throw r.error;}}
    if(action==="move"){if(isExternalStorageFile(f))throw Error("Move this file in its original cloud account.");const p=prompt("Destination folder path. Enter a new folder name/path to create it automatically, or leave blank for root:",f.folder_path||"");if(p===null)return;const clean=p.split("/").filter(part=>part&&part!=="."&&part!=="..").join("/");await moveOneFile(f,clean);}
    if(action==="delete"){urlCache.delete(String(id));files=files.filter(x=>String(x.id)!==String(id));render();}
    if(action==="rename")urlCache.delete(String(id));
    await refresh();
  }
  async function folderChange(path,action){
    if(action==="open"){folder=path;render();return;}
    const name=path.split("/").pop(),parent=path.split("/").slice(0,-1).join("/");
    const next=prompt(action==="rename"?"New folder name":"Move folder to path",action==="rename"?name:parent);if(next===null||(action==="rename"&&!next.trim()))return;
    const rows=files.filter(f=>f.folder_path===path||f.folder_path.startsWith(path+"/"));
    for(const f of rows){const suffix=f.folder_path.slice(path.length).replace(/^\//,"");const newPath=action==="rename"?[parent,next.trim(),suffix].filter(Boolean).join("/"): [next.trim(),suffix].filter(Boolean).join("/");let objectKey=f.object_key;if((f.storage_provider||"r2")==="supabase"){const nextKey=user.id+"/"+[newPath,f.name].filter(Boolean).join("/");const moved=await db.storage.from(SUPABASE_BUCKET).move(objectKey,nextKey);if(moved.error)throw moved.error;objectKey=nextKey;}const r=await db.from("hub_private_files").update({folder_path:newPath,object_key:objectKey,updated_at:new Date().toISOString()}).eq("id",f.id);if(r.error)throw r.error;}
    await refresh();
  }

  async function loadGoogleAccounts(){
    const wrap=$("mc-google-account-wrap"),select=$("mc-google-account");if(!wrap||!select)return;
    try{const result=await api("/api/providers/google/accounts",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}),accounts=result.accounts||[];
      select.innerHTML=accounts.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.email)+'</option>').join("")||'<option value="">No Google accounts connected</option>';
      if(accounts.length&&!accounts.some(a=>(a.scopes||[]).includes("https://www.googleapis.com/auth/drive.file"))){const status=$("mc-provider-status");if(status)status.textContent="Google Drive upload permission is new. Reconnect each account you want to upload to, then approve file creation.";}
    }catch(error){select.innerHTML='<option value="">Connect Google Drive first</option>';}
  }
  const storageSelect=$("mc-storage-provider");
  function updateGoogleAccountVisibility(){const wrap=$("mc-google-account-wrap");if(wrap)wrap.hidden=storageSelect?.value!=="google_drive";}
  if(storageSelect){storageSelect.addEventListener("change",()=>{updateGoogleAccountVisibility();if(storageSelect.value==="google_drive")loadGoogleAccounts();});updateGoogleAccountVisibility();}
  const googleConnect=$("mc-connect-google");
  if(googleConnect)googleConnect.addEventListener("click",async()=>{
    googleConnect.disabled=true;googleConnect.textContent="Preparing secure Google sign-in…";
    try{const result=await api("/api/providers/google/connect",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});if(!result.authorization_url)throw Error("Google sign-in link was not returned.");location.href=result.authorization_url;}
    catch(error){const status=$("mc-provider-status");if(status)status.textContent=error.message||"Could not start Google connection.";say(error.message||"Could not start Google connection.",true);googleConnect.disabled=false;googleConnect.textContent="＋ Connect Google Drive";}
  });
  const b2Connect=$("mc-connect-backblaze");
  async function syncBackblaze(){
    const status=$("mc-provider-status"),button=$("mc-sync-backblaze");
    if(button){button.disabled=true;button.textContent="Syncing Backblaze B2…";}
    try{
      const result=await api("/api/providers/backblaze/sync",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
      await refresh();
      const errors=(result.errors||[]).join(" · ");
      if(status)status.textContent="Backblaze B2 sync complete. "+(result.results||[]).map(x=>x.bucket+": "+x.files+" files").join(" · ")+(errors?" · Issues: "+errors:"");
      say("Indexed "+(result.total||0)+" Backblaze B2 files. Originals remain in your private bucket.",!!errors);
    }catch(error){if(status)status.textContent=error.message||"Backblaze sync failed.";say(error.message||"Backblaze sync failed.",true);}
    finally{if(button){button.disabled=false;button.textContent="↻ Sync Backblaze B2 files";}}
  }
  if(b2Connect)b2Connect.addEventListener("click",async()=>{
    b2Connect.disabled=true;b2Connect.textContent="Checking Backblaze B2…";
    const status=$("mc-provider-status");
    try{
      const result=await api("/api/providers/backblaze/connect",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
      if(status)status.textContent="Connected private bucket: "+result.bucket+". Indexing files…";
      await syncBackblaze();
    }catch(error){if(status)status.textContent=error.message||"Backblaze connection failed.";say(error.message||"Backblaze connection failed.",true);}
    finally{b2Connect.disabled=false;b2Connect.textContent="＋ Connect Backblaze B2";}
  });
  const b2Sync=$("mc-sync-backblaze");
  if(b2Sync)b2Sync.addEventListener("click",syncBackblaze);
  const googleSync=$("mc-sync-google");
  if(googleSync)googleSync.addEventListener("click",async()=>{
    googleSync.disabled=true;googleSync.textContent="Syncing Google Drive…";
    const status=$("mc-provider-status");
    try{
      const result=await api("/api/providers/google/sync",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
      await refresh();
      const summary=(result.results||[]).map(x=>x.account+": "+x.files+" files").join(" · ");
      const errors=(result.errors||[]).join(" · ");
      if(status)status.textContent="Google Drive sync complete. "+summary+(errors?" · Issues: "+errors:"");
      say("Indexed "+(result.total||0)+" Google Drive files. They remain in their original accounts.",!!errors);
    }catch(error){if(status)status.textContent=error.message||"Google Drive sync failed.";say(error.message||"Google Drive sync failed.",true);}
    finally{googleSync.disabled=false;googleSync.textContent="↻ Sync Google Drive files";}
  });
  const googleResult=new URLSearchParams(location.search).get("google_connection");
  if(googleResult==="success"){const status=$("mc-provider-status");if(status)status.textContent="Google Drive account connected. Connect another account to add your other Google Drives.";history.replaceState({},document.title,location.pathname);}
  else if(googleResult==="error"){const status=$("mc-provider-status");if(status)status.textContent="Google Drive connection was not completed. Check Worker secrets and try again.";history.replaceState({},document.title,location.pathname);}
  async function init(){
    loadGoogleAccounts();
    const notify=$("mc-enable-notifications");
    syncNotificationControl();
    if(notify)notify.addEventListener("click",async()=>{
      try{
        if(!("Notification" in window)){say("This browser does not support notifications. Try Chrome on Android.",true);syncNotificationControl();return;}
        if(!window.isSecureContext){say("Notifications require a secure HTTPS page. Open the GitHub Pages HTTPS address.",true);return;}
        if(Notification.permission==="granted"){
          saveNotificationPreference(true);
          say("Notifications are enabled and this choice will be remembered on this device.");
          syncNotificationControl();
          return;
        }
        if(Notification.permission==="denied"){
          saveNotificationPreference(false);
          say("Notifications are blocked in browser settings. Allow notifications for this site, then try again.",true);
          syncNotificationControl();
          return;
        }
        notify.disabled=true;
        const permission=await Notification.requestPermission();
        const enabled=permission==="granted";
        saveNotificationPreference(enabled);
        say(enabled?"Notifications enabled. Your choice will be remembered on this device.":"Notifications were not enabled. Check the browser permission prompt/settings.",!enabled);
      }catch(error){
        say("Could not enable notifications: "+(error.message||"Browser permission error"),true);
      }finally{
        syncNotificationControl();
      }
    });
    if(!cfg.SUPABASE_URL||!cfg.SUPABASE_ANON_KEY||!window.supabase)throw Error("Supabase configuration is missing.");
    createClient();
    const s=await db.auth.getSession();if(s.error)throw s.error;if(!s.data.session){$("mc-login").hidden=false;$("mc-app").hidden=true;return;}
    let activeSession=s.data.session;
    let verified=await db.auth.getUser();
    if(verified.error||!verified.data.user){
      const renewed=await db.auth.refreshSession();
      if(renewed.error||!renewed.data.session){await expireMediaSession();return;}
      activeSession=renewed.data.session;verified=await db.auth.getUser();
      if(verified.error||!verified.data.user){await expireMediaSession();return;}
    }
    user=verified.data.user;await checkAdmin(user);$("mc-login").hidden=true;$("mc-app").hidden=false;recoverTransferTasks();renderTransfers();await refresh();
  }
  $("mc-login-form").addEventListener("submit",async e=>{e.preventDefault();const b=e.currentTarget.querySelector("button");b.disabled=true;try{createClient();const r=await db.auth.signInWithPassword({email:$("mc-email").value.trim(),password:$("mc-password").value});if(r.error)throw r.error;user=r.data.user;await checkAdmin(user);$("mc-login").hidden=true;$("mc-app").hidden=false;recoverTransferTasks();renderTransfers();await refresh();}catch(err){$("mc-login-message").textContent=err.message;}finally{b.disabled=false;}});
  window.addEventListener("beforeunload",e=>{if(document.querySelector('.mc-queue-item[data-active="true"]')){e.preventDefault();e.returnValue="Transfers may stop if you leave this page.";return e.returnValue;}});
  $("mc-files").addEventListener("change",e=>{const resume=e.currentTarget.dataset.resumeId;delete e.currentTarget.dataset.resumeId;if(resume){const resumeKey=/^(supabase|backblaze|google)\|/.test(resume)?resume.slice(resume.indexOf("|")+1):resume;const f=Array.from(e.currentTarget.files||[]).find(x=>fileId(x)===resumeKey);if(!f){say("Select the exact same original file (same name, size and modified date) to resume.",true);e.currentTarget.value="";return;}const provider=resume.split("|",1)[0];$("mc-storage-provider").value=provider==="supabase"?"supabase":provider==="backblaze"?"backblaze_b2":provider==="google"?"google_drive":"r2";const saved=getStates()[resume];if(provider==="google"&&saved?.connectionId&&$("mc-google-account"))$("mc-google-account").value=saved.connectionId;}uploadSelection(e.currentTarget);});$("mc-folder").addEventListener("change",e=>uploadSelection(e.currentTarget));
  $("mc-search").addEventListener("input",render);
  $("mc-sort").addEventListener("change",render);
  $("mc-list-view").addEventListener("click",()=>{viewMode="list";$("mc-list-view").classList.add("active");$("mc-grid-view").classList.remove("active");render();});
  $("mc-grid-view").addEventListener("click",()=>{viewMode="grid";$("mc-grid-view").classList.add("active");$("mc-list-view").classList.remove("active");render();});
  document.querySelector(".mc-sidebar").addEventListener("click",e=>{const b=e.target.closest("[data-category]");if(!b)return;category=b.dataset.category;folder="";document.querySelectorAll(".mc-side-link").forEach(x=>x.classList.toggle("active",x===b));render();});
  $("mc-transfer-list").addEventListener("click",async e=>{
    const b=e.target.closest("button");if(!b)return;
    const id=b.dataset.resumeTask||b.dataset.removeTask;if(!id)return;
    b.disabled=true;
    try {
    const all=getTasks(),states=getStates(),st=states[id];
    if(b.dataset.removeTask){
      const task=all[id];
      if(!confirm(task&&task.status==="completed"?"Remove this completed task from the list?":"Remove this unfinished task and abandon its saved upload parts?"))return;
      if(st&&st.key&&st.uploadId){
        try{await api("/api/abort",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:st.key,uploadId:st.uploadId})});}
        catch(err){say("Could not clear the unfinished cloud upload: "+err.message,true);return;}
        delete states[id];setStates(states);
      }
      delete all[id];localStorage.setItem(TASKS,JSON.stringify(all));renderTransfers();return;
    }
    const cached=liveFiles.get(id);
    if(cached){
      const provider=id.split("|",1)[0],destination=provider==="supabase"?"supabase":provider==="backblaze"?"backblaze_b2":provider==="google"?"google_drive":"r2";
      $("mc-storage-provider").value=destination;$("mc-queue").hidden=false;
      say("Recovering "+cached.file.name+" from the cloud-confirmed upload position…");
      const ok=provider==="supabase"?await uploadSupabaseFile(cached.file,cached.relative,0,1):provider==="backblaze"?await uploadBackblazeFile(cached.file,cached.relative,0,1):provider==="google"?await uploadGoogleFile(cached.file,cached.relative,0,1):await uploadFile(cached.file,cached.relative,0,1);
      say(ok?"Upload resumed and completed successfully.":"Upload paused or failed. You can try Resume again.",!ok);await refresh();renderTransfers();return;
    }
    const picker=$("mc-files");const provider=id.split("|",1)[0];$("mc-storage-provider").value=provider==="supabase"?"supabase":provider==="backblaze"?"backblaze_b2":provider==="google"?"google_drive":"r2";const saved=getStates()[id];if(provider==="google"&&saved?.connectionId&&$("mc-google-account"))$("mc-google-account").value=saved.connectionId;picker.dataset.resumeId=id;picker.click();
    } catch(err) { say("Transfer action failed: "+(err.message||err),true); }
    finally { b.disabled=false; }
  });
  $("mc-clear-unfinished").addEventListener("click",async()=>{
    const all=getTasks(),states=getStates(),ids=Object.keys(all).filter(id=>all[id].status!=="completed"&&all[id].status!=="uploading");
    if(!ids.length){say("There are no unfinished transfers to clear.");return;}
    if(!confirm("Clear "+ids.length+" unfinished transfer(s)? Completed files and homepage publications will not be touched. Saved multipart upload parts for these tasks will be aborted."))return;
    const button=$("mc-clear-unfinished");button.disabled=true;let cleared=0,failed=0;
    try{
      for(const id of ids){
        const st=states[id];
        if(st&&st.key&&st.uploadId){try{await api("/api/abort",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:st.key,uploadId:st.uploadId})});}catch(err){failed++;continue;}}
        delete states[id];delete all[id];cleared++;
      }
      setStates(states);localStorage.setItem(TASKS,JSON.stringify(all));renderTransfers();
      say("Cleared "+cleared+" unfinished transfer(s)."+(failed?" "+failed+" could not be aborted and were kept for safety.":""));
    }finally{button.disabled=false;}
  });
  $("mc-clear-finished").addEventListener("click",()=>{
    const all=getTasks();Object.keys(all).forEach(id=>{if(all[id].status==="completed")delete all[id];});
    localStorage.setItem(TASKS,JSON.stringify(all));renderTransfers();
  });
  $("mc-refresh").addEventListener("click",()=>refresh().catch(e=>say(e.message,true)));
  $("mc-logout").addEventListener("click",async()=>{await db.auth.signOut();location.reload();});
  $("mc-player").addEventListener("click",async e=>{
    const shuffle=e.target.closest("[data-queue-shuffle]");if(shuffle){try{await shufflePlaybackQueue();}catch(err){say(err.message,true);}return;}const pick=e.target.closest("[data-queue-index]");if(pick){const index=Number(pick.dataset.queueIndex);if(Number.isInteger(index)&&playbackQueue[index]){playbackIndex=index;try{await openFile(playbackQueue[index],false,true);}catch(err){say(err.message,true);}}return;}const q=e.target.closest("[data-queue-step]");if(q){try{await stepPlaybackQueue(Number(q.dataset.queueStep));}catch(err){say(err.message,true);}return;}
    if(e.target.closest("[data-close-preview]")){closePreview();say("Preview closed.");return;}
     if(e.target.closest("[data-mc-doc-fullscreen]")){const player=$("mc-player");if(player&&player.requestFullscreen){const request=player.requestFullscreen();if(request&&request.catch)request.catch(()=>say("Full-screen mode is not supported by this browser.",true));}else say("Full-screen mode is not supported by this browser.",true);return;}
    const zoom=e.target.closest("[data-mc-image-zoom]");if(zoom){zoomMcImage(zoom.dataset.mcImageZoom==="+"?1.2:1/1.2);return;}
    if(e.target.closest("[data-mc-image-reset]")){setMcImageZoom(1);const img=$("mc-player").querySelector("[data-mc-image]");if(img)img.style.rotate="0deg";return;}
    if(e.target.closest("[data-mc-image-fullscreen]")){const img=$("mc-player").querySelector("[data-mc-image]");if(img&&img.requestFullscreen)img.requestFullscreen().catch(()=>{});return;}
    const b=e.target.closest("[data-preview-download]");if(!b)return;
    const f=files.find(x=>x.id===b.dataset.previewDownload);if(f)try{await openFile(f,true);}catch(err){say(err.message,true);}
  });
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("mc-player").hidden)closePreview();});
  $("mc-select-mode").addEventListener("click",()=>setSelectionMode(!selectionMode));
  $("mc-selection-cancel").addEventListener("click",()=>setSelectionMode(false));
  $("mc-select-all").addEventListener("change",e=>{if(e.target.checked)Array.from(document.querySelectorAll("#mc-files-list [data-select-file]")).forEach(box=>selectedIds.add(box.dataset.selectFile));else selectedIds.clear();render();});
  $("mc-bulk-delete").addEventListener("click",()=>bulkDelete().catch(e=>say("Bulk delete failed: "+e.message,true)));
  $("mc-bulk-move").addEventListener("click",()=>bulkMove().catch(e=>say("Bulk move failed: "+e.message,true)));
  $("mc-file-dialog").addEventListener("click",async e=>{const b=e.target.closest("[data-file-action]");if(!b){if(e.target=== $("mc-file-dialog")||e.target.closest("[data-dialog-close]"))$("mc-file-dialog").close();return;}const action=b.dataset.fileAction,item=contextItem;$("mc-file-dialog").close();if(!item)return;try{if(item.kind==="folder"){if(action==="open-folder")await folderChange(item.path,"open");else if(action==="rename")await folderChange(item.path,"rename");else if(action==="move")await folderChange(item.path,"move");}else if(action==="select"){setSelectionMode(true,item.file.id);}else if(action==="play")await openFile(item.file,false);else if(action==="download")await openFile(item.file,true);else if(action==="new-folder"){const name=prompt("Create a folder and move this file into it. Enter the folder name:","New folder");if(name&&name.trim()){const destination=[item.file.folder_path,name.trim()].filter(Boolean).join("/");say("Creating folder and moving file…");await moveOneFile(item.file,destination);await refresh();say("Created "+name.trim()+" and moved "+item.file.name+".");}}else if(["rename","move","delete"].includes(action)){say(action.charAt(0).toUpperCase()+action.slice(1)+" "+item.file.name+"…");await changeFile(item.file.id,action);say("Finished "+action+" for "+item.file.name+".");}}catch(err){say(err.message,true);}});
  $("mc-breadcrumbs").addEventListener("click",e=>{
    const crumb=e.target.closest("[data-crumb]");
    if(!crumb)return;
    folder=crumb.dataset.crumb||"";
    selectionMode=false;selectedIds.clear();
    render();
    say(folder?"Opened folder: "+folder:"Returned to the main file manager.");
  });
  const listHost=$("mc-files-list");
  listHost.addEventListener("change",e=>{if(e.target.matches("[data-select-file]")){e.target.checked?selectedIds.add(e.target.dataset.selectFile):selectedIds.delete(e.target.dataset.selectFile);$("mc-selected-count").textContent=selectedIds.size+" selected";$("mc-select-all").checked=files.filter(f=>!folder||f.folder_path===folder).every(f=>selectedIds.has(String(f.id)));}});
  listHost.addEventListener("pointerdown",e=>{const row=e.target.closest(".mc-file-entry,.mc-file-folder");if(!row||e.target.closest("input"))return;clearTimeout(longPressTimer);longPressTimer=setTimeout(()=>{suppressNextClick=true;setTimeout(()=>{suppressNextClick=false;},900);const id=row.dataset.fileId;if(id){const file=files.find(f=>String(f.id)===id);if(file)showFileMenu({kind:"file",file});}else if(row.dataset.folderPath)showFileMenu({kind:"folder",path:row.dataset.folderPath});},550);});
  ["pointerup","pointerleave","pointercancel"].forEach(ev=>listHost.addEventListener(ev,()=>clearTimeout(longPressTimer)));
  listHost.addEventListener("click",async e=>{if(suppressNextClick){suppressNextClick=false;return;}if(e.target.closest("input"))return;const crumb=e.target.closest("[data-crumb]");if(crumb){folder=crumb.dataset.crumb;render();return;}const row=e.target.closest(".mc-file-entry,.mc-file-folder");if(!row)return;if(row.dataset.folderPath){folder=row.dataset.folderPath;render();return;}const id=row.dataset.fileId,file=files.find(f=>String(f.id)===id);if(!file)return;if(selectionMode){selectedIds.has(id)?selectedIds.delete(id):selectedIds.add(id);render();return;}try{row.classList.add("is-busy");say("Opening "+file.name+"…");await openFile(file,false);say("Opened "+file.name+".");}catch(err){say(err.message,true);}finally{row.classList.remove("is-busy");}});
  $("mc-files-list").addEventListener("click",async e=>{const b=e.target.closest("[data-preview-download]");if(!b)return;const f=files.find(x=>x.id===b.dataset.previewDownload);if(f)try{await openFile(f,true);}catch(err){say(err.message,true);}});
  init().catch(err=>{console.error("Media Corner initialisation failed:",err);$("mc-login").hidden=false;$("mc-login-message").textContent="Media Corner could not start: "+(err.message||err);});
})();