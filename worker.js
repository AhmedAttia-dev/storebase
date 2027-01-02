const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

function jsonRes(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders }
  });
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(bytesOrStr) {
  const raw = typeof bytesOrStr === "string"
    ? btoa(unescape(encodeURIComponent(bytesOrStr)))
    : btoa(String.fromCharCode(...bytesOrStr));
  return raw.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str) {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, "+").replace(/_/g, "/");
  return decodeURIComponent(escape(atob(b64)));
}

async function signToken(payloadB64, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifyToken(token, secret) {
  if (!token || !token.includes(".")) return null;
  const [payloadB64, sigB64] = token.split(".");
  const expected = (await signToken(payloadB64, secret)).split(".")[1];
  if (sigB64 !== expected) return null;
  try {
    const data = JSON.parse(fromBase64Url(payloadB64));
    if (!data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const hdr = req.headers.get("Cookie") || "";
  const out = {};
  for (const part of hdr.split(";")) {
    const t = part.trim();
    if (!t) continue;
    const i = t.indexOf("=");
    if (i > 0) out[t.slice(0, i)] = decodeURIComponent(t.slice(i + 1));
  }
  return out;
}

function sanitizeImage(src) {
  const s = String(src || "").trim();
  if (!s) return "./images/logo.svg";
  if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(s) && s.length < 1600000) {
    return s;
  }
  if (s.startsWith("./") || s.startsWith("images/") || s.startsWith("/") || /^https:\/\//i.test(s)) {
    return s;
  }
  return "./images/logo.svg";
}

async function getProducts(env, request) {
  if (!env.STORE_KV) return [];
  const stored = await env.STORE_KV.get("products", { type: "json" });
  if (Array.isArray(stored)) return stored;
  const res = await env.ASSETS.fetch(new Request(new URL("/products.json", request.url)));
  const initial = res.ok ? await res.json() : [];
  await env.STORE_KV.put("products", JSON.stringify(initial));
  return initial;
}

async function listCustomers(env) {
  if (!env.STORE_KV) return [];
  const out = [];
  let cursor = undefined;
  do {
    const page = await env.STORE_KV.list({ prefix: "customer:", cursor });
    for (const k of page.keys) {
      const c = await env.STORE_KV.get(k.name, { type: "json" });
      if (c && c.phone) {
        out.push({
          name: c.name || "",
          phone: c.phone,
          status: c.status || "active",
          createdAt: c.createdAt || null
        });
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function contentTypeFor(pathname) {
  if (pathname.endsWith(".html")) return "text/html; charset=utf-8";
  if (pathname.endsWith(".css"))  return "text/css; charset=utf-8";
  if (pathname.endsWith(".js"))   return "application/javascript; charset=utf-8";
  if (pathname.endsWith(".json")) return "application/json; charset=utf-8";
  if (pathname.endsWith(".svg"))  return "image/svg+xml; charset=utf-8";
  return null;
}

function cookieFlags(request, path = "/", maxAge = 604800) {
  const isHttps = new URL(request.url).protocol === "https:";
  const secure = isHttps ? "; Secure" : "";
  return `HttpOnly${secure}; SameSite=Lax; Path=${path}; Max-Age=${maxAge}`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const secret = env.AUTH_SECRET || "change-this-secret-in-cloudflare";
    const adminSlug = (env.ADMIN_PATH || "ops-attia-secret").replace(/^\/+|\/+$/g, "");

    if (path === "/admin.html" || path === "/assets/admin.js" || path === "/assets/admin.css") {
      return new Response("Not Found", { status: 404 });
    }

    if (path === `/${adminSlug}` || path === `/${adminSlug}/`) {
      const htmlRes = await env.ASSETS.fetch(new Request(new URL("/admin.html", request.url)));
      let html = await htmlRes.text();
      html = html.replaceAll("__ADMIN_API_BASE__", `/${adminSlug}/api`);
      return new Response(html, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
      });
    }

    if (path === "/api/products" && request.method === "GET") {
      try {
        return jsonRes(await getProducts(env, request));
      } catch {
        const res = await env.ASSETS.fetch(new Request(new URL("/products.json", request.url)));
        return jsonRes(res.ok ? await res.json() : []);
      }
    }

    if (path === "/api/customers/register" && request.method === "POST") {
      if (!env.STORE_KV) return jsonRes({ error: "\u064a\u0631\u062c\u0649 \u0631\u0628\u0637 STORE_KV \u0641\u064a Cloudflare \u0623\u0648\u0644\u0627\u064b" }, 503);
      const body = await request.json().catch(() => ({}));
      const phone = String(body.phone || "").replace(/\D/g, "");
      const name = String(body.name || "").trim();
      const password = String(body.password || "");
      if (!name || phone.length < 8 || password.length < 6) {
        return jsonRes({ error: "\u0623\u062f\u062e\u0644 \u0627\u0644\u0627\u0633\u0645 \u0648\u0627\u0644\u0647\u0627\u062a\u0641 \u0648\u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 (6 \u0623\u062d\u0631\u0641 \u0641\u0623\u0643\u062b\u0631)" }, 400);
      }
      const key = `customer:${phone}`;
      if (await env.STORE_KV.get(key)) return jsonRes({ error: "\u0631\u0642\u0645 \u0627\u0644\u0647\u0627\u062a\u0641 \u0645\u0633\u062c\u0644 \u0628\u0627\u0644\u0641\u0639\u0644" }, 409);
      const passHash = await sha256Hex(`${phone}:${password}:${secret}`);
      await env.STORE_KV.put(key, JSON.stringify({ name, phone, passHash, status: "active", createdAt: Date.now() }));
      const payload = toBase64Url(JSON.stringify({ role: "customer", phone, name, exp: Date.now() + 7 * 864e5 }));
      const token = await signToken(payload, secret);
      return jsonRes({ ok: true, customer: { name, phone } }, 201, {
        "Set-Cookie": `cust_session=${encodeURIComponent(token)}; ${cookieFlags(request, "/", 604800)}`
      });
    }

    if (path === "/api/customers/login" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const rawLogin = String(body.phone || body.username || "").trim();
      const digitsLogin = rawLogin.replace(/\D/g, "");
      const password = String(body.password || "");

      if (!rawLogin || !password) {
        return jsonRes({ error: "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u062e\u0637\u0623" }, 401);
      }

      const adminPhone = String(env.ADMIN_PHONE || "").replace(/\D/g, "");
      const adminUser  = String(env.ADMIN_USER || "").trim();
      const adminPass  = String(env.ADMIN_PASS || "");
      const matchesAdminUser = (adminPhone && digitsLogin && digitsLogin === adminPhone) || (adminUser && rawLogin === adminUser);

      if (adminPass && matchesAdminUser && password === adminPass) {
        const payload = toBase64Url(JSON.stringify({
          role: "admin",
          user: adminUser || "admin",
          exp: Date.now() + 24 * 3600e3
        }));
        const token = await signToken(payload, secret);
        return jsonRes(
          { ok: true, isAdmin: true, redirect: `/${adminSlug}` },
          200,
          { "Set-Cookie": `admin_session=${encodeURIComponent(token)}; ${cookieFlags(request, `/${adminSlug}`, 86400)}` }
        );
      }

      if (!env.STORE_KV) {
        return jsonRes({ error: "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u062e\u0637\u0623" }, 401);
      }
      const phone = digitsLogin;
      const cust = await env.STORE_KV.get(`customer:${phone}`, { type: "json" });
      if (!cust) return jsonRes({ error: "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u062e\u0637\u0623" }, 401);
      if (cust.status === "blocked") return jsonRes({ error: "\u0627\u0644\u062d\u0633\u0627\u0628 \u0645\u0648\u0642\u0648\u0641 \u0645\u0646 \u0627\u0644\u0625\u062f\u0627\u0631\u0629" }, 403);
      const passHash = await sha256Hex(`${phone}:${password}:${secret}`);
      if (passHash !== cust.passHash) return jsonRes({ error: "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u062e\u0637\u0623" }, 401);
      const payload = toBase64Url(JSON.stringify({ role: "customer", phone: cust.phone, name: cust.name, exp: Date.now() + 7 * 864e5 }));
      const token = await signToken(payload, secret);
      return jsonRes({ ok: true, customer: { name: cust.name, phone: cust.phone } }, 200, {
        "Set-Cookie": `cust_session=${encodeURIComponent(token)}; ${cookieFlags(request, "/", 604800)}`
      });
    }

    if (path === "/api/customers/logout" && request.method === "POST") {
      return jsonRes({ ok: true }, 200, {
        "Set-Cookie": `cust_session=; ${cookieFlags(request, "/", 0)}`
      });
    }

    if (path === "/api/customers/me" && request.method === "GET") {
      if (!env.STORE_KV) return jsonRes({ customer: null });
      const cookies = parseCookies(request);
      const session = await verifyToken(cookies.cust_session, secret);
      if (!session || session.role !== "customer") return jsonRes({ customer: null });
      const cust = await env.STORE_KV.get(`customer:${session.phone}`, { type: "json" });
      if (!cust || cust.status === "blocked") return jsonRes({ customer: null });
      return jsonRes({ customer: { name: cust.name, phone: cust.phone } });
    }

    if (path === "/api/orders" && request.method === "POST") {
      if (!env.STORE_KV) return jsonRes({ error: "\u064a\u0631\u062c\u0649 \u0631\u0628\u0637 STORE_KV \u0641\u064a Cloudflare \u0623\u0648\u0644\u0627\u064b" }, 503);
      const cookies = parseCookies(request);
      const session = await verifyToken(cookies.cust_session, secret);
      if (!session || session.role !== "customer") return jsonRes({ error: "\u0633\u062c\u0651\u0644 \u062f\u062e\u0648\u0644\u0643 \u0623\u0648\u0644\u0627\u064b" }, 401);
      const body = await request.json().catch(() => ({}));
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return jsonRes({ error: "\u0627\u0644\u0633\u0644\u0629 \u0641\u0627\u0631\u063a\u0629" }, 400);
      const catalog = await getProducts(env, request);
      const normalized = items.map((it) => {
        const p = catalog.find((x) => Number(x.id) === Number(it.id));
        const qty = Math.max(1, Number(it.qty || 1));
        return p ? { id: p.id, name: p.name, price: Number(p.price), qty } : null;
      }).filter(Boolean);
      if (!normalized.length) return jsonRes({ error: "\u0645\u0646\u062a\u062c\u0627\u062a \u063a\u064a\u0631 \u0635\u0627\u0644\u062d\u0629" }, 400);
      const total = normalized.reduce((s, x) => s + x.price * x.qty, 0);
      const order = {
        id: `ORD-${Date.now().toString(36).toUpperCase()}`,
        customerName: session.name,
        customerPhone: session.phone,
        address: String(body.address || "").trim(),
        items: normalized,
        total,
        status: "\u062c\u062f\u064a\u062f",
        createdAt: new Date().toISOString()
      };
      const orders = (await env.STORE_KV.get("orders", { type: "json" })) || [];
      orders.unshift(order);
      await env.STORE_KV.put("orders", JSON.stringify(orders));
      return jsonRes({ ok: true, order }, 201);
    }

    const apiPrefix = `/${adminSlug}/api`;
    if (path.startsWith(apiPrefix)) {
      const sub = path.slice(apiPrefix.length);
      if (sub === "/login" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const expectedUser = env.ADMIN_USER || "admin";
        const expectedPass = env.ADMIN_PASS || "";
        if (!expectedPass || body.username !== expectedUser || body.password !== expectedPass) {
          return jsonRes({ error: "\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062a\u062e\u062f\u0645 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u062e\u0637\u0623" }, 401);
        }
        const payload = toBase64Url(JSON.stringify({ role: "admin", user: expectedUser, exp: Date.now() + 24 * 3600e3 }));
        const token = await signToken(payload, secret);
        return jsonRes({ ok: true }, 200, {
          "Set-Cookie": `admin_session=${encodeURIComponent(token)}; ${cookieFlags(request, `/${adminSlug}`, 86400)}`
        });
      }
      if (sub === "/logout" && request.method === "POST") {
        return jsonRes({ ok: true }, 200, {
          "Set-Cookie": `admin_session=; ${cookieFlags(request, `/${adminSlug}`, 0)}`
        });
      }

      const cookies = parseCookies(request);
      const adminSession = await verifyToken(cookies.admin_session, secret);
      if (!adminSession || adminSession.role !== "admin") return jsonRes({ error: "Unauthorized" }, 401);

      if (sub === "/products" && request.method === "GET") return jsonRes(await getProducts(env, request));
      if (sub === "/products" && request.method === "POST") {
        const list = await getProducts(env, request);
        const body = await request.json();
        const nextId = list.reduce((m, x) => Math.max(m, Number(x.id || 0)), 0) + 1;
        const item = {
          id: nextId,
          name: String(body.name || "").trim(),
          desc: String(body.desc || "").trim(),
          price: Number(body.price || 0),
          image: sanitizeImage(body.image)
        };
        list.push(item);
        await env.STORE_KV.put("products", JSON.stringify(list));
        return jsonRes(item, 201);
      }
      if (sub.startsWith("/products/") && request.method === "PUT") {
        const id = Number(sub.split("/")[2]);
        const list = await getProducts(env, request);
        const body = await request.json();
        const idx = list.findIndex((x) => Number(x.id) === id);
        if (idx === -1) return jsonRes({ error: "Not found" }, 404);
        list[idx] = {
          ...list[idx],
          name: body.name ?? list[idx].name,
          desc: body.desc ?? list[idx].desc,
          price: Number(body.price ?? list[idx].price),
          image: body.image ? sanitizeImage(body.image) : list[idx].image
        };
        await env.STORE_KV.put("products", JSON.stringify(list));
        return jsonRes(list[idx]);
      }
      if (sub.startsWith("/products/") && request.method === "DELETE") {
        const id = Number(sub.split("/")[2]);
        const list = (await getProducts(env, request)).filter((x) => Number(x.id) !== id);
        await env.STORE_KV.put("products", JSON.stringify(list));
        return jsonRes({ ok: true });
      }

      if (sub === "/orders" && request.method === "GET") {
        return jsonRes((await env.STORE_KV.get("orders", { type: "json" })) || []);
      }
      if (sub.startsWith("/orders/") && request.method === "PUT") {
        const orderId = decodeURIComponent(sub.split("/")[2] || "");
        const body = await request.json().catch(() => ({}));
        const orders = (await env.STORE_KV.get("orders", { type: "json" })) || [];
        const idx = orders.findIndex((o) => String(o.id) === orderId);
        if (idx === -1) return jsonRes({ error: "Not found" }, 404);
        if (body.status) orders[idx].status = String(body.status);
        if (typeof body.address === "string") orders[idx].address = body.address.trim();
        await env.STORE_KV.put("orders", JSON.stringify(orders));
        return jsonRes(orders[idx]);
      }
      if (sub.startsWith("/orders/") && request.method === "DELETE") {
        const orderId = decodeURIComponent(sub.split("/")[2] || "");
        const orders = ((await env.STORE_KV.get("orders", { type: "json" })) || []).filter((o) => String(o.id) !== orderId);
        await env.STORE_KV.put("orders", JSON.stringify(orders));
        return jsonRes({ ok: true });
      }

      if (sub === "/customers" && request.method === "GET") {
        return jsonRes(await listCustomers(env));
      }
      if (sub.startsWith("/customers/") && request.method === "PUT") {
        const phone = String(sub.split("/")[2] || "").replace(/\D/g, "");
        const key = `customer:${phone}`;
        const cust = await env.STORE_KV.get(key, { type: "json" });
        if (!cust) return jsonRes({ error: "Not found" }, 404);
        const body = await request.json().catch(() => ({}));
        if (typeof body.name === "string" && body.name.trim()) cust.name = body.name.trim();
        if (body.status === "active" || body.status === "blocked") cust.status = body.status;
        await env.STORE_KV.put(key, JSON.stringify(cust));
        return jsonRes({ ok: true, customer: { name: cust.name, phone: cust.phone, status: cust.status } });
      }
      if (sub.startsWith("/customers/") && request.method === "DELETE") {
        const phone = String(sub.split("/")[2] || "").replace(/\D/g, "");
        await env.STORE_KV.delete(`customer:${phone}`);
        return jsonRes({ ok: true });
      }
    }

    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    const ct = contentTypeFor(path);
    if (ct) headers.set("Content-Type", ct);

    if (path.startsWith("/images/") || path.startsWith("/assets/")) {
      headers.set("Cache-Control", "public, max-age=604800, immutable");
    } else if (path === "/site-config.json" || path === "/manifest.json") {
      headers.set("Cache-Control", "public, max-age=86400");
    } else if (path === "/sw.js" || path === "/products.json" || path === "/orders.json") {
      headers.set("Cache-Control", "no-store, must-revalidate");
    }

    if (response.status !== 404 || path.includes(".")) {
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    const fallback = await env.ASSETS.fetch(new Request(new URL("/index.html", request.url), request));
    const fbHeaders = new Headers(fallback.headers);
    fbHeaders.set("Content-Type", "text/html; charset=utf-8");
    return new Response(fallback.body, { status: fallback.status, statusText: fallback.statusText, headers: fbHeaders });
  }
};