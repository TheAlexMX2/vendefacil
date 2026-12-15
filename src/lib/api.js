const API_BASE_URL = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

export function isBackendConfigured() {
  return API_BASE_URL.length > 0;
}

async function apiRequest(path, options = {}) {
  if (!API_BASE_URL) {
    throw new Error('Backend no configurado');
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Error ${response.status}`);
  }
  return data;
}

export function checkSubdomain(slug, signal) {
  return apiRequest(`/api/v1/subdomains/check?slug=${encodeURIComponent(slug)}`, {
    method: 'GET',
    signal,
  });
}

export function requestPresignedUpload({ purpose, contentType, sizeBytes }) {
  return apiRequest('/api/v1/uploads/presign', {
    method: 'POST',
    body: JSON.stringify({ purpose, contentType, sizeBytes }),
  });
}

export function publishStore(payload) {
  return apiRequest('/api/v1/onboarding/publish', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function loginMerchant({ email, password }) {
  return apiRequest('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function requestPasswordResetEmail(email) {
  return apiRequest('/api/v1/auth/password-reset', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}
