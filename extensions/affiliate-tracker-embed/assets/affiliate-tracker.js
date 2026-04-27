/**
 * Affiliate Tracker — Cookie Persistence Script
 *
 * Este script se ejecuta en el storefront del comerciante via Theme App Extension.
 * Detecta el parámetro ?ref= en la URL y persiste el código del afiliado
 * en una cookie que luego será leída por el Web Pixel en checkout_completed.
 *
 * Seguridad:
 * - Sanitización: Solo acepta caracteres alfanuméricos, guiones y guiones bajos
 * - Longitud: Mínimo 2, máximo 50 caracteres
 * - Cookie: HttpOnly NO (debe ser legible por el Web Pixel), SameSite=Lax, Secure
 */
(function () {
  "use strict";

  var params = new URLSearchParams(window.location.search);
  var ref = params.get("ref");

  if (!ref) return;

  // Sanitizar: solo alfanumérico, guiones y guiones bajos, 2-50 chars
  ref = ref.trim();
  if (!/^[A-Za-z0-9_-]{2,50}$/.test(ref)) return;

  // Configurar cookie con expiración de 30 días
  var COOKIE_DAYS = 30;
  var expires = new Date(Date.now() + COOKIE_DAYS * 24 * 60 * 60 * 1000).toUTCString();

  document.cookie =
    "affiliate_ref=" +
    encodeURIComponent(ref) +
    ";path=/;expires=" +
    expires +
    ";SameSite=Lax;Secure";
})();
