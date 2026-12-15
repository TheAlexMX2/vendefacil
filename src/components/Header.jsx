import React from 'react';
import { Menu, X } from 'lucide-react';
import { useUIStore } from '../stores/useUIStore.js';

export default function Header() {
  const mobileMenuOpen = useUIStore((s) => s.mobileMenuOpen);
  const setMobileMenuOpen = useUIStore((s) => s.setMobileMenuOpen);
  const toggleMobileMenu = useUIStore((s) => s.toggleMobileMenu);
  const openLoginModal = useUIStore((s) => s.openLoginModal);

  return (
    <header className="sticky top-0 z-40 w-full bg-[#F6F4F1]/95 backdrop-blur-sm border-b border-[#E6E4DF]">
      <div className="max-w-[1240px] mx-auto px-5 sm:px-8">
        <div className="flex items-center justify-between h-14 sm:h-[60px]">
          <a href="#" className="flex items-center gap-2.5 group rounded-lg">
            <span className="w-8 h-8 rounded-lg bg-[#14151A] text-white flex items-center justify-center shrink-0">
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" aria-hidden="true">
                <path
                  d="M6 7.5L11.4 17.5H12.6L18 7.5"
                  stroke="#FFFFFF"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M15.2 9.8L18.2 7.5"
                  stroke="#2D9B97"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <span className="text-[19px] font-bold tracking-[-0.02em] text-[#14151A]">
              VendeFácil
            </span>
          </a>

          <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-6">
            <a
              href="#como-funciona"
              className="py-1.5 px-1 rounded-md text-[14px] font-medium text-[#3F3F46] hover:text-[#14151A] transition-colors"
            >
              Cómo funciona
            </a>
            <a
              href="#precios"
              className="py-1.5 px-1 rounded-md text-[14px] font-medium text-[#3F3F46] hover:text-[#14151A] transition-colors"
            >
              Precios
            </a>
            <a
              href="#ejemplos"
              className="py-1.5 px-1 rounded-md text-[14px] font-medium text-[#3F3F46] hover:text-[#14151A] transition-colors"
            >
              Ejemplos
            </a>
            <button
              type="button"
              onClick={openLoginModal}
              className="py-1.5 px-1 rounded-md text-[14px] font-medium text-[#14151A] hover:text-[#156563] transition-colors cursor-pointer"
            >
              Iniciar sesión
            </button>
            <a
              href="#creador"
              className="inline-flex items-center justify-center px-4 py-2 bg-[#156563] hover:bg-[#104E4D] text-white text-[14px] font-semibold rounded-lg transition-colors cursor-pointer"
            >
              Crear mi tienda
            </a>
          </nav>

          <div className="flex md:hidden items-center gap-2">
            <button
              type="button"
              onClick={openLoginModal}
              className="min-h-[40px] px-3.5 py-2 text-[13px] font-semibold text-[#14151A] border border-[#D5D1C9] rounded-lg bg-white cursor-pointer"
            >
              Acceder
            </button>
            <button
              type="button"
              onClick={toggleMobileMenu}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[#14151A] hover:bg-[#F3F1ED] rounded-lg transition-colors cursor-pointer"
              aria-label={mobileMenuOpen ? 'Cerrar menú' : 'Abrir menú'}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>

      {mobileMenuOpen && (
        <div
          id="mobile-menu"
          className="md:hidden w-full border-t border-[#E6E4DF] bg-white shadow-md"
        >
          <nav aria-label="Menú móvil" className="max-w-[1240px] mx-auto px-5 py-4 flex flex-col space-y-1">
            <a
              href="#como-funciona"
              onClick={() => setMobileMenuOpen(false)}
              className="px-2 py-2.5 rounded-lg text-[15px] font-medium text-[#14151A] hover:text-[#156563] hover:bg-[#FAF9F7]"
            >
              Cómo funciona
            </a>
            <a
              href="#precios"
              onClick={() => setMobileMenuOpen(false)}
              className="px-2 py-2.5 rounded-lg text-[15px] font-medium text-[#14151A] hover:text-[#156563] hover:bg-[#FAF9F7]"
            >
              Precios ($99 MXN)
            </a>
            <a
              href="#ejemplos"
              onClick={() => setMobileMenuOpen(false)}
              className="px-2 py-2.5 rounded-lg text-[15px] font-medium text-[#14151A] hover:text-[#156563] hover:bg-[#FAF9F7]"
            >
              Ejemplos interactivos
            </a>
            <div className="pt-3">
              <a
                href="#creador"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full flex items-center justify-center py-3 bg-[#156563] hover:bg-[#104E4D] text-white font-semibold text-[14px] rounded-lg transition-colors"
              >
                Crear mi tienda
              </a>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
