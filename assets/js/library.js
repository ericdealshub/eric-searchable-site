(() => {
 const $=id=>document.getElementById(id),cfg=window.HUB_CONFIG||{},BUCKET="media-corner-private";
 let db,user,files=[],active=null,currentFolder="",urls=new Map(),urlExpiry=new Map();
 const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const size=n=>{if(!n)return"0 B";const u=["B","KB","MB","GB"];let i=0;while(n>=1024&&i<3){n/=1024;i++;}return n.toFixed(i?1:0)+" "+u[i];};
 function storage(){return{getItem:async k=>localStorage.getItem(k)||sessionStorage.getItem(k),setItem:async(k,v)=>{localStorage.setItem(k,v);sessionStorage.setItem(k,v);},removeItem:async k=>{localStorage.removeItem(k);sessionStorage.removeItem(k);}}}
 function client(){if(!db)db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true,storage:storage()}});return db;}
 async function token(){const r=await db.auth.getSession();if(!r.data.session)throw Error("Your session expired. Sign in again.");return r.data.session.access_token;}
 async function admin(u){const r=await db.from("hub_admins").select("user_id").eq("user_id",u.id).maybeSingle();if(r.error)throw r.error;if(!r.data)throw Error("Access denied. This account is not an approved Media Corner administrator.");}
 function mime(f){if(f.mime_type&&f.mime_type!=="application/octet-stream")return f.mime_type;const ext=f.name.split(".").pop().toLowerCase(),m={mp4:"video/mp4",m4v:"video/x-m4v",mov:"video/quicktime",webm:"video/webm",mkv:"video/x-matroska",avi:"video/x-msvideo",wmv:"video/x-ms-wmv",flv:"video/x-flv",mpeg:"video/mpeg",mpg:"video/mpeg",ogv:"video/ogg",mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",wav:"audio/wav",ogg:"audio/ogg",flac:"audio/flac",opus:"audio/opus",pdf:"application/pdf",doc:"application/msword",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",rtf:"application/rtf",txt:"text/plain",md:"text/markdown",epub:"application/epub+zip",ppt:"application/vnd.ms-powerpoint",pptx:"application/vnd.openxmlformats-officedocument.presentationml.presentation",xls:"application/vnd.ms-excel",xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",webp:"image/webp",pdf:"application/pdf"};return m[ext]||f.mime_type||"application/octet-stream";}
 async function mediaUrl(f){const key=String(f.id);if(urls.has(key)&&(urlExpiry.get(key)||0)>Date.now())return urls.get(key);let url,ttl;if(f.storage_provider==="supabase"){const r=await db.storage.from(BUCKET).createSignedUrl(f.object_key,3600);if(r.error)throw r.error;url=r.data.signedUrl;ttl=50*60*1000;}else{const jwt=await token(),r=await fetch(String(cfg.MEDIA_API_URL||"").replace(/\/$/,"")+"/api/download-token",{method:"POST",headers:{Authorization:"Bearer "+jwt,"Content-Type":"application/json"},body:JSON.stringify({key:f.object_key})});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||"Could not open this file.");url=d.url;ttl=23*60*60*1000;}urls.set(key,url);urlExpiry.set(key,Date.now()+ttl);return url;}
 function isDocument(f){const m=mime(f),ext=f.name.split(".").pop().toLowerCase();return m==="application/pdf"||m.startsWith("text/")||/^(doc|docx|rtf|epub|ppt|pptx|xls|xlsx|odt|ods)$/.test(ext);}
 function icon(f){const m=mime(f);return m.startsWith("video/")?"▶":m.startsWith("audio/")?"♫":m.startsWith("image/")?"▧":isDocument(f)?"▤":"↗";}
 function card(f,small=false){const m=mime(f),kind=isDocument(f)?"document":m.split("/")[0],title=esc(f.name.replace(/\.[^.]+$/,""));return '<article class="'+(small?"poster-card":"poster-tile")+'" data-play="'+esc(f.id)+'"><div class="poster-art">'+(kind==="image"&&f.preview_url?'<img src="'+esc(f.preview_url)+'" alt="">':'<span class="art-icon">'+icon(f)+'</span>')+'<span class="poster-play">▶</span></div><strong class="poster-title">'+title+'</strong><span class="poster-sub">'+(kind==="video"?"VIDEO":kind==="audio"?"AUDIO":kind==="image"?"PHOTO":"FILE")+" · "+size(Number(f.size_bytes))+'</span></article>';}
 function empty(msg){return '<div class="empty">'+msg+'</div>';}
 function render(){
  const videos=files.filter(f=>mime(f).startsWith("video/")),audio=files.filter(f=>mime(f).startsWith("audio/")),images=files.filter(f=>mime(f).startsWith("image/")),documents=files.filter(isDocument);
  $("lib-count").textContent=files.length+" titles";
  $("recent-row").innerHTML=files.slice(0,12).map(f=>card(f,true)).join("")||empty("Your uploaded media will appear here. Open Media Corner to add your first files.");
  $("movie-grid").innerHTML=videos.map(f=>card(f)).join("")||empty("No videos yet. Upload movies or videos in Media Corner.");
  $("music-list").innerHTML=audio.map((f,i)=>'<div class="track" data-play="'+esc(f.id)+'"><span class="track-icon">♫</span><span><strong class="track-title">'+esc(f.name)+'</strong><small class="track-sub">Track '+String(i+1).padStart(2,"0")+' · '+size(Number(f.size_bytes))+'</small></span><span class="track-time">▶</span></div>').join("")||empty("No music yet. Upload audio files in Media Corner.");
  $("document-grid").innerHTML=documents.map(f=>card(f)).join("")||empty("No documents yet. Upload PDFs, notes or documents in Media Corner.");
  $("photo-grid").innerHTML=images.map(f=>card(f)).join("")||empty("No photos yet. Upload images in Media Corner.");
  renderAll();
  const featured=videos[0]||audio[0]||images[0];
  if(featured){$("hero-title").innerHTML=esc(featured.name.replace(/\.[^.]+$/,""));$("hero-description").textContent="From your private collection · "+(mime(featured).startsWith("video/")?"Movie or video":mime(featured).startsWith("audio/")?"Music and audio":"Photo");$("hero-play").disabled=false;$("hero-play").dataset.play=featured.id;$("hero-visual").innerHTML='<div class="hero-orb">▶</div>';}
  else{$("hero-title").innerHTML="Your library<br><em>is ready.</em>";$("hero-description").textContent="Upload movies and music in Media Corner. They will appear here automatically.";$("hero-play").disabled=true;$("hero-visual").innerHTML='<div class="hero-orb">▶</div>';}
 }
 function renderAll(){
  const q=$("lib-search").value.trim().toLowerCase(),filter=$("lib-filter").value;
  const inFolder=f=>!currentFolder||(f.folder_path||"")===currentFolder||(f.folder_path||"").startsWith(currentFolder+"/");
  const eligible=files.filter(f=>inFolder(f)&&(filter==="all"||(filter==="document"?isDocument(f):mime(f).startsWith(filter+"/")))&&f.name.toLowerCase().includes(q));
  const folders=new Set();
  eligible.forEach(f=>{const parts=(f.folder_path||"").split("/").filter(Boolean),depth=currentFolder?currentFolder.split("/").length:0;if(parts.length>depth)folders.add(parts.slice(0,depth+1).join("/"));});
  const dirs=[...folders].filter(p=>p!==currentFolder).sort();
  $("library-breadcrumbs").innerHTML='<button type="button" data-library-home>⌂ Home</button>'+(currentFolder?currentFolder.split("/").map((part,i,arr)=>' <span>›</span> <button type="button" data-library-crumb="'+esc(arr.slice(0,i+1).join("/"))+'">'+esc(part)+'</button>').join(""):"");
  const folderMarkup=dirs.map(p=>'<button type="button" class="library-folder" data-library-folder="'+esc(p)+'"><span>📁</span><span><strong>'+esc(p.split("/").pop())+'</strong><small>Open folder</small></span><span>›</span></button>').join("");
  const direct=eligible.filter(f=>!currentFolder?(f.folder_path||"")==="":(f.folder_path||"")===currentFolder);
  $("all-grid").innerHTML=folderMarkup+direct.map(f=>card(f)).join("")||empty("No matching media found.");
}
 async function play(f){
  try{
   active=f;$("player-title").textContent=f.name;$("player-detail").textContent=mime(f)+" · "+size(Number(f.size_bytes));
   $("player-stage").innerHTML='<p class="status">Preparing secure media…</p>';$("player-modal").hidden=false;
   const url=await mediaUrl(f),m=mime(f);
   if(m.startsWith("video/")) $("player-stage").innerHTML='<div class="media-tools"><button data-seek="-10">↶ 10s</button><label>Speed <select data-rate><option>0.5</option><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option></select></label><button data-seek="10">10s ↷</button><button data-fullscreen>⛶ Fullscreen</button></div><video controls autoplay playsinline preload="metadata" src="'+esc(url)+'"></video>';
   else if(m.startsWith("audio/")) $("player-stage").innerHTML='<div class="audio-player-tools"><button data-seek="-15">↶ 15s</button><label>Speed <select data-rate><option>0.5</option><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option></select></label><button data-seek="15">15s ↷</button></div><audio controls autoplay src="'+esc(url)+'"></audio>';
   else if(m.startsWith("image/")) $("player-stage").innerHTML='<div class="image-view-tools"><button data-zoom="-">−</button><button data-zoom="+">＋</button><button data-rotate>↻ Rotate</button><button data-fullscreen>⛶ Fullscreen</button><button data-reset-image>Reset</button></div><div class="image-canvas"><img data-view-image src="'+esc(url)+'" alt="'+esc(f.name)+'"></div>';
   else if(m==="application/pdf") $("player-stage").innerHTML='<div class="document-tools"><button data-page="-1">← Previous page</button><label>Page <input data-page-number type="number" min="1" value="1"></label><button data-page="1">Next page →</button><button data-pdf-zoom="-">− Zoom</button><button data-pdf-zoom="+">＋ Zoom</button><a href="'+esc(url)+'" target="_blank" rel="noopener">Open full PDF ↗</a></div><iframe data-document-frame title="'+esc(f.name)+'" src="'+esc(url)+'#toolbar=1&navpanes=1&view=FitH" style="width:100%;height:calc(100% - 48px);border:0;background:#fff"></iframe>';
   else if(isDocument(f)) $("player-stage").innerHTML='<div class="document-tools"><a href="'+esc(url)+'" target="_blank" rel="noopener">Open document ↗</a><a href="'+esc(url)+'" download="'+esc(f.name)+'">Download</a></div><p class="status">This document format may need a compatible app to display. Open or download it to read it.</p>';
   else $("player-stage").innerHTML='<a class="primary" href="'+esc(url)+'" target="_blank" rel="noopener">Open or download this file</a>';
  }catch(e){$("player-stage").innerHTML='<p class="status">'+esc(e.message||"Unable to open this file.")+'</p>';}
 }
 async function load(){ $("lib-status").textContent="Loading your private collection…";const r=await db.from("hub_private_files").select("*").order("created_at",{ascending:false});if(r.error)throw r.error;files=r.data||[];urls.clear();urlExpiry.clear();render();$("lib-status").textContent=files.length?"All "+files.length+" uploaded files from R2 and Supabase are listed here. Audio, video and photos play in the library; other file types can be opened or downloaded.":"No uploaded files found yet.";}
 async function enter(u){await admin(u);user=u;$("lib-login").hidden=true;$("lib-app").hidden=false;$("lib-signout").hidden=false;$("lib-account-label").textContent="Signed in";await load();}
 $("lib-login-form").addEventListener("submit",async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;$("lib-login-message").textContent="Signing in…";try{const r=await client().auth.signInWithPassword({email:$("lib-email").value.trim(),password:$("lib-password").value});if(r.error)throw r.error;await enter(r.data.user);}catch(err){$("lib-login-message").textContent=err.message||"Sign in failed.";}finally{b.disabled=false;}});
 $("lib-signout").addEventListener("click",async()=>{await db.auth.signOut();user=null;files=[];$("lib-app").hidden=true;$("lib-login").hidden=false;$("lib-signout").hidden=true;$("lib-account-label").textContent="Private library";});
 $("lib-search").addEventListener("input",renderAll);$("lib-filter").addEventListener("change",renderAll);
 document.addEventListener("click",e=>{
  const home=e.target.closest("[data-library-home]");if(home){currentFolder="";renderAll();return;}
  const crumb=e.target.closest("[data-library-crumb]");if(crumb){currentFolder=crumb.dataset.libraryCrumb||"";renderAll();return;}
  const dir=e.target.closest("[data-library-folder]");if(dir){currentFolder=dir.dataset.libraryFolder||"";renderAll();return;}
  const p=e.target.closest("[data-play]");if(p&&p.id!=="hero-play"){const f=files.find(x=>String(x.id)===p.dataset.play);if(f)play(f);}
 });
 $("hero-play").addEventListener("click",()=>{const f=files.find(x=>String(x.id)===$("hero-play").dataset.play);if(f)play(f);});
 $("player-stage").addEventListener("click",e=>{
  const media=$("player-stage").querySelector("video,audio");
  if(e.target.matches("[data-seek]")&&media)media.currentTime=Math.max(0,media.currentTime+Number(e.target.dataset.seek));
  if(e.target.matches("[data-fullscreen]")){const el=$("player-stage").querySelector("video,.image-canvas");if(el&&el.requestFullscreen)el.requestFullscreen();}
  if(e.target.matches("[data-zoom]")){const img=$("[data-view-image]");if(img){let z=Number(img.dataset.zoom||1)*(e.target.dataset.zoom==="+"?1.2:1/1.2);z=Math.min(5,Math.max(.25,z));img.dataset.zoom=z;img.style.transform="scale("+z+")";}}
  if(e.target.matches("[data-rotate]")){const img=$("[data-view-image]");if(img){let a=(Number(img.dataset.rotate||0)+90)%360;img.dataset.rotate=a;img.style.rotate=a+"deg";}}
  if(e.target.matches("[data-reset-image]")){const img=$("[data-view-image]");if(img){img.dataset.zoom=1;img.dataset.rotate=0;img.style.transform="scale(1)";img.style.rotate="0deg";}}
  if(e.target.matches("[data-pdf-zoom]")){const frame=$("[data-document-frame]");if(frame){let z=Number(frame.dataset.zoom||100)+(e.target.dataset.pdfZoom==="+"?20:-20);z=Math.min(200,Math.max(50,z));frame.dataset.zoom=z;frame.src=frame.src.replace(/#.*$/,"")+"#toolbar=1&navpanes=1&zoom="+z;}}
  if(e.target.matches("[data-page]")){const frame=$("[data-document-frame]"),input=$("[data-page-number]");if(frame&&input){let p=Math.max(1,Number(input.value||1)+Number(e.target.dataset.page));input.value=p;frame.src=frame.src.replace(/#.*$/,"")+"#page="+p+"&toolbar=1&navpanes=1";}}
 });
 $("player-stage").addEventListener("change",e=>{if(e.target.matches("[data-rate]")){const m=$("player-stage").querySelector("video,audio");if(m)m.playbackRate=Number(e.target.value);}if(e.target.matches("[data-page-number]")){const f=$("[data-document-frame]");if(f){const p=Math.max(1,Number(e.target.value||1));e.target.value=p;f.src=f.src.replace(/#.*$/,"")+"#page="+p+"&toolbar=1&navpanes=1";}}});
 $("player-close").addEventListener("click",()=>{$("player-stage").querySelectorAll("video,audio").forEach(x=>{x.pause();x.removeAttribute("src");x.load();});$("player-stage").innerHTML="";$("player-modal").hidden=true;});
 $("player-modal").addEventListener("click",e=>{if(e.target===$("player-modal"))$("player-close").click();});
 async function init(){try{const c=client(),r=await c.auth.getSession();if(r.data.session)await enter(r.data.session.user);c.auth.onAuthStateChange((event,session)=>{if(event==="SIGNED_OUT"&&!session){$("lib-app").hidden=true;$("lib-login").hidden=false;$("lib-signout").hidden=true;}});}catch(e){$("lib-login-message").textContent=e.message||"Unable to load library.";}}
 init();
})();