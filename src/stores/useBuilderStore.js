import { create } from 'zustand';
import { DEFAULT_STORE } from '../data/presets.js';
import { useUIStore } from './useUIStore.js';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

let buyTimeoutId = null;
let exampleTimeoutId = null;

function readValidImageFile(file, onLoad) {
  if (!file || !file.type.startsWith('image/') || file.size > MAX_IMAGE_BYTES) {
    useUIStore
      .getState()
      .showToast('Sube una imagen JPG, PNG o WebP de hasta 5 MB.');
    return false;
  }
  const reader = new FileReader();
  reader.onload = (event) => {
    if (event.target?.result) {
      onLoad(event.target.result);
    }
  };
  reader.readAsDataURL(file);
  return true;
}

export const useBuilderStore = create((set) => ({
  ...DEFAULT_STORE,
  activeStep: 1,
  isDragging: false,
  quantity: 1,
  cartCount: 0,
  boughtSuccess: false,
  recentlyLoadedExampleId: null,

  setActiveStep: (activeStep) => set({ activeStep }),
  setIsDragging: (isDragging) => set({ isDragging }),

  incrementQuantity: () =>
    set((state) => ({ quantity: state.quantity + 1 })),

  decrementQuantity: () =>
    set((state) => ({ quantity: Math.max(1, state.quantity - 1) })),

  setBrandName: (brandName) =>
    set({
      brandName,
      activeStep: 1,
    }),

  clearBrandLogo: () => set({ brandLogo: null }),

  uploadLogoFile: (file) => {
    if (readValidImageFile(file, (result) => set({ brandLogo: result }))) {
      set({ activeStep: 2 });
    }
  },

  setThemeColor: (themeColor) =>
    set({
      themeColor,
      activeStep: 2,
    }),

  setProductName: (productName) =>
    set({
      productName,
      activeStep: 3,
    }),

  setProductPriceFromInput: (rawInput) => {
    const rawVal = String(rawInput).replace(/[^0-9]/g, '');
    const num = rawVal === '' ? 0 : parseInt(rawVal, 10);
    set({
      productPrice: num,
      activeStep: 4,
    });
  },

  uploadProductFile: (file) => {
    if (readValidImageFile(file, (result) => set({ productImage: result }))) {
      set({ activeStep: 3 });
    }
  },

  applyPhotoPreset: (preset) =>
    set({
      activeStep: 3,
      productImage: preset.previewImageUrl,
      productName: preset.productName,
      productPrice: preset.price,
    }),

  loadExample: (example) => {
    clearTimeout(exampleTimeoutId);
    clearTimeout(buyTimeoutId);
    set({
      brandName: example.name,
      brandLogo: null,
      themeColor: example.themeColor || DEFAULT_STORE.themeColor,
      categoryTitle: example.category || DEFAULT_STORE.categoryTitle,
      productName: example.productName,
      productPrice: example.price,
      productImage: example.imageUrl,
      heroImage: example.heroImageUrl || example.imageUrl,
      secondaryProduct: example.secondaryProduct || null,
      quantity: 1,
      cartCount: 0,
      boughtSuccess: false,
      recentlyLoadedExampleId: example.id,
    });

    useUIStore
      .getState()
      .showToast(`Tienda “${example.name}” cargada en el editor.`);

    exampleTimeoutId = setTimeout(() => {
      set({ recentlyLoadedExampleId: null });
    }, 2500);

    if (typeof document !== 'undefined') {
      const creatorElement = document.getElementById('creador');
      if (creatorElement) {
        creatorElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  },

  simulateBuy: () => {
    clearTimeout(buyTimeoutId);
    set((state) => ({
      boughtSuccess: true,
      cartCount: state.cartCount + state.quantity,
    }));
    buyTimeoutId = setTimeout(() => {
      set({ boughtSuccess: false });
    }, 2000);
  },
}));
