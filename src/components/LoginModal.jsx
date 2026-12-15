import React, { useEffect, useRef, useState } from 'react';
import { X, Lock, Mail, ArrowRight, CheckCircle2, ShieldCheck, Eye, EyeOff } from 'lucide-react';
import { useUIStore } from '../stores/useUIStore.js';
import { useModalBehavior } from '../hooks/useModalBehavior.js';

export default function LoginModal() {
  const dialogRef = useRef(null);
  const emailInputRef = useRef(null);

  const [showPassword, setShowPassword] = useState(false);
  const [resetMessage, setResetMessage] = useState('');

  const isOpen = useUIStore((s) => s.activeModal === 'login');
  const closeModal = useUIStore((s) => s.closeModal);
  const loginForm = useUIStore((s) => s.loginForm);
  const loginStatus = useUIStore((s) => s.loginStatus);
  const updateLoginForm = useUIStore((s) => s.updateLoginForm);
  const requestPasswordReset = useUIStore((s) => s.requestPasswordReset);
  const submitLogin = useUIStore((s) => s.submitLogin);

  useModalBehavior(isOpen, dialogRef);

  useEffect(() => {
    if (!isOpen) {
      setShowPassword(false);
      setResetMessage('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const { email, password } = loginForm;
  const { isLoading, isSuccess, resetSent, errorMessage } = loginStatus;

  const handleSubmit = (e) => {
    e.preventDefault();
    submitLogin();
  };

  const handlePasswordReset = () => {
    const trimmed = email.trim();
    if (trimmed.includes('@')) {
      setResetMessage(`Enviamos un enlace de recuperación a ${trimmed}.`);
    } else {
      setResetMessage(
        'Escribe tu correo arriba y vuelve a pulsar para enviarte el enlace de recuperación.'
      );
      emailInputRef.current?.focus();
    }
    requestPasswordReset();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#14151A]/55 backdrop-blur-sm"
    >
      <div className="absolute inset-0" onClick={closeModal} />

      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative w-full max-w-md bg-white rounded-2xl shadow-modal border border-[#E6E4DF] p-6 sm:p-7 z-10 focus:outline-none"
      >
        <div className="flex items-start justify-between mb-6">
          <div>
            <h3 id="login-modal-title" className="font-bold text-[#14151A] text-[20px] tracking-[-0.015em]">
              Iniciar sesión
            </h3>
            <p className="text-[13px] text-[#4B4B52] mt-0.5">
              Panel de control de tu tienda VendeFácil
            </p>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="p-2 text-[#52525B] hover:text-[#14151A] hover:bg-[#F3F1ED] rounded-lg transition-colors cursor-pointer"
            aria-label="Cerrar modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isSuccess ? (
          <div className="py-8 text-center">
            <div className="w-12 h-12 bg-[#EEF6F5] text-[#156563] rounded-full flex items-center justify-center mx-auto mb-3">
              <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
            </div>
            <h4 className="text-[17px] font-bold text-[#14151A]">Acceso verificado</h4>
            <p className="text-[13.5px] text-[#4B4B52] mt-1">
              Abriendo el panel de tu tienda...
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-[12.5px] font-medium text-[#14151A] mb-1">
                Correo electrónico
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6E6D74]" aria-hidden="true" />
                <input
                  id="login-email"
                  ref={emailInputRef}
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => updateLoginForm({ email: e.target.value })}
                  placeholder="ejemplo@mitienda.com"
                  className="w-full pl-9 pr-3.5 py-2.5 bg-white border border-[#DCD9D2] rounded-lg text-[14px] text-[#14151A] focus:outline-none focus:border-[#156563] focus:ring-2 focus:ring-[#156563]/15 transition-colors placeholder:text-[#6E6D74]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="login-password" className="text-[12.5px] font-medium text-[#14151A]">
                  Contraseña
                </label>
                <button
                  type="button"
                  onClick={handlePasswordReset}
                  className="text-[12px] font-medium text-[#156563] hover:underline cursor-pointer rounded-sm"
                >
                  ¿Olvidaste tu contraseña?
                </button>
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6E6D74]" aria-hidden="true" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => updateLoginForm({ password: e.target.value })}
                  placeholder="••••••••"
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
              {resetSent && resetMessage && (
                <p
                  role="status"
                  className="mt-2 text-[12px] text-[#104E4D] bg-[#EEF6F5] px-3 py-2 rounded-lg border border-[#D6ECEA]"
                >
                  {resetMessage}
                </p>
              )}
            </div>

            {errorMessage && (
              <p
                role="alert"
                className="text-[12.5px] font-medium text-[#B42318] bg-[#FEF3F2] border border-[#FECDCA] rounded-lg px-3 py-2"
              >
                {errorMessage}
              </p>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3 px-4 bg-[#156563] hover:bg-[#104E4D] text-white font-semibold text-[14px] rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-70 cursor-pointer"
            >
              {isLoading ? (
                <span>Entrando...</span>
              ) : (
                <>
                  <span>Entrar a mi tienda</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </>
              )}
            </button>

            <div className="pt-1 flex items-center justify-center gap-1.5 text-[12px] text-[#6E6D74]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#156563]" aria-hidden="true" />
              <span>Conexión cifrada SSL de 256 bits</span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
