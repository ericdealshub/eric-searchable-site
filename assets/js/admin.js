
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

  async function uploadWholeFolder() {
    const picker = $("folderInput");
    const files = Array.from(picker.files || []);

    if (!files.length) {
      toast("Select a folder first.");
      return;
    }

    if (!currentUser) {
      toast("Please sign in again.");
      return;
    }

    const total = files.length;
    const oversized = files.filter(f => f.size > 50 * 1024 * 1024);

    if (oversized.length) {
      msg(
        "folderProgressText",
        `${oversized.length} file(s) exceed 50 MB. Remove or compress them before uploading.`,
        true
      );
      $("folderProgress").hidden = false;
      return;
    }

    const firstPath = files[0].webkitRelativePath || files[0].name;
    const folderName = firstPath.split("/")[0] || "Uploaded folder";
    const publish = $("folderPublished").checked;

    const btn = $("uploadFolderBtn");
    const progress = $("folderProgress");
    const bar = $("folderProgressBar");
    const label = $("folderProgressText");

    btn.disabled = true;
    progress.hidden = false;
    bar.style.width = "0%";
    label.textContent = `Preparing ${total} files…`;

    let completed = 0;
    const failed = [];

    for (const file of files) {
      const relative = file.webkitRelativePath || file.name;
      const parts = relative.split("/");
      const insidePath =
        parts.length > 1 ? parts.slice(1).join("/") : file.name;

      const baseName = file.name.replace(/\.[^.]+$/, "") || file.name;
      const isMedia = /^(image|video|audio)\//i.test(file.type);
      const kind = isMedia ? "media" : "resource";

      try {
        const url = await upload(
          file,
          `folder-${slugify(folderName)}`,
          insidePath
        );

        const record = {
          kind,
          title: baseName.slice(0, 120),
          slug: `${slugify(folderName)}-${slugify(relative)}-${uniqueId().slice(0, 8)}`.slice(0, 180),
          summary: `File shared from the folder “${folderName}”.`,
          category: folderName.slice(0, 60),
          body: `Uploaded as part of folder: ${relative}`,
          tags: ["folder-upload", folderName, ...parts.slice(1, -1)].filter(Boolean),
          file_url: url,
          file_name: file.name,
          file_type: file.type || "application/octet-stream",
          file_size: file.size,
          cover_url: file.type.startsWith("image/") ? url : null,
          external_url: null,
          published: publish,
          updated_at: new Date().toISOString()
        };

        const { error } = await db
          .from("hub_entries")
          .insert(record);

        if (error) throw error;
      } catch (err) {
        console.error("Folder upload failed:", relative, err);
        failed.push(`${relative}: ${err.message || "upload failed"}`);
      }

      completed++;

      const percent = Math.round(completed / total * 100);
      bar.style.width = percent + "%";

      label.textContent =
        `Uploaded ${completed} of ${total} files (${percent}%).` +
        (failed.length ? ` ${failed.length} failed.` : "");
    }

    btn.disabled = false;
    await loadEntries();

    if (failed.length) {
      const report =
        failed.slice(0, 5).join(" | ") +
        (failed.length > 5 ? ` | and ${failed.length - 5} more` : "");

      msg(
        "folderProgressText",
        `Finished with ${failed.length} error(s). ${report}`,
        true
      );
    } else {
      msg(
        "folderProgressText",
        `Complete! ${completed} files uploaded ${publish ? "and published" : "as drafts"} from “${folderName}”.`
      );

      toast("Folder upload complete.");
    }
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
