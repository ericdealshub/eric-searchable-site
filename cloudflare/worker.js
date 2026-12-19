// Upload deployment fix
const DEFAULT_QUOTA=10*1000**3,DEFAULT_PART=32*1024**2,MAX_OBJECT_BYTES=5*1024**4;
const cors=origin=>({"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Authorization,Content-Type,X-Upload-Key,X-Upload-Id,X-Part-Number,X-File-Name,X-Relative-Path,X-File-Size","Access-Control-Max-Age":"86400","Vary":"Origin"});
const json=(data,status,origin)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8",...cors(origin)}});
const enc=s=>new TextEncoder().encode(s);
const b64=a=>btoa(String.fromCharCode(...new Uint8Array(a))).split("+").join("-").split("/").join("_").replace(/=+$/,"");
async function sign(value,secret){const k=await crypto.subtle.importKey("raw",enc(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return b64(await crypto.subtle.sign("HMAC",k,enc(value)));}
async function validToken(token,secret){try{const pair=token.split(".");if(pair.length!==2||!secret||await sign(pair[0],secret)!==pair[1])return null;let raw=pair[0].split("-").join("+").split("_").join("/");while(raw.length%4)raw+="=";const data=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw),c=>c.charCodeAt(0))));return data.exp>=Math.floor(Date.now()/1000)?data:null;}catch{return null;}}

function fromB64url(s){let v=s.split("-").join("+").split("_").join("/");while(v.length%4)v+="=";return Uint8Array.from(atob(v),c=>c.charCodeAt(0));}
async function sealCredentials(value,secret){if(!secret)throw Error("DOWNLOAD_SECRET is not configured.");const raw=await crypto.subtle.digest("SHA-256",enc("Eric Media Corner token encryption v1:"+secret)),key=await crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt"]),iv=crypto.getRandomValues(new Uint8Array(12)),cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,enc(JSON.stringify(value)));return "v1."+b64(iv)+"."+b64(cipher);}
async function verifyOAuthState(state,secret){try{const p=state.split(".");if(p.length!==2||!secret||await sign(p[0],secret)!==p[1])return null;const d=JSON.parse(new TextDecoder().decode(fromB64url(p[0])));return d.exp>Date.now()/1000?d:null;}catch{return null;}}

async function openCredentials(value,secret){
 if(!secret||!value||!value.startsWith("v1."))throw Error("Google connection credentials are unavailable. Reconnect the account.");
 const p=value.split("."),raw=await crypto.subtle.digest("SHA-256",enc("Eric Media Corner token encryption v1:"+secret)),key=await crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["decrypt"]);
 const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:fromB64url(p[1])},key,fromB64url(p[2]));
 return JSON.parse(new TextDecoder().decode(plain));
}
const sbHeaders=env=>({apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"application/json"});
async function getGoogleConnection(env,uid,id){
 const base=env.SUPABASE_URL.replace(/\/$/,""),url=base+"/rest/v1/hub_storage_connections?select=*&user_id=eq."+encodeURIComponent(uid)+"&provider=eq.google_drive"+(id?"&id=eq."+encodeURIComponent(id):"")+"&status=eq.connected";
 const r=await fetch(url,{headers:sbHeaders(env)});if(!r.ok)throw Error("Could not load Google Drive connection.");const rows=await r.json();return id?(rows[0]||null):rows;
}
async function backblazeAuthorize(env){
 if(!env.B2_KEY_ID||!env.B2_APPLICATION_KEY||!env.B2_BUCKET_NAME)throw Error("Backblaze B2 is not configured in Cloudflare Worker secrets and variables yet.");
 const auth=await fetch("https://api.backblazeb2.com/b2api/v2/b2_authorize_account",{headers:{Authorization:"Basic "+btoa(env.B2_KEY_ID+":"+env.B2_APPLICATION_KEY)}});
 const data=await auth.json().catch(()=>({}));
 if(!auth.ok||!data.authorizationToken)throw Error(data.message||"Backblaze rejected the application key. Check the Key ID and Application Key.");
 let bucket;
 if(data.allowed?.bucketId){
  if(data.allowed.bucketName&&data.allowed.bucketName!==env.B2_BUCKET_NAME)throw Error("The Backblaze application key is restricted to a different bucket.");
  bucket={bucketId:data.allowed.bucketId,bucketName:data.allowed.bucketName||env.B2_BUCKET_NAME};
 }else{
  const listed=await fetch(data.apiUrl+"/b2api/v2/b2_list_buckets",{method:"POST",headers:{Authorization:data.authorizationToken,"Content-Type":"application/json"},body:JSON.stringify({accountId:data.accountId,bucketName:env.B2_BUCKET_NAME})});
  const buckets=await listed.json().catch(()=>({}));
  if(!listed.ok||!buckets.buckets?.length)throw Error(buckets.message||"The configured Backblaze bucket was not found or this key cannot access it.");
  bucket=buckets.buckets[0];
 }
 return {...data,bucket};
}
async function getBackblazeConnection(env,uid,id){
 const base=env.SUPABASE_URL.replace(/\/$/,""),url=base+"/rest/v1/hub_storage_connections?select=*&user_id=eq."+encodeURIComponent(uid)+"&provider=eq.backblaze_b2"+(id?"&id=eq."+encodeURIComponent(id):"")+"&status=eq.connected";
 const r=await fetch(url,{headers:sbHeaders(env)});if(!r.ok)throw Error("Could not load Backblaze B2 connection.");const rows=await r.json();return id?(rows[0]||null):rows;
}
async function backblazeFileRow(env,uid,rowId){
 const base=env.SUPABASE_URL.replace(/\/$/,""),r=await fetch(base+"/rest/v1/hub_private_files?select=*&user_id=eq."+encodeURIComponent(uid)+"&storage_provider=eq.backblaze_b2&id=eq."+encodeURIComponent(rowId),{headers:sbHeaders(env)});
 if(!r.ok)throw Error("Could not verify this Backblaze B2 library entry.");const rows=await r.json();if(!rows[0])throw Error("This Backblaze B2 entry is no longer in your library. Sync Backblaze again.");return rows[0];
}
async function syncBackblazeBucket(env,uid,connection,auth){
 const all=[];let startFileName;
 do{
  const body={bucketId:auth.bucket.bucketId,maxFileCount:1000};if(startFileName)body.startFileName=startFileName;
  const r=await fetch(auth.apiUrl+"/b2api/v2/b2_list_file_names",{method:"POST",headers:{Authorization:auth.authorizationToken,"Content-Type":"application/json"},body:JSON.stringify(body)});
  const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.message||"Backblaze file listing failed ("+r.status+").");
  all.push(...(d.files||[]));startFileName=d.nextFileName||undefined;
  if(all.length>50000)throw Error("This Backblaze bucket contains more than 50,000 files; narrow the sync before retrying.");
 }while(startFileName);
 const rows=all.filter(x=>x.action!=="hide"&&!String(x.fileName||"").endsWith("/")).map(x=>{
  const bits=String(x.fileName||"").split("/").filter(Boolean),name=bits.pop()||"Untitled",path=["Backblaze B2",env.B2_BUCKET_NAME,bits.join("/")].filter(Boolean).join("/");
  return {user_id:uid,name,folder_path:path,object_key:null,mime_type:x.contentType||"application/octet-stream",size_bytes:Number(x.contentLength)||0,last_modified:x.uploadTimestamp?Number(x.uploadTimestamp):null,storage_provider:"backblaze_b2",external_file_id:x.fileId,external_url:null,provider_connection_id:connection.id,provider_metadata:{bucketName:env.B2_BUCKET_NAME,fileName:x.fileName||"",accountId:auth.accountId},is_published:false};
 });
 const base=env.SUPABASE_URL.replace(/\/$/,"");
 for(let i=0;i<rows.length;i+=250){
  const r=await fetch(base+"/rest/v1/hub_private_files?on_conflict=user_id,storage_provider,provider_connection_id,external_file_id",{method:"POST",headers:{...sbHeaders(env),Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(rows.slice(i,i+250))});
  if(!r.ok)throw Error("Could not save Backblaze file index: "+(await r.text()).slice(0,240));
 }
 await fetch(base+"/rest/v1/hub_storage_connections?id=eq."+encodeURIComponent(connection.id),{method:"PATCH",headers:{...sbHeaders(env),Prefer:"return=minimal"},body:JSON.stringify({last_synced_at:new Date().toISOString(),status:"connected",last_error:null,updated_at:new Date().toISOString()})});
 return {bucket:env.B2_BUCKET_NAME,files:rows.length};
}
async function googleAccess(env,connection){
 let c=await openCredentials(connection.encrypted_credentials,env.DOWNLOAD_SECRET);
 if(!c.access_token||Number(c.expires_at||0)<Date.now()+60000){
  if(!c.refresh_token)throw Error("Google session expired. Reconnect "+(connection.account_email||"this account")+".");
  const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,refresh_token:c.refresh_token,grant_type:"refresh_token"})}),t=await r.json();
  if(!r.ok||!t.access_token)throw Error("Google could not refresh "+(connection.account_email||"an account")+"; reconnect it.");
  c={...c,access_token:t.access_token,expires_at:Date.now()+Number(t.expires_in||3600)*1000,token_type:t.token_type||"Bearer"};
  const encrypted=await sealCredentials(c,env.DOWNLOAD_SECRET),base=env.SUPABASE_URL.replace(/\/$/,"");
  await fetch(base+"/rest/v1/hub_storage_connections?id=eq."+encodeURIComponent(connection.id),{method:"PATCH",headers:{...sbHeaders(env),Prefer:"return=minimal"},body:JSON.stringify({encrypted_credentials:encrypted,updated_at:new Date().toISOString(),status:"connected",last_error:null})});
 }
 return c.access_token;
}
async function driveJson(url,token){const r=await fetch(url,{headers:{Authorization:"Bearer "+token}});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error?.message||"Google Drive request failed ("+r.status+").");return d;}
async function syncGoogleAccount(env,uid,connection){
 const token=await googleAccess(env,connection),all=[];let pageToken="";
 do{
  const params=new URLSearchParams({q:"trashed = false",pageSize:"1000",orderBy:"folder,name",fields:"nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,webViewLink)",includeItemsFromAllDrives:"true",supportsAllDrives:"true"});
  if(pageToken)params.set("pageToken",pageToken);
  const d=await driveJson("https://www.googleapis.com/drive/v3/files?"+params.toString(),token);all.push(...(d.files||[]));pageToken=d.nextPageToken||"";
  if(all.length>50000)throw Error("This Drive contains more than 50,000 items; narrow the sync before retrying.");
 }while(pageToken);
 const folders=new Map(all.filter(x=>x.mimeType==="application/vnd.google-apps.folder").map(x=>[x.id,x]));
 const pathCache=new Map();
 function folderPath(id,seen=new Set()){
  if(!id||seen.has(id))return "";if(pathCache.has(id))return pathCache.get(id);
  seen.add(id);const item=folders.get(id);if(!item)return "";
  const parent=(item.parents||[]).find(x=>folders.has(x));const path=[folderPath(parent,seen),item.name||"Folder"].filter(Boolean).join("/");pathCache.set(id,path);return path;
 }
 const prefix="Google Drive/"+(connection.account_email||connection.display_name||"Google account");
 const rows=all.filter(x=>x.mimeType!=="application/vnd.google-apps.folder").map(x=>{
  const parents=(x.parents||[]),parent=parents.find(p=>folders.has(p)),path=[prefix,folderPath(parent)].filter(Boolean).join("/");
  return {user_id:uid,name:x.name||"Untitled",folder_path:path,object_key:null,mime_type:x.mimeType||"application/octet-stream",size_bytes:Number(x.size)||0,last_modified:x.modifiedTime?Date.parse(x.modifiedTime):null,storage_provider:"google_drive",external_file_id:x.id,external_url:null,provider_connection_id:connection.id,provider_metadata:{parents,webViewLink:x.webViewLink||null,native:String(x.mimeType||"").startsWith("application/vnd.google-apps."),account_email:connection.account_email||null},is_published:false};
 });
 const base=env.SUPABASE_URL.replace(/\/$/,"");
 for(let i=0;i<rows.length;i+=250){
  const batch=rows.slice(i,i+250),r=await fetch(base+"/rest/v1/hub_private_files?on_conflict=user_id,storage_provider,provider_connection_id,external_file_id",{method:"POST",headers:{...sbHeaders(env),Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(batch)});
  if(!r.ok){const e=await r.text();throw Error("Could not save Google Drive index: "+e.slice(0,240));}
 }
 await fetch(base+"/rest/v1/hub_storage_connections?id=eq."+encodeURIComponent(connection.id),{method:"PATCH",headers:{...sbHeaders(env),Prefer:"return=minimal"},body:JSON.stringify({last_synced_at:new Date().toISOString(),status:"connected",last_error:null,updated_at:new Date().toISOString()})});
 return {account:connection.account_email||connection.display_name||"Google Drive",files:rows.length};
}
async function googleFileRow(env,uid,rowId){
 const base=env.SUPABASE_URL.replace(/\/$/,""),r=await fetch(base+"/rest/v1/hub_private_files?select=*&user_id=eq."+encodeURIComponent(uid)+"&storage_provider=eq.google_drive&id=eq."+encodeURIComponent(rowId),{headers:sbHeaders(env)});
 if(!r.ok)throw Error("Could not verify this Google Drive library entry.");const rows=await r.json();if(!rows[0])throw Error("This Google Drive entry is no longer in your library. Sync Google Drive again.");return rows[0];
}

function htmlRedirect(ok,message){const target="https://ericdealshub.github.io/eric-searchable-site/media.html?google_connection="+(ok?"success":"error");return Response.redirect(target,302);}
const safeKey=(key,uid)=>typeof key==="string"&&key.startsWith(uid+"/")&&!key.includes("..");
async function requireAdmin(request,env){const h=request.headers.get("Authorization")||"";if(!h.startsWith("Bearer "))throw Error("Media Corner did not send a sign-in token. Reload and sign in again.");const jwt=h.slice(7),base=env.SUPABASE_URL.endsWith("/")?env.SUPABASE_URL.slice(0,-1):env.SUPABASE_URL;if(!env.SUPABASE_ANON_KEY)throw Error("Cloudflare Worker is missing its Supabase API key configuration.");const u=await fetch(base+"/auth/v1/user",{headers:{apikey:env.SUPABASE_ANON_KEY,Authorization:"Bearer "+jwt}});if(!u.ok){const raw=await u.text().catch(()=>"");let detail={};try{detail=JSON.parse(raw);}catch{}const reason=detail.msg||detail.message||detail.error_description||detail.error||raw.slice(0,180);throw Error("Supabase rejected the Media Corner token (HTTP "+u.status+")"+(reason?": "+String(reason).slice(0,180):".")+" Check that the Worker Supabase URL and API key belong to the same project as Media Corner.");}const user=await u.json();const a=await fetch(base+"/rest/v1/hub_admins?select=user_id&user_id=eq."+encodeURIComponent(user.id),{headers:{apikey:env.SUPABASE_ANON_KEY,Authorization:"Bearer "+jwt}});if(!a.ok||!(await a.json()).length)throw Error("Access denied: administrator verification failed.");return user;}
async function usage(bucket,uid){let cursor,total=0;do{const page=await bucket.list({prefix:uid+"/",limit:1000,cursor});for(const o of page.objects)total+=o.size||0;cursor=page.truncated?page.cursor:undefined;}while(cursor);return total;}
export default {async fetch(request,env){
 const allowed=env.SITE_ORIGIN||"https://ericdealshub.github.io",url=new URL(request.url),origin=request.headers.get("Origin")||"";
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors(allowed)});
 // Public delivery is restricted to files explicitly marked as published in Supabase.
 if(url.pathname.startsWith("/public/")&&request.method==="GET"){
  const id=url.pathname.slice("/public/".length);
  if(!/^[0-9a-f-]{36}$/i.test(id))return new Response("File not found.",{status:404});
  const base=env.SUPABASE_URL.endsWith("/")?env.SUPABASE_URL.slice(0,-1):env.SUPABASE_URL;
  const lookup=await fetch(base+"/rest/v1/hub_private_files?select=user_id,object_key,mime_type,name&id=eq."+encodeURIComponent(id)+"&is_published=eq.true",{headers:{apikey:env.SUPABASE_ANON_KEY}});
  if(!lookup.ok)return new Response("Published file unavailable.",{status:502});
  const rows=await lookup.json(),file=rows[0];
  if(!file||!safeKey(file.object_key,file.user_id))return new Response("File not found.",{status:404});
  const full=await env.MEDIA_BUCKET.head(file.object_key);
  if(!full)return new Response("File not found.",{status:404});
  let range=null,status=200;const rh=request.headers.get("Range");
  if(rh){
   if(!rh.startsWith("bytes="))return new Response("Invalid range.",{status:416,headers:{"Content-Range":"bytes */"+full.size}});
   const p=rh.slice(6).split("-");if(p.length!==2)return new Response("Invalid range.",{status:416});
   let start=p[0]===""?null:Number(p[0]),end=p[1]===""?null:Number(p[1]);
   if(start===null){const suffix=end||0;if(suffix<=0)return new Response("Invalid range.",{status:416});start=Math.max(0,full.size-suffix);end=full.size-1;}
   else if(end===null||end>=full.size)end=full.size-1;
   if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||start>=full.size||end<start)return new Response("Range not satisfiable.",{status:416,headers:{"Content-Range":"bytes */"+full.size}});
   range={offset:start,length:end-start+1};status=206;
  }
  const object=await env.MEDIA_BUCKET.get(file.object_key,range?{range}:{});
  if(!object)return new Response("File not found.",{status:404});
  const h=new Headers({"Access-Control-Allow-Origin":"*","Access-Control-Expose-Headers":"Content-Length,Content-Range,Accept-Ranges","Cache-Control":"public, max-age=300"});
  object.writeHttpMetadata(h);h.set("ETag",object.httpEtag);h.set("Content-Length",String(range?range.length:object.size));h.set("Accept-Ranges","bytes");
  h.set("Content-Disposition",url.searchParams.get("download")==="1"?"attachment":"inline");
  if(range)h.set("Content-Range","bytes "+range.offset+"-"+(range.offset+range.length-1)+"/"+full.size);
  return new Response(object.body,{status,headers:h});
 }

 // Google OAuth callback: exchange code server-side and store encrypted tokens only.
 if(url.pathname==="/oauth/google/callback"&&request.method==="GET"){
  const state=await verifyOAuthState(url.searchParams.get("state")||"",env.OAUTH_STATE_SECRET||env.DOWNLOAD_SECRET);
  if(!state||state.provider!=="google_drive")return htmlRedirect(false,"Invalid OAuth state");
  if(url.searchParams.has("error")||!url.searchParams.get("code"))return htmlRedirect(false,"Google authorization cancelled");
  try{
   const tokenRes=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code:url.searchParams.get("code"),client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,redirect_uri:url.origin+"/oauth/google/callback",grant_type:"authorization_code"})});
   const tokens=await tokenRes.json();if(!tokenRes.ok||!tokens.access_token)throw Error("Google token exchange failed.");
   const profileRes=await fetch("https://www.googleapis.com/oauth2/v2/userinfo",{headers:{Authorization:"Bearer "+tokens.access_token}}),profile=await profileRes.json();
   if(!profileRes.ok||!profile.id)throw Error("Could not identify the Google account.");
   const encrypted=await sealCredentials({access_token:tokens.access_token,refresh_token:tokens.refresh_token||null,expires_at:Date.now()+Number(tokens.expires_in||3600)*1000,token_type:tokens.token_type||"Bearer"},env.DOWNLOAD_SECRET);
   const base=env.SUPABASE_URL.endsWith("/")?env.SUPABASE_URL.slice(0,-1):env.SUPABASE_URL,save=await fetch(base+"/rest/v1/hub_storage_connections?on_conflict=user_id,provider,external_account_id",{method:"POST",headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({user_id:state.uid,provider:"google_drive",external_account_id:String(profile.id),account_email:profile.email||null,display_name:profile.name||profile.email||"Google Drive",encrypted_credentials:encrypted,credential_key_version:"v1",scopes:String(tokens.scope||"").split(" "),status:"connected",last_error:null,updated_at:new Date().toISOString()})});
   if(!save.ok)throw Error("Could not save the Google connection. Check the Worker service-role configuration.");
   return htmlRedirect(true,"Connected");
  }catch(e){return htmlRedirect(false,e.message||"Connection failed");}
 }

 if(url.pathname==="/google/stream"&&request.method==="GET"){
  const t=await validToken(url.searchParams.get("token")||"",env.DOWNLOAD_SECRET);
  const errHeaders={"Access-Control-Allow-Origin":"*","Access-Control-Expose-Headers":"Content-Type,X-MC-Route","X-MC-Route":"google-stream","Cache-Control":"no-store","Content-Type":"text/plain; charset=utf-8"};
  if(!t||!t.uid||!t.rowId)return new Response("stream_auth: link expired or invalid.",{status:403,headers:errHeaders});
  let stage="record_lookup";
  try{
   const file=await googleFileRow(env,t.uid,t.rowId);
   stage="connection_lookup";
   const connection=await getGoogleConnection(env,t.uid,file.provider_connection_id);
   if(!connection)throw Error("Google account is disconnected or no longer authorized.");
   stage="credential_and_token";
   const access=await googleAccess(env,connection),native=!!file.provider_metadata?.native;
   stage="google_file_request";
   const target=native?"https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(file.external_file_id)+"/export?mimeType=application/pdf":"https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(file.external_file_id)+"?alt=media&supportsAllDrives=true";
   const rangeHeader=!native?request.headers.get("Range"):null;
   const headers={Authorization:"Bearer "+access};if(rangeHeader)headers.Range=rangeHeader;
   // Google Drive can redirect media downloads to a temporary googleusercontent URL.
   // Follow that redirect ourselves so the browser's byte Range header is retained.
   let upstream=await fetch(target,{headers,redirect:"manual"});
   if(upstream.status>=300&&upstream.status<400){
    const location=upstream.headers.get("Location");
    if(!location)throw Error("Google Drive redirected the media request without a download URL.");
    const redirectedHeaders={};if(rangeHeader)redirectedHeaders.Range=rangeHeader;
    upstream=await fetch(new URL(location,target).toString(),{headers:redirectedHeaders,redirect:"follow"});
   }
   if(!upstream.ok){
    const raw=await upstream.text().catch(()=>"");
    let message=raw;try{const problem=JSON.parse(raw);message=problem.error?.message||raw;}catch{}
    return new Response("google_file_request: HTTP "+upstream.status+" — "+(message||"Google Drive rejected the file request."),{status:upstream.status,headers:errHeaders});
   }
   const upstreamType=(upstream.headers.get("Content-Type")||"").split(";")[0].trim().toLowerCase();
   const indexedType=String(file.mime_type||"application/octet-stream").toLowerCase();
   const contentType=native?"application/pdf":(!upstreamType||upstreamType==="application/octet-stream"||upstreamType==="binary/octet-stream"?indexedType:upstreamType);
   const h=new Headers({"Access-Control-Allow-Origin":"*","Access-Control-Expose-Headers":"Content-Length,Content-Range,Accept-Ranges","Cache-Control":"private, no-store","Content-Type":contentType,"Content-Disposition":url.searchParams.get("download")==="1"?"attachment":"inline"});
   for(const key of ["Content-Length","Content-Range"])if(upstream.headers.has(key))h.set(key,upstream.headers.get(key));
   if(!native)h.set("Accept-Ranges","bytes");
   return new Response(upstream.body,{status:upstream.status,headers:h});
  }catch(e){return new Response(stage+": "+(e.message||"Google Drive file unavailable."),{status:400,headers:errHeaders});}
 }
 if(url.pathname==="/backblaze/stream"&&request.method==="GET"){
  const t=await validToken(url.searchParams.get("token")||"",env.DOWNLOAD_SECRET),h={"Access-Control-Allow-Origin":"*","Access-Control-Expose-Headers":"Content-Length,Content-Range,Accept-Ranges","Cache-Control":"private, no-store"};
  if(!t||!t.uid||!t.rowId)return new Response("Stream link expired or invalid.",{status:403,headers:h});
  try{
   const file=await backblazeFileRow(env,t.uid,t.rowId),connection=await getBackblazeConnection(env,t.uid,file.provider_connection_id);
   if(!connection)throw Error("Backblaze B2 connection is disconnected.");
   const auth=await backblazeAuthorize(env),target=auth.downloadUrl+"/b2api/v2/b2_download_file_by_id?fileId="+encodeURIComponent(file.external_file_id),headers={Authorization:auth.authorizationToken};
   const range=request.headers.get("Range");if(range)headers.Range=range;
   const upstream=await fetch(target,{headers});
   if(!upstream.ok){const raw=await upstream.text().catch(()=>"");throw Error("Backblaze download failed ("+upstream.status+"): "+raw.slice(0,240));}
   const out=new Headers(h);out.set("Content-Type",String(file.mime_type||upstream.headers.get("Content-Type")||"application/octet-stream"));out.set("Content-Disposition",url.searchParams.get("download")==="1"?"attachment":"inline");
   for(const k of ["Content-Length","Content-Range","Accept-Ranges"])if(upstream.headers.has(k))out.set(k,upstream.headers.get(k));
   out.set("Accept-Ranges","bytes");
   return new Response(upstream.body,{status:upstream.status,headers:out});
  }catch(e){return new Response(e.message||"Backblaze file unavailable.",{status:400,headers:{...h,"Content-Type":"text/plain; charset=utf-8"}});}
 }
 if(url.pathname==="/download"&&request.method==="GET"){
  const t=await validToken(url.searchParams.get("token")||"",env.DOWNLOAD_SECRET),key=url.searchParams.get("key")||"";
  if(!t||!safeKey(key,t.uid)||t.key!==key)return new Response("Link expired or invalid.",{status:403});
  const full=await env.MEDIA_BUCKET.head(key);if(!full)return new Response("File not found.",{status:404});
  let range=null,status=200;const rh=request.headers.get("Range");
  if(rh){
   if(!rh.startsWith("bytes="))return new Response("Invalid range.",{status:416,headers:{"Content-Range":"bytes */"+full.size,...cors(allowed)}});
   const p=rh.slice(6).split("-");if(p.length!==2)return new Response("Invalid range.",{status:416});
   let start=p[0]===""?null:Number(p[0]),end=p[1]===""?null:Number(p[1]);
   if(start===null){const suffix=end||0;if(suffix<=0)return new Response("Invalid range.",{status:416});start=Math.max(0,full.size-suffix);end=full.size-1;}
   else if(end===null||end>=full.size)end=full.size-1;
   if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||start>=full.size||end<start)return new Response("Range not satisfiable.",{status:416,headers:{"Content-Range":"bytes */"+full.size,...cors(allowed)}});
   range={offset:start,length:end-start+1};status=206;
  }
  const o=await env.MEDIA_BUCKET.get(key,range?{range}:{});if(!o)return new Response("File not found.",{status:404});
  const h=new Headers(cors(allowed));o.writeHttpMetadata(h);h.set("ETag",o.httpEtag);h.set("Content-Length",String(range?range.length:o.size));h.set("Accept-Ranges","bytes");h.set("Cache-Control","private, no-store");h.set("Content-Disposition",url.searchParams.get("download")==="1"?"attachment":"inline");
  if(range)h.set("Content-Range","bytes "+range.offset+"-"+(range.offset+range.length-1)+"/"+full.size);
  return new Response(o.body,{status,headers:h});
 }
 if(origin!==allowed)return json({error:"Origin not allowed."},403,allowed);
 try{
  const user=await requireAdmin(request,env),uid=user.id;


  if(request.method==="POST"&&url.pathname==="/api/providers/backblaze/connect"){
   const auth=await backblazeAuthorize(env),base=env.SUPABASE_URL.replace(/\/$/,"");
   const save=await fetch(base+"/rest/v1/hub_storage_connections?on_conflict=user_id,provider,external_account_id",{method:"POST",headers:{...sbHeaders(env),Prefer:"resolution=merge-duplicates,return=representation"},body:JSON.stringify({user_id:uid,provider:"backblaze_b2",external_account_id:auth.bucket.bucketId,account_email:null,display_name:env.B2_BUCKET_NAME,encrypted_credentials:"credentials-managed-by-cloudflare-worker-secrets",credential_key_version:"cloudflare-secret-v1",scopes:["readFiles","writeFiles"],status:"connected",last_error:null,updated_at:new Date().toISOString()})});
   if(!save.ok)throw Error("Could not save Backblaze connection: "+(await save.text()).slice(0,240));
   return json({ok:true,bucket:env.B2_BUCKET_NAME,bucketId:auth.bucket.bucketId},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/backblaze/upload-url"){
   const connections=await getBackblazeConnection(env,uid);
   if(!connections.length)throw Error("Connect your Backblaze B2 bucket first.");
   const auth=await backblazeAuthorize(env);
   if(!auth.allowed?.capabilities?.includes("writeFiles"))throw Error("The Backblaze application key needs writeFiles permission.");
   const r=await fetch(auth.apiUrl+"/b2api/v2/b2_get_upload_url",{method:"POST",headers:{Authorization:auth.authorizationToken,"Content-Type":"application/json"},body:JSON.stringify({bucketId:auth.bucket.bucketId})});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.uploadUrl||!d.authorizationToken)throw Error(d.message||"Backblaze could not prepare an upload URL.");
   return json({uploadUrl:d.uploadUrl,authorizationToken:d.authorizationToken,bucket:env.B2_BUCKET_NAME},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/backblaze/upload-start"){
   const connections=await getBackblazeConnection(env,uid);if(!connections.length)throw Error("Connect your Backblaze B2 bucket first.");
   const b=await request.json(),size=Number(b.size),rawName=String(b.name||"upload.bin"),relative=String(b.relative||rawName);
   if(!Number.isSafeInteger(size)||size<1)throw Error("Invalid file size.");
   const parts=relative.split("/").filter(Boolean).map(x=>x.replace(/[\\\\]/g,"_")),fileName=parts.join("/")||rawName,auth=await backblazeAuthorize(env);
   if(!auth.allowed?.capabilities?.includes("writeFiles"))throw Error("The Backblaze application key needs writeFiles permission.");
   const started=await fetch(auth.apiUrl+"/b2api/v2/b2_start_large_file",{method:"POST",headers:{Authorization:auth.authorizationToken,"Content-Type":"application/json"},body:JSON.stringify({bucketId:auth.bucket.bucketId,fileName,contentType:String(b.mime||"application/octet-stream"),fileInfo:{"src_last_modified_millis":String(Date.now())}})}),d=await started.json().catch(()=>({}));
   if(!started.ok||!d.fileId)throw Error(d.message||"Backblaze could not start the large-file upload.");
   return json({fileId:d.fileId,name:parts.pop()||rawName,parts,relative,size},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/backblaze/upload-resume"){
   const b=await request.json(),fileId=String(b.fileId||"");if(!fileId)throw Error("Missing Backblaze upload ID.");
   const connections=await getBackblazeConnection(env,uid);if(!connections.length)throw Error("Connect your Backblaze B2 bucket first.");
   const auth=await backblazeAuthorize(env),parts=[];let startPartNumber=1;
   do{
    const listed=await fetch(auth.apiUrl+"/b2api/v2/b2_list_parts",{method:"POST",headers:{Authorization:auth.authorizationToken,"Content-Type":"application/json"},body:JSON.stringify({fileId,startPartNumber,maxPartCount:1000})}),data=await listed.json().catch(()=>({}));
    if(!listed.ok)throw Error(data.message||"Could not recover the Backblaze upload session.");
    parts.push(...(data.parts||[]));
    if(parts.length>10000)throw Error("Backblaze returned more than 10,000 upload parts; recovery stopped safely.");
    startPartNumber=data.nextPartNumber||null;
   }while(startPartNumber);
   return json({fileId,parts:parts.map(p=>({partNumber:p.partNumber,contentSha1:p.contentSha1,contentLength:p.contentLength})),nextPartNumber:null},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/backblaze/upload-part"){
   const fileId=url.searchParams.get("fileId")||"",partNumber=Number(url.searchParams.get("partNumber")),sha1=url.searchParams.get("sha1")||"";
   if(!fileId||!Number.isInteger(partNumber)||partNumber<1||partNumber>10000||!/^[a-f0-9]{40}$/i.test(sha1))throw Error("Invalid Backblaze part details.");
   const auth=await backblazeAuthorize(env),prepared=await fetch(auth.apiUrl+"/b2api/v2/b2_get_upload_part_url",{method:"POST",headers:{Authorization:auth.authorizationToken,"Content-Type":"application/json"},body:JSON.stringify({fileId})}),target=await prepared.json().catch(()=>({}));
   if(!prepared.ok||!target.uploadUrl)throw Error(target.message||"Backblaze could not prepare this part.");
   const bytes=await request.arrayBuffer();if(!bytes.byteLength)throw Error("Backblaze received an empty upload part.");const uploaded=await fetch(target.uploadUrl,{method:"POST",headers:{Authorization:target.authorizationToken,"X-Bz-Part-Number":String(partNumber),"Content-Length":String(bytes.byteLength),"X-Bz-Content-Sha1":sha1},body:bytes}),d=await uploaded.json().catch(()=>({}));
   if(!uploaded.ok||!d.partNumber)throw Error(d.message||"Backblaze part upload failed ("+uploaded.status+").");
   return json({ok:true,partNumber:d.partNumber,contentLength:d.contentLength,contentSha1:d.contentSha1||sha1},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/backblaze/upload-finish"){
   const b=await request.json(),connections=await getBackblazeConnection(env,uid),fileId=String(b.fileId||""),partSha1Array=b.partSha1Array;
   if(!connections.length||!fileId||!Array.isArray(partSha1Array)||!partSha1Array.length)throw Error("Missing Backblaze upload details.");
   const auth=await backblazeAuthorize(env),finished=await fetch(auth.apiUrl+"/b2api/v2/b2_finish_large_file",{method:"POST",headers:{Authorization:auth.authorizationToken,"Content-Type":"application/json"},body:JSON.stringify({fileId,partSha1Array})}),result=await finished.json().catch(()=>({}));
   if(!finished.ok||!result.fileId)throw Error(result.message||"Backblaze could not finish the upload.");
   const name=String(b.name||result.fileName?.split("/").pop()||"upload.bin"),parts=Array.isArray(b.parts)?b.parts:[],folder=["Backblaze B2",env.B2_BUCKET_NAME,parts.join("/")].filter(Boolean).join("/"),base=env.SUPABASE_URL.replace(/\/$/,"");
   const saved=await fetch(base+"/rest/v1/hub_private_files",{method:"POST",headers:{...sbHeaders(env),Prefer:"return=representation"},body:JSON.stringify({user_id:uid,name,folder_path:folder,object_key:null,mime_type:String(b.mime||"application/octet-stream"),size_bytes:Number(b.size)||Number(result.contentLength)||0,last_modified:Date.now(),storage_provider:"backblaze_b2",external_file_id:result.fileId,external_url:null,provider_connection_id:connections[0].id,provider_metadata:{bucketName:env.B2_BUCKET_NAME,fileName:result.fileName||"",accountId:auth.accountId},is_published:false})});
   if(!saved.ok)throw Error("Backblaze upload completed, but its library index could not be saved. Sync Backblaze again.");
   return json({ok:true,fileId:result.fileId,name},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/google/upload-start"){
   const b=await request.json(),connectionId=String(b.connectionId||""),connection=await getGoogleConnection(env,uid,connectionId||undefined);
   if(!connection)throw Error("Choose a connected Google Drive account first.");
   if(!String(connection.scopes||"").includes("https://www.googleapis.com/auth/drive.file"))throw Error("Reconnect this Google Drive account and approve the new file-creation permission before uploading.");
   const size=Number(b.size);if(!Number.isSafeInteger(size)||size<1)throw Error("Invalid file size.");
   const relative=String(b.relative||b.name||"upload.bin"),rawName=String(b.name||"upload.bin"),parts=relative.split("/").filter(Boolean).map(x=>x.replace(/[\\\\]/g,"_")),name=parts.pop()||rawName,token=await googleAccess(env,connection),baseApi="https://www.googleapis.com/drive/v3/files";
   let parentId="root";
   for(const folderName of parts){
    const q=new URLSearchParams({q:"name = '"+folderName.replace(/\\/g,"\\\\").replace(/'/g,"\\'")+"' and mimeType = 'application/vnd.google-apps.folder' and '"+parentId+"' in parents and trashed = false",pageSize:"10",fields:"files(id,name)"}),listed=await fetch(baseApi+"?"+q.toString(),{headers:{Authorization:"Bearer "+token}}),ld=await listed.json().catch(()=>({}));
    if(!listed.ok)throw Error(ld.error?.message||"Could not check Google Drive folders.");let folder=(ld.files||[])[0];
    if(!folder){const created=await fetch(baseApi,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(parentId==="root"?{name:folderName,mimeType:"application/vnd.google-apps.folder"}:{name:folderName,mimeType:"application/vnd.google-apps.folder",parents:[parentId]})});folder=await created.json().catch(()=>({}));if(!created.ok||!folder.id)throw Error(folder.error?.message||"Could not create folder in Google Drive.");}
    parentId=folder.id;
   }
   const mime=String(b.mime||"application/octet-stream"),start=await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size,modifiedTime,parents,webViewLink",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","X-Upload-Content-Type":mime,"X-Upload-Content-Length":String(size)},body:JSON.stringify(parentId==="root"?{name,mimeType:mime}:{name,mimeType:mime,parents:[parentId]})});
   if(!start.ok){const e=await start.json().catch(()=>({}));throw Error(e.error?.message||"Google Drive could not start the upload ("+start.status+").");}
   const session=start.headers.get("Location");if(!session)throw Error("Google Drive did not return an upload session.");
   return json({session,name,parts,connectionId:connection.id,account:connection.account_email||connection.display_name||"Google Drive",mime,size},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/google/upload-status"){
   const b=await request.json(),session=String(b.session||""),size=Number(b.size);
   let target;try{target=new URL(session);}catch{throw Error("Invalid Google Drive resumable session.");}
   if(target.protocol!=="https:"||!/(^|\.)googleapis\.com$/i.test(target.hostname)||!Number.isSafeInteger(size)||size<1)throw Error("Invalid Google Drive resumable session details.");
   const status=await fetch(target.href,{method:"PUT",headers:{"Content-Length":"0","Content-Range":"bytes */"+size}});
   const raw=await status.text().catch(()=>"");let file={};try{file=raw?JSON.parse(raw):{};}catch{}
   if(status.status===308){return json({status:308,range:status.headers.get("Range")||"",offset:(()=>{const m=(status.headers.get("Range")||"").match(/bytes=0-(\d+)/i);return m?Number(m[1])+1:0;})()},200,allowed);}
   if(status.status===200||status.status===201)return json({status:status.status,offset:size,file},200,allowed);
   if(status.status===404||status.status===410)return json({expired:true,status:status.status},200,allowed);
   throw Error(file.error?.message||raw.slice(0,300)||"Could not recover Google Drive upload progress ("+status.status+").");
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/google/upload-finish"){
   const b=await request.json(),connection=await getGoogleConnection(env,uid,String(b.connectionId||""));if(!connection)throw Error("Google Drive account is no longer connected.");
   const file=b.file||{};if(!file.id)throw Error("Google Drive did not confirm the completed upload.");
   const parts=Array.isArray(b.parts)?b.parts:[],folderPath=["Google Drive",connection.account_email||connection.display_name||"Google account",parts.join("/")].filter(Boolean).join("/"),base=env.SUPABASE_URL.replace(/\/$/,"");
   const saved=await fetch(base+"/rest/v1/hub_private_files",{method:"POST",headers:{...sbHeaders(env),Prefer:"return=representation"},body:JSON.stringify({user_id:uid,name:file.name||String(b.name||"upload.bin"),folder_path:folderPath,object_key:null,mime_type:file.mimeType||String(b.mime||"application/octet-stream"),size_bytes:Number(file.size)||Number(b.size)||0,last_modified:file.modifiedTime?Date.parse(file.modifiedTime):Date.now(),storage_provider:"google_drive",external_file_id:file.id,external_url:file.webViewLink||null,provider_connection_id:connection.id,provider_metadata:{parents:file.parents||[],webViewLink:file.webViewLink||null,native:false,account_email:connection.account_email||null},is_published:false})});
   if(!saved.ok)throw Error("File uploaded to Google Drive, but its library index could not be saved. Sync Google Drive files to index it.");
   return json({ok:true,fileId:file.id,name:file.name||b.name,account:connection.account_email||connection.display_name},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/google/sync"){
   const connections=await getGoogleConnection(env,uid);if(!connections.length)throw Error("No Google Drive accounts are connected yet.");
   const results=[],errors=[];for(const c of connections){try{results.push(await syncGoogleAccount(env,uid,c));}catch(e){errors.push((c.account_email||"Google Drive")+": "+e.message);}}
   return json({ok:errors.length===0,results,errors,total:results.reduce((n,x)=>n+x.files,0)},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/google/diagnose"){
   let stage="request_validation",connection=null,file=null;
   async function capture(result){
    const safe={captured_at:new Date().toISOString(),ok:result.ok===true,stage:result.stage||stage,status:result.status||null,message:String(result.message||"").slice(0,500),fileName:result.fileName||file?.name||null,googleMime:result.googleMime||null,contentType:result.contentType||null,contentRange:result.contentRange||null};
    console.log("MC_GOOGLE_PLAYBACK_DIAGNOSTIC",JSON.stringify(safe));
    let captureSaved=false,captureSaveStatus=null,captureSaveError=null;
    try{
     const base=env.SUPABASE_URL.endsWith("/")?env.SUPABASE_URL.slice(0,-1):env.SUPABASE_URL;
     let targetConnection=connection;
     if(!targetConnection?.id&&file?.provider_connection_id){
      const lookup=await fetch(base+"/rest/v1/hub_storage_connections?select=id&user_id=eq."+encodeURIComponent(uid)+"&provider=eq.google_drive&id=eq."+encodeURIComponent(file.provider_connection_id),{headers:sbHeaders(env)});
      if(!lookup.ok)throw Error("Connection fallback lookup HTTP "+lookup.status+": "+(await lookup.text().catch(()=>"")).slice(0,300));
      const found=await lookup.json();targetConnection=found[0]||null;
     }
     if(!targetConnection?.id)throw Error("No linked Google connection was available to store this diagnostic.");
     const saved=await fetch(base+"/rest/v1/hub_storage_connections?id=eq."+encodeURIComponent(targetConnection.id)+"&user_id=eq."+encodeURIComponent(uid),{method:"PATCH",headers:{...sbHeaders(env),Prefer:"return=minimal"},body:JSON.stringify({last_error:"PLAYBACK_DIAGNOSTIC "+JSON.stringify(safe),updated_at:new Date().toISOString()})});
     captureSaved=saved.ok;captureSaveStatus=saved.status;
     if(!saved.ok)captureSaveError=(await saved.text().catch(()=>"")).slice(0,500)||saved.statusText;
    }catch(e){captureSaveError=String(e.message||e).slice(0,500);}
    return json({...result,captureSaved,captureSaveStatus,captureSaveError},200,allowed);
   }
   try{
    const b=await request.json();stage="library_record_lookup";
    file=await googleFileRow(env,uid,String(b.recordId||""));
    stage="google_connection_lookup";
    connection=await getGoogleConnection(env,uid,file.provider_connection_id);
    if(!connection)throw Error("The Google account linked to this file is disconnected.");
    stage="google_access_token";
    const access=await googleAccess(env,connection),native=!!file.provider_metadata?.native;
    stage="google_file_metadata";
    const metaUrl="https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(file.external_file_id)+"?fields=id,name,mimeType,trashed,webViewLink&supportsAllDrives=true";
    const meta=await fetch(metaUrl,{headers:{Authorization:"Bearer "+access}});
    const metaText=await meta.text();let metaData={};try{metaData=JSON.parse(metaText);}catch{}
    if(!meta.ok)return await capture({stage,status:meta.status,message:metaData.error?.message||metaText.slice(0,400)||meta.statusText,fileName:file.name,account:connection.account_email});
    stage="google_media_download";
    const mediaUrl=native?"https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(file.external_file_id)+"/export?mimeType=application/pdf":"https://www.googleapis.com/drive/v3/files/"+encodeURIComponent(file.external_file_id)+"?alt=media&supportsAllDrives=true";
    const media=await fetch(mediaUrl,{headers:{Authorization:"Bearer "+access,Range:"bytes=0-0"}});
    if(!media.ok){const raw=await media.text().catch(()=> "");let problem={};try{problem=JSON.parse(raw);}catch{}return await capture({stage,status:media.status,message:problem.error?.message||raw.slice(0,400)||media.statusText,fileName:file.name,account:connection.account_email,googleMime:metaData.mimeType});}
    if(media.body)await media.body.cancel().catch(()=>{});
    stage="mediacorner_stream";
    const streamType=media.headers.get("Content-Type")||"",contentRange=media.headers.get("Content-Range")||"";
    if(media.body)await media.body.cancel().catch(()=>{});
    return await capture({ok:true,stage:"Google Drive file response verified; browser stream ready",status:media.status,message:"Google Drive returned the file data successfully. The browser will now request the Media Corner stream directly; the Worker no longer makes a prohibited request to itself.",fileName:file.name,account:connection.account_email,googleMime:metaData.mimeType,contentType:streamType,contentRange});
   }catch(e){
    return await capture({stage,message:e.message||"Playback diagnostic failed.",fileName:file?.name||null});
   }
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/google/url"){
   const b=await request.json(),file=await googleFileRow(env,uid,String(b.recordId||""));const native=!!file.provider_metadata?.native;
   const payload=b64(enc(JSON.stringify({uid,rowId:file.id,exp:Math.floor(Date.now()/1000)+3600,exportPdf:native}))),token=payload+"."+await sign(payload,env.DOWNLOAD_SECRET);
   return json({url:url.origin+"/google/stream?token="+encodeURIComponent(token),expiresIn:3600},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/providers/google/connect"){
   if(!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET||!(env.OAUTH_STATE_SECRET||env.DOWNLOAD_SECRET))throw Error("Google OAuth secrets are not configured in Cloudflare yet.");
   const payload=b64(enc(JSON.stringify({provider:"google_drive",uid,exp:Math.floor(Date.now()/1000)+600,nonce:crypto.randomUUID()}))),state=payload+"."+await sign(payload,env.OAUTH_STATE_SECRET||env.DOWNLOAD_SECRET);
   const params=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:url.origin+"/oauth/google/callback",response_type:"code",scope:"openid email https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",access_type:"offline",prompt:"select_account consent",include_granted_scopes:"true",state});
   return json({authorization_url:"https://accounts.google.com/o/oauth2/v2/auth?"+params.toString()},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/init"){
   const b=await request.json(),size=Number(b.size);
   if(!Number.isSafeInteger(size)||size<1||size>MAX_OBJECT_BYTES)throw Error("Invalid file size. R2 multipart objects support up to 4.995 TiB.");
   const quota=Number(env.MAX_STORAGE_BYTES||DEFAULT_QUOTA),used=await usage(env.MEDIA_BUCKET,uid);
   if(used+size>quota)return json({error:"Free storage allowance reached. Delete files or increase the storage budget.",used,quota},413,allowed);
   const key=uid+"/"+crypto.randomUUID(),mime=String(b.mimeType||"application/octet-stream").slice(0,160);
   const up=await env.MEDIA_BUCKET.createMultipartUpload(key,{httpMetadata:{contentType:mime}});
   const requested=Number(b.requestedPartSize)||Number(env.UPLOAD_PART_BYTES||DEFAULT_PART),partSize=Math.max(8*1024*1024,Math.min(32*1024*1024,requested,Math.ceil(size/10000)||32*1024*1024));
   return json({key,uploadId:up.uploadId,partSize,used,quota},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/part"){
   const key=request.headers.get("X-Upload-Key")||"",id=request.headers.get("X-Upload-Id")||"",n=Number(request.headers.get("X-Part-Number"));
   if(!safeKey(key,uid)||!id||!Number.isInteger(n)||n<1||n>10000)throw Error("Invalid multipart upload details.");
   const data=await request.arrayBuffer();if(!data.byteLength||data.byteLength>64*1024*1024)throw Error("Upload part must be between 1 byte and 64 MB.");
   const part=await env.MEDIA_BUCKET.resumeMultipartUpload(key,id).uploadPart(n,data);
   return json({partNumber:n,etag:part.etag,size:data.byteLength},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/complete"){
   const b=await request.json();if(!safeKey(b.key,uid)||!b.uploadId||!Array.isArray(b.parts)||!b.parts.length)throw Error("Invalid multipart completion request.");
   let o;
   try{o=await env.MEDIA_BUCKET.resumeMultipartUpload(b.key,b.uploadId).complete(b.parts.map(p=>({partNumber:Number(p.partNumber),etag:p.etag})));}
   catch(error){o=await env.MEDIA_BUCKET.head(b.key);if(!o)throw error;}
   const quota=Number(env.MAX_STORAGE_BYTES||DEFAULT_QUOTA),used=await usage(env.MEDIA_BUCKET,uid);
   if(used>quota){await env.MEDIA_BUCKET.delete(b.key);return json({error:"Free storage allowance reached. The completed upload was removed to keep storage within the configured limit.",used,quota},413,allowed);}
   return json({key:b.key,size:o.size,etag:o.etag||null,used,quota},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/abort"){
   const b=await request.json();if(!safeKey(b.key,uid)||!b.uploadId)throw Error("Invalid abort request.");
   await env.MEDIA_BUCKET.resumeMultipartUpload(b.key,b.uploadId).abort();return json({ok:true},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/delete"){
   const b=await request.json();if(!safeKey(b.key,uid))throw Error("Invalid file key.");
   await env.MEDIA_BUCKET.delete(b.key);return json({ok:true},200,allowed);
  }
  if(request.method==="POST"&&url.pathname==="/api/download-token"){
   const b=await request.json();if(!safeKey(b.key,uid)||!(await env.MEDIA_BUCKET.head(b.key)))throw Error("File not found.");
   const p=b64(enc(JSON.stringify({uid,key:b.key,exp:Math.floor(Date.now()/1000)+86400}))),t=p+"."+await sign(p,env.DOWNLOAD_SECRET);
   return json({url:url.origin+"/download?key="+encodeURIComponent(b.key)+"&token="+encodeURIComponent(t),expiresIn:86400},200,allowed);
  }
  return json({error:"Endpoint not found."},404,allowed);
 }catch(e){return json({error:e.message||"Storage request failed."},400,allowed);}
}};
