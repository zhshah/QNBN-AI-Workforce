/**
 * The demo's own Microsoft Entra tenant. The data the product ships with (the starting records' test contacts, the
 * demo staff's mailboxes, the bundled directory snapshot and its role assignments) belongs to it: any other tenant (a
 * customer's own deployment) starts without them. A copy with no tenant configured (the tests) counts as the demo.
 * Kept free of other imports, so config.js and anything it loads can use it.
 */
export const DEMO_TENANT_ID = "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3";

/** Whether `tenantId` (the deployment's AZURE_TENANT_ID by default) is the demo's tenant, or none is configured. */
export const isDemoTenant = (tenantId = process.env.AZURE_TENANT_ID) => {
  const id = String(tenantId ?? "").trim().toLowerCase();
  return !id || id === DEMO_TENANT_ID;
};
