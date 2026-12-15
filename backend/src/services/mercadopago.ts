import type { AppEnv } from '../lib/env.js';
import { generateRandomToken } from '../lib/crypto.js';

const MP_API_BASE = 'https://api.mercadopago.com';
const MP_AUTH_BASE = 'https://auth.mercadopago.com.mx';

export interface SubscriptionPreapprovalResult {
  id: string;
  initPoint: string;
  status: string;
}

export interface OAuthTokensResult {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  mpUserId: string;
  liveMode: boolean;
}

export interface CheckoutPreferenceResult {
  preferenceId: string;
  initPoint: string;
  marketplaceFee: 0;
}

export interface MercadoPagoPaymentInfo {
  id: string;
  status: 'pending' | 'in_process' | 'approved' | 'rejected' | 'cancelled' | 'refunded';
  paymentMethodType: string;
  externalReference: string | null;
  transactionAmountMxn: number;
}

export class MercadoPagoService {
  constructor(private readonly env: AppEnv) {}

  private isMock(): boolean {
    return this.env.MP_MOCK_MODE || !this.env.MP_ACCESS_TOKEN;
  }

  private async requestJson<T>(
    url: string,
    options: RequestInit & { token?: string } = {}
  ): Promise<T> {
    const { token, headers, ...rest } = options;
    const response = await fetch(url, {
      ...rest,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`Mercado Pago API error (${response.status}): ${body.slice(0, 300)}`);
    }

    return (await response.json()) as T;
  }

  async createSubscriptionPreapproval(params: {
    storeId: string;
    payerEmail: string;
    brandName: string;
    backUrl: string;
  }): Promise<SubscriptionPreapprovalResult> {
    if (this.isMock()) {
      const mockId = `mock-preapproval-${params.storeId.slice(0, 8)}-${generateRandomToken(6)}`;
      return {
        id: mockId,
        initPoint: `${this.env.APP_BASE_URL}/?checkout=mock&preapproval_id=${encodeURIComponent(mockId)}`,
        status: 'pending',
      };
    }

    const payload: Record<string, unknown> = {
      reason: `VendeFácil Plan Lite — ${params.brandName}`,
      external_reference: params.storeId,
      payer_email: params.payerEmail,
      back_url: params.backUrl,
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: 99,
        currency_id: 'MXN',
      },
    };

    if (this.env.MP_PLAN_LITE_ID) {
      payload.preapproval_plan_id = this.env.MP_PLAN_LITE_ID;
    }

    const res = await this.requestJson<{ id: string; init_point: string; status: string }>(
      `${MP_API_BASE}/preapproval`,
      {
        method: 'POST',
        token: this.env.MP_ACCESS_TOKEN,
        body: JSON.stringify(payload),
      }
    );

    return {
      id: res.id,
      initPoint: res.init_point,
      status: res.status,
    };
  }

  async getSubscriptionPreapproval(preapprovalId: string): Promise<{
    id: string;
    status: 'pending' | 'authorized' | 'paused' | 'cancelled';
    externalReference: string | null;
    nextPaymentDate: string | null;
  }> {
    if (this.isMock()) {
      const status = preapprovalId.includes('cancelled')
        ? 'cancelled'
        : preapprovalId.includes('paused')
          ? 'paused'
          : 'authorized';
      const nextDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      return {
        id: preapprovalId,
        status,
        externalReference: null,
        nextPaymentDate: nextDate,
      };
    }

    const res = await this.requestJson<{
      id: string;
      status: 'pending' | 'authorized' | 'paused' | 'cancelled';
      external_reference?: string;
      next_payment_date?: string;
    }>(`${MP_API_BASE}/preapproval/${encodeURIComponent(preapprovalId)}`, {
      method: 'GET',
      token: this.env.MP_ACCESS_TOKEN,
    });

    return {
      id: res.id,
      status: res.status,
      externalReference: res.external_reference ?? null,
      nextPaymentDate: res.next_payment_date ?? null,
    };
  }

  async cancelSubscriptionPreapproval(preapprovalId: string): Promise<{ status: string }> {
    if (this.isMock()) {
      return { status: 'cancelled' };
    }

    const res = await this.requestJson<{ status: string }>(
      `${MP_API_BASE}/preapproval/${encodeURIComponent(preapprovalId)}`,
      {
        method: 'PUT',
        token: this.env.MP_ACCESS_TOKEN,
        body: JSON.stringify({ status: 'cancelled' }),
      }
    );

    return { status: res.status };
  }

  buildOAuthConnectUrl(params: { state: string }): string {
    if (this.isMock() || !this.env.MP_CLIENT_ID) {
      const url = new URL(this.env.MP_OAUTH_REDIRECT_URI);
      url.searchParams.set('code', `mock-oauth-code-${generateRandomToken(8)}`);
      url.searchParams.set('state', params.state);
      return url.toString();
    }

    const url = new URL(`${MP_AUTH_BASE}/authorization`);
    url.searchParams.set('client_id', this.env.MP_CLIENT_ID);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('platform_id', 'mp');
    url.searchParams.set('state', params.state);
    url.searchParams.set('redirect_uri', this.env.MP_OAUTH_REDIRECT_URI);
    return url.toString();
  }

  async exchangeOAuthCode(code: string): Promise<OAuthTokensResult> {
    if (this.isMock() || !this.env.MP_CLIENT_SECRET) {
      return {
        accessToken: `MOCK-APP-USR-${generateRandomToken(16)}`,
        refreshToken: `MOCK-TG-${generateRandomToken(16)}`,
        expiresInSeconds: 180 * 24 * 60 * 60,
        mpUserId: `mock-mp-user-${code.slice(-6)}`,
        liveMode: false,
      };
    }

    const res = await this.requestJson<{
      access_token: string;
      refresh_token: string;
      expires_in: number;
      user_id: number;
      live_mode: boolean;
    }>(`${MP_API_BASE}/oauth/token`, {
      method: 'POST',
      body: JSON.stringify({
        client_id: this.env.MP_CLIENT_ID,
        client_secret: this.env.MP_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.env.MP_OAUTH_REDIRECT_URI,
      }),
    });

    return {
      accessToken: res.access_token,
      refreshToken: res.refresh_token,
      expiresInSeconds: res.expires_in,
      mpUserId: String(res.user_id),
      liveMode: Boolean(res.live_mode),
    };
  }

  async refreshOAuthToken(refreshToken: string): Promise<OAuthTokensResult> {
    if (this.isMock() || !this.env.MP_CLIENT_SECRET) {
      return {
        accessToken: `MOCK-APP-USR-${generateRandomToken(16)}`,
        refreshToken: `MOCK-TG-${generateRandomToken(16)}`,
        expiresInSeconds: 180 * 24 * 60 * 60,
        mpUserId: 'mock-mp-user',
        liveMode: false,
      };
    }

    const res = await this.requestJson<{
      access_token: string;
      refresh_token: string;
      expires_in: number;
      user_id: number;
      live_mode: boolean;
    }>(`${MP_API_BASE}/oauth/token`, {
      method: 'POST',
      body: JSON.stringify({
        client_id: this.env.MP_CLIENT_ID,
        client_secret: this.env.MP_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    });

    return {
      accessToken: res.access_token,
      refreshToken: res.refresh_token,
      expiresInSeconds: res.expires_in,
      mpUserId: String(res.user_id),
      liveMode: Boolean(res.live_mode),
    };
  }

  /**
   * Creates a Checkout Pro preference directly on the merchant's Mercado Pago account
   * with 0% VendeFácil platform commission (`marketplace_fee: 0`).
   */
  async createDirectCheckoutPreference(params: {
    merchantAccessToken: string;
    orderId: string;
    orderNumber: string;
    items: Array<{ title: string; quantity: number; unitPriceMxn: number }>;
    buyer: { name: string; email: string };
    notificationUrl: string;
    backUrls: { success: string; pending: string; failure: string };
  }): Promise<CheckoutPreferenceResult> {
    const marketplaceFee = 0 as const;

    if (this.isMock() || params.merchantAccessToken.startsWith('MOCK-')) {
      const preferenceId = `mock-pref-${params.orderNumber}-${generateRandomToken(6)}`;
      return {
        preferenceId,
        initPoint: `${params.backUrls.success}&preference_id=${encodeURIComponent(preferenceId)}`,
        marketplaceFee,
      };
    }

    const res = await this.requestJson<{ id: string; init_point: string }>(
      `${MP_API_BASE}/checkout/preferences`,
      {
        method: 'POST',
        token: params.merchantAccessToken,
        body: JSON.stringify({
          external_reference: params.orderId,
          marketplace_fee: marketplaceFee,
          items: params.items.map((item) => ({
            title: item.title,
            quantity: item.quantity,
            unit_price: item.unitPriceMxn,
            currency_id: 'MXN',
          })),
          payer: {
            name: params.buyer.name,
            email: params.buyer.email,
          },
          notification_url: params.notificationUrl,
          back_urls: params.backUrls,
          auto_return: 'approved',
        }),
      }
    );

    return {
      preferenceId: res.id,
      initPoint: res.init_point,
      marketplaceFee,
    };
  }

  async getPaymentById(params: {
    merchantAccessToken: string;
    paymentId: string;
  }): Promise<MercadoPagoPaymentInfo> {
    if (this.isMock() || params.merchantAccessToken.startsWith('MOCK-')) {
      const isPendingOxxo = params.paymentId.includes('oxxo') || params.paymentId.includes('pending');
      const isRejected = params.paymentId.includes('rejected');
      return {
        id: params.paymentId,
        status: isRejected ? 'rejected' : isPendingOxxo ? 'pending' : 'approved',
        paymentMethodType: isPendingOxxo ? 'ticket' : 'credit_card',
        externalReference: null,
        transactionAmountMxn: 0,
      };
    }

    const res = await this.requestJson<{
      id: number;
      status: MercadoPagoPaymentInfo['status'];
      payment_type_id?: string;
      external_reference?: string;
      transaction_amount?: number;
    }>(`${MP_API_BASE}/v1/payments/${encodeURIComponent(params.paymentId)}`, {
      method: 'GET',
      token: params.merchantAccessToken,
    });

    return {
      id: String(res.id),
      status: res.status,
      paymentMethodType: res.payment_type_id || 'credit_card',
      externalReference: res.external_reference ?? null,
      transactionAmountMxn: res.transaction_amount ?? 0,
    };
  }
}
