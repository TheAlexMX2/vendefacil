import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../db/index.js';
import { notificationLogs, type Order, type Store, type User } from '../db/schema.js';
import type { AppEnv } from '../lib/env.js';
import type { EmailService } from './email.js';

export function formatPaymentMethodLabel(methodType: string | null | undefined): string {
  switch (methodType) {
    case 'ticket':
      return 'OXXO / Efectivo';
    case 'bank_transfer':
      return 'Transferencia SPEI';
    case 'debit_card':
      return 'Tarjeta de débito';
    case 'credit_card':
    default:
      return 'Tarjeta Mercado Pago';
  }
}

export class WhatsAppService {
  constructor(
    private readonly env: AppEnv,
    private readonly logger?: FastifyBaseLogger
  ) {}

  async sendOrderPaidTemplate(params: {
    toPhoneE164: string;
    brandName: string;
    orderNumber: string;
    itemsSummary: string;
    totalMxn: number;
    paymentMethodLabel: string;
  }): Promise<{ messageId: string; mock: boolean }> {
    if (!this.env.WHATSAPP_PHONE_NUMBER_ID || !this.env.WHATSAPP_ACCESS_TOKEN) {
      const mockId = `mock-wamid-${Date.now()}`;
      this.logger?.info(
        { messageId: mockId, to: params.toPhoneE164, orderNumber: params.orderNumber },
        'WhatsApp simulado (credenciales Meta no configuradas)'
      );
      return { messageId: mockId, mock: true };
    }

    const toDigits = params.toPhoneE164.replace(/[^0-9]/g, '');
    const url = `https://graph.facebook.com/v21.0/${this.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.env.WHATSAPP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toDigits,
        type: 'template',
        template: {
          name: this.env.WHATSAPP_TEMPLATE_ORDER_PAID,
          language: { code: 'es_MX' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: params.brandName },
                { type: 'text', text: params.orderNumber },
                { type: 'text', text: params.itemsSummary },
                { type: 'text', text: `$${params.totalMxn} MXN` },
                { type: 'text', text: params.paymentMethodLabel },
              ],
            },
          ],
        },
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`WhatsApp Cloud API error (${response.status}): ${errBody.slice(0, 300)}`);
    }

    const data = (await response.json()) as { messages?: Array<{ id: string }> };
    return {
      messageId: data.messages?.[0]?.id || `wamid-${Date.now()}`,
      mock: false,
    };
  }
}

export async function notifyOrderApproved(params: {
  db: Database;
  whatsappService: WhatsAppService;
  emailService: EmailService;
  store: Store;
  owner: User;
  order: Order;
  itemsSummary: string;
  logger?: FastifyBaseLogger;
}): Promise<void> {
  const { db, whatsappService, emailService, store, owner, order, itemsSummary, logger } = params;
  const totalMxn = Math.round(order.totalMxnCents / 100);
  const paymentMethodLabel = formatPaymentMethodLabel(order.paymentMethodType);

  let whatsappSent = false;

  if (store.whatsappAlertsEnabled && owner.whatsappPhone) {
    try {
      const waRes = await whatsappService.sendOrderPaidTemplate({
        toPhoneE164: owner.whatsappPhone,
        brandName: store.brandName,
        orderNumber: order.orderNumber,
        itemsSummary,
        totalMxn,
        paymentMethodLabel,
      });

      await db.insert(notificationLogs).values({
        storeId: store.id,
        orderId: order.id,
        channel: 'whatsapp',
        recipient: owner.whatsappPhone,
        templateName: 'nuevo_pedido_pagado',
        providerMessageId: waRes.messageId,
        status: 'sent',
      });
      whatsappSent = true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error desconocido en WhatsApp';
      logger?.warn({ err, orderId: order.id }, 'Falló WhatsApp; ejecutando fallback a correo');
      await db.insert(notificationLogs).values({
        storeId: store.id,
        orderId: order.id,
        channel: 'whatsapp',
        recipient: owner.whatsappPhone,
        templateName: 'nuevo_pedido_pagado',
        status: 'failed',
        errorDetail: message.slice(0, 500),
      });
    }
  }

  if (!whatsappSent) {
    try {
      const fallbackEmail = await emailService.sendOrderPaidMerchantFallbackEmail({
        to: owner.email,
        brandName: store.brandName,
        orderNumber: order.orderNumber,
        itemsSummary,
        totalMxn,
        paymentMethodLabel,
      });

      await db.insert(notificationLogs).values({
        storeId: store.id,
        orderId: order.id,
        channel: 'email',
        recipient: owner.email,
        templateName: 'merchant_order_paid_fallback',
        providerMessageId: fallbackEmail.id,
        status: 'sent',
      });
    } catch (err) {
      logger?.error({ err, orderId: order.id }, 'Falló correo fallback de pedido al comerciante');
    }
  }

  try {
    const buyerEmail = await emailService.sendOrderPaidBuyerEmail({
      to: order.buyerEmail,
      buyerName: order.buyerName,
      brandName: store.brandName,
      orderNumber: order.orderNumber,
      totalMxn,
    });

    await db.insert(notificationLogs).values({
      storeId: store.id,
      orderId: order.id,
      channel: 'email',
      recipient: order.buyerEmail,
      templateName: 'buyer_order_paid_confirmation',
      providerMessageId: buyerEmail.id,
      status: 'sent',
    });
  } catch (err) {
    logger?.error({ err, orderId: order.id }, 'Falló correo de confirmación al comprador');
  }
}
