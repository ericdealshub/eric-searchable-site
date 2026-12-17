
(() => {
  const $ = id => document.getElementById(id);
  const cfg = window.HUB_CONFIG || {};

  const ready =
    cfg.SUPABASE_URL &&
    !cfg.SUPABASE_URL.includes("YOUR_") &&
    cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_ANON_KEY.includes("YOUR_");

  let db = null;
  let currentUser = null;
  let entries = [];

  const esc = s =>
    String(s || "").replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));

  const msg = (id, text, bad = false) => {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.className = "form-message" + (bad ? " error" : "");
  };

  const toast = text => {
    const el = $("toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 3000);
  };

  const slugify = s =>
    String(s || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 90) || "entry";

  const safeExt = name =>
    (name.split(".").pop() || "file")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 8);

  // Works on browsers that do not support crypto.randomUUID().
  function uniqueId() {
    if (crypto.randomUUID) return crypto.randomUUID();

    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);

    return Array.from(bytes)
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");
  }

  function showDashboard() {
    $("loginPanel").hidden = true;
    $("dashboard").hidden = false;
    loadEntries();
    loadProfileEditor();
    const recovered=getUploadTasks();
    Object.values(recovered).forEach(t=>{if(t.status==="uploading"){t.status="paused";t.message="Page refreshed. Reselect the original file to retry.";}});
    localStorage.setItem(ADMIN_TASKS_KEY,JSON.stringify(recovered));
    renderUploadTasks();
    loadAssetLibrary();
  }

  function reset() {
    $("contentForm").reset();
    $("entryId").value = "";
    $("editorTitle").textContent = "Create new content";
    $("saveBtn").textContent = "Publish content →";
    $("published").checked = true;
    $("filePreview").hidden = true;
    $("filePreview").textContent = "";
  }

  async function loadProfileEditor() {
    const { data, error } = await db
      .from("hub_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();

    if (error) {
      msg(
        "profileMessage",
        "Could not load profile: " + error.message,
        true
      );
      return;
    }

    if (!data) return;

    $("profileDisplayName").value = data.display_name || "";
    $("profileBiography").value = data.bio || "";
    $("profileQualifications").value =
      (data.qualifications || []).join("\n");

    $("profilePhotoPreview").hidden = !data.profile_photo_url;
    $("profilePhotoPreview").innerHTML = data.profile_photo_url
      ? `<img src="${esc(data.profile_photo_url)}" alt="Current profile photo"><span>Current profile photo</span>`
      : "";

    $("qualificationFilePreview").hidden =
      !(data.qualification_docs || []).length;

    $("qualificationFilePreview").textContent =
      (data.qualification_docs || []).map(d => d.name).join(" · ");
  }

  async function saveProfile(e) {
    e.preventDefault();

    const btn = $("saveProfileBtn");
    btn.disabled = true;
    msg("profileMessage", "Saving profile…");

    try {
      const { data: old, error: readError } = await db
        .from("hub_profile")
        .select("*")
        .eq("id", 1)
        .maybeSingle();

      if (readError) throw readError;

      const photo = $("profilePhotoFile").files[0];

      const profilePhotoUrl = photo
        ? await upload(photo, "profile")
        : old?.profile_photo_url || null;

      const docs = [...(old?.qualification_docs || [])];
      const files = Array.from($("qualificationFiles").files || []);

      for (const file of files) {
        const url = await upload(file, "qualifications");
        docs.push({ name: file.name, url });
      }

      const qualifications = $("profileQualifications")
        .value
        .split(/\r?\n/)
        .map(x => x.trim())
        .filter(Boolean);

      const record = {
        id: 1,
        display_name: $("profileDisplayName").value.trim(),
        bio: $("profileBiography").value.trim(),
        profile_photo_url: profilePhotoUrl,
        qualifications,
        qualification_docs: docs,
        updated_at: new Date().toISOString()
      };

      const { error } = await db
        .from("hub_profile")
        .upsert(record, { onConflict: "id" });

      if (error) throw error;

      msg("profileMessage", "Profile and qualifications saved successfully.");

      $("profilePhotoPreview").hidden = !profilePhotoUrl;
      $("profilePhotoPreview").innerHTML = profilePhotoUrl
        ? `<img src="${esc(profilePhotoUrl)}" alt="Profile photo"><span>Saved profile photo</span>`
        : "";

      $("qualificationFilePreview").hidden = !docs.length;
      $("qualificationFilePreview").textContent =
        docs.map(d => d.name).join(" · ");

      $("profilePhotoFile").value = "";
      $("qualificationFiles").value = "";

      toast("Profile updated.");
    } catch (err) {
      console.error("Profile save error:", err);
      msg("profileMessage", err.message || "Could not save profile.", true);
    } finally {
      btn.disabled = false;
    }
  }

  // Verify administrator access and expose real database errors.
  async function isAdmin(user) {
    if (!user || !user.id) {
      throw new Error("No signed-in user was found.");
    }

    const { data, error } = await db
      .from("hub_admins")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) {
      console.error("Administrator verification failed:", error);

      throw new Error(
        "ADMIN DATABASE ERROR: " +
        error.message +
        (error.code ? " | Code: " + error.code : "") +
        ". Check that the hub_admins table exists and its SELECT policy allows the signed-in user to read their own record."
      );
    }

    return !!data;
  }

  const cleanPathPart = value =>
    String(value || "")
      .replace(/[^a-zA-Z0-9._ -]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 120) || "file";

  async function upload(file, folder, relativePath = null) {
    if (!file) return null;

    if (file.size > 50 * 1024 * 1024) {
      throw new Error(
        `${file.name} is larger than 50 MB. The current per-file limit is 50 MB.`
      );
    }

    const unique = `${Date.now()}-${uniqueId()}`;

    const safeRelative = relativePath
      ? relativePath.split("/").filter(Boolean).map(cleanPathPart).join("/")
      : `${unique}-${cleanPathPart(file.name)}`;

    const path =
      `${currentUser.id}/${cleanPathPart(folder)}/${unique}/${safeRelative}`;

    const bucket = cfg.STORAGE_BUCKET || "hub-media";

    const { error } = await db.storage
      .from(bucket)
      .upload(path, file, {
        cacheControl: "3600",
        upsert: false,
        contentType: file.type || "application/octet-stream"
      });

    if (error) throw error;

    return db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  }

  const ADMIN_TASKS_KEY = "erics_hub_admin_upload_tasks_v1";
  let uploadQueue = [];
  let queuePaused = false;
  let queueRunning = false;
  const taskId = file => [file.name,file.size,file.lastModified].join("|");
  const getUploadTasks = () => { try { return JSON.parse(localStorage.getItem(ADMIN_TASKS_KEY)||"{}"); } catch { return {}; } };
  function saveUploadTask(id,patch) {
    const all=getUploadTasks();
    all[id]={...(all[id]||{}),...patch,id,updatedAt:Date.now()};
    localStorage.setItem(ADMIN_TASKS_KEY,JSON.stringify(all));
    renderUploadTasks();
  }
  function renderUploadTasks() {
    const host=$("adminTransferList"); if(!host)return;
    const all=Object.values(getUploadTasks()).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
    host.innerHTML=all.length?all.map(t=>'<article class="admin-transfer-row"><div><b>'+esc(t.name)+'</b><small>'+((Number(t.size)||0)/1048576).toFixed(2)+' MB · '+esc(t.message||t.status)+'</small></div><span class="admin-transfer-status">'+esc(t.status)+'</span><div class="admin-transfer-actions">'+(["paused","failed","queued"].includes(t.status)?'<button type="button" data-retry-task="'+esc(t.id)+'">Retry / reselect</button>':"")+(t.status!=="uploading"?'<button type="button" data-remove-task="'+esc(t.id)+'">Remove</button>':"")+'</div></article>').join(""):'<p class="muted">No upload tasks yet.</p>';
  }
  function setQueueMessage(text,bad=false){msg("folderProgressText",text,bad);}
  async function createFolderEntry(file,folderName,relative,publish,existingUrl=null) {
    const parts=relative.split("/");
    const baseName=file.name.replace(/\.[^.]+$/,"")||file.name;
    const isMedia=/^(image|video|audio)\//i.test(file.type);
    const url=existingUrl||await upload(file,"folder-"+slugify(folderName),parts.length>1?parts.slice(1).join("/"):file.name);
    saveUploadTask(taskId(file),{url,message:"File stored; saving its library entry…"});
    const record={kind:isMedia?"media":"resource",title:baseName.slice(0,120),slug:(slugify(folderName)+"-"+slugify(relative)+"-"+uniqueId().slice(0,8)).slice(0,180),summary:"File shared from the folder “"+folderName+"”.",category:folderName.slice(0,60),body:"Uploaded as part of folder: "+relative,tags:["folder-upload",folderName,...parts.slice(1,-1)].filter(Boolean),file_url:url,file_name:file.name,file_type:file.type||"application/octet-stream",file_size:file.size,cover_url:file.type.startsWith("image/")?url:null,external_url:null,published:publish,updated_at:new Date().toISOString()};
    const {error}=await db.from("hub_entries").insert(record);
    if(error)throw error;
    return url;
  }
  async function runUploadQueue() {
    if(queueRunning)return;
    queueRunning=true;
    const bar=$("folderProgressBar"),label=$("folderProgressText"),progress=$("folderProgress");
    $("uploadFolderBtn").disabled=true;
    $("pauseUploadsBtn").disabled=false;
    $("cancelUploadsBtn").disabled=false;
    progress.hidden=false;
    try{
      while(uploadQueue.length){
        if(queuePaused){setQueueMessage("Uploads paused. Your completed files are safe. Press Resume to continue.");break;}
        const item=uploadQueue[0],id=taskId(item.file),old=getUploadTasks()[id]||{};
        if(old.status==="completed"){uploadQueue.shift();continue;}
        saveUploadTask(id,{name:item.file.name,size:item.file.size,status:"uploading",message:old.url?"Saving content record…":"Uploading file…"});
        try{
          const url=await createFolderEntry(item.file,item.folderName,item.relative,item.publish,old.url||null);
          saveUploadTask(id,{status:"completed",message:"Uploaded and "+(item.publish?"published":"saved as draft"),url});
          item.done=true;
        }catch(error){
          saveUploadTask(id,{status:"failed",message:error.message||"Upload failed"});
          item.error=error.message||"Upload failed";
        }
        uploadQueue.shift();
        const all=getUploadTasks(),done=Object.values(all).filter(t=>t.status==="completed").length;
        const total=Object.keys(all).length;
        bar.style.width=(total?Math.round(done/total*100):0)+"%";
        label.textContent=done+" of "+total+" files completed"+(item.error?". Last error: "+item.error:"");
        await loadEntries();
      }
    }finally{
      queueRunning=false;
      $("uploadFolderBtn").disabled=false;
      $("pauseUploadsBtn").disabled=true;
      $("cancelUploadsBtn").disabled=true;
      if(!queuePaused&&!uploadQueue.length){
        const all=Object.values(getUploadTasks()),failed=all.filter(t=>t.status==="failed").length;
        setQueueMessage("Queue finished: "+all.filter(t=>t.status==="completed").length+" completed, "+failed+" failed.",failed>0);
      }
      renderUploadTasks();
    }
  }
  function enqueueFiles(files) {
    const selected=Array.from(files||[]);
    if(!selected.length)return;
    const first=selected[0].webkitRelativePath||selected[0].name;
    const folderName=first.includes("/")?first.split("/")[0]:"Selected files";
    const publish=$("folderPublished").checked;
    const tasks=getUploadTasks();
    let added=0;
    selected.forEach(file=>{
      if(file.size>50*1024*1024){saveUploadTask(taskId(file),{name:file.name,size:file.size,status:"failed",message:"Exceeds 50 MB per-file limit"});return;}
      const id=taskId(file),prior=tasks[id];
      if(prior&&prior.status==="completed")return;
      if(!uploadQueue.some(x=>taskId(x.file)===id)){
        uploadQueue.push({file,folderName,relative:file.webkitRelativePath||file.name,publish});
        saveUploadTask(id,{name:file.name,size:file.size,status:"queued",message:"Waiting in upload queue"});
        added++;
      }
    });
    $("folderProgress").hidden=false;
    setQueueMessage(added+" file(s) added to the queue. Uploads run one at a time; you can pause between files.");
    if(added)runUploadQueue();
  }
  async function loadAssetLibrary() {
    const host=$("adminAssetList");if(!host||!currentUser)return;
    host.innerHTML='<p class="muted">Loading stored files…</p>';
    const bucket=cfg.STORAGE_BUCKET||"hub-media",root=currentUser.id+"/";
    const collected=[];
    async function walk(prefix,depth=0){
      if(depth>8)return;
      const {data,error}=await db.storage.from(bucket).list(prefix,{limit:100,sortBy:{column:"name",order:"asc"}});
      if(error)throw error;
      for(const item of data||[]){
        const path=prefix+item.name;
        if(item.id===null)await walk(path+"/",depth+1);
        else collected.push({name:item.name,path,metadata:item.metadata||{}});
      }
    }
    try{
      await walk(root);
      const q=($("assetSearch").value||"").toLowerCase().trim();
      const filtered=collected.filter(x=>x.path.toLowerCase().includes(q));
      host.innerHTML=filtered.length?filtered.map(x=>{
        const url=db.storage.from(bucket).getPublicUrl(x.path).data.publicUrl;
        return '<article class="admin-asset-row"><div><b>'+esc(x.name)+'</b><small>'+esc(x.path)+' · '+(((x.metadata.size||0)/1048576).toFixed(2))+' MB</small></div><div class="entry-actions"><button type="button" data-copy-asset="'+esc(url)+'">Copy link</button><button type="button" data-rename-asset="'+esc(x.path)+'">Rename</button><button type="button" data-move-asset="'+esc(x.path)+'">Move</button><button type="button" class="danger" data-delete-asset="'+esc(x.path)+'">Delete</button></div></article>';
      }).join(""):'<p class="muted">No uploaded files found for this account.</p>';
      $("assetCount").textContent=filtered.length+" files";
    }catch(error){host.textContent="Could not load storage: "+error.message;}
  }
  async function relocateAsset(path,newPath) {
    const bucket=cfg.STORAGE_BUCKET||"hub-media";
    const oldUrl=db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
    const {error:moveError}=await db.storage.from(bucket).move(path,newPath);
    if(moveError)throw moveError;
    const newUrl=db.storage.from(bucket).getPublicUrl(newPath).data.publicUrl;
    try{
      const {data:rows,error:readError}=await db.from("hub_entries").select("id,file_url,cover_url");
      if(readError)throw readError;
      for(const row of rows||[]){
        const patch={};
        if(row.file_url===oldUrl)patch.file_url=newUrl;
        if(row.cover_url===oldUrl)patch.cover_url=newUrl;
        if(Object.keys(patch).length){const {error}=await db.from("hub_entries").update({...patch,updated_at:new Date().toISOString()}).eq("id",row.id);if(error)throw error;}
      }
      const {data:profile,error:profileError}=await db.from("hub_profile").select("id,profile_photo_url,qualification_docs").eq("id",1).maybeSingle();
      if(profileError)throw profileError;
      if(profile){
        const patch={};
        if(profile.profile_photo_url===oldUrl)patch.profile_photo_url=newUrl;
        if((profile.qualification_docs||[]).some(x=>x.url===oldUrl))patch.qualification_docs=profile.qualification_docs.map(x=>x.url===oldUrl?{...x,url:newUrl}:x);
        if(Object.keys(patch).length){const {error}=await db.from("hub_profile").update({...patch,updated_at:new Date().toISOString()}).eq("id",1);if(error)throw error;}
      }
    }catch(error){
      await db.storage.from(bucket).move(newPath,path);
      throw Error("The file was moved, but updating its content links failed: "+error.message);
    }
    toast("File updated and linked content refreshed.");
    await loadAssetLibrary();
  }
  async function manageAsset(path,action) {
    const parts=path.split("/"),name=parts.pop(),parent=parts.join("/");
    if(action==="rename"){
      const next=prompt("New file name:",name);if(next===null||!next.trim())return;
      await relocateAsset(path,parent+"/"+cleanPathPart(next.trim()));
    }else{
      const destination=prompt("Destination folder (relative to your storage root; leave blank for root):","");
      if(destination===null)return;
      const clean=destination.split("/").filter(Boolean).map(cleanPathPart).join("/");
      const newPath=[currentUser.id,clean,uniqueId(),name].filter(Boolean).join("/");
      await relocateAsset(path,newPath);
    }
  }
  async function deleteAsset(path) {
    const bucket=cfg.STORAGE_BUCKET||"hub-media",url=db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
    const [entryResult,profileResult]=await Promise.all([
      db.from("hub_entries").select("id,title,file_url,cover_url"),
      db.from("hub_profile").select("id,profile_photo_url,qualification_docs").eq("id",1).maybeSingle()
    ]);
    if(entryResult.error)throw entryResult.error;
    if(profileResult.error)throw profileResult.error;
    const referenced=(entryResult.data||[]).some(x=>x.file_url===url||x.cover_url===url);
    const profile=profileResult.data||{};
    const profileReferenced=profile.profile_photo_url===url||(profile.qualification_docs||[]).some(x=>x.url===url);
    if(referenced||profileReferenced)throw new Error("This file is attached to content, a qualification, or your profile. Remove or replace that attachment first.");
    if(!confirm("Permanently delete "+path+" from storage?"))return;
    const {error}=await db.storage.from(bucket).remove([path]);
    if(error)throw error;
    toast("File deleted from storage.");
    await loadAssetLibrary();
  }
  async function uploadWholeFolder() {
    const picker=$("folderInput");
    enqueueFiles(picker.files);
    picker.value="";
  }

  async function loadEntries() {
    $("entriesList").innerHTML = '<p class="muted">Loading…</p>';

    const { data, error } = await db
      .from("hub_entries")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      $("entriesList").textContent = error.message;
      return;
    }

    entries = data || [];

    $("totalCount").textContent = entries.length;
    $("publishedCount").textContent =
      entries.filter(x => x.published).length;
    $("draftCount").textContent =
      entries.filter(x => !x.published).length;

    $("entriesList").innerHTML = entries.length
      ? entries.map(x => `
          <article class="entry-row">
            <div>
              <span class="entry-kind">${esc(x.kind)}</span>
              <b>${esc(x.title)}</b>
              <small>${x.published ? "Published" : "Draft"} · ${new Date(x.created_at).toLocaleDateString()}</small>
            </div>
            <div class="entry-actions">
              <button data-edit="${esc(x.id)}">Edit</button>
              <button class="danger" data-delete="${esc(x.id)}">Delete</button>
            </div>
          </article>
        `).join("")
      : '<p class="muted">No content yet. Create your first entry.</p>';
  }

  async function save(e) {
    e.preventDefault();

    const btn = $("saveBtn");
    btn.disabled = true;
    msg("saveMessage", "Saving…");

    try {
      const id = $("entryId").value;
      const old = entries.find(x => x.id === id) || {};

      const file = $("file").files[0];
      const cover = $("cover").files[0];

      const fileUrl = file
        ? await upload(file, "files")
        : old.file_url || null;

      const coverUrl = cover
        ? await upload(cover, "covers")
        : old.cover_url || null;

      const title = $("title").value.trim();

      const record = {
        kind: $("kind").value,
        title,
        slug: slugify(title) + "-" + Date.now().toString().slice(-6),
        summary: $("summary").value.trim(),
        category: $("category").value.trim(),
        body: $("body").value.trim(),
        tags: $("tags").value.split(",").map(x => x.trim()).filter(Boolean),
        file_url: fileUrl,
        file_name: file ? file.name : (old.file_name || null),
        file_type: file ? file.type : (old.file_type || null),
        file_size: file ? file.size : (old.file_size || null),
        cover_url: coverUrl,
        external_url: $("externalUrl").value.trim() || null,
        published: $("published").checked,
        updated_at: new Date().toISOString()
      };

      let result;

      if (id) {
        result = await db
          .from("hub_entries")
          .update(record)
          .eq("id", id)
          .select()
          .single();
      } else {
        result = await db
          .from("hub_entries")
          .insert(record)
          .select()
          .single();
      }

      if (result.error) throw result.error;

      msg(
        "saveMessage",
        record.published ? "Published successfully." : "Draft saved."
      );

      reset();
      await loadEntries();
      toast("Content saved.");
    } catch (err) {
      console.error("Content save error:", err);
      msg("saveMessage", err.message || "Could not save content.", true);
    } finally {
      btn.disabled = false;
    }
  }

  function edit(id) {
    const x = entries.find(e => e.id === id);
    if (!x) return;

    $("entryId").value = x.id;
    $("kind").value = x.kind;
    $("title").value = x.title;
    $("summary").value = x.summary || "";
    $("category").value = x.category || "";
    $("body").value = x.body || "";
    $("tags").value = (x.tags || []).join(", ");
    $("externalUrl").value = x.external_url || "";
    $("published").checked = !!x.published;

    $("editorTitle").textContent = "Edit content";
    $("saveBtn").textContent = "Save changes →";

    $("filePreview").hidden = false;
    $("filePreview").textContent = [
      x.file_name ? "Attached: " + x.file_name : "No attached file",
      x.cover_url ? "Cover image attached" : ""
    ].filter(Boolean).join(" · ");

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function remove(id) {
    const x = entries.find(e => e.id === id);

    if (
      !x ||
      !confirm(`Delete "${x.title}"? This removes the database entry. Uploaded files may remain in storage.`)
    ) return;

    const { error } = await db
      .from("hub_entries")
      .delete()
      .eq("id", id);

    if (error) {
      toast(error.message);
      return;
    }

    await loadEntries();
    toast("Entry deleted.");
  }

  // Login and administrator verification.
  $("loginForm").addEventListener("submit", async e => {
    e.preventDefault();

    if (!ready) {
      msg(
        "loginMessage",
        "First add your Supabase URL and publishable/anon key in assets/js/config.js.",
        true
      );
      return;
    }

    const loginBtn = $("loginForm").querySelector('[type="submit"]');
    if (loginBtn) loginBtn.disabled = true;

    msg("loginMessage", "Signing in…");

    try {
      const { data, error } = await db.auth.signInWithPassword({
        email: $("email").value.trim(),
        password: $("password").value
      });

      if (error) throw error;

      currentUser = data.user;

      const admin = await isAdmin(currentUser);

      if (!admin) {
        await db.auth.signOut();
        currentUser = null;

        throw new Error(
          "ACCESS DENIED: Your account signed in successfully, but its user ID is not registered in the hub_admins table. Add your account to that table in Supabase."
        );
      }

      showDashboard();
    } catch (err) {
      console.error("Login error:", err);
      msg("loginMessage", err.message || "Sign-in failed.", true);
    } finally {
      if (loginBtn) loginBtn.disabled = false;
    }
  });

  $("contentForm").addEventListener("submit", save);
  $("profileForm").addEventListener("submit", saveProfile);

  $("profilePhotoFile").addEventListener("change", () => {
    const f = $("profilePhotoFile").files[0];
    if (!f) return;

    const preview = $("profilePhotoPreview");
    preview.hidden = false;

    const reader = new FileReader();

    reader.onload = () => {
      preview.innerHTML =
        `<img src="${reader.result}" alt="Selected profile photo"><span>Selected: ${esc(f.name)}</span>`;
    };

    reader.readAsDataURL(f);
  });

  $("qualificationFiles").addEventListener("change", () => {
    const fs = Array.from($("qualificationFiles").files || []);
    const el = $("qualificationFilePreview");

    el.hidden = !fs.length;
    el.textContent = fs.map(f => f.name).join(" · ");
  });

  $("resetForm").addEventListener("click", reset);
  $("refreshBtn").addEventListener("click", loadEntries);

  $("logoutBtn").addEventListener("click", async () => {
    await db.auth.signOut();
    location.reload();
  });

  $("file").addEventListener("change", () => {
    const f = $("file").files[0];

    if (!f) {
      $("filePreview").hidden = true;
      return;
    }

    $("filePreview").hidden = false;
    $("filePreview").textContent =
      `Selected: ${f.name} · ${(f.size / 1024 / 1024).toFixed(2)} MB`;
  });

  $("entriesList").addEventListener("click", e => {
    const editBtn = e.target.closest("[data-edit]");
    const delBtn = e.target.closest("[data-delete]");

    if (editBtn) edit(editBtn.dataset.edit);
    if (delBtn) remove(delBtn.dataset.delete);
  });

  $("folderInput").addEventListener("change", () => {
    const files = Array.from($("folderInput").files || []);
    const label = $("folderSelection");

    label.hidden = !files.length;

    if (files.length) {
      const totalSize = files.reduce((sum, f) => sum + f.size, 0);
      const folder =
        (files[0].webkitRelativePath || files[0].name).split("/")[0];

      label.textContent =
        `${folder}: ${files.length} files · ${(totalSize / 1024 / 1024).toFixed(1)} MB total`;
    }

    $("uploadFolderBtn").disabled = !files.length;
  });

  $("uploadFolderBtn").addEventListener("click", uploadWholeFolder);
  $("pauseUploadsBtn").addEventListener("click",()=>{queuePaused=true;uploadQueue.forEach(x=>saveUploadTask(taskId(x.file),{status:"paused",message:"Paused by administrator"}));setQueueMessage("Queue paused. Current file finishes before pausing.");});
  $("resumeUploadsBtn").addEventListener("click",()=>{queuePaused=false;runUploadQueue();});
  $("cancelUploadsBtn").addEventListener("click",()=>{queuePaused=true;const remaining=uploadQueue.splice(0);remaining.forEach(x=>saveUploadTask(taskId(x.file),{status:"paused",message:"Stopped before upload; reselect to retry"}));setQueueMessage("Remaining queued files were stopped. Completed uploads are unchanged.");renderUploadTasks();});
  $("clearUploadHistoryBtn").addEventListener("click",()=>{if(!confirm("Clear completed and failed upload history on this device? This does not delete uploaded files."))return;const all=getUploadTasks();Object.keys(all).forEach(id=>{if(all[id].status!=="uploading")delete all[id];});localStorage.setItem(ADMIN_TASKS_KEY,JSON.stringify(all));renderUploadTasks();});
  $("adminTransferList").addEventListener("click",e=>{
    const retry=e.target.closest("[data-retry-task]"),remove=e.target.closest("[data-remove-task]");
    if(remove){const all=getUploadTasks();delete all[remove.dataset.removeTask];localStorage.setItem(ADMIN_TASKS_KEY,JSON.stringify(all));renderUploadTasks();return;}
    if(retry){$("retryFileInput").dataset.retryId=retry.dataset.retryTask;$("retryFileInput").click();}
  });
  $("retryFileInput").addEventListener("change",e=>{
    const id=e.currentTarget.dataset.retryId;delete e.currentTarget.dataset.retryId;
    const file=Array.from(e.currentTarget.files||[])[0];e.currentTarget.value="";
    if(!file)return;
    if(taskId(file)!==id){toast("Select the exact same file (name, size and modified date) to retry.");return;}
    const old=getUploadTasks()[id];saveUploadTask(id,{status:"queued",message:"Retry queued"});
    enqueueFiles([file]);
  });
  $("refreshAssetsBtn").addEventListener("click",loadAssetLibrary);
  $("assetSearch").addEventListener("input",loadAssetLibrary);
  $("adminAssetList").addEventListener("click",async e=>{
    const copy=e.target.closest("[data-copy-asset]"),del=e.target.closest("[data-delete-asset]");
    try{
      if(copy){await navigator.clipboard.writeText(copy.dataset.copyAsset);toast("File link copied.");}
      const rename=e.target.closest("[data-rename-asset]"),move=e.target.closest("[data-move-asset]");
      if(rename)await manageAsset(rename.dataset.renameAsset,"rename");
      if(move)await manageAsset(move.dataset.moveAsset,"move");
      if(del)await deleteAsset(del.dataset.deleteAsset);
    }catch(error){toast(error.message||"Storage action failed.");}
  });
  renderUploadTasks();

  // Restore an existing signed-in session.
  if (ready) {
    if (!window.supabase) {
      msg(
        "loginMessage",
        "Supabase library did not load. Check the Supabase script in admin.html.",
        true
      );
      return;
    }

    db = window.supabase.createClient(
      cfg.SUPABASE_URL,
      cfg.SUPABASE_ANON_KEY
    );

    db.auth.getSession()
      .then(async ({ data, error }) => {
        if (error) throw error;

        if (!data.session) return;

        currentUser = data.session.user;

        const admin = await isAdmin(currentUser);

        if (admin) {
          showDashboard();
        } else {
          await db.auth.signOut();
          currentUser = null;
          msg(
            "loginMessage",
            "Your session was restored, but this account is not registered as an administrator.",
            true
          );
        }
      })
      .catch(err => {
        console.error("Session restoration error:", err);
        msg(
          "loginMessage",
          "SESSION / ADMIN CHECK ERROR: " + err.message,
          true
        );
      });
  } else {
    msg(
      "loginMessage",
      "Setup required: configure Supabase in assets/js/config.js, then follow SETUP.md.",
      true
    );
  }
})();
