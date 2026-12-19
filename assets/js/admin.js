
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
  let savedProfilePhotoUrl = null;
  let contentPhase = 0;
  let profilePhase = 0;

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
    const loginPanel = $("loginPanel");
    const dashboard = $("dashboard");

    // Explicit display styles protect against browser/CSS rules overriding
    // the HTML hidden attribute on some mobile browsers.
    loginPanel.hidden = true;
    loginPanel.style.display = "none";
    loginPanel.setAttribute("aria-hidden", "true");

    dashboard.hidden = false;
    dashboard.style.display = "block";
    dashboard.removeAttribute("aria-hidden");

    msg("loginMessage", "");
    loadEntries();
    loadProfileEditor();
  }

  function reset() {
    $("contentForm").reset();
    setContentPhase(0);
    $("contentEditorPanel").hidden = true;
    $("dashboard").classList.remove("form-focus");
    delete $("dashboard").dataset.formMode;
    $("entryId").value = "";
    $("editorTitle").textContent = "Create new content";
    $("saveBtn").textContent = "Publish content →";
    $("published").checked = true;
    $("filePreview").hidden = true;
    $("filePreview").textContent = "";
    $("galleryPreview").hidden = true;
    $("galleryPreview").textContent = "";
    if ($("savedMediaPreview")) { $("savedMediaPreview").hidden = true; $("savedMediaPreview").style.display = "none"; $("savedMediaPreview").innerHTML = ""; }
  }

  function setContentPhase(index) {
    contentPhase = Math.max(0, Math.min(2, index));
    document.querySelectorAll("[data-content-phase]").forEach((el, i) => { el.hidden = i !== contentPhase; });
  }

  function setProfilePhase(index) {
    profilePhase = Math.max(0, Math.min(1, index));
    document.querySelectorAll("[data-profile-phase]").forEach((el, i) => { el.hidden = i !== profilePhase; });
  }

  function setBioParagraphs(value) {
    const host = $("bioParagraphEditor");
    if (!host) return;
    const parts = String(value || "").split(/\n\s*\n/).map(x => x.trim()).filter(Boolean);
    host.innerHTML = "";
    (parts.length ? parts : [""]).forEach(addBioParagraph);
  }

  function addBioParagraph(value = "") {
    const host = $("bioParagraphEditor");
    if (!host) return;
    const wrap = document.createElement("div");
    wrap.className = "bio-paragraph-item";
    const label = document.createElement("label");
    label.textContent = "Paragraph " + (host.children.length + 1);
    const area = document.createElement("textarea");
    area.rows = 4;
    area.maxLength = 2000;
    area.className = "bio-paragraph-input";
    area.placeholder = "Write one clear part of your introduction...";
    area.value = value;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "bio-remove-paragraph";
    remove.textContent = "Remove paragraph";
    remove.addEventListener("click", () => {
      if (host.children.length === 1) { area.value = ""; area.focus(); }
      else { wrap.remove(); renumberBioParagraphs(); }
    });
    wrap.append(label, area, remove);
    host.appendChild(wrap);
  }

  function renumberBioParagraphs() {
    document.querySelectorAll("#bioParagraphEditor .bio-paragraph-item").forEach((item, i) => {
      const label = item.querySelector("label");
      if (label) label.textContent = "Paragraph " + (i + 1);
    });
  }

  function getBioParagraphs() {
    return Array.from(document.querySelectorAll("#bioParagraphEditor .bio-paragraph-input"))
      .map(area => area.value.trim()).filter(Boolean).join("\n\n");
  }

  function openContentEditor() {
    $("dashboard").classList.add("form-focus");
    $("dashboard").dataset.formMode = "content";
    $("contentEditorPanel").hidden = false;
    $("profileEditorPanel").hidden = true;
    window.scrollTo({ top: $("contentEditorPanel").offsetTop - 12, behavior: "smooth" });
  }

  function openProfileEditor() {
    $("dashboard").classList.add("form-focus");
    $("dashboard").dataset.formMode = "profile";
    $("profileEditorPanel").hidden = false;
    $("contentEditorPanel").hidden = true;
    setProfilePhase(0);
    window.scrollTo({ top: $("profileEditorPanel").offsetTop - 12, behavior: "smooth" });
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

    savedProfilePhotoUrl = data.profile_photo_url || null;
    $("profileDisplayName").value = data.display_name || "";
    setBioParagraphs(data.bio || "");
    $("profileQualifications").value =
      (data.qualifications || []).join("\n");

    $("profilePhotoPreview").hidden = !data.profile_photo_url;
    $("profilePhotoPreview").innerHTML = data.profile_photo_url
      ? `<img src="${esc(data.profile_photo_url)}" alt="Current profile photo"><span>Current profile photo</span>`
      : "";
    $("removeProfilePhotoBtn").hidden = !data.profile_photo_url;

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
        bio: getBioParagraphs(),
        profile_photo_url: profilePhotoUrl,
        qualifications,
        qualification_docs: docs,
        updated_at: new Date().toISOString()
      };

      const { error } = await db
        .from("hub_profile")
        .upsert(record, { onConflict: "id" });

      if (error) throw error;

      savedProfilePhotoUrl = profilePhotoUrl;
      msg("profileMessage", "Profile and qualifications saved successfully.");

      $("profilePhotoPreview").hidden = !profilePhotoUrl;
      $("profilePhotoPreview").innerHTML = profilePhotoUrl
        ? `<img src="${esc(profilePhotoUrl)}" alt="Profile photo"><span>Saved profile photo</span>`
        : "";
      $("removeProfilePhotoBtn").hidden = !profilePhotoUrl;

      $("qualificationFilePreview").hidden = !docs.length;
      $("qualificationFilePreview").textContent =
        docs.map(d => d.name).join(" · ");

      $("profilePhotoFile").value = "";
      $("clearSelectedProfilePhotoBtn").hidden = true;
      $("qualificationFiles").value = "";

      toast("Profile updated.");
      $("profileEditorPanel").hidden = true;
      $("dashboard").classList.remove("form-focus");
      delete $("dashboard").dataset.formMode;
      setProfilePhase(0);
    } catch (err) {
      console.error("Profile save error:", err);
      msg("profileMessage", err.message || "Could not save profile.", true);
    } finally {
      btn.disabled = false;
    }
  }

  async function removeProfilePhoto() {
    const btn = $("removeProfilePhotoBtn");
    if (!confirm("Remove your current profile photo from the public profile?")) return;

    btn.disabled = true;
    msg("profileMessage", "Removing profile photo…");

    try {
      const { data: profile, error: readError } = await db
        .from("hub_profile")
        .select("profile_photo_url")
        .eq("id", 1)
        .maybeSingle();

      if (readError) throw readError;
      if (!profile?.profile_photo_url) {
        $("profilePhotoPreview").hidden = true;
        $("profilePhotoPreview").innerHTML = "";
        btn.hidden = true;
        msg("profileMessage", "There is no saved profile photo to remove.");
        return;
      }

      const object = getStorageObject(profile.profile_photo_url);
      if (object && object.bucket !== (cfg.STORAGE_BUCKET || "hub-media")) {
        throw new Error("The profile photo belongs to a different storage bucket. No changes were made.");
      }

      const { error: updateError } = await db
        .from("hub_profile")
        .update({ profile_photo_url: null, updated_at: new Date().toISOString() })
        .eq("id", 1);

      if (updateError) throw updateError;

      $("profilePhotoPreview").hidden = true;
      $("profilePhotoPreview").innerHTML = "";
      $("profilePhotoFile").value = "";
      btn.hidden = true;

      if (object) {
        const { error: storageError } = await db.storage
          .from(object.bucket)
          .remove([object.path]);

        if (storageError) {
          console.error("Profile photo storage deletion failed:", storageError);
          msg("profileMessage", "The photo was removed from your public profile, but its stored file could not be deleted: " + storageError.message, true);
          return;
        }
      }

      msg("profileMessage", "Profile photo removed successfully.");
      toast("Profile photo removed.");
    } catch (err) {
      console.error("Profile photo removal failed:", err);
      msg("profileMessage", err.message || "Could not remove profile photo.", true);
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
      const galleryFiles = Array.from($("gallery").files || []);

      const fileUrl = file
        ? await upload(file, "files")
        : old.file_url || null;

      const coverUrl = cover
        ? await upload(cover, "covers")
        : old.cover_url || null;

      const galleryUrls = [...(old.gallery_urls || [])];
      for (const image of galleryFiles) galleryUrls.push(await upload(image, "gallery"));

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
        demo_url: $("demoUrl").value.trim() || null,
        source_url: $("sourceUrl").value.trim() || null,
        download_url: $("downloadUrl").value.trim() || null,
        gallery_urls: galleryUrls,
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
    $("demoUrl").value = x.demo_url || "";
    $("sourceUrl").value = x.source_url || "";
    $("demoUrl").value = x.demo_url || "";
    $("sourceUrl").value = x.source_url || "";
    $("downloadUrl").value = x.download_url || "";
    $("published").checked = !!x.published;

    $("editorTitle").textContent = "Edit content";
    $("saveBtn").textContent = "Save changes →";

    $("filePreview").hidden = false;
    $("filePreview").textContent = [
      x.file_name ? "Attached: " + x.file_name : "No attached file"
    ].filter(Boolean).join(" · ");

    renderSavedMedia(x);
    setContentPhase(0);
    openContentEditor();
  }

  function renderSavedMedia(entry) {
    const wrap = $("savedMediaPreview");
    if (!wrap) return;
    const gallery = Array.isArray(entry.gallery_urls) ? entry.gallery_urls : [];
    const blocks = [];
    if (entry.cover_url) {
      blocks.push(`<div class="saved-media-item"><b>Cover image</b><div class="saved-media-actions"><button type="button" class="saved-media-open" data-media-url="${esc(entry.cover_url)}" data-media-type="image"><img src="${esc(entry.cover_url)}" alt="Saved cover image"><span>Tap to view full screen ↗</span></button><button type="button" class="saved-media-delete" data-delete-media="cover" data-media-url="${esc(entry.cover_url)}">Delete cover</button></div></div>`);
    }
    if (gallery.length) {
      blocks.push(`<div class="saved-media-group"><b>Gallery screenshots (${gallery.length})</b><div class="saved-media-grid">${gallery.map((url,i)=>`<div class="saved-media-entry"><button type="button" class="saved-media-open" data-media-url="${esc(url)}" data-media-type="image" aria-label="View screenshot ${i+1}"><img src="${esc(url)}" alt="Saved screenshot ${i+1}"><span>View ↗</span></button><button type="button" class="saved-media-delete" data-delete-media="gallery" data-media-url="${esc(url)}">Delete</button></div>`).join("")}</div></div>`);
    }
    if (entry.file_url) {
      const type = entry.file_type || "";
      const preview = type.startsWith("image/")
        ? `<img src="${esc(entry.file_url)}" alt="Attached media">`
        : type.startsWith("video/")
          ? `<video src="${esc(entry.file_url)}" controls playsinline></video>`
          : type.startsWith("audio/")
            ? `<audio src="${esc(entry.file_url)}" controls></audio>`
            : `<span>Attached file: ${esc(entry.file_name || "Open file")} ↗</span>`;
      blocks.push(`<div class="saved-media-item"><b>Attached media</b><div class="saved-media-open" ${type.startsWith("image/") ? `data-media-url="${esc(entry.file_url)}" data-media-type="image"` : ""}>${preview}</div></div>`);
    }
    wrap.innerHTML = blocks.length
      ? '<h3 class="saved-media-heading">Previously uploaded photos & screenshots</h3>' + blocks.join("")
      : "";
    wrap.hidden = !blocks.length;
    wrap.style.display = blocks.length ? "grid" : "none";
  }

  function openAdminMedia(url, type) {
    const dialog = $("adminMediaDialog");
    const content = $("adminMediaViewerContent");
    if (!dialog || !content || !url) return;
    content.innerHTML = type === "video"
      ? `<video src="${esc(url)}" controls autoplay playsinline></video>`
      : `<img src="${esc(url)}" alt="Full-size uploaded media">`;
    if (!dialog.open) dialog.showModal();
  }

  function getStorageObject(url) {
    try {
      const parsed = new URL(url);
      const marker = "/storage/v1/object/";
      const position = parsed.pathname.indexOf(marker);
      if (position < 0) return null;
      const remainder = parsed.pathname.slice(position + marker.length);
      const slash = remainder.indexOf("/");
      if (slash < 0) return null;
      const visibility = remainder.slice(0, slash);
      if (!["public", "sign", "authenticated"].includes(visibility)) return null;
      const bucketAndPath = remainder.slice(slash + 1);
      const nextSlash = bucketAndPath.indexOf("/");
      if (nextSlash < 0) return null;
      return {
        bucket: decodeURIComponent(bucketAndPath.slice(0, nextSlash)),
        path: decodeURIComponent(bucketAndPath.slice(nextSlash + 1))
      };
    } catch (_) { return null; }
  }

  async function deleteSavedImage(button) {
    const id = $("entryId").value;
    const entry = entries.find(item => item.id === id);
    const type = button.dataset.deleteMedia;
    const url = button.dataset.mediaUrl;
    if (!entry || !url || !["cover", "gallery"].includes(type)) return;
    const label = type === "cover" ? "cover photo" : "screenshot";
    if (!confirm("Permanently delete this " + label + "? This cannot be undone.")) return;
    button.disabled = true;
    try {
      const object = getStorageObject(url);
      if (object && object.bucket !== (cfg.STORAGE_BUCKET || "hub-media")) {
        throw new Error("This image belongs to a different storage bucket and was not changed.");
      }

      const patch = type === "cover"
        ? { cover_url: null, updated_at: new Date().toISOString() }
        : { gallery_urls: (entry.gallery_urls || []).filter(item => item !== url), updated_at: new Date().toISOString() };
      const { data, error } = await db.from("hub_entries").update(patch).eq("id", id).select("*").single();
      if (error) throw error;

      entries = entries.map(item => item.id === id ? data : item);
      renderSavedMedia(data);

      if (object) {
        const { error: storageError } = await db.storage
          .from(object.bucket)
          .remove([object.path]);
        if (storageError) {
          console.error("Storage object cleanup failed:", storageError);
          toast("Image removed from the homepage, but its stored file could not be deleted: " + storageError.message);
          return;
        }
      }
      toast(type === "cover" ? "Cover photo deleted." : "Screenshot deleted.");
    } catch (err) {
      console.error("Saved image deletion failed:", err);
      toast(err.message || "Could not delete this image.");
      button.disabled = false;
    }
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
      // Keep the sign-in panel visible when authentication or admin checks fail.
      $("loginPanel").hidden = false;
      $("loginPanel").style.display = "block";
      $("dashboard").hidden = true;
      $("dashboard").style.display = "none";
      msg("loginMessage", err.message || "Sign-in failed.", true);
    } finally {
      if (loginBtn) loginBtn.disabled = false;
    }
  });

  $("openProfileEditor").addEventListener("click", openProfileEditor);
  $("closeProfileEditor").addEventListener("click", () => { $("profileEditorPanel").hidden = true; $("dashboard").classList.remove("form-focus"); delete $("dashboard").dataset.formMode; setProfilePhase(0); });
  $("openContentEditor").addEventListener("click", () => { reset(); openContentEditor(); });
  $("contentForm").querySelectorAll("[data-content-next]").forEach(btn => btn.addEventListener("click", () => {
    if (contentPhase === 0) {
      const title = $("title"), summary = $("summary");
      if (!title.reportValidity()) return;
      if (!summary.reportValidity()) return;
    }
    setContentPhase(contentPhase + 1);
  }));
  $("contentForm").querySelectorAll("[data-content-back]").forEach(btn => btn.addEventListener("click", () => setContentPhase(contentPhase - 1)));
  $("addBioParagraph").addEventListener("click", () => addBioParagraph());
  $("profileForm").querySelector("[data-profile-next]").addEventListener("click", () => setProfilePhase(1));
  $("profileForm").querySelector("[data-profile-back]").addEventListener("click", () => setProfilePhase(0));
  $("contentForm").addEventListener("submit", save);
  $("profileForm").addEventListener("submit", saveProfile);
  $("removeProfilePhotoBtn").addEventListener("click", removeProfilePhoto);

  $("profilePhotoFile").addEventListener("change", () => {
    const f = $("profilePhotoFile").files[0];
    if (!f) return;

    const preview = $("profilePhotoPreview");
    preview.hidden = false;
    $("clearSelectedProfilePhotoBtn").hidden = false;

    const reader = new FileReader();
    reader.onload = () => {
      preview.innerHTML =
        `<img src="${reader.result}" alt="Selected profile photo"><span>New photo selected: ${esc(f.name)} — save profile to publish it.</span>`;
    };
    reader.readAsDataURL(f);
  });

  $("clearSelectedProfilePhotoBtn").addEventListener("click", () => {
    $("profilePhotoFile").value = "";
    $("clearSelectedProfilePhotoBtn").hidden = true;
    const preview = $("profilePhotoPreview");
    preview.hidden = !savedProfilePhotoUrl;
    preview.innerHTML = savedProfilePhotoUrl
      ? `<img src="${esc(savedProfilePhotoUrl)}" alt="Current profile photo"><span>Current profile photo</span>`
      : "";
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

  $("gallery").addEventListener("change", () => {
    const files = Array.from($("gallery").files || []);
    const preview = $("galleryPreview");
    preview.hidden = !files.length;
    preview.textContent = files.length ? `${files.length} screenshot(s) selected: ${files.map(f => f.name).join(" · ")}` : "";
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

  $("savedMediaPreview").addEventListener("click", e => {
    const deleteButton = e.target.closest("[data-delete-media]");
    if (deleteButton) { deleteSavedImage(deleteButton); return; }
    const target = e.target.closest("[data-media-url]");
    if (target) openAdminMedia(target.dataset.mediaUrl, target.dataset.mediaType || "image");
  });

  $("adminMediaClose").addEventListener("click", () => $("adminMediaDialog").close());
  $("adminMediaDialog").addEventListener("click", e => {
    if (e.target === $("adminMediaDialog")) $("adminMediaDialog").close();
  });
  $("adminMediaDialog").addEventListener("close", () => {
    $("adminMediaViewerContent").innerHTML = "";
  });

  $("entriesList").addEventListener("click", e => {
    const editBtn = e.target.closest("[data-edit]");
    const delBtn = e.target.closest("[data-delete]");

    if (editBtn) edit(editBtn.dataset.edit);
    if (delBtn) remove(delBtn.dataset.delete);
  });

  // Start with one unambiguous screen state before restoring any session.
  $("loginPanel").hidden = false;
  $("loginPanel").style.display = "block";
  $("dashboard").hidden = true;
  $("dashboard").style.display = "none";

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
      cfg.SUPABASE_ANON_KEY,
      { auth: { storageKey: "erics_web_hub_admin_auth", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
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
