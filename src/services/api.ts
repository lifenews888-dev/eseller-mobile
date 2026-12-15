import axios from 'axios';
import * as SecureStore from '../shared/secureStore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { API_BASE_URL } from '../config/apiBase';
import { isPublicBrowsingRequest, requestHadAuthorization } from '../shared/apiAuthPolicy';
import { encodeApiPathSegment } from '../shared/apiPath';
import { normalizePublicRouteParam } from '../shared/routing';

/**
 * One-shot flag set by the 401 interceptor when a *real* session expires
 * (i.e. an authenticated request the user was making in the background).
 * The login screen reads this on mount and shows the "session expired"
 * alert exactly once, then clears it. This is the only mechanism that
 * should ever produce that alert — manual login / fresh-install must
 * not surface it.
 */
export const SESSION_INVALIDATED_KEY = 'auth:session_just_invalidated';

const apiLog = (...args: unknown[]) => {
  if (__DEV__) console.log('[api]', ...args);
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

function buildSellerStructuredError(
  data: unknown,
  status: number | undefined,
  isOffline: boolean,
): ApiError | null {
  if (!isRecord(data) || data.ok !== false || !isRecord(data.error)) return null;
  const { code, message, retryable } = data.error;
  if (typeof code !== 'string' || typeof message !== 'string') return null;

  const wrapped = new Error(message) as ApiError;
  wrapped.status = status;
  wrapped.isOffline = isOffline;
  wrapped.code = code;
  wrapped.correlationId = typeof data.correlationId === 'string' ? data.correlationId : undefined;
  wrapped.retryable = typeof retryable === 'boolean' ? retryable : undefined;
  return wrapped;
}

/** URLs that legitimately produce 401 responses without it meaning "session
 *  expired" — wrong password or bad OTP code. The interceptor must NOT wipe
 *  state or set the expired-session flag for these. */
function isCredentialEndpoint(url: string | undefined): boolean {
  if (!url) return false;
  return (
    url.includes('/auth/login') ||
    url.includes('/auth/register') ||
    url.includes('/auth/otp/verify') ||
    url.includes('/auth/otp/send')
  );
}

function isSellerEndpoint(url: string | undefined): boolean {
  return !!url && url.includes('/seller/');
}

function getCurrentReturnTo(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const { pathname, search, hash } = window.location;
  if (!pathname || pathname === '/login' || pathname === '/register' || pathname.startsWith('/(auth)')) {
    return undefined;
  }
  return normalizePublicRouteParam(`${pathname}${search || ''}${hash || ''}`) ?? undefined;
}

// DEV: override with EXPO_PUBLIC_API_BASE_URL for physical devices (LAN IP)
// Default falls back to 10.0.2.2 (Android emulator → host loopback)
export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor — token нэмэх
api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync('token');
  if (token && !isPublicBrowsingRequest(config)) {
    config.headers.Authorization = `Bearer ${token}`;
  } else if (token) {
    apiLog('Authorization SKIPPED (public browsing request)', { url: config.url });
  }
  return config;
});

// 401 дээр дуудагдах. auth store-г api модулиас шууд импортлохоос
// (circular dep) зайлсхийхийн тулд auth.ts инициализаци болох үедээ
// энд register хийдэг.
let onUnauthorized: (() => void) | null = null;
export function setOnUnauthorized(fn: () => void) {
  onUnauthorized = fn;
}

// 401 дахин дахин гарахад router.replace-ийг spam хийхгүй болгох
let unauthorizedHandling = false;

// Response interceptor — алдаа боловсруулах
//
// Response envelope handling (AUDIT M5 phase 1):
// Sarana API is migrating to a unified `{ success, data }` envelope.
// To let old and new routes coexist, this interceptor sniffs the body:
//   • `{ success: true,  data: X }` → unwrap to X
//   • `{ success: false, error: Y }` → throw ApiError with message Y
//   • anything else → pass through untouched (legacy routes)
// Keep this detection tight — only treat a body as an envelope when
// `success` is explicitly a boolean, otherwise a legacy route that
// happens to return `{ success: 'ok' }` would get mis-unwrapped.
api.interceptors.response.use(
  (res) => {
    const body = res.data;
    if (body && typeof body === 'object' && typeof body.success === 'boolean') {
      if (body.success) return body.data;
      const wrapped = new Error(body.error || 'Хүсэлт амжилтгүй') as ApiError;
      wrapped.status = res.status;
      wrapped.isOffline = false;
      throw wrapped;
    }
    return body;
  },
  async (err) => {
    const url = err.config?.url as string | undefined;
    if (err.response?.status === 401) {
      // Wrong password / bad OTP also returns 401, but it's NOT session
      // expiry — the user has no session yet. Treat those as plain
      // request errors (let the caller render its own alert).
      if (isCredentialEndpoint(url)) {
        apiLog('onUnauthorized SKIPPED (credential endpoint)', { url });
      } else if (!requestHadAuthorization(err.config)) {
        apiLog('onUnauthorized SKIPPED (unauthenticated request)', { url });
      } else if (isPublicBrowsingRequest(err.config)) {
        apiLog('onUnauthorized SKIPPED (public browsing request)', { url });
      } else {
        apiLog('onUnauthorized fired', { url });
        await SecureStore.deleteItemAsync('token');
        // Mark that a real session-expiry happened. Login screen reads
        // this once on mount to render the alert.
        try {
          await AsyncStorage.setItem(SESSION_INVALIDATED_KEY, '1');
        } catch {}
        if (!unauthorizedHandling) {
          unauthorizedHandling = true;
          try {
            onUnauthorized?.();
            // Auth screen руу чиглүүлэх — router mount болсон үед л ажиллана
            try {
              const returnTo = getCurrentReturnTo();
              if (returnTo) {
                router.replace({ pathname: '/login', params: { returnTo } } as never);
              } else {
                router.replace('/login' as never);
              }
            } catch {}
          } finally {
            // Дараагийн 401-ийг хүлээж авахын тулд жаахан хугацааны дараа дахин тэнцүүлнэ
            setTimeout(() => { unauthorizedHandling = false; }, 1000);
          }
        }
      }
    }
    const data = err.response?.data;
    const sellerError = isSellerEndpoint(url)
      ? buildSellerStructuredError(data, err.response?.status, !err.response)
      : null;
    if (sellerError) throw sellerError;
    const message = data?.message || (typeof data?.error === 'string' ? data.error : undefined) || 'Сервертэй холбогдож чадсангүй';
    const wrapped = new Error(message) as ApiError;
    wrapped.status = err.response?.status;
    // Сервер өгсөн алдааны код (жишээ: driver_not_approved) — дэлгэц тусгай төлөв харуулна
    if (typeof data?.code === 'string') wrapped.code = data.code;
    // No response at all → network down / timeout / DNS. Preserve for
    // offline-queue heuristics in feature code without re-coupling to axios.
    wrapped.isOffline = !err.response;
    throw wrapped;
  },
);

/** Error thrown by the api helpers. `isOffline` is true when the server
 *  was unreachable (no response), false when the server returned 4xx/5xx. */
export interface ApiError extends Error {
  status?:    number;
  isOffline?: boolean;
  code?: string;
  correlationId?: string;
  retryable?: boolean;
}

export function isOfflineError(e: unknown): boolean {
  return !!(e && typeof e === 'object' && (e as ApiError).isOffline);
}

export const get = (url: string, params?: any) =>
  api.get(url, { params });

export const post = (url: string, data?: any) =>
  api.post(url, data);

export const put = (url: string, data?: any) =>
  api.put(url, data);

export const patch = (url: string, data?: any) =>
  api.patch(url, data);

export const del = (url: string) =>
  api.delete(url);

const pathSegment = encodeApiPathSegment;

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Social Commerce API
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export const SocialAPI = {
  feed: (params?: { page?: number; limit?: number }) =>
    get('/social/feed', params),
  like: (postId: string) =>
    post(`/social/posts/${pathSegment(postId)}/like`),
  unlike: (postId: string) =>
    // Вэб дээр POST нь like-ийг сэлгэнэ (дахин дарвал болиулна)
    post(`/social/posts/${pathSegment(postId)}/like`),
  comments: (postId: string) =>
    get(`/social/posts/${pathSegment(postId)}/comment`),
  comment: (postId: string, content: string) =>
    post(`/social/posts/${pathSegment(postId)}/comment`, { content }),
};

// Herder / Малчнаас шууд endpoints live in src/features/herder/api.ts — keeps
// the vertical self-contained and makes it easy to remove if the flag is
// retired. Import `HerderAPI` from there, not from this file.

// Cart is local (zustand + AsyncStorage). Use `useCart` from src/store/cart.
// This CartAPI is kept as a noop stub for legacy callers. Prefer useCart().add().
export const CartAPI = {
  add: async (_data: { productId: string; quantity: number }) => {
    // Local cart is primary — see src/store/cart.ts
    return { ok: true };
  },
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Wallet API — eseller.mn wallet + escrow
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// Backend wraps JSON with { success, data, error }. Mobile axios interceptor
// already unwraps axios `response.data`, so the raw body is returned here.
// Callers should accept `res?.data ?? res` to handle both wrapped and raw shapes.

export interface WalletHistoryEntry {
  type?: string;
  amount?: number;
  description?: string;
  status?: string;
  orderId?: string;
  reference?: string;
  createdAt?: string;
  date?: string; // legacy entries
  method?: string;
}

export const WalletAPI = {
  getWallet: () => get('/wallet'),

  getTransactions: (page = 1, type?: string) => {
    const params: Record<string, string | number> = { page };
    if (type) params.type = type;
    return get('/wallet/transactions', params);
  },

  // QPay нэхэмжлэл үүсгэнэ; үлдэгдэл төлбөр баталгаажсаны дараа серверт нэмэгдэнэ
  topUp: (data: { amount: number }) => post('/wallet/topup', data),

  requestPayout: (data: {
    amount: number;
    bankName: string;
    bankAccount: string;
  }) => post('/wallet/payout', data),
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Loyalty API
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export const LoyaltyAPI = {
  get: (userId: string) => get(`/loyalty/${pathSegment(userId)}`),
  redeemForCash: (points: number) => post('/loyalty/redeem-cash', { points }),
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Live Commerce API
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface LiveStreamItem {
  id: string;
  title: string;
  description?: string | null;
  thumbnailUrl?: string | null;
  viewerCount?: number;
  startedAt?: string | null;
  shop?: { id: string; name: string; logo?: string | null } | null;
  products?: unknown[];
}

export interface LiveProductItem {
  id: string;
  productId: string;
  flashPrice?: number | null;
  flashStock?: number | null;
  soldCount: number;
  isPinned: boolean;
  product: { id: string; name: string; price: number; images?: string[] };
}

export interface LiveMessageItem {
  id: string;
  content: string;
  type: 'TEXT' | 'PURCHASE' | 'LIKE' | 'JOIN' | string;
  createdAt: string;
  user: { id: string; name: string };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// POS Terminal API
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface POSProduct {
  id: string;
  name: string;
  price: number;
  images?: string[];
  barcode?: string;
  stock: number;
  category?: string;
}

export interface POSCartItem {
  product: POSProduct;
  qty: number;
  subtotal: number;
}

export interface POSOrderInput {
  items: { productId: string; qty: number; price: number }[];
  paymentMethod: 'cash' | 'qpay' | 'card';
  cashReceived?: number;
  total: number;
  vatIncluded: boolean;
}

export const POSAPI = {
  /** Product search for terminal (name / barcode) */
  searchProducts: (query: string) =>
    get('/products', { search: query, limit: 20 }),

  /**
   * Create QPay invoice — backend route requires `orderId`.
   * POS generates a synthetic `POS-<timestamp>` id so the invoice
   * can be looked up later when the POS order route lands.
   */
  createQPayInvoice: (orderId: string, amount: number, description?: string) =>
    post('/payment/qpay/create', {
      orderId,
      amount,
      description: description || 'Кассын захиалга',
    }),

  /** Poll payment status — GET /payment/qpay/check/:invoiceId; response `{paid, paidDate?}` */
  checkPayment: (invoiceId: string) =>
    get(`/payment/qpay/check/${pathSegment(invoiceId)}`),

  /** POST /api/orders/pos — create completed POS sale */
  createOrder: (data: POSOrderInput) => post('/orders/pos', data),

  /** GET /api/orders/pos/history?date=YYYY-MM-DD — daily sales list */
  getSalesHistory: (date?: string) =>
    get('/orders/pos/history', {
      date: date ?? new Date().toISOString().split('T')[0],
    }),

  /** POST /api/orders/pos/refund — reverse a completed POS sale */
  refundOrder: (orderId: string, reason?: string) =>
    post('/orders/pos/refund', { orderId, reason }),

  /** POST /api/orders/pos/void — cancel within 5-minute window */
  voidOrder: (orderId: string) => post('/orders/pos/void', { orderId }),
};

export const LiveAPI = {
  /** GET /api/live?status=LIVE — currently broadcasting streams */
  getActive: () => get('/live', { status: 'LIVE' }),

  /** GET /api/live?status=SCHEDULED — upcoming streams */
  getScheduled: () => get('/live', { status: 'SCHEDULED' }),

  /** GET /api/live/[id] — stream detail + products + recent messages */
  getById: (id: string) => get(`/live/${pathSegment(id)}`),

  /** POST /api/live/[id]/messages — send chat message (type TEXT default) */
  sendMessage: (id: string, content: string, type: string = 'TEXT') =>
    post(`/live/${pathSegment(id)}/messages`, { content, type }),

  /** POST /api/live/[id]/purchase — buy a live product */
  purchase: (id: string, productId: string) =>
    post(`/live/${pathSegment(id)}/purchase`, { productId }),
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Orders API — buyer/seller/driver
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export const OrderAPI = {
  // Backend `/orders` is role-aware (filters by JWT role: buyer / seller / delivery).
  // See Sarana backend routes/orders.js.

  // Buyer
  myOrders: () => get('/orders'),
  detail: (id: string) => get(`/buyer/orders/${pathSegment(id)}`),
  /** Худалдан авагч хүлээн авснаа баталгаажуулна → дундын данснаас дэлгүүрт шилжинэ */
  confirmReceipt: (id: string) => post(`/orders/${pathSegment(id)}/confirm`),

  /** Шууд төлбөр: дэлгүүрийн данс/QR, дүн, гүйлгээний утга, төлөв (захиалагч эсвэл дэлгүүр) */
  paymentInfo: (id: string) => get(`/orders/${pathSegment(id)}/payment`),
  /** buyer_paid — "шилжүүлсэн"; confirm_received / not_received — дэлгүүр */
  paymentAction: (id: string, action: 'buyer_paid' | 'confirm_received' | 'not_received') =>
    post(`/orders/${pathSegment(id)}/payment`, { action }),

  // Seller
  sellerOrders: (status?: string) =>
    get('/orders', status ? { status } : undefined),
  updateStatus: (id: string, status: string) =>
    patch(`/orders/${pathSegment(id)}/status`, { status }),

  // Driver
  availableOrders: () => get('/driver/orders', { type: 'available' }),
  myDeliveries: () => get('/driver/orders', { type: 'mine' }),
  accept: (id: string) => post(`/driver/orders/${pathSegment(id)}/accept`),
  deliver: (id: string) => post(`/driver/orders/${pathSegment(id)}/deliver`),
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Шууд төлбөр (дэлгүүрийн өөрийн данс / QPay QR) — мөнгө eseller-ээр дамжихгүй
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
export interface ShopPaymentInfo {
  bankName?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
  qpayQrUrl?: string | null;
  note?: string | null;
  taxId?: string | null;
  vatPayer?: boolean | null;
}

export const ShopPaymentAPI = {
  /** Сагсны дэлгүүр шууд төлбөр хүлээн авах эсэх */
  options: (productId: string) => get('/checkout/payment-options', { productId }),
  /** Өөрийн дэлгүүрийн тохиргоо */
  getMine: () => get('/store/payment-info'),
  saveMine: (data: ShopPaymentInfo) => put('/store/payment-info', data),
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Verify.MN — хэрэглэгч 144773 руу SMS илгээж утсаа баталгаажуулна
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
export const PhoneVerifyAPI = {
  start: (phone: string, purpose: 'register' | 'link') => post('/verify/start', { phone, purpose }),
  status: (id: string) => get('/verify/status', { id }),
  complete: (id: string) => post('/verify/complete', { id }),
};
