const AttiaSecurity = (() => {
  function escapeHtml(v) {
    return String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
  function safeImageUrl(src) {
    const clean = String(src || "").trim();
    if (!clean) return "./images/logo.svg";
    if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(clean)) return clean;
    if (clean.startsWith("./") || clean.startsWith("images/") || clean.startsWith("/")) return clean;
    if (/^https:\/\//i.test(clean)) return clean;
    return "./images/logo.svg";
  }
  return { escapeHtml, safeImageUrl };
})();