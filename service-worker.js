const CACHE_NAME="erics-web-hub-shell-v64";
const SCOPE="/eric-searchable-site/";
const SHELL=[SCOPE,SCOPE+"index.html",SCOPE+"admin.html",SCOPE+"library.html",SCOPE+"media.html",SCOPE+"manifest.webmanifest",SCOPE+"favicon.svg",SCOPE+"assets/css/style.css?v=20261218-17",SCOPE+"assets/css/library.css?v=20261219-30",SCOPE+"assets/css/media.css?v=20261219-13",SCOPE+"assets/js/app.js",SCOPE+"assets/js/admin.js?v=20261219-16",SCOPE+"assets/js/library.js?v=20261219-37",SCOPE+"assets/js/media.js?v=20261219-30",SCOPE+"assets/js/config.js",SCOPE+"assets/css/display-settings.css?v=20261219-17",SCOPE+"assets/js/display-settings.js?v=20261219-5"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE_NAME).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE_NAME).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{
 const r=e.request,u=new URL(r.url);
 if(r.method!=="GET"||u.origin!==self.location.origin||!u.pathname.startsWith(SCOPE))return;
 if(["/rest/","/auth/","/storage/"].some(segment=>u.pathname.includes(segment)))return;
 if(r.mode==="navigate"){e.respondWith(fetch(r).then(res=>{if(res.ok)caches.open(CACHE_NAME).then(c=>c.put(r,res.clone()));return res;}).catch(()=>caches.match(r).then(c=>c||caches.match(SCOPE+"index.html"))));return;}
 e.respondWith(caches.match(r).then(cached=>cached||fetch(r).then(res=>{if(res.ok&&res.type==="basic")caches.open(CACHE_NAME).then(c=>c.put(r,res.clone()));return res;})));
});
