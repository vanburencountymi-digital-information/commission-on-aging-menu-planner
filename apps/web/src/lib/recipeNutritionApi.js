import axios from 'axios';

// Calls for the strict recipe nutrition calculation. Kept in its own file so the
// shared lib/api.js is not touched. Same settings as lib/api.js: same-origin API,
// cookie session, redirect to /login on 401.
const http = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '',
  withCredentials: true,
});

http.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err.response?.status === 401) window.location.href = '/login';
    return Promise.reject(err);
  }
);

export const recipeNutritionApi = {
  detail: (id) => http.get(`/api/recipes/${id}/nutrition-detail`).then((r) => r.data),
  calculate: (id, { confirmReplaceLegacy = false } = {}) =>
    http.post(`/api/recipes/${id}/nutrition-calculate`, { confirm_replace_legacy: confirmReplaceLegacy }).then((r) => r.data),
};
