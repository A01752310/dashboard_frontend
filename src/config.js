export const CONFIG = Object.freeze({
  API_BASE: '/api', RUN_ID: 'INTEGRACION-001', LIMIT: 50,
  POLL_MS: 1000, REQUEST_TIMEOUT_MS: 3000, STALE_MS: 30000,
  // El build de producción arranca en modo real; ?sim=1 fuerza la simulación.
  SIMULATION: !import.meta.env.PROD
});
// Configure the upstream Historian or AWS API in the server environment.
