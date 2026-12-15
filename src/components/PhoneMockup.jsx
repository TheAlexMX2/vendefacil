import React from 'react';
import { Search, ShoppingBag, Check, Minus, Plus } from 'lucide-react';
import { formatMXN } from '../utils/formatters.js';
import { useBuilderStore } from '../stores/useBuilderStore.js';

export default function PhoneMockup() {
  const brandName = useBuilderStore((s) => s.brandName);
  const brandLogo = useBuilderStore((s) => s.brandLogo);
  const themeColor = useBuilderStore((s) => s.themeColor);
  const categoryTitle = useBuilderStore((s) => s.categoryTitle);
  const productName = useBuilderStore((s) => s.productName);
  const productPrice = useBuilderStore((s) => s.productPrice);
  const productImage = useBuilderStore((s) => s.productImage);
  const quantity = useBuilderStore((s) => s.quantity);
  const cartCount = useBuilderStore((s) => s.cartCount);
  const boughtSuccess = useBuilderStore((s) => s.boughtSuccess);
  const incrementQuantity = useBuilderStore((s) => s.incrementQuantity);
  const decrementQuantity = useBuilderStore((s) => s.decrementQuantity);
  const simulateBuy = useBuilderStore((s) => s.simulateBuy);

  const displayBrand = brandName.trim() || 'Mi Tienda';
  const displayProduct = productName.trim() || 'Producto Estrella';
  const displayPrice = productPrice > 0 ? productPrice : 0;
  const lineTotal = displayPrice * quantity;
  const themeHex = themeColor?.hex || '#156563';
  const themeTextHex = themeColor?.textHex || '#FFFFFF';
  const themeBorderHex = themeColor?.borderHex || 'transparent';

  return (
    <div className="w-[248px] sm:w-[258px] bg-[#16171C] rounded-[34px] p-[7px] shadow-phone border border-[#2D2F38] flex flex-col min-h-[450px]">
      <div className="bg-white rounded-[28px] overflow-hidden flex flex-col flex-grow">
        <div className="pt-1.5 pb-1 bg-white flex justify-center shrink-0">
          <div className="w-[70px] h-[14px] bg-[#16171C] rounded-full" aria-hidden="true" />
        </div>

        <div className="px-3 py-1.5 border-b border-[#EFECE6] flex items-center justify-between bg-white shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {brandLogo && (
              <img
                src={brandLogo}
                alt={displayBrand}
                className="w-4 h-4 object-contain rounded shrink-0"
              />
            )}
            <span className="text-[12px] font-bold text-[#14151A] tracking-[-0.01em] truncate">
              {displayBrand}
            </span>
          </div>

          <div className="flex items-center gap-2 text-[#14151A] shrink-0">
            <Search className="w-3.5 h-3.5 text-[#52525B]" strokeWidth={1.75} aria-hidden="true" />
            <div className="relative">
              <ShoppingBag className="w-3.5 h-3.5 text-[#14151A]" strokeWidth={1.75} aria-hidden="true" />
              {cartCount > 0 && (
                <span
                  aria-live="polite"
                  aria-label={`${cartCount} artículos en el carrito`}
                  className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full border text-[9px] font-bold flex items-center justify-center tabular-nums transition-colors duration-200 ease-expo"
                  style={{
                    backgroundColor: themeHex,
                    color: themeTextHex,
                    borderColor: themeBorderHex,
                  }}
                >
                  {cartCount}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="p-2.5 flex flex-col bg-white">
          <p className="text-[11.5px] font-bold text-[#14151A] mb-1.5 truncate">
            {categoryTitle || 'Catálogo destacado'}
          </p>

          <div>
            <div className="aspect-square rounded-lg overflow-hidden bg-[#F3F1ED] border border-[#ECEAE4]">
              <img
                src={productImage}
                alt={displayProduct}
                className="w-full h-full object-cover"
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-medium text-[#14151A] leading-tight line-clamp-2">
                  {displayProduct}
                </p>
                <p className="mt-0.5 text-[11.5px] font-bold text-[#14151A] tabular-nums">
                  {formatMXN(displayPrice)}
                </p>
              </div>

              <div
                role="group"
                aria-label="Selector de cantidad"
                className="inline-flex items-center rounded-lg border border-[#DCD9D2] bg-[#FAF9F7] p-0.5 shrink-0"
              >
                <button
                  type="button"
                  onClick={decrementQuantity}
                  disabled={quantity <= 1}
                  aria-label="Disminuir cantidad"
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[#14151A] hover:bg-white disabled:opacity-35 disabled:hover:bg-transparent transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  <Minus className="w-3 h-3" strokeWidth={2.25} aria-hidden="true" />
                </button>
                <span
                  aria-live="polite"
                  className="min-w-[22px] px-1 text-center text-[11px] font-bold text-[#14151A] tabular-nums select-none"
                >
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={incrementQuantity}
                  aria-label="Aumentar cantidad"
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[#14151A] hover:bg-white transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" strokeWidth={2.25} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={simulateBuy}
            disabled={displayPrice <= 0}
            style={{
              backgroundColor: boughtSuccess ? '#147A5C' : themeHex,
              color: boughtSuccess ? '#FFFFFF' : themeTextHex,
              borderColor: boughtSuccess ? 'transparent' : themeBorderHex,
            }}
            className="mt-5 w-full py-2 px-2.5 rounded-lg border text-[11px] font-semibold tabular-nums flex items-center justify-center gap-1.5 transition-colors duration-300 ease-expo cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {boughtSuccess ? (
              <>
                <Check className="w-3.5 h-3.5" strokeWidth={2.5} aria-hidden="true" />
                <span>Pedido de prueba listo</span>
              </>
            ) : quantity > 1 && displayPrice > 0 ? (
              <span>Comprar · {formatMXN(lineTotal)}</span>
            ) : (
              <span>Comprar con Mercado Pago</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
