(() => {
 const $=id=>document.getElementById(id),cfg=window.HUB_CONFIG||{},BUCKET="media-corner-private";
 let db,user,files=[],active=null,currentFolder="",playbackQueue=[],playbackIndex=-1,urls=new Map(),urlExpiry=new Map(),pdfDoc=null,pdfPage=1,pdfScale=1,pdfFitScale=1,pdfRendering=false,pdfFocusMode=false,pdfPinchStart=null,pdfPinchCurrent=null,pdfTouchStart=null,pdfPageObserver=null,epubBook=null,officeViewUrl='';
 const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const size=n=>{if(!n)return"0 B";const u=["B","KB","MB","GB"];let i=0;while(n>=1024&&i<3){n/=1024;i++;}return n.toFixed(i?1:0)+" "+u[i];};
 function storage(){return{getItem:async k=>localStorage.getItem(k)||sessionStorage.getItem(k),setItem:async(k,v)=>{localStorage.setItem(k,v);sessionStorage.setItem(k,v);},removeItem:async k=>{localStorage.removeItem(k);sessionStorage.removeItem(k);}}}
 function client(){if(!db)db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,{auth:{storageKey:"erics_web_hub_library_auth",persistSession:true,autoRefreshToken:true,storage:storage()}});return db;}
 async function token(){const r=await db.auth.getSession();if(!r.data.session)throw Error("Your session expired. Sign in again.");return r.data.session.access_token;}
 async function admin(u){const r=await db.from("hub_admins").select("user_id").eq("user_id",u.id).maybeSingle();if(r.error)throw r.error;if(!r.data)throw Error("Access denied. This account is not an approved Media Corner administrator.");}
 function mime(f){if(f.mime_type&&f.mime_type!=="application/octet-stream")return f.mime_type;const ext=f.name.split(".").pop().toLowerCase(),m={mp4:"video/mp4",m4v:"video/x-m4v",mov:"video/quicktime",webm:"video/webm",mkv:"video/x-matroska",avi:"video/x-msvideo",wmv:"video/x-ms-wmv",flv:"video/x-flv",mpeg:"video/mpeg",mpg:"video/mpeg",ogv:"video/ogg",mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",wav:"audio/wav",ogg:"audio/ogg",flac:"audio/flac",opus:"audio/opus",pdf:"application/pdf",doc:"application/msword",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",rtf:"application/rtf",txt:"text/plain",md:"text/markdown",epub:"application/epub+zip",ppt:"application/vnd.ms-powerpoint",pptx:"application/vnd.openxmlformats-officedocument.presentationml.presentation",xls:"application/vnd.ms-excel",xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",webp:"image/webp",pdf:"application/pdf"};return m[ext]||f.mime_type||"application/octet-stream";}
 function isGoogleFile(f){return f.storage_provider==="google_drive"||Boolean(f.external_file_id&&f.provider_connection_id);}
 function isMetadataFile(f){return String(f.folder_path||"").split("/").some(part=>part.toLowerCase()==="_vti_cnf");}

 function buildPlaybackQueue(f,source){
  const rawKind=mime(f).split("/")[0],kind=rawKind==="audio"||rawKind==="video"?rawKind:rawKind==="image"?"image":"document";
  const sameType=x=>kind==="document"?isDocument(x):mime(x).startsWith(kind+"/");
  let pool=files.filter(x=>sameType(x)&&!isMetadataFile(x));
  if(source==="music-list")pool=files.filter(x=>mime(x).startsWith("audio/"));
  else if(source==="movie-grid")pool=files.filter(x=>mime(x).startsWith("video/"));
  else if(source==="photo-grid")pool=files.filter(x=>mime(x).startsWith("image/")&&!isMetadataFile(x));
  else if(source==="document-grid")pool=files.filter(x=>isDocument(x)&&!isMetadataFile(x));
  else if(source==="all-grid"){
   const q=$("lib-search").value.trim().toLowerCase(),filter=$("lib-filter").value;
   pool=files.filter(x=>!isMetadataFile(x)&&(!currentFolder||(x.folder_path||"")===currentFolder||(x.folder_path||"").startsWith(currentFolder+"/"))&&(filter==="all"||(filter==="document"?isDocument(x):mime(x).startsWith(filter+"/")))&&x.name.toLowerCase().includes(q)&&sameType(x));
  }
  if(!pool.some(x=>String(x.id)===String(f.id)))pool.unshift(f);
  playbackQueue=pool;playbackIndex=pool.findIndex(x=>String(x.id)===String(f.id));
 }
 function queueBar(){
  if(!active)return "";
  const prev=playbackQueue[playbackIndex-1],next=playbackQueue[playbackIndex+1];
  const kind=f=>{const m=mime(f);return m.startsWith("video/")?"VIDEO":m.startsWith("audio/")?"AUDIO":m.startsWith("image/")?"PHOTO":"DOCUMENT";};
  const glyph=f=>kind(f)==="VIDEO"?"▶":kind(f)==="AUDIO"?"♫":kind(f)==="PHOTO"?"▧":"▤";
  const items=playbackQueue.map((f,i)=>'<button type="button" class="hub-queue-item" data-queue-index="'+i+'" '+(i===playbackIndex?'aria-current="true"':'')+'><span class="hub-queue-number">'+(i===playbackIndex?'▶':String(i+1).padStart(2,"0"))+'</span><span class="hub-queue-icon">'+glyph(f)+'</span><span class="hub-queue-copy"><strong>'+esc(f.name)+'</strong><small>'+kind(f)+' · '+size(Number(f.size_bytes))+'</small></span><span class="hub-queue-state">'+(i===playbackIndex?'NOW PLAYING':'PLAY')+'</span></button>').join('');
  return '<section class="hub-play-queue"><div class="hub-queue-top"><div><small>YOUR PLAYBACK</small><strong>Up next <span>'+playbackQueue.length+' items</span></strong></div><span class="hub-queue-position">'+(playbackIndex+1)+' / '+playbackQueue.length+'</span></div><div class="hub-queue-controls"><button type="button" data-queue-step="-1" '+(!prev?"disabled":"")+' aria-label="Previous file">⏮ <span>Previous</span></button><div class="hub-queue-current">'+(next?'Next: '+esc(next.name):'End of queue')+'</div><button type="button" data-queue-shuffle>🔀 <span>Shuffle</span></button><button type="button" data-queue-step="1" '+(!next?"disabled":"")+' aria-label="Next file"><span>Next</span> ⏭</button></div><details class="hub-queue-picker"><summary>☷ Choose from queue <span>'+playbackQueue.length+'</span></summary><div class="hub-queue-list">'+items+'</div></details></section>';
 }
 async function shuffleQueue(){
  if(playbackQueue.length<2)return;
  for(let i=playbackQueue.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[playbackQueue[i],playbackQueue[j]]=[playbackQueue[j],playbackQueue[i]];}
  playbackIndex=0;await play(playbackQueue[0],null,true);
 }
 async function stepQueue(direction){
  const index=playbackIndex+direction;if(index<0||index>=playbackQueue.length)return;
  playbackIndex=index;await play(playbackQueue[index],null,true);
 }
 function autoHidePlayerControls(stage,modal){
  if(!stage)return;
  let timer=0;
  const show=()=>{stage.classList.remove("player-controls-hidden");if(modal)modal.classList.remove("player-controls-hidden");clearTimeout(timer);timer=setTimeout(()=>{stage.classList.add("player-controls-hidden");if(modal)modal.classList.add("player-controls-hidden");},3000);};
  ["pointermove","pointerdown","touchstart","click","keydown"].forEach(type=>stage.addEventListener(type,show,{passive:type==="touchstart"}));
  if(modal)modal.addEventListener("pointermove",show,{passive:true});
  stage.addEventListener("focusin",show);stage.addEventListener("focusout",show);show();
 }
 function mountQueue(){
  const stage=$("player-stage"),bar=queueBar();if(!bar)return;
  stage.insertAdjacentHTML("afterbegin",bar);
  const media=stage.querySelector("video,audio");
  if(media)media.addEventListener("ended",()=>stepQueue(1),{once:true});
 }
 async function providerApi(path,body){const jwt=await token(),base=String(cfg.MEDIA_API_URL||"").replace(/\/$/,"");if(!base)throw Error("Media Corner service URL is not configured.");const r=await fetch(base+path,{method:"POST",headers:{Authorization:"Bearer "+jwt,"Content-Type":"application/json"},body:JSON.stringify(body||{})});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||"Media service request failed ("+r.status+").");return d;}
 function googleOpenUrl(f){return "https://drive.google.com/file/d/"+encodeURIComponent(f.external_file_id)+"/view";}
 function showGoogleFallback(f,message){const stage=$("player-stage"),preview="https://drive.google.com/file/d/"+encodeURIComponent(f.external_file_id)+"/preview";stage.innerHTML=queueBar()+'<div class="document-tools"><strong>'+esc(f.name)+'</strong><a href="'+esc(googleOpenUrl(f))+'" target="_blank" rel="noopener noreferrer">Open original in Google Drive ↗</a></div><p class="status">'+esc(message||"Media Corner could not stream this file. Trying Google Drive's own player below.")+'</p><iframe title="'+esc(f.name)+'" src="'+esc(preview)+'" allow="autoplay; encrypted-media; fullscreen" allowfullscreen style="width:100%;min-height:55vh;border:0;background:#111"></iframe><p class="status">If this format is not supported in the embedded player, use “Open original in Google Drive”. The file stays in your Google Drive.</p>';}
 async function mediaUrl(f){const key=String(f.id);if(isGoogleFile(f)){const d=await providerApi("/api/providers/google/url",{recordId:f.id});if(!d.url)throw Error("Google Drive did not return a playback URL.");return d.url;}if(urls.has(key)&&(urlExpiry.get(key)||0)>Date.now())return urls.get(key);let url,ttl;if(f.storage_provider==="supabase"){const r=await db.storage.from(BUCKET).createSignedUrl(f.object_key,3600);if(r.error)throw r.error;url=r.data.signedUrl;ttl=50*60*1000;}else{const jwt=await token(),r=await fetch(String(cfg.MEDIA_API_URL||"").replace(/\/$/,"")+"/api/download-token",{method:"POST",headers:{Authorization:"Bearer "+jwt,"Content-Type":"application/json"},body:JSON.stringify({key:f.object_key})});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||"Could not open this file.");url=d.url;ttl=23*60*60*1000;}urls.set(key,url);urlExpiry.set(key,Date.now()+ttl);return url;}
 function isDocument(f){const m=mime(f),ext=f.name.split(".").pop().toLowerCase();return m==="application/pdf"||m.startsWith("text/")||/^(doc|docx|rtf|epub|ppt|pptx|xls|xlsx|odt|ods)$/.test(ext);}
 function icon(f){const m=mime(f);return m.startsWith("video/")?"▶":m.startsWith("audio/")?"♫":m.startsWith("image/")?"▧":isDocument(f)?"▤":"↗";}
 function artwork(kind,ext){
  const themes={
   document:{a:"#3b82f6",b:"#172554",icon:'<path d="M28 15h34l14 14v50H28z" fill="#eff6ff"/><path d="M62 15v15h14" fill="#bfdbfe"/><path d="M38 43h27M38 53h27M38 63h19" stroke="#2563eb" stroke-width="4" stroke-linecap="round"/>'},
   audio:{a:"#a855f7",b:"#3b0764",icon:'<circle cx="50" cy="50" r="29" fill="#f5d0fe"/><circle cx="50" cy="50" r="9" fill="#7e22ce"/><path d="M73 25v38a11 11 0 1 1-7-10V35l-28 7v31a11 11 0 1 1-7-10V35z" fill="#fff"/>'},
   video:{a:"#ef4444",b:"#450a0a",icon:'<rect x="18" y="27" width="64" height="46" rx="8" fill="#fee2e2"/><path d="M44 38v24l20-12z" fill="#dc2626"/>'},
   image:{a:"#0d9488",b:"#042f2e",icon:'<rect x="18" y="22" width="64" height="56" rx="8" fill="#ccfbf1"/><circle cx="65" cy="39" r="7" fill="#0f766e"/><path d="m25 69 18-20 12 12 9-9 16 17z" fill="#0d9488"/>'},
   file:{a:"#64748b",b:"#1e293b",icon:'<path d="M28 15h34l14 14v50H28z" fill="#e2e8f0"/><path d="M62 15v15h14" fill="#94a3b8"/>'}
  };
  const t=themes[kind]||themes.file,caption=kind==="document"?(ext==="PDF"?"PDF":ext):kind==="audio"?"AUDIO":kind==="video"?"VIDEO":kind==="image"?"PHOTO":ext;
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="'+t.a+'"/><stop offset="1" stop-color="'+t.b+'"/></linearGradient></defs><rect width="100" height="100" rx="12" fill="url(#g)"/><circle cx="80" cy="17" r="25" fill="#fff" opacity=".08"/>'+t.icon+'<text x="50" y="92" text-anchor="middle" font-family="Arial,sans-serif" font-size="8" font-weight="700" letter-spacing="1.2" fill="#fff">'+caption+'</text></svg>';
  return "data:image/svg+xml;charset=UTF-8,"+encodeURIComponent(svg);
 }
 function card(f,small=false){
  const m=mime(f),kind=isDocument(f)?"document":m.split("/")[0],name=String(f.name||"Untitled"),ext=name.includes(".")?name.split(".").pop().toUpperCase():"FILE";
  const preview=kind==="image"&&f.preview_url?'<img src="'+esc(f.preview_url)+'" alt="" loading="lazy">':"";
  const symbols={document:"▤",audio:"♫",video:"▶",image:"▧",file:"↗"};
  const art=preview||'<div class="category-art category-art-'+esc(kind)+'"><span class="category-symbol">'+(symbols[kind]||"↗")+'</span><small>'+(kind==="document"?"DOCUMENT":kind==="audio"?"AUDIO":kind==="video"?"VIDEO":kind==="image"?"PHOTO":esc(ext))+'</small></div>';
  return '<article class="'+(small?"poster-card":"poster-tile")+'" data-play="'+esc(f.id)+'"><div class="poster-art kind-'+esc(kind)+'" '+(kind==="image"?'data-thumb-id="'+esc(f.id)+'"':"")+'>'+art+'<span class="poster-play">▶</span></div><strong class="poster-title" title="'+esc(name)+'">'+esc(name)+'</strong><span class="poster-sub">'+(kind==="video"?"VIDEO":kind==="audio"?"AUDIO":kind==="image"?"PHOTO":ext)+" · "+size(Number(f.size_bytes))+'</span></article>';
 }
 function empty(msg){return '<div class="empty">'+msg+'</div>';}
 const expandedSections=new Set();
 const sectionLimit=3;
 function renderSection(id,items,renderer,moreId,limit=sectionLimit){
  const host=$(id),button=$(moreId),expanded=expandedSections.has(id);
  host.innerHTML=(expanded?items:items.slice(0,limit)).map(renderer).join("")||empty("Nothing here yet.");
  if(button){button.hidden=items.length<=limit;button.textContent=expanded?"Show less":"Show all "+items.length;button.dataset.section=id;}
  queueThumbnails(host);
 }
 function render(){
  const videos=files.filter(f=>mime(f).startsWith("video/")),audio=files.filter(f=>mime(f).startsWith("audio/")),images=files.filter(f=>mime(f).startsWith("image/")&&!isMetadataFile(f)),documents=files.filter(isDocument);
  $("lib-count").textContent=files.length+" titles";
  renderSection("recent-row",files,f=>card(f,true),"recent-more",3);
  renderSection("movie-grid",videos,f=>card(f),"movie-more");
  const music=$("music-list"),musicExpanded=expandedSections.has("music-list");
  music.innerHTML=(musicExpanded?audio:audio.slice(0,sectionLimit)).map((f,i)=>'<div class="track" data-play="'+esc(f.id)+'"><span class="track-icon"><b>♫</b><small>AUDIO</small></span><span class="track-main"><strong class="track-title" title="'+esc(f.name)+'">'+esc(f.name)+'</strong><small class="track-sub">Track '+String(i+1).padStart(2,"0")+' · '+size(Number(f.size_bytes))+'</small></span><span class="track-time">▶</span></div>').join("")||empty("No music yet. Upload audio files in Media Corner.");
  const musicMore=$("music-more");musicMore.hidden=audio.length<=sectionLimit;musicMore.textContent=musicExpanded?"Show less":"Show all "+audio.length;musicMore.dataset.section="music-list";
  renderSection("document-grid",documents,f=>card(f),"document-more");
  renderSection("photo-grid",images,f=>card(f),"photo-more");
  renderAll();
  const featured=videos[0]||audio[0]||images[0];
  if(featured){$("hero-title").textContent=featured.name.replace(/\.[^.]+$/,"");$("hero-description").textContent="From your private collection · "+(mime(featured).startsWith("video/")?"Movie or video":mime(featured).startsWith("audio/")?"Music and audio":"Photo");$("hero-play").disabled=false;$("hero-play").dataset.play=featured.id;$("hero-visual").innerHTML='<div class="hero-orb">▶</div>';}
  else{$("hero-title").innerHTML="Your library<br><em>is ready.</em>";$("hero-description").textContent="Upload movies and music in Media Corner. They will appear here automatically.";$("hero-play").disabled=true;$("hero-visual").innerHTML='<div class="hero-orb">▶</div>';}
 }
 function renderAll(){
  const q=$("lib-search").value.trim().toLowerCase(),filter=$("lib-filter").value;
  const inFolder=f=>!currentFolder||(f.folder_path||"")===currentFolder||(f.folder_path||"").startsWith(currentFolder+"/");
  const eligible=files.filter(f=>!isMetadataFile(f)&&inFolder(f)&&(filter==="all"||(filter==="document"?isDocument(f):mime(f).startsWith(filter+"/")))&&f.name.toLowerCase().includes(q));
  const folders=new Set();
  eligible.forEach(f=>{const parts=(f.folder_path||"").split("/").filter(Boolean),depth=currentFolder?currentFolder.split("/").length:0;if(parts.length>depth)folders.add(parts.slice(0,depth+1).join("/"));});
  const dirs=[...folders].filter(p=>p!==currentFolder).sort();
  const allGrid=$("all-grid"),listMode=allGrid.classList.contains("is-list");
  $("library-breadcrumbs").innerHTML='<div class="breadcrumb-path"><button type="button" data-library-home>⌂ Home</button>'+(currentFolder?currentFolder.split("/").map((part,i,arr)=>' <span>›</span> <button type="button" data-library-crumb="'+esc(arr.slice(0,i+1).join("/"))+'">'+esc(part)+'</button>').join(""):"")+'</div><div class="layout-toggle folder-layout-toggle" data-layout-target="all-grid"><button type="button" data-layout="grid" aria-label="Folder grid layout" class="'+(listMode?"":"active")+'">▦</button><button type="button" data-layout="list" aria-label="Folder list layout" class="'+(listMode?"active":"")+'">☷</button></div>';
  const folderMarkup=dirs.map(p=>'<button type="button" class="library-folder" data-library-folder="'+esc(p)+'"><span>📁</span><span><strong>'+esc(p.split("/").pop())+'</strong><small>Open folder</small></span><span>›</span></button>').join("");
  const direct=eligible.filter(f=>!currentFolder?(f.folder_path||"")==="":(f.folder_path||"")===currentFolder);
  const expanded=expandedSections.has("all-grid"),limit=12;
  $("all-grid").innerHTML=folderMarkup+(expanded?direct:direct.slice(0,limit)).map(f=>card(f)).join("");
  const more=$("all-more");more.hidden=dirs.length+direct.length<=limit;more.textContent=expanded?"Show less":"Load more ("+(dirs.length+direct.length)+")";more.dataset.section="all-grid";
  queueThumbnails($("all-grid"));
 }
 function queueThumbnails(host){
  if(!host)return;
  const targets=[...host.querySelectorAll("[data-thumb-id]")];
  const load=async el=>{
   if(el.dataset.thumbLoaded||el.dataset.thumbLoading)return;
   el.dataset.thumbLoading="yes";
   const f=files.find(item=>String(item.id)===el.dataset.thumbId);
   if(!f||!mime(f).startsWith("image/")){el.dataset.thumbLoading="";return;}
   try{
    const url=await mediaUrl(f),img=new Image();
    img.onload=()=>{if(el.isConnected){el.querySelectorAll(".art-icon,.art-label,.category-art").forEach(n=>n.remove());img.alt="";img.className="generated-thumb";el.prepend(img);el.dataset.thumbLoaded="yes";}};
    img.onerror=()=>{el.dataset.thumbLoaded="fallback";};
    img.src=url;
   }catch(_){el.dataset.thumbLoaded="fallback";}
   finally{el.dataset.thumbLoading="";}
  };
  if("IntersectionObserver"in window){
   const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){observer.unobserve(entry.target);load(entry.target);}}),{rootMargin:"180px"});
   targets.forEach(el=>observer.observe(el));
  }else targets.slice(0,6).forEach(load);
 }
 async function play(f,source="recent-row",fromQueue=false){
  if(!fromQueue)buildPlaybackQueue(f,source);
  try{
   active=f;$("player-title").textContent=f.name;$("player-detail").textContent=mime(f)+" · "+size(Number(f.size_bytes));
   $("player-stage").innerHTML='<p class="status">Preparing secure media…</p>';$("player-modal").hidden=false;
   const google=isGoogleFile(f);let url;
   try{url=await mediaUrl(f);if(google){const d=await providerApi("/api/providers/google/diagnose",{recordId:f.id});if(!["Google Drive and Media Corner stream successful","Google Drive file response verified; browser stream ready"].includes(d.stage)){const detail=[d.stage||"Google Drive check",d.status?"HTTP "+d.status:"",d.message||""].filter(Boolean).join(" — ");showGoogleFallback(f,"Media Corner stream check failed"+(detail?": "+detail:".")+" Google Drive's player is shown as the next option.");return;}}}
   catch(err){if(google){showGoogleFallback(f,"Media Corner could not prepare the stream: "+(err.message||"Unknown error")+". Trying Google Drive's player.");return;}throw err;}
   const m=mime(f);
   if(m.startsWith("video/")) $("player-stage").innerHTML='<div class="media-tools video-tools"><button data-seek="-10">↶ 10s</button><label>Speed <select data-rate><option>0.5</option><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option></select></label><label>Aspect <select data-video-ratio><option value="auto">Original</option><option value="16 / 9">16:9</option><option value="4 / 3">4:3</option><option value="1 / 1">1:1</option><option value="21 / 9">21:9</option></select></label><label>Fit <select data-video-fit><option value="contain">Fit</option><option value="cover">Fill / crop</option><option value="fill">Stretch</option></select></label><button data-seek="10">10s ↷</button><button data-fullscreen>⛶ Fullscreen</button></div><div class="video-viewport"><video controls autoplay playsinline preload="auto" src="'+esc(url)+'"></video><div class="gesture-surface" aria-label="Swipe left half for brightness and right half for volume"></div><div class="gesture-hud" aria-live="polite"></div></div><div class="player-adjustments"><label>Brightness <input data-brightness type="range" min="30" max="180" value="100"><output data-brightness-value>100%</output></label><label>Volume boost <input data-volume type="range" min="0" max="300" value="100"><output data-volume-value>100%</output></label></div><p class="gesture-hint">Swipe vertically on the left half for brightness and the right half for volume. Boost supports up to 300% when browser and media-server CORS allow it.</p>';
   else if(m.startsWith("audio/")) $("player-stage").innerHTML='<div class="audio-player-tools"><button data-seek="-15">↶ 15s</button><label>Speed <select data-rate><option>0.5</option><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option></select></label><button data-seek="15">15s ↷</button></div><audio controls autoplay preload="auto" src="'+esc(url)+'"></audio><div class="player-adjustments"><label>Volume boost <input data-volume type="range" min="0" max="300" value="100"><output data-volume-value>100%</output></label></div><p class="gesture-hint">Volume boost up to 300% may work when browser and media-server CORS allow it.</p>';
   else if(m.startsWith("image/")) $("player-stage").innerHTML='<div class="image-view-tools"><button data-zoom="-">−</button><button data-zoom="+">＋</button><button data-rotate>↻ Rotate</button><button data-fullscreen>⛶ Fullscreen</button><button data-reset-image>Reset</button></div><div class="image-canvas"><img data-view-image src="'+esc(url)+'" alt="'+esc(f.name)+'"></div>';
   else if(m==="application/pdf") await showPdf(url,f.name);
   else if(isDocument(f)) await showTextOrOffice(url,f);
   else $("player-stage").innerHTML='<a class="primary" href="'+esc(url)+'" target="_blank" rel="noopener">Open or download this file</a>';
  }catch(e){$("player-stage").innerHTML='<p class="status">'+esc(e.message||"Unable to open this file.")+'</p>';}
  if(isGoogleFile(f)){const stage=$("player-stage");stage.querySelectorAll("video,audio,img").forEach(el=>el.addEventListener("error",()=>showGoogleFallback(f,"The Media Corner player could not decode or load this file. Use Google's embedded player or open the original in Google Drive."),{once:true}));}
  mountQueue();
  if(mime(f).startsWith("video/"))autoHidePlayerControls($("player-stage"),$("player-modal"));
 }
 async function loadScript(src,test){
  if(test())return;
  await new Promise((resolve,reject)=>{const s=document.createElement("script");s.src=src;s.onload=resolve;s.onerror=()=>reject(Error("The document reader could not load. Check your internet connection and try again."));document.head.appendChild(s);});
 }
 async function paintPdfCanvas(canvas){
  if(!pdfDoc||!canvas||!canvas.isConnected||canvas.dataset.rendered==="true"||canvas.dataset.rendering==="true")return;
  const number=Number(canvas.dataset.page);if(!number)return;
  canvas.dataset.rendering="true";
  try{
   const page=await pdfDoc.getPage(number),viewport=page.getViewport({scale:pdfScale}),ratio=Math.min(1.35,Math.max(1,window.devicePixelRatio||1));
   if(!canvas.isConnected)return;
   canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);
   const ctx=canvas.getContext("2d",{alpha:false});
   await page.render({canvasContext:ctx,viewport,transform:ratio===1?null:[ratio,0,0,ratio,0,0]}).promise;
   if(canvas.isConnected)canvas.dataset.rendered="true";
  }finally{canvas.dataset.rendering="false";}
 }
 async function renderPdfPages(){
  if(!pdfDoc)return;
  const host=$("pdf-pages");if(!host)return;
  const previous=host.scrollTop,fragment=document.createDocumentFragment(),ratio=Math.min(1.35,Math.max(1,window.devicePixelRatio||1));
  if(pdfPageObserver){pdfPageObserver.disconnect();pdfPageObserver=null;}
  for(let n=1;n<=pdfDoc.numPages;n++){
   const page=await pdfDoc.getPage(n),viewport=page.getViewport({scale:pdfScale}),canvas=document.createElement("canvas");
   canvas.width=1;canvas.height=1;canvas.dataset.page=n;canvas.dataset.rendered="false";canvas.classList.toggle("is-active",n===pdfPage);
   canvas.setAttribute("role","button");canvas.setAttribute("tabindex","0");canvas.setAttribute("aria-label","Focus PDF page "+n);canvas.title="Tap to focus this page";
   canvas.style.width=viewport.width+"px";canvas.style.height=viewport.height+"px";canvas.style.maxWidth="none";canvas.style.background="#fff";canvas.style.margin="0 auto 12px";canvas.style.display="block";
   fragment.appendChild(canvas);
  }
  host.replaceChildren(fragment);
  const canvases=[...host.querySelectorAll("canvas[data-page]")];
  if("IntersectionObserver" in window){
   pdfPageObserver=new IntersectionObserver(entries=>{entries.forEach(entry=>{if(entry.isIntersecting){pdfPageObserver.unobserve(entry.target);paintPdfCanvas(entry.target).catch(err=>console.error("PDF page render failed",err));}});},{root:host,rootMargin:"900px 0px"});
   canvases.forEach(canvas=>pdfPageObserver.observe(canvas));
  }else{
   for(const canvas of canvases)await paintPdfCanvas(canvas);
  }
  const anchor=host.querySelector('canvas[data-page="'+pdfPage+'"]');if(anchor)anchor.scrollIntoView({block:"start"});else host.scrollTop=previous;
  $("doc-page-label").textContent="Page "+pdfPage+" of "+pdfDoc.numPages;
  const current=host.querySelector('canvas[data-page="'+pdfPage+'"]');if(current)await paintPdfCanvas(current);
 }
 async function renderFocusedPdfPage(){
  if(!pdfDoc)return;
  const host=$("pdf-pages"),old=host&&host.querySelector('canvas[data-page="'+pdfPage+'"]');
  if(!host||!old)return;
  const pageNumber=pdfPage,scale=pdfScale,page=await pdfDoc.getPage(pageNumber),viewport=page.getViewport({scale});
  const ratio=Math.min(1.75,Math.max(1,window.devicePixelRatio||1)),canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{alpha:false});
  canvas.dataset.page=pageNumber;canvas.className="is-active";canvas.setAttribute("role","button");canvas.setAttribute("tabindex","0");canvas.setAttribute("aria-label","PDF page "+pageNumber);
  canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);
  canvas.dataset.baseWidth=viewport.width;canvas.dataset.baseHeight=viewport.height;canvas.dataset.gestureScale="1";
  canvas.style.width=viewport.width+"px";canvas.style.height=viewport.height+"px";canvas.style.maxWidth="none";canvas.style.display="block";canvas.style.margin="0 auto 12px";canvas.style.background="#fff";
  await page.render({canvasContext:ctx,viewport,transform:ratio===1?null:[ratio,0,0,ratio,0,0]}).promise;
  if(!pdfDoc||pdfPage!==pageNumber||pdfScale!==scale)return;
  old.replaceWith(canvas);
  $("doc-page-label").textContent="Page "+pdfPage+" of "+pdfDoc.numPages;
 }
 async function fitFocusedPdfPage(){
  if(!pdfDoc||!pdfFocusMode)return;
  const host=$("pdf-pages");
  if(!host)return;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const page=await pdfDoc.getPage(pdfPage),base=page.getViewport({scale:1});
  const availableWidth=Math.max(120,host.clientWidth-20),availableHeight=Math.max(120,host.clientHeight-20);
  const fit=Math.max(.25,Math.min(2,availableWidth/base.width,availableHeight/base.height));
  pdfFitScale=fit;pdfScale=fit;
  await renderFocusedPdfPage();
 }
 function setPdfPage(next){
  if(!pdfDoc)return;
  pdfPage=Math.max(1,Math.min(pdfDoc.numPages,next));
  const host=$("pdf-pages"),target=host.querySelector('canvas[data-page="'+pdfPage+'"]');
  if(target){host.querySelectorAll("canvas[data-page]").forEach(c=>c.classList.toggle("is-active",c===target));target.scrollIntoView({behavior:"smooth",block:"start"});}
  $("doc-page-label").textContent="Page "+pdfPage+" of "+pdfDoc.numPages;
 }
 async function showPdf(url,name){
  await loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",()=>!!window.pdfjsLib);
  const lib=window.pdfjsLib;lib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  $("player-stage").innerHTML='<div class="document-tools pdf-toolbar"><button data-doc-page="-1">← Previous</button><span id="doc-page-label">Page 1 of 1</span><button data-doc-page="1">Next →</button><button data-doc-zoom="-">−</button><button data-doc-zoom="+">＋</button><button type="button" data-pdf-fullscreen>⛶ View full screen</button><button type="button" data-pdf-exit-fullscreen hidden>← All pages</button><span class="pdf-gesture-hint">In page view: pinch to zoom · drag to move · swipe to change page</span></div><div id="pdf-pages" class="pdf-pages"><p class="status">Loading document…</p></div>';
  const response=await fetch(url);if(!response.ok)throw Error("Could not retrieve this PDF ("+response.status+").");
  const bytes=await response.arrayBuffer();pdfDoc=await lib.getDocument({data:bytes}).promise;pdfPage=1;
  const first=await pdfDoc.getPage(1),base=first.getViewport({scale:1}),host=$("pdf-pages");
  const fit=Math.max(.5,Math.min(1.5,(host.clientWidth-20)/base.width));
  pdfFitScale=fit;pdfScale=fit;pdfRendering=true;try{await renderPdfPages();}finally{pdfRendering=false;}host.addEventListener("scroll",()=>{const canvases=[...host.querySelectorAll("canvas[data-page]")],top=host.getBoundingClientRect().top+8;let closest=null,distance=Infinity;canvases.forEach(canvas=>{const d=Math.abs(canvas.getBoundingClientRect().top-top);if(d<distance){distance=d;closest=canvas;}});if(closest){pdfPage=Number(closest.dataset.page)||1;$("doc-page-label").textContent="Page "+pdfPage+" of "+pdfDoc.numPages;}},{passive:true});
 }
 async function showTextOrOffice(url,f){
  const ext=f.name.split(".").pop().toLowerCase(),stage=$("player-stage");
  if(["txt","md","rtf"].includes(ext)||mime(f).startsWith("text/")){
   const response=await fetch(url);if(!response.ok)throw Error("Could not retrieve this document.");
   const text=await response.text();stage.innerHTML='<div class="document-tools"><span>Reading view</span><button type="button" data-doc-fullscreen>⛶ View full screen</button><button data-doc-text-zoom="-">A−</button><button data-doc-text-zoom="+">A＋</button></div><article id="text-document" class="text-document"></article>';$("#text-document").textContent=text;return;
  }
  if(ext==="csv"||["xlsx","xls"].includes(ext)){
   await loadScript("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js",()=>!!window.XLSX);
   const response=await fetch(url);if(!response.ok)throw Error("Could not retrieve this spreadsheet.");
   const book=window.XLSX.read(await response.arrayBuffer(),{type:"array"}),html=book.SheetNames.map(n=>'<h3>'+esc(n)+'</h3>'+window.XLSX.utils.sheet_to_html(book.Sheets[n])).join("");
   stage.innerHTML='<div class="document-tools"><span>Spreadsheet reading view</span><button type="button" data-doc-fullscreen>⛶ View full screen</button><button data-doc-text-zoom="-">A−</button><button data-doc-text-zoom="+">A＋</button></div><div class="text-document" id="sheet-document"></div>';$("#sheet-document").innerHTML=html;return;
  }
  if(ext==="docx"){
   await loadScript("https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.8.0/mammoth.browser.min.js",()=>!!window.mammoth);
   const response=await fetch(url);if(!response.ok)throw Error("Could not retrieve this Word document.");
   const result=await window.mammoth.convertToHtml({arrayBuffer:await response.arrayBuffer()});
   stage.innerHTML='<div class="document-tools"><span>Word reading view</span><button type="button" data-doc-fullscreen>⛶ View full screen</button><button data-doc-text-zoom="-">A−</button><button data-doc-text-zoom="+">A＋</button></div><article id="text-document" class="text-document"></article>';
   $("#text-document").innerHTML=result.value;return;
  }
  if(ext==="epub"){
   await loadScript("https://cdn.jsdelivr.net/npm/epubjs@0.3.93/dist/epub.min.js",()=>!!window.ePub);
   const response=await fetch(url);if(!response.ok)throw Error("Could not retrieve this ebook.");
   const bytes=await response.arrayBuffer();epubBook=window.ePub(bytes);
   stage.innerHTML='<div class="document-tools"><button type="button" data-doc-fullscreen>⛶ View full screen</button><button data-epub-prev>← Previous</button><span id="epub-location">Opening ebook…</span><button data-epub-next>Next →</button></div><div id="epub-reader" class="epub-reader"></div>';
   const rendition=epubBook.renderTo("epub-reader",{width:"100%",height:"100%",flow:"paginated",spread:"none"});
   await rendition.display();window.__hubEpubRendition=rendition;
   rendition.on("relocated",location=>{const label=$("epub-location");if(label&&location.start)label.textContent=location.start.displayed.page+" / "+location.start.displayed.total;});
   return;
  }
  if(["doc","ppt","pptx"].includes(ext)){
   officeViewUrl="https://view.officeapps.live.com/op/embed.aspx?src="+encodeURIComponent(url);
   stage.innerHTML='<div class="office-consent"><h3>Open in Microsoft Office viewer?</h3><p>To display this file inside Eric’s Web Hub, its temporary, time-limited link will be sent to Microsoft. The original file remains stored in your private library.</p><button type="button" class="primary" data-office-open>Continue to in-app viewer</button><p class="status">Only continue if you are comfortable using Microsoft’s online document viewer.</p></div>';return;
  }
  stage.innerHTML='<div class="document-tools"><span>'+esc(f.name)+'</span><a href="'+esc(url)+'" download="'+esc(f.name)+'">Download original</a></div><p class="status">This format is not yet supported by the in-app reader. Supported formats include PDF, DOCX, DOC, PPTX, PPT, EPUB, XLSX, XLS, CSV, TXT and Markdown.</p>';
 }
 async function load(){ $("lib-status").textContent="Loading your private collection…";const r=await db.from("hub_private_files").select("*").order("created_at",{ascending:false});if(r.error)throw r.error;files=r.data||[];urls.clear();urlExpiry.clear();render();$("lib-status").textContent=files.length?"All "+files.length+" uploaded files from R2 and Supabase are listed here. PDF, Word, PowerPoint, EPUB, text and spreadsheet documents can be read inside the library.":"No uploaded files found yet.";}
 async function enter(u){await admin(u);user=u;$("lib-login").hidden=true;$("lib-app").hidden=false;$("lib-signout").hidden=false;$("lib-account-label").textContent="Signed in";await load();}
 $("lib-login-form").addEventListener("submit",async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;$("lib-login-message").textContent="Signing in…";try{const r=await client().auth.signInWithPassword({email:$("lib-email").value.trim(),password:$("lib-password").value});if(r.error)throw r.error;await enter(r.data.user);}catch(err){$("lib-login-message").textContent=err.message||"Sign in failed.";}finally{b.disabled=false;}});
 $("lib-signout").addEventListener("click",async()=>{await db.auth.signOut();user=null;files=[];$("lib-app").hidden=true;$("lib-login").hidden=false;$("lib-signout").hidden=true;$("lib-account-label").textContent="Private library";});
 $("lib-search").addEventListener("input",renderAll);$("lib-filter").addEventListener("change",renderAll);
 document.addEventListener("click",e=>{
  const more=e.target.closest("[data-section]");
  if(more){const key=more.dataset.section;if(expandedSections.has(key))expandedSections.delete(key);else expandedSections.add(key);if(key==="all-grid")renderAll();else render();return;}
  const layout=e.target.closest("[data-layout]");
  if(layout){const group=layout.closest("[data-layout-target]"),target=$(group.dataset.layoutTarget);if(target){target.classList.toggle("is-list",layout.dataset.layout==="list");target.classList.toggle("is-grid",layout.dataset.layout==="grid");group.querySelectorAll("[data-layout]").forEach(b=>b.classList.toggle("active",b===layout));}return;}

  const home=e.target.closest("[data-library-home]");if(home){currentFolder="";renderAll();return;}
  const crumb=e.target.closest("[data-library-crumb]");if(crumb){currentFolder=crumb.dataset.libraryCrumb||"";renderAll();return;}
  const dir=e.target.closest("[data-library-folder]");if(dir){currentFolder=dir.dataset.libraryFolder||"";renderAll();return;}
  const p=e.target.closest("[data-play]");if(p&&p.id!=="hero-play"){const f=files.find(x=>String(x.id)===p.dataset.play);if(f)play(f,p.closest("#recent-row,#movie-grid,#music-list,#document-grid,#photo-grid,#all-grid")?.id||"recent-row");}
 });
 $("hero-play").addEventListener("click",()=>{const f=files.find(x=>String(x.id)===$("hero-play").dataset.play);if(f)play(f,"recent-row");});

 let playerAudioContext=null,playerAudioSource=null,playerGain=null,playerCompressor=null,gestureStart=null,gestureMovedAt=0;
 function setVideoBrightness(value){
  const video=$("player-stage").querySelector("video");if(!video)return;
  const n=Math.max(.3,Math.min(1.8,Number(value)/100));video.style.filter="brightness("+n+")";
  const out=$("[data-brightness-value]");if(out)out.textContent=Math.round(n*100)+"%";
  const slider=$("[data-brightness]");if(slider)slider.value=String(Math.round(n*100));
 }
 async function setVideoVolume(value){
  const media=$("player-stage").querySelector("video,audio");if(!media)return;
  const n=Math.max(0,Math.min(3,Number(value)/100));
  const out=$("[data-volume-value]");if(out)out.textContent=Math.round(n*100)+"%";
  const slider=$("[data-volume]");if(slider)slider.value=String(Math.round(n*100));
  try{
   if(n>1&&!playerGain){
    const AudioCtx=window.AudioContext||window.webkitAudioContext;
    if(!AudioCtx)throw Error("Audio amplification is not supported in this browser.");
    playerAudioContext=new AudioCtx();
    playerAudioSource=playerAudioContext.createMediaElementSource(media);
    playerGain=playerAudioContext.createGain();
    playerCompressor=playerAudioContext.createDynamicsCompressor();
    playerCompressor.threshold.value=-8;
    playerCompressor.knee.value=12;
    playerCompressor.ratio.value=8;
    playerCompressor.attack.value=.003;
    playerCompressor.release.value=.25;
    playerAudioSource.connect(playerGain);
    playerGain.connect(playerCompressor);
    playerCompressor.connect(playerAudioContext.destination);
    media.volume=1;
   }
   if(playerGain){
    await playerAudioContext.resume();
    playerGain.gain.setTargetAtTime(n,playerAudioContext.currentTime,.035);
    media.volume=1;
   }else media.volume=Math.min(1,n);
  }catch(err){
   console.warn("Audio amplification unavailable:",err);
   media.volume=Math.min(1,n);
   if(out)out.textContent=Math.min(100,Math.round(n*100))+"% (standard)";
   if(n>1)toast("Boost could not start for this file. Check the media server's CORS settings; standard volume is still available.");
  }
 }
 function closePlayerAudio(){
  try{if(playerAudioContext&&playerAudioContext.state!=="closed")playerAudioContext.close();}catch(_){}
  playerAudioContext=null;playerAudioSource=null;playerGain=null;playerCompressor=null;gestureStart=null;
 }

 $("player-stage").addEventListener("click",e=>{
  const shuffle=e.target.closest("[data-queue-shuffle]");if(shuffle){shuffleQueue().catch(err=>toast(err.message||"Could not shuffle the queue."));return;}const pick=e.target.closest("[data-queue-index]");if(pick){const index=Number(pick.dataset.queueIndex);if(Number.isInteger(index)&&playbackQueue[index]){playbackIndex=index;play(playbackQueue[index],null,true);}return;}const q=e.target.closest("[data-queue-step]");if(q){stepQueue(Number(q.dataset.queueStep));return;}
  const media=$("player-stage").querySelector("video,audio");
  const pdfCanvas=e.target.closest("#pdf-pages canvas[data-page]");
  if(pdfCanvas&&pdfDoc){pdfPage=Number(pdfCanvas.dataset.page)||1;pdfFocusMode=true;$("player-stage").classList.add("pdf-reading-mode");$("pdf-pages").querySelectorAll("canvas[data-page]").forEach(c=>c.classList.toggle("is-active",c===pdfCanvas));const exit=$("[data-pdf-exit-fullscreen]");if(exit)exit.hidden=false;$("doc-page-label").textContent="Page "+pdfPage+" of "+pdfDoc.numPages;if(!pdfRendering){pdfRendering=true;fitFocusedPdfPage().catch(err=>{$("pdf-pages").dataset.error=err.message||"Could not open this page.";}).finally(()=>pdfRendering=false);}}
  if(e.target.matches("[data-pdf-fullscreen]")&&pdfDoc){
   const stage=$("player-stage");pdfFocusMode=true;stage.classList.add("pdf-reading-mode","pdf-fullscreen-fallback");
   const exit=$("[data-pdf-exit-fullscreen]");if(exit)exit.hidden=false;
   setPdfPage(pdfPage);
   if(!pdfRendering){pdfRendering=true;fitFocusedPdfPage().catch(err=>console.error("PDF fit failed",err)).finally(()=>pdfRendering=false);}
   if(stage.requestFullscreen){const request=stage.requestFullscreen();if(request&&request.catch)request.catch(()=>stage.classList.add("pdf-fullscreen-fallback"));}
   else if(stage.webkitRequestFullscreen){try{stage.webkitRequestFullscreen();}catch(_){stage.classList.add("pdf-fullscreen-fallback");}}
  }
  if(e.target.matches("[data-pdf-exit-fullscreen]")){
   pdfFocusMode=false;const stage=$("player-stage");stage.classList.remove("pdf-reading-mode","pdf-fullscreen-fallback");e.target.hidden=true;
   $("pdf-pages").querySelectorAll("canvas[data-page]").forEach(c=>c.classList.remove("is-active"));
   if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});
   else if(document.webkitFullscreenElement&&document.webkitExitFullscreen)document.webkitExitFullscreen();
  }
  if(e.target.matches("[data-seek]")&&media)media.currentTime=Math.max(0,media.currentTime+Number(e.target.dataset.seek));
  if(e.target.matches("[data-fullscreen]")){const el=$("player-stage").querySelector("video,.image-canvas");if(el&&el.requestFullscreen)el.requestFullscreen();}
  if(e.target.matches("[data-zoom]")){const img=$("[data-view-image]");if(img){let z=Number(img.dataset.zoom||1)*(e.target.dataset.zoom==="+"?1.2:1/1.2);z=Math.min(5,Math.max(.25,z));img.dataset.zoom=z;img.style.transform="scale("+z+")";}}
  if(e.target.matches("[data-rotate]")){const img=$("[data-view-image]");if(img){let a=(Number(img.dataset.rotate||0)+90)%360;img.dataset.rotate=a;img.style.rotate=a+"deg";}}
  if(e.target.matches("[data-reset-image]")){const img=$("[data-view-image]");if(img){img.dataset.zoom=1;img.dataset.rotate=0;img.style.transform="scale(1)";img.style.rotate="0deg";}}
  if(e.target.matches("[data-epub-prev]")&&window.__hubEpubRendition)window.__hubEpubRendition.prev();
  if(e.target.matches("[data-epub-next]")&&window.__hubEpubRendition)window.__hubEpubRendition.next();
  if(e.target.matches("[data-office-open]")&&officeViewUrl){$("player-stage").innerHTML='<iframe class="office-frame" title="Microsoft Office document viewer" referrerpolicy="no-referrer" src="'+esc(officeViewUrl)+'" allowfullscreen></iframe>';officeViewUrl="";}
  if(e.target.matches("[data-doc-page]")&&pdfDoc){const next=Math.max(1,Math.min(pdfDoc.numPages,pdfPage+Number(e.target.dataset.docPage)));if(next!==pdfPage){setPdfPage(next);if(pdfFocusMode&&!pdfRendering){pdfRendering=true;fitFocusedPdfPage().catch(err=>console.error(err)).finally(()=>pdfRendering=false);}}}
  if(e.target.matches("[data-doc-zoom]")&&pdfDoc&&!pdfRendering){const buttons=$("player-stage").querySelectorAll("[data-doc-zoom]");const next=Math.max(.5,Math.min(3,Math.round((pdfScale+(e.target.dataset.docZoom==="+"?.2:-.2))*100)/100));if(next!==pdfScale){pdfScale=next;pdfRendering=true;buttons.forEach(button=>button.disabled=true);(pdfFocusMode?renderFocusedPdfPage():renderPdfPages()).catch(err=>{console.error(err);}).finally(()=>{pdfRendering=false;buttons.forEach(button=>button.disabled=false);});}}
  if(e.target.matches("[data-doc-fullscreen]")){const stage=$("player-stage");if(stage&&stage.requestFullscreen){const request=stage.requestFullscreen();if(request&&request.catch)request.catch(()=>stage.classList.add("document-fullscreen-fallback"));}else if(stage){stage.classList.add("document-fullscreen-fallback");}}
  if(e.target.matches("[data-doc-text-zoom]")){const doc=$("text-document")||$("sheet-document");if(doc){let z=Number(doc.dataset.zoom||100)+(e.target.dataset.docTextZoom==="+"?10:-10);z=Math.max(70,Math.min(180,z));doc.dataset.zoom=z;doc.style.fontSize=z+"%";}}
 });

 // Unified input layer: keyboard, TV remotes, pointer and touch work across preview types.
 function installLibraryInputControls(){
  const stage=$("player-stage");stage.tabIndex=0;
  stage.addEventListener("wheel",e=>{const img=stage.querySelector("[data-view-image]");if(img&&(e.ctrlKey||e.metaKey)){e.preventDefault();const z=Math.max(.25,Math.min(5,Number(img.dataset.zoom||1)*(e.deltaY<0?1.12:1/1.12)));img.dataset.zoom=z;img.style.transform="scale("+z+")";}},{passive:false});
  stage.addEventListener("dblclick",e=>{const img=e.target.closest("[data-view-image]");if(!img)return;const z=Number(img.dataset.zoom||1)>1.05?1:2;img.dataset.zoom=z;img.style.transform="scale("+z+")";});
  document.addEventListener("keydown",e=>{
   const modal=$("player-modal");if(!modal||modal.hidden)return;
   const target=e.target,tag=(target&&target.tagName||"").toLowerCase(),editing=tag==="input"||tag==="textarea"||tag==="select"||target?.isContentEditable;
   const media=stage.querySelector("video,audio"),pdf=!!pdfDoc,img=stage.querySelector("[data-view-image]"),key=e.key.toLowerCase();
   if(["escape","browserback","goback","back"].includes(key)){e.preventDefault();$("player-close").click();return;}
   if(editing)return;
   if(["mediaplaypause","playpause"].includes(key)){if(media){e.preventDefault();media.paused?media.play().catch(()=>{}):media.pause();}return;}
   if(["mediatracknext","tracknext"].includes(key)){e.preventDefault();stepQueue(1);return;}
   if(["mediatrackprevious","trackprevious"].includes(key)){e.preventDefault();stepQueue(-1);return;}
   if(key===" "||key==="k"||key==="enter"){if(media&&!e.target.closest("button,a,summary")){e.preventDefault();media.paused?media.play().catch(()=>{}):media.pause();}return;}
   if(key==="n"||key==="p"){e.preventDefault();stepQueue(key==="n"?1:-1);return;}
   if(key==="f"){e.preventDefault();const el=media||stage.querySelector(".image-canvas")||stage;if(el.requestFullscreen)el.requestFullscreen().catch(()=>{});return;}
   if(media&&["arrowleft","arrowright"].includes(key)){e.preventDefault();if(Number.isFinite(media.duration))media.currentTime=Math.max(0,Math.min(media.duration,media.currentTime+(key==="arrowright"?10:-10)));return;}
   if(media&&["arrowup","arrowdown","volumeup","volumedown"].includes(key)){e.preventDefault();const delta=key==="arrowup"||key==="volumeup"?.05:-.05;media.volume=Math.max(0,Math.min(1,media.volume+delta));return;}
   if(pdf&&["arrowleft","arrowup","pageup"].includes(key)){e.preventDefault();const next=Math.max(1,pdfPage-1);if(next!==pdfPage)setPdfPage(next);return;}
   if(pdf&&["arrowright","arrowdown","pagedown"].includes(key)){e.preventDefault();const next=Math.min(pdfDoc.numPages,pdfPage+1);if(next!==pdfPage)setPdfPage(next);return;}
   if(pdf&&key==="home"){e.preventDefault();setPdfPage(1);return;}
   if(pdf&&key==="end"){e.preventDefault();setPdfPage(pdfDoc.numPages);return;}
   if(!pdf&&!media&&!img&&["arrowdown","pagedown","arrowup","pageup","home","end"].includes(key)){const reader=stage.querySelector(".text-document,.epub-reader");if(reader){e.preventDefault();if(key==="home")reader.scrollTo({top:0,behavior:"smooth"});else if(key==="end")reader.scrollTo({top:reader.scrollHeight,behavior:"smooth"});else reader.scrollBy({top:(key==="arrowdown"||key==="pagedown"?1:-1)*(key==="pagedown"||key==="pageup"?reader.clientHeight*.85:70),behavior:"smooth"});return;}}
   if(stage.querySelector(".epub-reader")&&["arrowleft","arrowright"].includes(key)&&window.__hubEpubRendition){e.preventDefault();(key==="arrowright"?window.__hubEpubRendition.next():window.__hubEpubRendition.prev());return;}
   if(pdf&&(key==="+"||key==="="||key==="-")){e.preventDefault();const next=Math.max(.5,Math.min(3,pdfScale+(key==="-"?-.2:.2)));if(next!==pdfScale&&!pdfRendering){pdfScale=next;pdfRendering=true;(pdfFocusMode?renderFocusedPdfPage():renderPdfPages()).catch(console.error).finally(()=>pdfRendering=false);}return;}
   if(img&&(key==="+"||key==="="||key==="-")){e.preventDefault();const z=Math.max(.25,Math.min(5,Number(img.dataset.zoom||1)*(key==="-"?1/1.2:1.2)));img.dataset.zoom=z;img.style.transform="scale("+z+")";return;}
   if(img&&["arrowleft","arrowright","arrowup","arrowdown"].includes(key)){e.preventDefault();img.parentElement.scrollBy({left:key==="arrowleft"?-100:key==="arrowright"?100:0,top:key==="arrowup"?-100:key==="arrowdown"?100:0,behavior:"smooth"});}
  });
 }
 installLibraryInputControls();
 document.addEventListener("fullscreenchange",()=>{const stage=$("player-stage");if(!stage)return;const native=document.fullscreenElement===stage;if(!native&&pdfFocusMode&&stage.classList.contains("pdf-fullscreen-fallback")){stage.classList.remove("pdf-fullscreen-fallback","pdf-reading-mode");pdfFocusMode=false;const exit=$("[data-pdf-exit-fullscreen]");if(exit)exit.hidden=true;}});
 document.addEventListener("webkitfullscreenchange",()=>{const stage=$("player-stage");if(!stage)return;const native=document.webkitFullscreenElement===stage;if(!native&&pdfFocusMode&&stage.classList.contains("pdf-fullscreen-fallback")){stage.classList.remove("pdf-fullscreen-fallback","pdf-reading-mode");pdfFocusMode=false;const exit=$("[data-pdf-exit-fullscreen]");if(exit)exit.hidden=true;}});
 let pdfGestureFrame=0;
 $("player-stage").addEventListener("touchstart",e=>{
  if(!pdfFocusMode||!e.target.closest("#pdf-pages")||!pdfDoc)return;
  if(e.touches.length===2){
   const a=e.touches[0],b=e.touches[1],distance=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),canvas=$("pdf-pages").querySelector('canvas[data-page="'+pdfPage+'"]');
   if(!canvas)return;
   pdfPinchStart={distance:Math.max(1,distance),scale:pdfScale,baseWidth:Number(canvas.dataset.baseWidth)||canvas.clientWidth,baseHeight:Number(canvas.dataset.baseHeight)||canvas.clientHeight,canvas};
   pdfPinchCurrent=distance;pdfTouchStart=null;
  }else if(e.touches.length===1){
   const t=e.touches[0],host=$("pdf-pages");
   pdfTouchStart={x:t.clientX,y:t.clientY,at:Date.now(),left:host.scrollLeft,top:host.scrollTop};
   pdfPinchStart=null;
  }
 },{passive:true});
 $("player-stage").addEventListener("touchmove",e=>{
  if(!pdfFocusMode||e.touches.length!==2||!pdfPinchStart)return;
  e.preventDefault();
  const a=e.touches[0],b=e.touches[1],distance=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  pdfPinchCurrent=distance;
  const factor=Math.max(.55,Math.min(3,distance/pdfPinchStart.distance)),c=pdfPinchStart.canvas;
  if(pdfGestureFrame)cancelAnimationFrame(pdfGestureFrame);
  pdfGestureFrame=requestAnimationFrame(()=>{
   if(!c.isConnected)return;
   c.style.width=(pdfPinchStart.baseWidth*factor)+"px";
   c.style.height=(pdfPinchStart.baseHeight*factor)+"px";
   c.dataset.gestureScale=String(factor);
  });
 },{passive:false});
 $("player-stage").addEventListener("touchend",e=>{
  if(!pdfFocusMode||!pdfDoc)return;
  if(pdfPinchStart&&e.touches.length<2){
   const start=pdfPinchStart;pdfPinchStart=null;
   const factor=Math.max(.55,Math.min(3,(pdfPinchCurrent||start.distance)/start.distance));
   pdfPinchCurrent=null;
   const next=Math.max(pdfFitScale*.55,Math.min(pdfFitScale*3,Math.round(start.scale*factor*100)/100));
   if(Math.abs(next-pdfScale)>.025&&!pdfRendering){
    pdfScale=next;const host=$("pdf-pages"),before=host.querySelector('canvas[data-page="'+pdfPage+'"]');
    const oldLeft=host.scrollLeft,oldTop=host.scrollTop;
    pdfRendering=true;
    renderFocusedPdfPage().then(()=>{host.scrollLeft=oldLeft;host.scrollTop=oldTop;}).catch(err=>{console.error(err);}).finally(()=>{pdfRendering=false;});
   }
   return;
  }
  if(pdfTouchStart&&e.changedTouches.length){
   const start=pdfTouchStart;pdfTouchStart=null;
   const t=e.changedTouches[0],dx=t.clientX-start.x,dy=t.clientY-start.y,host=$("pdf-pages"),canvas=host.querySelector('canvas[data-page="'+pdfPage+'"]');
   const zoomed=canvas&&Number(canvas.dataset.gestureScale||1)>1.08;
   const verticalScroll=Math.abs(host.scrollTop-start.top)>8;
   const horizontalSwipe=!verticalScroll&&Math.abs(dx)>140&&Math.abs(dy)<40&&Math.abs(dx)>Math.abs(dy)*2.5&&Date.now()-start.at<700;
   if(horizontalSwipe&&!zoomed&&!pdfRendering){
    const atHorizontalEdge=(dx<0?host.scrollLeft+host.clientWidth>=host.scrollWidth-16:host.scrollLeft<=16);
    if(atHorizontalEdge){
     const nextPage=Math.max(1,Math.min(pdfDoc.numPages,pdfPage+(dx<0?1:-1)));
     if(nextPage!==pdfPage){setPdfPage(nextPage);pdfRendering=true;renderFocusedPdfPage().catch(err=>console.error(err)).finally(()=>pdfRendering=false);}
    }
   }
  }
 },{passive:true});
 let activeSwipe=null;
 $("player-stage").addEventListener("touchstart",e=>{
  const surface=e.target.closest(".gesture-surface");
  if(!surface||e.touches.length!==1)return;
  const t=e.touches[0],r=surface.getBoundingClientRect();
  activeSwipe={surface,side:t.clientX<r.left+r.width/2?"left":"right",lastY:t.clientY,startY:t.clientY,moved:false};
 },{passive:true});
 $("player-stage").addEventListener("touchmove",e=>{
  if(!activeSwipe||e.touches.length!==1)return;
  const t=e.touches[0],total=t.clientY-activeSwipe.startY;
  if(Math.abs(total)>8){e.preventDefault();activeSwipe.moved=true;gestureMovedAt=Date.now();}
  if(!activeSwipe.moved)return;
  const delta=activeSwipe.lastY-t.clientY;activeSwipe.lastY=t.clientY;
  if(activeSwipe.side==="left"){
   const slider=$("[data-brightness]");if(!slider)return;
   setVideoBrightness(Math.max(30,Math.min(180,Number(slider.value)+delta*.55)));
  }else{
   const slider=$("[data-volume]");if(!slider)return;
   setVideoVolume(Math.max(0,Math.min(300,Number(slider.value)+delta*.9)));
  }
 },{passive:false});
 $("player-stage").addEventListener("touchend",e=>{
  if(!activeSwipe)return;
  const moved=activeSwipe.moved,side=activeSwipe.side,slider=$(side==="left"?"[data-brightness]":"[data-volume]");
  activeSwipe=null;
  if(moved&&slider){
   const hud=$(".gesture-hud");
   if(hud){hud.textContent=(side==="left"?"☼ ":"🔊 ")+Math.round(Number(slider.value))+"%";hud.classList.add("visible");clearTimeout(hud._hideTimer);hud._hideTimer=setTimeout(()=>hud.classList.remove("visible"),900);}
  }
 },{passive:true});
 $("player-stage").addEventListener("click",e=>{
  if(e.target.closest(".gesture-surface")){
   if(Date.now()-gestureMovedAt<450)return;
   const v=$("player-stage").querySelector("video");if(v){if(v.paused)v.play().catch(()=>{});else v.pause();}
  }
 });
 $("player-stage").addEventListener("input",e=>{
  if(e.target.matches("[data-brightness]"))setVideoBrightness(e.target.value);
  if(e.target.matches("[data-volume]"))setVideoVolume(e.target.value);
 });
 $("player-stage").addEventListener("change",e=>{
  if(e.target.matches("[data-video-fit]")){const v=$("player-stage").querySelector("video");if(v)v.style.objectFit=e.target.value;}
  if(e.target.matches("[data-video-ratio]")){const box=$("player-stage").querySelector(".video-viewport");if(box){box.style.aspectRatio=e.target.value==="auto"?"":e.target.value;box.style.height=e.target.value==="auto"?"100%":"auto";box.style.flex=e.target.value==="auto"?"1 1 auto":"0 1 auto";}}
 });
 $("player-stage").addEventListener("change",e=>{if(e.target.matches("[data-rate]")){const m=$("player-stage").querySelector("video,audio");if(m)m.playbackRate=Number(e.target.value);}});
 $("player-close").addEventListener("click",()=>{playbackQueue=[];playbackIndex=-1;$("player-stage").querySelectorAll("video,audio").forEach(x=>{x.pause();x.removeAttribute("src");x.load();});closePlayerAudio();$("player-stage").innerHTML="";if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});pdfDoc=null;pdfRendering=false;pdfPage=1;pdfScale=1;pdfFitScale=1;pdfFocusMode=false;pdfPinchStart=null;pdfPinchCurrent=null;pdfTouchStart=null;if(pdfGestureFrame)cancelAnimationFrame(pdfGestureFrame);pdfGestureFrame=0;$("player-stage").classList.remove("pdf-focus-mode","pdf-reading-mode","pdf-fullscreen-fallback");officeViewUrl="";if(epubBook){try{epubBook.destroy();}catch(_){ }epubBook=null;}window.__hubEpubRendition=null;$("player-modal").hidden=true;});
 $("player-modal").addEventListener("click",e=>{if(e.target===$("player-modal"))$("player-close").click();});
 async function init(){try{const c=client(),r=await c.auth.getSession();if(r.data.session)await enter(r.data.session.user);c.auth.onAuthStateChange((event,session)=>{if(event==="SIGNED_OUT"&&!session){$("lib-app").hidden=true;$("lib-login").hidden=false;$("lib-signout").hidden=true;}});}catch(e){$("lib-login-message").textContent=e.message||"Unable to load library.";}}
 init();
})();