import type { AppEnv } from '../lib/env.js';
import { generateRandomToken } from '../lib/crypto.js';

export interface CustomHostnameStatus {
  hostnameId: string;
  customDomain: string;
  status: 'pending_dns' | 'issuing_ssl' | 'active' | 'error';
  dnsRecords: Array<{ type: 'CNAME' | 'TXT'; name: string; value: string }>;
}

export class CloudflareDomainsService {
  constructor(private readonly env: AppEnv) {}

  private isConfigured(): boolean {
    return Boolean(this.env.CLOUDFLARE_API_TOKEN && this.env.CLOUDFLARE_ZONE_ID);
  }

  async createCustomHostname(customDomain: string): Promise<CustomHostnameStatus> {
    if (!this.isConfigured()) {
      const mockId = `mock-cf-hostname-${generateRandomToken(8)}`;
      return {
        hostnameId: mockId,
        customDomain,
        status: 'pending_dns',
        dnsRecords: [
          {
            type: 'CNAME',
            name: customDomain,
            value: this.env.CLOUDFLARE_FALLBACK_ORIGIN,
          },
          {
            type: 'TXT',
            name: `_cf-custom-hostname.${customDomain}`,
            value: `mock-verify-${mockId}`,
          },
        ],
      };
    }

    const res = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${this.env.CLOUDFLARE_ZONE_ID}/custom_hostnames`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.env.CLOUDFLARE_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          hostname: customDomain,
          ssl: {
            method: 'txt',
            type: 'dv',
            settings: {
              http2: 'on',
              min_tls_version: '1.2',
            },
          },
        }),
      }
    );

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Cloudflare API error (${res.status}): ${txt.slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      result: {
        id: string;
        status: string;
        ssl?: { status?: string };
        ownership_verification?: { name?: string; value?: string };
      };
    };

    return {
      hostnameId: json.result.id,
      customDomain,
      status: mapCloudflareStatus(json.result.status, json.result.ssl?.status),
      dnsRecords: [
        {
          type: 'CNAME',
          name: customDomain,
          value: this.env.CLOUDFLARE_FALLBACK_ORIGIN,
        },
        ...(json.result.ownership_verification?.name && json.result.ownership_verification?.value
          ? [
              {
                type: 'TXT' as const,
                name: json.result.ownership_verification.name,
                value: json.result.ownership_verification.value,
              },
            ]
          : []),
      ],
    };
  }

  async getCustomHostnameStatus(
    hostnameId: string,
    customDomain: string
  ): Promise<CustomHostnameStatus> {
    if (!this.isConfigured() || hostnameId.startsWith('mock-')) {
      return {
        hostnameId,
        customDomain,
        status: 'active',
        dnsRecords: [
          {
            type: 'CNAME',
            name: customDomain,
            value: this.env.CLOUDFLARE_FALLBACK_ORIGIN,
          },
        ],
      };
    }

    const res = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${this.env.CLOUDFLARE_ZONE_ID}/custom_hostnames/${encodeURIComponent(hostnameId)}`,
      {
        headers: {
          Authorization: `Bearer ${this.env.CLOUDFLARE_API_TOKEN}`,
        },
      }
    );

    if (!res.ok) {
      return {
        hostnameId,
        customDomain,
        status: 'error',
        dnsRecords: [],
      };
    }

    const json = (await res.json()) as {
      result: {
        id: string;
        status: string;
        ssl?: { status?: string };
      };
    };

    return {
      hostnameId: json.result.id,
      customDomain,
      status: mapCloudflareStatus(json.result.status, json.result.ssl?.status),
      dnsRecords: [
        {
          type: 'CNAME',
          name: customDomain,
          value: this.env.CLOUDFLARE_FALLBACK_ORIGIN,
        },
      ],
    };
  }

  async deleteCustomHostname(hostnameId: string): Promise<void> {
    if (!this.isConfigured() || hostnameId.startsWith('mock-')) return;

    await fetch(
      `https://api.cloudflare.com/client/v4/zones/${this.env.CLOUDFLARE_ZONE_ID}/custom_hostnames/${encodeURIComponent(hostnameId)}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${this.env.CLOUDFLARE_API_TOKEN}`,
        },
      }
    );
  }
}

function mapCloudflareStatus(
  hostnameStatus: string,
  sslStatus?: string
): CustomHostnameStatus['status'] {
  if (hostnameStatus === 'active' && sslStatus === 'active') return 'active';
  if (sslStatus === 'pending_issuance' || sslStatus === 'pending_deployment') {
    return 'issuing_ssl';
  }
  if (hostnameStatus === 'moved' || hostnameStatus === 'deleted') return 'error';
  return 'pending_dns';
}
