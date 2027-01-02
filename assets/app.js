const CART_KEY = "attia_store_cart_v1";
const SLIDES = ["./images/slideshow/slide-1.svg","./images/slideshow/slide-2.svg"];
let products = [], cart = [], customer = null, slideIdx = 0;

function loadCart(){ try{ const s = JSON.parse(localStorage.getItem(CART_KEY)||"[]"); if(Array.isArray(s)) cart = s; }catch(_){ cart=[]; } }
function saveCart(){ try{ localStorage.setItem(CART_KEY, JSON.stringify(cart)); }catch(_){} }

function renderSlide(){
  const img = document.getElementById("heroSlide");
  if(img) img.src = SLIDES[slideIdx % SLIDES.length];
}
function nextSlide(d){ slideIdx = (slideIdx + d + SLIDES.length) % SLIDES.length; renderSlide(); }

function setAuthMsg(text, isErr){
  const el = document.getElementById("authMsg");
  if(!el) return;
  el.textContent = text || "";
  el.className = isErr ? "msg-err" : "msg-ok";
}

async function safeJson(res){
  const txt = await res.text();
  try { return JSON.parse(txt); } catch { return { error: txt || "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u062e\u0637\u0623" }; }
}

async function initStore(){
  loadCart();
  renderSlide();
  setInterval(() => nextSlide(1), 5000);
  if("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(()=>{});
  await checkCustomer();
  try{ const r = await fetch("/api/products",{cache:"no-store"}); if(r.ok) products = await r.json(); }catch(_){}
  renderProducts(); renderCart();
}
async function checkCustomer(){
  try{ const d = await (await fetch("/api/customers/me",{cache:"no-store",credentials:"same-origin"})).json(); customer = d.customer || null; }catch(_){ customer = null; }
  document.getElementById("authBtn").textContent = customer ? `\u062d\u0633\u0627\u0628\u064a (${customer.name})` : "\u062a\u0633\u062c\u064a\u0644 / \u062f\u062e\u0648\u0644";
  const logoutBtn = document.getElementById("logoutBtn");
  if(logoutBtn) logoutBtn.style.display = customer ? "inline-block" : "none";
}
function openAuthModal(force){
  const m = document.getElementById("authModal"), o = document.getElementById("overlay");
  const show = typeof force === "boolean" ? force : !m.classList.contains("active");
  m.classList.toggle("active", show); o.classList.toggle("active", show);
  if(show) setAuthMsg("", false);
}
async function loginSubmit(ev){
  if(ev) ev.preventDefault();
  const btn = document.getElementById("loginBtn");
  const phone = document.getElementById("loginPhone").value.trim();
  const password = document.getElementById("loginPass").value;
  if(!phone || !password){
    setAuthMsg("\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u062e\u0637\u0623", true);
    return;
  }
  if(btn) btn.disabled = true;
  try{
    const r = await fetch("/api/customers/login",{
      method:"POST",
      credentials:"same-origin",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({phone,username:phone,password})
    });
    const d = await safeJson(r);
    if(!r.ok){
      setAuthMsg(d.error || "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u062e\u0637\u0623", true);
      return;
    }
    if(d.isAdmin && d.redirect){
      setAuthMsg("\u062c\u0627\u0631\u064a \u0627\u0644\u062a\u062d\u0648\u064a\u0644 \u0625\u0644\u0649 \u0644\u0648\u062d\u0629 \u0627\u0644\u0625\u062f\u0627\u0631\u0629...", false);
      window.location.href = d.redirect;
      return;
    }
    setAuthMsg("\u062a\u0645 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062f\u062e\u0648\u0644", false);
    await checkCustomer();
    setTimeout(()=>openAuthModal(false), 500);
  }catch(_){
    setAuthMsg("\u062a\u0639\u0630\u0631 \u0627\u0644\u0627\u062a\u0635\u0627\u0644 \u0628\u0627\u0644\u062e\u0627\u062f\u0645", true);
  }finally{
    if(btn) btn.disabled = false;
  }
}
async function registerSubmit(ev){
  if(ev) ev.preventDefault();
  const btn = document.getElementById("regBtn");
  const name = document.getElementById("regName").value.trim();
  const phone = document.getElementById("regPhone").value.trim();
  const password = document.getElementById("regPass").value;
  if(btn) btn.disabled = true;
  try{
    const r = await fetch("/api/customers/register",{
      method:"POST",
      credentials:"same-origin",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name,phone,password})
    });
    const d = await safeJson(r);
    if(!r.ok){
      setAuthMsg(d.error || "\u062a\u0639\u0630\u0631 \u0627\u0644\u062a\u0633\u062c\u064a\u0644", true);
      return;
    }
    setAuthMsg("\u062a\u0645 \u0625\u0646\u0634\u0627\u0621 \u0627\u0644\u062d\u0633\u0627\u0628", false);
    await checkCustomer();
    setTimeout(()=>openAuthModal(false), 500);
  }catch(_){
    setAuthMsg("\u062a\u0639\u0630\u0631 \u0627\u0644\u0627\u062a\u0635\u0627\u0644 \u0628\u0627\u0644\u062e\u0627\u062f\u0645", true);
  }finally{
    if(btn) btn.disabled = false;
  }
}
async function logoutCustomer(){
  await fetch("/api/customers/logout",{method:"POST",credentials:"same-origin"}).catch(()=>{});
  customer = null;
  await checkCustomer();
  setAuthMsg("\u062a\u0645 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062e\u0631\u0648\u062c", false);
}
function renderProducts(){
  document.getElementById("productGrid").innerHTML = products.map(p => `
    <article class="card">
      <img class="card-img" src="${AttiaSecurity.escapeHtml(AttiaSecurity.safeImageUrl(p.image))}" alt="${AttiaSecurity.escapeHtml(p.name)}">
      <h3>${AttiaSecurity.escapeHtml(p.name)}</h3>
      <p>${AttiaSecurity.escapeHtml(p.desc||"")}</p>
      <strong>${Number(p.price||0).toLocaleString()} \u062c.\u0645</strong>
      <button type="button" class="add-btn" onclick="addToCart(${Number(p.id)})">\u0623\u0636\u0641 \u0625\u0644\u0649 \u0627\u0644\u0633\u0644\u0629</button>
    </article>`).join("");
}
function toggleCart(force){
  const o = document.getElementById("overlay"), d = document.getElementById("drawer");
  const show = typeof force === "boolean" ? force : !d.classList.contains("active");
  o.classList.toggle("active", show); d.classList.toggle("active", show);
}
function addToCart(id){
  const p = products.find(x=>Number(x.id)===Number(id)); if(!p) return;
  const ex = cart.find(x=>Number(x.id)===Number(id));
  if(ex) ex.qty += 1; else cart.push({id:Number(p.id),name:p.name,price:Number(p.price||0),qty:1});
  saveCart(); renderCart(); toggleCart(true);
}
function renderCart(){
  document.getElementById("cartCount").textContent = cart.reduce((s,i)=>s+Number(i.qty||0),0);
  document.getElementById("cartTotal").textContent = `${cart.reduce((s,i)=>s+Number(i.price||0)*Number(i.qty||0),0).toLocaleString()} \u062c.\u0645`;
  document.getElementById("cartItems").innerHTML = cart.length ? cart.map(i=>`<div>${AttiaSecurity.escapeHtml(i.name)} (${i.qty})</div>`).join("") : "<p>\u0627\u0644\u0633\u0644\u0629 \u0641\u0627\u0631\u063a\u0629</p>";
}
async function checkoutOrder(){
  if(!cart.length) return;
  if(!customer){ openAuthModal(true); return; }
  const address = document.getElementById("orderAddress").value.trim();
  const r = await fetch("/api/orders",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({items:cart,address})});
  const d = await safeJson(r);
  document.getElementById("orderMsg").textContent = r.ok ? `\u062a\u0645 \u062a\u0623\u0643\u064a\u062f \u0627\u0644\u0637\u0644\u0628 ${d.order.id}` : (d.error || "\u0641\u0634\u0644 \u0627\u0644\u0637\u0644\u0628");
  if(r.ok){ cart=[]; saveCart(); renderCart(); }
}
document.addEventListener("DOMContentLoaded", initStore);