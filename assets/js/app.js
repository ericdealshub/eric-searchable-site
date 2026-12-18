
(() => {
  const $ = id => document.getElementById(id);
  const config = window.HUB_CONFIG || {};

  let client = null;
  let entries = [];
  let activeFilter = "all";

  const escapeHTML = (value = "") =>
    String(value).replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));

  const dateText = value =>
    value
      ? new Date(value).toLocaleDateString(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric"
        })
      : "";

  const fileIcon = type =>
    type?.startsWith("image/") ? "▧" :
    type?.startsWith("video/") ? "▶" :
    type?.startsWith("audio/") ? "♫" : "↓";

  const toast = message => {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 3000);
  };

  const card = item => {
    const cover = item.cover_url ||
      (item.file_type?.startsWith("image/") ? item.file_url : "");
    const image = cover
      ? `<img src="${escapeHTML(cover)}" alt="${escapeHTML(item.title)} cover photo" loading="lazy" data-card-fullscreen="${escapeHTML(cover)}">`
      : `<div class="card-placeholder">${fileIcon(item.file_type || "")}</div>`;
    const actions = [
      item.demo_url ? `<a class="showcase-action primary" href="${escapeHTML(item.demo_url)}" target="_blank" rel="noopener">Live demo ↗</a>` : "",
      item.source_url ? `<a class="showcase-action" href="${escapeHTML(item.source_url)}" target="_blank" rel="noopener">Source code ↗</a>` : "",
      item.download_url ? `<a class="showcase-action" href="${escapeHTML(item.download_url)}" target="_blank" rel="noopener">Download ↗</a>` : ""
    ].filter(Boolean).join("");
    return `
      <article class="content-card">
        <button class="card-open" data-open="${escapeHTML(item.id)}">
          ${image}
          <div class="card-content">
            <div class="card-meta"><span>${escapeHTML(item.category || item.kind)}</span><time>${dateText(item.created_at)}</time></div>
            <h3>${escapeHTML(item.title)}</h3>
            <p>${escapeHTML(item.summary || "")}</p>
            <span class="card-more">View details ↗</span>
          </div>
        </button>
        ${actions ? `<div class="showcase-actions">${actions}</div>` : ""}
      </article>`;
  };

  const resourceRow = item => `
    <article class="resource-row">
      <span class="resource-icon">${fileIcon(item.file_type)}</span>
      <div class="resource-info">
        <b>${escapeHTML(item.title)}</b>
        <small>${escapeHTML(item.summary || "")}</small>
      </div>
      <a class="download-link"
         href="${escapeHTML(item.download_url || item.file_url || item.external_url || "#")}"
         target="_blank" rel="noopener">
        ${item.download_url || item.file_url ? "Download / open ↓" : "View ↗"}
      </a>
    </article>`;

  function render() {
    const projects = entries.filter(x => x.kind === "project");
    const articles = entries.filter(x => x.kind === "article");
    const templates = entries.filter(x => x.kind === "template");
    const resources = entries.filter(x => x.kind === "resource");

    $("projectGrid").innerHTML = projects.length
      ? projects.slice(0, 3).map(card).join("")
      : '<div class="empty-state">No projects published yet.</div>';

    $("articleGrid").innerHTML = articles.length
      ? articles.slice(0, 3).map(card).join("")
      : '<div class="empty-state">No articles published yet.</div>';

    $("templateGrid").innerHTML = templates.length
      ? templates.slice(0, 6).map(card).join("")
      : '<div class="empty-state">No templates published yet.</div>';

    $("resourceList").innerHTML = resources.length
      ? resources.slice(0, 8).map(resourceRow).join("")
      : '<div class="empty-state">No resources published yet.</div>';

    const q = ($("searchInput")?.value || "").toLowerCase();

    const filtered = entries.filter(x =>
      (activeFilter === "all" || x.kind === activeFilter) &&
      [
        x.title, x.summary, x.body, x.category,
        (x.tags || []).join(" ")
      ].join(" ").toLowerCase().includes(q)
    );

    $("allGrid").innerHTML = filtered.length
      ? filtered.map(card).join("")
      : '<div class="empty-state">Nothing matched your search.</div>';
  }

  // LOAD PROFILE INDEPENDENTLY OF THE CONTENT LIBRARY
  async function loadProfile() {
    const photo = $("profilePhoto");
    const name = $("profileName");
    const bio = $("profileBio");
    const list = $("qualificationList");

    if (!client) return;

    try {
      const { data, error } = await client
        .from("hub_profile")
        .select("*")
        .eq("id", 1)
        .maybeSingle();

      if (error) throw error;

      if (!data) {
        console.warn("No profile record with id 1 was found.");
        return;
      }

      if (data.display_name && name) {
        name.textContent = data.display_name;
      }

      if (bio) {
        bio.replaceChildren();
        const parts = String(data.bio || "").split(/\n\s*\n/).map(part => part.trim()).filter(Boolean);
        parts.forEach(part => {
          const paragraph = document.createElement("p");
          paragraph.textContent = part;
          bio.appendChild(paragraph);
        });
      }

      if (data.profile_photo_url && photo) {
        photo.src = data.profile_photo_url;

        photo.onerror = () => {
          console.error("Profile photo could not be loaded. Check Storage access.");
          photo.src = "assets/images/profile-placeholder.svg";
        };
      }

      const qualifications = Array.isArray(data.qualifications)
        ? data.qualifications
        : [];

      const docs = Array.isArray(data.qualification_docs)
        ? data.qualification_docs
        : [];

      const items = qualifications
        .map(q => `<li>${escapeHTML(q)}</li>`)
        .join("");

      const links = docs
        .filter(d => d && d.url)
        .map(d => `
          <li>
            <a href="${escapeHTML(d.url)}"
               target="_blank" rel="noopener">
              ${escapeHTML(d.name || "View certificate")} ↗
            </a>
          </li>`)
        .join("");

      if (list) {
        list.innerHTML = (items || links)
          ? `<ul>${items}${links}</ul>`
          : '<p class="qualification-placeholder">My qualifications and certificates will be added here.</p>';
      }

      console.log("Public profile loaded successfully.");

    } catch (err) {
      console.error("PROFILE LOADING ERROR:", err);
      toast("Profile could not load. Check the database permissions.");
    }
  }

  // PROFILE PHOTO FULL-SCREEN VIEWER
  function setupProfilePhotoViewer() {
    const openButton = $("profilePhotoOpen");
    const photo = $("profilePhoto");
    const dialog = $("profilePhotoDialog");
    const largePhoto = $("profilePhotoLarge");
    const closeButton = $("profilePhotoClose");

    if (!openButton || !photo || !dialog || !largePhoto || !closeButton) {
      console.warn("Profile photo viewer elements are missing.");
      return;
    }

    openButton.addEventListener("click", () => {
      const imageURL = photo.currentSrc || photo.src;

      if (!imageURL) return;

      largePhoto.src = imageURL;
      largePhoto.alt = photo.alt || "Eric Kakooza - profile photo";

      if (!dialog.open) {
        dialog.showModal();
      }
    });

    closeButton.addEventListener("click", () => {
      dialog.close();
    });

    // Close when the visitor taps the dark area outside the photo.
    dialog.addEventListener("click", event => {
      if (event.target === dialog) {
        dialog.close();
      }
    });

    // The browser also closes the dialog with Escape / Android back.
    dialog.addEventListener("close", () => {
      largePhoto.removeAttribute("src");
    });
  }

  function openMediaViewer(url, alt = "Project image") {
    const dialog = $("mediaViewerDialog");
    const image = $("mediaViewerImage");
    if (!dialog || !image || !url) return;
    image.src = url;
    image.alt = alt;
    if (!dialog.open) dialog.showModal();
  }

  function setupMediaViewer() {
    const dialog = $("mediaViewerDialog");
    const image = $("mediaViewerImage");
    const close = $("mediaViewerClose");
    if (!dialog || !image || !close) return;

    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => image.removeAttribute("src"));

    $("dialogBody").addEventListener("click", event => {
      const media = event.target.closest("[data-fullscreen-image]");
      if (media) {
        event.preventDefault();
        openMediaViewer(media.dataset.fullscreenImage, media.alt || "Project image");
      }
    });
  }

  function openEntry(id) {
    const item = entries.find(x => x.id === id);
    if (!item) return;

    const body = escapeHTML(item.body || "").replace(/\n/g, "<br>");

    const attachment = item.file_url
      ? item.file_type?.startsWith("image/")
        ? `<img class="dialog-image fullscreen-media-trigger" data-fullscreen-image="${escapeHTML(item.file_url)}" src="${escapeHTML(item.file_url)}" alt="Attached project image" tabindex="0" role="button" aria-label="Open image full screen">`
        : item.file_type?.startsWith("video/")
          ? `<video class="dialog-media" src="${escapeHTML(item.file_url)}" controls></video>`
          : item.file_type?.startsWith("audio/")
            ? `<audio class="dialog-audio" src="${escapeHTML(item.file_url)}" controls></audio>`
            : `<a class="btn btn-primary" href="${escapeHTML(item.file_url)}" target="_blank" rel="noopener">Download ${escapeHTML(item.file_name || "file")} ↓</a>`
      : "";

    $("dialogBody").innerHTML = `
      <p class="eyebrow">${escapeHTML(item.category || item.kind)} · ${dateText(item.created_at)}</p>
      <h2>${escapeHTML(item.title)}</h2>
      <p class="dialog-summary">${escapeHTML(item.summary || "")}</p>
      ${item.cover_url
        ? `<img class="dialog-image fullscreen-media-trigger" data-fullscreen-image="${escapeHTML(item.cover_url)}" src="${escapeHTML(item.cover_url)}" alt="Project cover image" tabindex="0" role="button" aria-label="Open cover image full screen">`
        : ""}
      ${attachment}
      ${(item.gallery_urls || []).length ? `<div class="showcase-gallery">${item.gallery_urls.map((url,i) => `<img class="fullscreen-media-trigger" data-fullscreen-image="${escapeHTML(url)}" src="${escapeHTML(url)}" alt="${escapeHTML(item.title)} screenshot ${i+1}" loading="lazy" tabindex="0" role="button" aria-label="Open screenshot ${i+1} full screen">`).join("")}</div>` : ""}
      <div class="dialog-text">${body}</div>
      <div class="showcase-actions dialog-actions">${[item.demo_url ? `<a class="showcase-action primary" href="${escapeHTML(item.demo_url)}" target="_blank" rel="noopener">Open live project ↗</a>` : "", item.source_url ? `<a class="showcase-action" href="${escapeHTML(item.source_url)}" target="_blank" rel="noopener">View source code ↗</a>` : "", item.download_url ? `<a class="showcase-action" href="${escapeHTML(item.download_url)}" target="_blank" rel="noopener">Download template / file ↗</a>` : ""].filter(Boolean).join("")}</div>
      ${item.external_url
        ? `<p><a class="text-link" href="${escapeHTML(item.external_url)}" target="_blank" rel="noopener">Visit related link ↗</a></p>`
        : ""}`;

    $("contentDialog").showModal();
  }

  document.addEventListener("click", e => {
    const cardImage = e.target.closest("[data-card-fullscreen]");
    if (cardImage) {
      e.preventDefault();
      openMediaViewer(cardImage.dataset.cardFullscreen, cardImage.alt || "Project cover photo");
      return;
    }

    const open = e.target.closest("[data-open]");

    if (open) {
      openEntry(open.dataset.open);
      return;
    }

    const filter = e.target.closest("[data-filter]");

    if (filter) {
      activeFilter = filter.dataset.filter;

      document.querySelectorAll(".chip").forEach(x =>
        x.classList.toggle("active", x === filter)
      );

      render();
    }

    const jump = e.target.closest("[data-filter-link]");

    if (jump) {
      activeFilter = jump.dataset.filterLink;

      document.querySelectorAll(".chip").forEach(x =>
        x.classList.toggle("active", x.dataset.filter === activeFilter)
      );

      setTimeout(render, 0);
    }
  });

  $("searchInput").addEventListener("input", render);

  $("dialogClose").addEventListener("click", () =>
    $("contentDialog").close()
  );

  $("contentDialog").addEventListener("click", e => {
    if (e.target === $("contentDialog")) {
      $("contentDialog").close();
    }
  });

  $("menuToggle").addEventListener("click", () =>
    $("mainNav").classList.toggle("nav-open")
  );

  $("mainNav").addEventListener("click", e => {
    if (e.target.tagName === "A") {
      $("mainNav").classList.remove("nav-open");
    }
  });

  $("year").textContent = new Date().getFullYear();

  // Activate the new photo viewer.
  setupProfilePhotoViewer();

  async function load() {
    if (
      !config.SUPABASE_URL ||
      config.SUPABASE_URL.includes("YOUR_") ||
      !config.SUPABASE_ANON_KEY
    ) {
      console.error("Supabase configuration is missing.");
      return;
    }

    try {
      client = window.supabase.createClient(
        config.SUPABASE_URL,
        config.SUPABASE_ANON_KEY
      );
    } catch (err) {
      console.error("Supabase initialization failed:", err);
      return;
    }

    // Always attempt to load the profile, even if content loading fails.
    await loadProfile();

    try {
      const { data, error } = await client
        .from("hub_entries")
        .select("*")
        .eq("published", true)
        .order("created_at", { ascending: false });

      if (error) throw error;
      entries = (data || []).filter(item => item.kind !== "media");
    } catch (err) {
      console.error("CONTENT LIBRARY ERROR:", err);
      toast("Content library could not load.");
    }

    render();
  }

  setupMediaViewer();
  render();
  load();
})();

