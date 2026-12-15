import React from 'react';
import { Check, X } from 'lucide-react';
import Header from './components/Header.jsx';
import Hero from './components/Hero.jsx';
import PhoneMockup from './components/PhoneMockup.jsx';
import HowItWorks from './components/HowItWorks.jsx';
import Pricing from './components/Pricing.jsx';
import StoreExamples from './components/StoreExamples.jsx';
import Footer from './components/Footer.jsx';
import PublishModal from './components/PublishModal.jsx';
import LoginModal from './components/LoginModal.jsx';
import { useUIStore } from './stores/useUIStore.js';

export default function App() {
  const toastMessage = useUIStore((s) => s.toastMessage);
  const clearToast = useUIStore((s) => s.clearToast);

  return (
    <div className="min-h-screen bg-[#F6F4F1] flex flex-col text-[#14151A]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:px-4 focus:py-2 focus:bg-[#156563] focus:text-white focus:rounded-lg focus:text-[13.5px] focus:font-semibold focus:shadow-modal"
      >
        Saltar al contenido principal
      </a>

      <Header />

      <main id="main-content" className="flex-1">
        <Hero>
          <PhoneMockup />
        </Hero>

        <HowItWorks />

        <Pricing />

        <StoreExamples />
      </main>

      <Footer />

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:bottom-6 sm:right-6 max-w-md sm:max-w-sm z-50 bg-[#14151A] text-white px-4 py-3 rounded-xl shadow-modal border border-white/10 flex items-center justify-between gap-2.5 text-[13px] font-medium"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Check className="w-4 h-4 text-[#5CC4BF] shrink-0" strokeWidth={2.5} aria-hidden="true" />
            <span className="leading-snug">{toastMessage}</span>
          </div>
          <button
            type="button"
            onClick={clearToast}
            aria-label="Cerrar notificación"
            className="p-1 -mr-1 rounded-md text-[#D4D2CC] hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <PublishModal />

      <LoginModal />
    </div>
  );
}
