import { create } from 'zustand';
import {
  isBackendConfigured,
  loginMerchant,
  publishStore,
  requestPasswordResetEmail,
} from '../lib/api.js';

let toastTimeoutId = null;
let publishCheckoutTimeoutId = null;
let copyUrlTimeoutId = null;
let loginTimeoutId = null;
let loginCloseTimeoutId = null;

export const useUIStore = create((set) => ({
  activeModal: null, // 'publish' | 'login' | 'legal' | null
  activeLegalDoc: null,
  mobileMenuOpen: false,
  toastMessage: null,

  publishForm: {
    fullName: '',
    email: '',
    password: '',
    useMagicLink: false,
  },
  publishStatus: {
    isProcessing: false,
    isSuccess: false,
    copiedUrl: false,
    errorMessage: null,
    publishedStoreUrl: null,
    checkoutUrl: null,
  },

  loginForm: {
    email: '',
    password: '',
  },
  loginStatus: {
    isLoading: false,
    isSuccess: false,
    resetSent: false,
    errorMessage: null,
  },

  setMobileMenuOpen: (isOpen) => set({ mobileMenuOpen: isOpen }),
  toggleMobileMenu: () =>
    set((state) => ({ mobileMenuOpen: !state.mobileMenuOpen })),

  openPublishModal: () => {
    clearTimeout(publishCheckoutTimeoutId);
    clearTimeout(copyUrlTimeoutId);
    set({
      activeModal: 'publish',
      mobileMenuOpen: false,
      publishStatus: {
        isProcessing: false,
        isSuccess: false,
        copiedUrl: false,
        errorMessage: null,
        publishedStoreUrl: null,
        checkoutUrl: null,
      },
    });
  },

  openLoginModal: () => {
    clearTimeout(loginTimeoutId);
    clearTimeout(loginCloseTimeoutId);
    set({
      activeModal: 'login',
      mobileMenuOpen: false,
      loginStatus: {
        isLoading: false,
        isSuccess: false,
        resetSent: false,
        errorMessage: null,
      },
    });
  },

  openLegalModal: (doc) =>
    set({
      activeModal: 'legal',
      activeLegalDoc: doc,
    }),

  closeModal: () => {
    clearTimeout(publishCheckoutTimeoutId);
    clearTimeout(copyUrlTimeoutId);
    clearTimeout(loginTimeoutId);
    clearTimeout(loginCloseTimeoutId);
    set({
      activeModal: null,
      activeLegalDoc: null,
    });
  },

  showToast: (message, duration = 3200) => {
    clearTimeout(toastTimeoutId);
    set({ toastMessage: message });
    toastTimeoutId = setTimeout(() => {
      set({ toastMessage: null });
    }, duration);
  },

  clearToast: () => {
    clearTimeout(toastTimeoutId);
    set({ toastMessage: null });
  },

  updatePublishForm: (patch) =>
    set((state) => ({
      publishForm: { ...state.publishForm, ...patch },
      publishStatus: { ...state.publishStatus, errorMessage: null },
    })),

  toggleMagicLink: () =>
    set((state) => ({
      publishForm: {
        ...state.publishForm,
        useMagicLink: !state.publishForm.useMagicLink,
      },
      publishStatus: { ...state.publishStatus, errorMessage: null },
    })),

  submitPublishCheckout: async (builderSnapshot) => {
    clearTimeout(publishCheckoutTimeoutId);

    if (isBackendConfigured() && builderSnapshot) {
      set((state) => ({
        publishStatus: {
          ...state.publishStatus,
          isProcessing: true,
          errorMessage: null,
        },
      }));

      try {
        const state = useUIStore.getState();
        const { fullName, email, password, useMagicLink } = state.publishForm;
        const res = await publishStore({
          fullName: fullName.trim(),
          email: email.trim(),
          authMode: useMagicLink ? 'magic_link' : 'password',
          ...(useMagicLink ? {} : { password }),
          brandName: builderSnapshot.brandName,
          slug: builderSnapshot.slug,
          themeId: builderSnapshot.themeId || 'pine',
          product: {
            name: builderSnapshot.productName,
            priceMxn: builderSnapshot.productPrice > 0 ? builderSnapshot.productPrice : 99,
            presetId: builderSnapshot.presetId || 'preset-bag',
          },
        });

        set((s) => ({
          publishStatus: {
            ...s.publishStatus,
            isProcessing: false,
            isSuccess: true,
            publishedStoreUrl: res.storeUrl,
            checkoutUrl: res.checkoutUrl,
          },
        }));
      } catch (err) {
        set((s) => ({
          publishStatus: {
            ...s.publishStatus,
            isProcessing: false,
            errorMessage: err instanceof Error ? err.message : 'No se pudo publicar la tienda.',
          },
        }));
      }
      return;
    }

    set((state) => ({
      publishStatus: { ...state.publishStatus, isProcessing: true, errorMessage: null },
    }));
    publishCheckoutTimeoutId = setTimeout(() => {
      set((state) => ({
        publishStatus: {
          ...state.publishStatus,
          isProcessing: false,
          isSuccess: true,
        },
      }));
    }, 900);
  },

  copyStoreUrl: (storeUrl) => {
    if (navigator.clipboard?.writeText) {
      Promise.resolve(navigator.clipboard.writeText(storeUrl)).catch(() => {});
    }
    clearTimeout(copyUrlTimeoutId);
    set((state) => ({
      publishStatus: { ...state.publishStatus, copiedUrl: true },
    }));
    copyUrlTimeoutId = setTimeout(() => {
      set((state) => ({
        publishStatus: { ...state.publishStatus, copiedUrl: false },
      }));
    }, 2000);
  },

  updateLoginForm: (patch) =>
    set((state) => ({
      loginForm: { ...state.loginForm, ...patch },
      loginStatus: { ...state.loginStatus, errorMessage: null },
    })),

  requestPasswordReset: () => {
    const email = useUIStore.getState().loginForm.email.trim();
    if (isBackendConfigured() && email.includes('@')) {
      requestPasswordResetEmail(email).catch(() => {});
    }
    set((state) => ({
      loginStatus: { ...state.loginStatus, resetSent: true },
    }));
  },

  submitLogin: async () => {
    clearTimeout(loginTimeoutId);
    clearTimeout(loginCloseTimeoutId);

    if (isBackendConfigured()) {
      set((state) => ({
        loginStatus: { ...state.loginStatus, isLoading: true, errorMessage: null },
      }));

      try {
        const { email, password } = useUIStore.getState().loginForm;
        await loginMerchant({ email: email.trim(), password });
        set((state) => ({
          loginStatus: {
            ...state.loginStatus,
            isLoading: false,
            isSuccess: true,
          },
        }));
        loginCloseTimeoutId = setTimeout(() => {
          set((state) => ({
            activeModal: state.activeModal === 'login' ? null : state.activeModal,
            loginStatus: { ...state.loginStatus, isSuccess: false },
          }));
        }, 1400);
      } catch (err) {
        set((state) => ({
          loginStatus: {
            ...state.loginStatus,
            isLoading: false,
            errorMessage: err instanceof Error ? err.message : 'Correo o contraseña incorrectos.',
          },
        }));
      }
      return;
    }

    set((state) => ({
      loginStatus: { ...state.loginStatus, isLoading: true, errorMessage: null },
    }));
    loginTimeoutId = setTimeout(() => {
      set((state) => ({
        loginStatus: {
          ...state.loginStatus,
          isLoading: false,
          isSuccess: true,
        },
      }));
      loginCloseTimeoutId = setTimeout(() => {
        set((state) => ({
          activeModal: state.activeModal === 'login' ? null : state.activeModal,
          loginStatus: { ...state.loginStatus, isSuccess: false },
        }));
      }, 1400);
    }, 700);
  },
}));

if (typeof window !== 'undefined') {
  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      const state = useUIStore.getState();
      if (state.activeModal !== null) {
        state.closeModal();
      } else if (state.mobileMenuOpen) {
        state.setMobileMenuOpen(false);
      }
    }
  };
  window.addEventListener('keydown', handleKeyDown);
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      window.removeEventListener('keydown', handleKeyDown);
    });
  }
}
