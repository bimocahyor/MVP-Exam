/* Cloudflare Worker serves the participant UI and API from the same origin. */
window.EXAMGUARD_CONFIG = {
  API_BASE_URL: window.location.origin,
  PRODUCT_NAME: 'ExamGuard'
};
