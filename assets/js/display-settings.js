(function(){
"use strict";
const KEY="ericHubDisplaySettings";
const defaults={theme:"system",eye:"off"};
let settings={...defaults};
try{settings={...defaults,...JSON.parse(localStorage.getItem(KEY)||"{}")};}catch(e){}
const root=document.documentElement;
function apply(){
 const theme=settings.theme==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):settings.theme;
 root.dataset.siteTheme=theme;
 root.dataset.eyeProtection=settings.eye;
 const meta=document.querySelector('meta[name="theme-color"]');
 if(meta)meta.content=theme==="light"?"#f5f6fa":"#101828";
}
function save(){try{localStorage.setItem(KEY,JSON.stringify(settings));}catch(e){}apply();}
function mount(){
 if(document.getElementById("hub-display-tools"))return;
 if(!document.getElementById("hub-eye-overlay")){const overlay=document.createElement("div");overlay.id="hub-eye-overlay";overlay.setAttribute("aria-hidden","true");document.body.appendChild(overlay);}
 const wrap=document.createElement("div");wrap.id="hub-display-tools";
 wrap.innerHTML='<button type="button" id="hub-display-toggle" aria-expanded="false" aria-controls="hub-display-panel" title="Display settings">☼ <span>Display</span></button><section id="hub-display-panel" hidden aria-label="Display settings"><div class="hub-display-heading"><strong>Display settings</strong><button type="button" id="hub-display-close" aria-label="Close">×</button></div><label for="hub-theme-choice">Site theme</label><select id="hub-theme-choice"><option value="system">Follow device</option><option value="dark">Dark</option><option value="light">Light</option></select><label for="hub-eye-choice">Eye protection</label><select id="hub-eye-choice"><option value="off">Off</option><option value="low">Low — subtle warmth</option><option value="medium">Medium</option><option value="high">High — warm screen</option></select><p>These settings apply across the homepage, admin dashboard, Online Library and Media Corner on this device.</p></section>';
 document.body.appendChild(wrap);
 const panel=wrap.querySelector("#hub-display-panel"),toggle=wrap.querySelector("#hub-display-toggle");
 const theme=wrap.querySelector("#hub-theme-choice"),eye=wrap.querySelector("#hub-eye-choice");
 theme.value=settings.theme;eye.value=settings.eye;
 toggle.addEventListener("click",()=>{panel.hidden=!panel.hidden;toggle.setAttribute("aria-expanded",String(!panel.hidden));});
 wrap.querySelector("#hub-display-close").addEventListener("click",()=>{panel.hidden=true;toggle.setAttribute("aria-expanded","false");});
 theme.addEventListener("change",()=>{settings.theme=theme.value;save();});
 eye.addEventListener("change",()=>{settings.eye=eye.value;save();});
}
if(settings.theme==="system"&&window.matchMedia){
 const mediaQuery=matchMedia("(prefers-color-scheme: light)");
 if(mediaQuery.addEventListener)mediaQuery.addEventListener("change",apply);
 else if(mediaQuery.addListener)mediaQuery.addListener(apply);
}
apply();
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",mount,{once:true});else mount();
})();