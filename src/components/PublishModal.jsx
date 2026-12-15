import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  CheckCircle2,
  ShieldCheck,
  ArrowRight,
  Globe,
  CreditCard,
  Mail,
  User,
  KeyRound,
  Copy,
  Check,
  Eye,
  EyeOff,
} from 'lucide-react';
import { formatMXN, slugifyBrand } from '../utils/formatters.js';
import { PHOTO_PRESETS } from '../data/presets.js';
import { useBuilderStore } from '../stores/useBuilderStore.js';
import { useUIStore } from '../stores/useUIStore.js';
import { useModalBehavior } from '../hooks/useModalBehavior.js';

export default function PublishModal() {
  const dialogRef = useRef(null);
  const fullNameInputRef = useRef(null);
  const emailInputRef = useRef(null);
  const passwordInputRef = useRef(null);

  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});

  const isOpen = useUIStore((s) => s.activeModal === 'publish');
  const closeModal = useUIStore((s) => s.closeModal);
  const publishForm = useUIStore((s) => s.publishForm);
  const publishStatus = useUIStore((s) => s.publishStatus);
  const updatePublishForm = useUIStore((s) => s.updatePublishForm);
  const toggleMagicLink = useUIStore((s) => s.toggleMagicLink);
  const submitPublishCheckout = useUIStore((s) => s.submitPublishCheckout);
  const copyStoreUrl = useUIStore((s) => s.copyStoreUrl);

  const brandName = useBuilderStore((s) => s.brandName);
  const themeColor = useBuilderStore((s) => s.themeColor);
  const productName = useBuilderStore((s) => s.productName);
  const productPrice = useBuilderStore((s) => s.productPrice);
  const productImage = useBuilderStore((s) => s.productImage);

  useModalBehavior(isOpen, dialogRef);

  useEffect(() => {
    if (!isOpen) {
      setShowPassword(false);
      setErrors({});
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const { fullName, email, password, useMagicLink } = publishForm;
  const { isProcessing, isSuccess, copiedUrl, errorMessage, publishedStoreUrl } = publishStatus;

  const brandSlug = slugifyBrand(brandName);
  const storeUrl = publishedStoreUrl || `https://${brandSlug}.vendefacil.online`;
  const displayProduct = productName.trim() || 'Producto Estrella';

  const handleCheckout = (e) => {
    e.preventDefault();
    const nextErrors = {};
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      nextErrors.fullName = 'Escribe tu nombre completo.';
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextErrors.email = 'Ingresa un correo electrónico válido.';
    }
    if (!useMagicLink && password.length < 8) {
      nextErrors.password = 'La contraseña debe tener al menos 8 caracteres.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.fullName) fullNameInputRef.current?.focus();
      else if (nextErrors.email) emailInputRef.current?.focus();
      else if (nextErrors.password) passwordInputRef.current?.focus();
      return;
    }

    setErrors({});
    const matchedPreset = PHOTO_PRESETS.find(
      (p) => p.previewImageUrl === productImage || p.imageUrl === productImage
    );
    submitPublishCheckout({
      brandName: brandName.trim() || 'Mi Tienda',
      slug: brandSlug,
      themeId: themeColor?.id || 'pine',
      productName: displayProduct,
      productPrice,
      presetId: matchedPreset?.id || 'preset-bag',
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="publish-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#14151A]/55 backdrop-blur-sm"
    >
      <div className="absolute inset-0" onClick={closeModal} />

      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative w-full max-w-lg bg-white rounded-2xl shadow-modal border border-[#E6E4DF] p-6 sm:p-8 z-10 max-h-[92vh] overflow-y-auto focus:outline-none"
      >
        <button
          type="button"
          onClick={closeModal}
          className="absolute top-5 right-5 p-2 text-[#52525B] hover:text-[#14151A] hover:bg-[#F3F1ED] rounded-lg transition-colors cursor-pointer"
          aria-label="Cerrar ventana"
        >
          <X className="w-5 h-5" />
        </button>

        {isSuccess ? (
          <div className="py-4 text-center space-y-5">
            <div className="w-14 h-14 bg-[#EEF6F5] text-[#156563] rounded-2xl flex items-center justify-center mx-auto border border-[#D6ECEA]">
              <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
            </div>

            <div>
              <h3 id="publish-modal-title" className="text-[22px] font-bold text-[#14151A] tracking-[-0.015em]">
                Tu tienda de prueba está lista
              </h3>
              <p className="text-[14px] text-[#4B4B52] mt-1">
                Activamos tu subdominio y guardamos tu producto inicial.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#FAFAF9] border border-[#E6E4DF] text-left">
              <span className="text-[11px] font-semibold text-[#6E6D74] uppercase tracking-wider block mb-1.5">
                Enlace de tu tienda
              </span>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#14151A] text-[13.5px] truncate">
                  {storeUrl}
                </span>
                <button
                  type="button"
                  onClick={() => copyStoreUrl(storeUrl)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#D5D1C9] bg-white hover:border-[#14151A] text-[12px] font-semibold text-[#14151A] shrink-0 cursor-pointer transition-colors"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#156563]" aria-hidden="true" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copiar</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="p-4 bg-[#FAF9F7] rounded-xl border border-[#E6E4DF] text-[13px] text-[#4B4B52] text-left">
              Enviamos el enlace de acceso a tu panel al correo{' '}
              <strong className="text-[#14151A] font-semibold">{email || 'indicado'}</strong>.
            </div>

            <button
              type="button"
              onClick={closeModal}
              className="w-full py-3 bg-[#156563] hover:bg-[#104E4D] text-white font-semibold text-[14px] rounded-lg transition-colors cursor-pointer"
            >
              Volver a la tienda de muestra
            </button>
          </div>
        ) : (
          <form onSubmit={handleCheckout} noValidate className="space-y-4">
            <div className="pr-8">
              <h3 id="publish-modal-title" className="text-[22px] font-bold text-[#14151A] tracking-[-0.015em]">
                Publicar “{brandName || 'Mi Tienda'}”
              </h3>
              <p className="text-[13.5px] text-[#4B4B52] mt-1">
                Crea tu acceso para administrar pedidos, catálogo y Mercado Pago.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#FAF9F7] border border-[#E6E4DF] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-[#EEF6F5] text-[#156563] flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <span className="font-semibold text-[#14151A] text-[13px] block truncate">
                    {brandSlug}.vendefacil.online
                  </span>
                  <span className="text-[#4B4B52] text-[12px] block truncate tabular-nums">
                    {displayProduct} · {formatMXN(productPrice)}
                  </span>
                  <span className="text-[#6E6D74] text-[11.5px] block">
                    Plan Lite · Cancela cuando quieras
                  </span>
                </div>
              </div>
              <span className="font-bold text-[#14151A] text-[13.5px] tabular-nums shrink-0">
                $99 MXN/mes
              </span>
            </div>

            <div className="space-y-3.5">
              <div>
                <label htmlFor="publish-fullname" className="block text-[12.5px] font-medium text-[#14151A] mb-1">
                  Nombre completo
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6E6D74]" aria-hidden="true" />
                  <input
                    id="publish-fullname"
                    ref={fullNameInputRef}
                    type="text"
                    required
                    autoComplete="name"
                    value={fullName}
                    aria-invalid={Boolean(errors.fullName)}
                    aria-describedby={errors.fullName ? 'publish-fullname-error' : undefined}
                    onChange={(e) => {
                      updatePublishForm({ fullName: e.target.value });
                      if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: undefined }));
                    }}
                    placeholder="Sofía Mendoza"
                    className="w-full pl-9 pr-3.5 py-2.5 bg-white border border-[#DCD9D2] rounded-lg text-[14px] text-[#14151A] focus:outline-none focus:border-[#156563] focus:ring-2 focus:ring-[#156563]/15 transition-colors placeholder:text-[#6E6D74]"
                  />
                </div>
                {errors.fullName && (
                  <p id="publish-fullname-error" role="alert" className="mt-1 text-[12px] font-medium text-[#B42318]">
                    {errors.fullName}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="publish-email" className="block text-[12.5px] font-medium text-[#14151A] mb-1">
                  Correo electrónico (para pedidos y acceso)
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6E6D74]" aria-hidden="true" />
                  <input
                    id="publish-email"
                    ref={emailInputRef}
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    aria-invalid={Boolean(errors.email)}
                    aria-describedby={errors.email ? 'publish-email-error' : undefined}
                    onChange={(e) => {
                      updatePublishForm({ email: e.target.value });
                      if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }));
                    }}
                    placeholder="sofia@mitienda.com"
                    className="w-full pl-9 pr-3.5 py-2.5 bg-white border border-[#DCD9D2] rounded-lg text-[14px] text-[#14151A] focus:outline-none focus:border-[#156563] focus:ring-2 focus:ring-[#156563]/15 transition-colors placeholder:text-[#6E6D74]"
                  />
                </div>
                {errors.email && (
                  <p id="publish-email-error" role="alert" className="mt-1 text-[12px] font-medium text-[#B42318]">
                    {errors.email}
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  {useMagicLink ? (
                    <span className="text-[12.5px] font-medium text-[#14151A]">
                      Acceso al panel
                    </span>
                  ) : (
                    <label htmlFor="publish-password" className="text-[12.5px] font-medium text-[#14151A]">
                      Contraseña de acceso al panel
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      toggleMagicLink();
                      if (errors.password) setErrors((prev) => ({ ...prev, password: undefined }));
                    }}
                    className="text-[12px] font-medium text-[#156563] hover:underline cursor-pointer rounded-sm"
                  >
                    {useMagicLink ? 'Usar contraseña' : 'Entrar con enlace al correo'}
                  </button>
                </div>

                {useMagicLink ? (
                  <div className="p-3 bg-[#EEF6F5] rounded-lg border border-[#D6ECEA] text-[12.5px] text-[#104E4D] flex items-start gap-2">
                    <Mail className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Te enviaremos un enlace de un clic a tu correo cada vez que quieras abrir tu panel, sin recordar contraseñas.
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="relative">
                      <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6E6D74]" aria-hidden="true" />
                      <input
                        id="publish-password"
                        ref={passwordInputRef}
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={password}
                        aria-invalid={Boolean(errors.password)}
                        aria-describedby={errors.password ? 'publish-password-error' : undefined}
                        onChange={(e) => {
                          updatePublishForm({ password: e.target.value });
                          if (errors.password) setErrors((prev) => ({ ...prev, password: undefined }));
                        }}
                        placeholder="Mínimo 8 caracteres"
                        className="w-full pl-9 pr-10 py-2.5 bg-white border border-[#DCD9D2] rounded-lg text-[14px] text-[#14151A] focus:outline-none focus:border-[#156563] focus:ring-2 focus:ring-[#156563]/15 transition-colors placeholder:text-[#6E6D74]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                        aria-pressed={showPassword}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-[#6E6D74] hover:text-[#14151A] hover:bg-[#F3F1ED] transition-colors cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {errors.password && (
                      <p id="publish-password-error" role="alert" className="mt-1 text-[12px] font-medium text-[#B42318]">
                        {errors.password}
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="pt-2">
              {errorMessage && (
                <p
                  role="alert"
                  className="mb-3 text-[12.5px] font-medium text-[#B42318] bg-[#FEF3F2] border border-[#FECDCA] rounded-lg px-3 py-2"
                >
                  {errorMessage}
                </p>
              )}
              <button
                type="submit"
                disabled={isProcessing}
                className="w-full py-3 px-5 bg-[#156563] hover:bg-[#104E4D] text-white font-semibold text-[14px] rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-70 cursor-pointer"
              >
                {isProcessing ? (
                  <span>Conectando con Mercado Pago...</span>
                ) : (
                  <>
                    <CreditCard className="w-4 h-4" aria-hidden="true" />
                    <span>Pagar $99 MXN con Mercado Pago</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>

              <div className="mt-3 flex items-center justify-center gap-1.5 text-[12px] text-[#6E6D74]">
                <ShieldCheck className="w-4 h-4 text-[#156563]" aria-hidden="true" />
                <span>Transacción cifrada · Cancela cuando quieras</span>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
